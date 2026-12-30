/**
 * La déclaration fiscale et son PDF (27 décembre 2026).
 *
 * Une déclaration n'est faite qu'avec son PDF enregistré ; un seul PDF en couvre plusieurs ; la
 * société la voit nommée, à son mois ; une pièce déjà déclarée garde son mois de TVA ; le
 * calendrier suit la fiche sans redemander ce qui est fait.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { ClientEnFile } from "./client-en-file.ts";
import { documents, moisDuDossier } from "./bibliotheque.ts";
import {
  enPersonne,
  monterLeMondeDesNotes,
  refusDuGeste,
  rpc,
  sceller,
  type MondeDesNotes,
} from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ Client: ClientEnFile, connectionString: ADMIN, max: 1 }) : null;

interface Vue {
  id: string;
  kind: string;
  period: string | null;
  status: string;
  faitLe: string | null;
  dateLegale: string;
  depotPieceId: string | null;
  documentType: string | null;
  grille: string | null;
  nomCourt: string | null;
}

/** Une société (personne morale, télédéclaration) et sa comptabilité ; tout s'annule après. */
async function dansUnMonde(
  essai: (
    db: pg.PoolClient,
    m: MondeDesNotes & { dirigeant: string; collaborateur: string },
  ) => Promise<void>,
): Promise<void> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const m = await monterLeMondeDesNotes(db);
    const [dirigeant, collaborateur] = [randomUUID(), randomUUID()];
    await personnesDEssai(db, dirigeant, collaborateur);
    await db.query(
      `insert into identity.memberships (tenant_id, user_id, role)
       values ($1, $2, 'dirigeant'), ($1, $3, 'collaborateur')`,
      [m.client, dirigeant, collaborateur],
    );
    await fiche(db, m, "electronique");
    await essai(db, { ...m, dirigeant, collaborateur });
  } finally {
    await db.query("rollback");
    db.release();
  }
}

const fiche = (db: pg.PoolClient, m: MondeDesNotes, mode: string) =>
  db.query(
    `insert into identity.fiches_fiscales
       (tenant_id, forme_juridique, mode_depot, source, valid_from, created_by)
     values ($1, 'morale', $3, 'saisie', current_date - 40, $2)`,
    [m.client, m.expert, mode],
  );

const calendrier = async (db: pg.PoolClient, m: MondeDesNotes): Promise<Vue[]> => {
  await enPersonne(db, m.expert);
  await rpc(db, "collab", "deriverEcheances", [[m.client]]);
  const vues = await rpc<Vue[]>(db, "collab", "echeances", [[m.client]]);
  await db.query("reset role");
  return vues;
};

/** Aucune pièce prise : la déclaration de TVA est à zéro, déposée ce jour. */
const TVA_A_ZERO = {
  collectee: "0",
  deductible: "0",
  credit: "0",
  deposeeLe: new Date().toISOString().slice(0, 10),
};

const deposer = (db: pg.PoolClient, m: MondeDesNotes, reste: Record<string, unknown>) =>
  rpc<{ pieceId: string; deja: boolean }>(db, "collab", "deposerDocument", [
    {
      clientId: m.client,
      type: "declaration_impot",
      visible: true,
      idempotencyKey: randomUUID(),
      tva: TVA_A_ZERO,
      ...reste,
    },
  ]);

describe("une déclaration se dépose avec son PDF", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("aucun chemin sans PDF ; un PDF en couvre plusieurs ; la société la voit nommée", async () => {
    await dansUnMonde(async (db, m) => {
      const vues = await calendrier(db, m);
      const tva = vues.find((e) => e.kind.startsWith("TVA"))!;
      assert.equal(tva.documentType, "declaration_impot");
      assert.equal(tva.nomCourt, "TVA");
      const duFormulaire = vues.filter((e) => e.period === tva.period && e.grille === tva.grille);
      assert.deepEqual(
        [...new Set(duFormulaire.map((e) => e.kind.split("_")[0]))].sort(),
        ["FOPROLOS", "RS", "TCL", "TFP", "TIMBRE", "TVA"],
        "un seul formulaire porte ces impôts",
      );
      assert.deepEqual(
        [...new Set(duFormulaire.map((e) => e.dateLegale.slice(-2)))],
        ["20"],
        "en télédéclaration, tous le 20",
      );
      const [tfp, tcl] = ["TFP", "TCL"].map(
        (f) => duFormulaire.find((e) => e.kind.startsWith(f))!.id,
      ) as [string, string];
      const autreMois = vues.find((e) => e.kind === tva.kind && e.period !== tva.period)!;

      await enPersonne(db, m.expert);
      const marquer = (id: string, fait = true) => rpc(db, "collab", "marquerEcheance", [id, fait]);
      const refus = (geste: () => Promise<unknown>) => refusDuGeste(db, geste);
      assert.equal(await refus(() => marquer(tva.id)), "refus.echeance.pdf");
      for (const mauvais of [{ type: "declaration_tva" }, { visible: false }]) {
        assert.equal(
          await refus(() => deposer(db, m, { echeanceId: tva.id, ...mauvais })),
          "refus.depot.declaration",
        );
      }
      for (const couvre of [[autreMois.id], [tva.id], [randomUUID()]]) {
        assert.equal(
          await refus(() => deposer(db, m, { echeanceId: tva.id, couvre })),
          "refus.depot.couvre",
        );
      }

      const depot = { echeanceId: tva.id, couvre: [tfp], idempotencyKey: randomUUID() };
      const { pieceId } = await deposer(db, m, depot);
      const chezLaSociete = async () => {
        await enPersonne(db, m.dirigeant);
        const pieces = await rpc<Array<{ id: string; declaration?: unknown }>>(
          db,
          "capture",
          "listAvecLecture",
          [m.client],
        );
        return pieces.find((p) => p.id === pieceId)?.declaration;
      };
      const nommee = { periode: tva.period, mois: tva.period, grille: "declaration_mensuelle" };
      assert.equal(await chezLaSociete(), undefined, "sans son PDF, elle ne se montre pas");
      await enPersonne(db, m.expert);
      assert.equal(
        await refus(() => marquer(tva.id)),
        "refus.echeance.pdf",
        "un dépôt dont le PDF n'est pas arrivé ne suffit pas",
      );
      const etats = async () =>
        new Map((await calendrier(db, m)).map((e) => [e.id, [e.status, e.depotPieceId]]));
      const attente = (await etats()).get(tva.id)!;
      assert.notEqual(attente[0], "fait");
      assert.equal(attente[1], null, "le PDF reste à déposer");

      await enPersonne(db, m.expert);
      await sceller(db, pieceId);
      assert.deepEqual(
        await deposer(db, m, depot),
        { pieceId, deja: true },
        "la réponse perdue, l'écran reprend sans refus",
      );
      const apres = await etats();
      assert.deepEqual(apres.get(tva.id), ["fait", pieceId]);
      assert.deepEqual(apres.get(tfp), ["fait", pieceId], "l'impôt couvert est fait aussi");
      assert.notEqual(apres.get(tcl)![0], "fait", "l'impôt décoché ne l'est pas");

      // La société la lit nommée, à la fin de son mois, pas au jour du dépôt.
      assert.deepEqual(await chezLaSociete(), { ...nommee, recue: true });

      // La comptabilité la range au même mois.
      await enPersonne(db, m.expert);
      const classees = await documents(db, m.cabinet, m.client, tva.period);
      assert.deepEqual(
        classees.map((d) => [d.id, d.dateDeClassement?.slice(0, 7), d.declaration?.periode]),
        [[pieceId, tva.period, tva.period]],
      );
      assert.deepEqual(
        (await moisDuDossier(db, m.cabinet, m.client)).mois.map((x) => x.mois),
        [tva.period],
      );

      // Qui peut la rouvrir : la comptabilité, pas la société qui lui a confié son dossier.
      for (const qui of [m.dirigeant, m.collaborateur]) {
        await enPersonne(db, qui);
        assert.equal(await refus(() => marquer(tva.id, false)), "refus.echeance.reserve");
      }
      // Rouverte puis refaite, elle garde le jour de son dépôt, pas celui du geste.
      await enPersonne(db, m.expert);
      await marquer(tva.id, false);
      assert.notEqual((await etats()).get(tva.id)![0], "fait");
      await enPersonne(db, m.expert);
      await marquer(tva.id);
      const refaite = (await calendrier(db, m)).find((e) => e.id === tva.id)!;
      const { rows } = await db.query<{ j: string }>(
        "select plateforme.jour_de_la_plateforme()::text as j",
      );
      assert.deepEqual([refaite.status, refaite.faitLe], ["fait", rows[0]!.j]);
    });
  });

  it("une clé rend le dépôt qu'elle a ouvert, et refuse un autre contenu", async () => {
    await dansUnMonde(async (db, m) => {
      const vues = await calendrier(db, m);
      const tva = vues.find((e) => e.kind.startsWith("TVA"))!;
      const duMois = (impot: string) =>
        vues.find((e) => e.kind.startsWith(impot) && e.period === tva.period)!.id;
      const autreMois = vues.find((e) => e.kind === tva.kind && e.period !== tva.period)!;
      const depot = {
        echeanceId: tva.id,
        couvre: [duMois("TFP"), duMois("TCL")],
        idempotencyKey: randomUUID(),
      };
      await enPersonne(db, m.expert);
      const { pieceId } = await deposer(db, m, depot);

      const reprises: Array<[string, Record<string, unknown>]> = [
        ["un autre type", { type: "statuts", echeanceId: null, couvre: [] }],
        ["une autre échéance", { echeanceId: autreMois.id, couvre: [] }],
        ["d'autres impôts couverts", { couvre: [duMois("TFP")] }],
      ];
      for (const [quoi, change] of reprises) {
        assert.match(
          String(await refusDuGeste(db, () => deposer(db, m, { ...depot, ...change }))),
          /^refus\./,
          `la même clé avec ${quoi} ne rend pas l'ancien dépôt en silence`,
        );
      }

      assert.deepEqual(
        await deposer(db, m, { ...depot, couvre: [...depot.couvre].reverse() }),
        { pieceId, deja: true },
        "le même contenu, dans un autre ordre, reste le même dépôt",
      );
      await db.query("reset role");
      const { rows } = await db.query(
        "select document_kind, echeance_id from collab.documents_deposes where tenant_id = $1",
        [m.client],
      );
      assert.deepEqual(rows, [{ document_kind: "declaration_impot", echeance_id: tva.id }]);
    });
  });

  it("un PDF déjà tenu par une version remplacée : l'envoi rejoué passe, et ne compte qu'une fois", async () => {
    await dansUnMonde(async (db, m) => {
      const tva = (await calendrier(db, m)).find((e) => e.kind.startsWith("TVA"))!;
      await enPersonne(db, m.expert);
      const { pieceId } = await deposer(db, m, { echeanceId: tva.id });
      await db.query("reset role");
      // Le même contenu, sur une pièce depuis remplacée : l'empreinte est tenue, sans original.
      await db.query(
        `with p as (
           insert into capture.pieces (tenant_id, vis, source, storage_path, idempotency_key,
                                       document_kind, document_kind_statut, sha256)
           select $1, 'entite', 'pdf', x.cle, x.cle, 'declaration_impot', 'confirme', x.sha
             from (values ($2, $4), ($3, null)) as x(cle, sha)
           returning id, sha256)
         insert into capture.remplacements (tenant_id, piece_id, remplacee_par)
         select $1, (select id from p where sha256 is not null),
                    (select id from p where sha256 is null)`,
        [m.client, randomUUID(), randomUUID(), pieceId.replaceAll("-", "").padEnd(64, "0")],
      );
      const recus = async () => {
        await db.query("reset role");
        const { rows } = await db.query<{ recus: number; avis: number }>(
          `select (select count(*)::int from collab.depots_recus r
                     join collab.documents_deposes d on d.id = r.depot_id
                    where d.piece_id = $1) as recus,
                  (select count(*)::int from audit.event_log
                    where action = 'echeance.faite' and object_id = $2) as avis`,
          [pieceId, tva.id],
        );
        return rows[0];
      };
      for (const envoi of ["premier", "rejoué"]) {
        await enPersonne(db, m.expert);
        const { rows } = await sceller(db, pieceId);
        assert.equal(rows[0].capture_sceller_empreinte.etat, "non_scellee", envoi);
        assert.deepEqual(await recus(), { recus: 1, avis: 1 }, envoi);
      }
    });
  });

  it("rouverte, elle garde le jour où le PDF est arrivé, pas celui où le dépôt a commencé", async () => {
    await dansUnMonde(async (db, m) => {
      const tva = (await calendrier(db, m)).find((e) => e.kind.startsWith("TVA"))!;
      await db.query(
        `with p as (
           insert into capture.pieces (tenant_id, vis, source, storage_path, idempotency_key,
                                       document_kind, document_kind_statut, sha256)
           values ($1, 'entite', 'pdf', $5, $5, 'declaration_impot', 'confirme', $6)
           returning id),
         d as (
           insert into collab.documents_deposes (tenant_id, cabinet_org_id, piece_id, echeance_id,
                                                 document_kind, visible_au_client, par_nom,
                                                 depose_par, depose_le)
           select $1, $2, p.id, $4, 'declaration_impot', true, 'Essai', $3,
                  timestamptz '2026-12-10 22:00+00' from p
           returning id)
         insert into collab.depots_recus (depot_id, tenant_id, recu_le)
         select d.id, $1, timestamptz '2026-12-12 09:00+00' from d`,
        [m.client, m.cabinet, m.expert, tva.id, randomUUID(), "c".repeat(64)],
      );
      await enPersonne(db, m.expert);
      await rpc(db, "collab", "marquerEcheance", [tva.id, true]);
      const faite = (await calendrier(db, m)).find((e) => e.id === tva.id)!;
      assert.equal(faite.faitLe, "2026-12-12");
    });
  });

  it("une pièce arrivée avant la déclaration garde son mois ; après, elle passe au suivant", async () => {
    await dansUnMonde(async (db, m) => {
      const kind = (await calendrier(db, m)).find((e) => e.kind.startsWith("TVA"))!.kind;
      const jour = async (arrivee: string) =>
        (
          await db.query<{ jours: string[] }>(
            `select array_agg(distinct jour::text) as jours
               from app.jour_d_imputation_tva($1, $2, date '2026-10-12', $3::date,
                                              'exigibilite_calculee')`,
            [m.client, randomUUID(), arrivee],
          )
        ).rows[0]!.jours;
      assert.deepEqual(await jour("2026-11-25"), ["2026-10-12"], "octobre n'est pas déclaré");
      await db.query(
        `insert into schedule.echeances
           (tenant_id, kind, label, period, due_date, pack_version_id, status, fait_le)
         values ($1, $2, 'TVA', '2026-10', date '2026-11-20',
                 (select id from ref.jurisdiction_packs limit 1), 'fait', date '2026-11-18')`,
        [m.client, kind],
      );
      assert.deepEqual(await jour("2026-11-05"), ["2026-10-12"], "déjà dans la déclaration");
      assert.deepEqual(await jour("2026-11-18"), ["2026-10-12"], "arrivée le jour même");
      assert.deepEqual(await jour("2026-11-19"), ["2026-11-19"], "arrivée après");
    });
  });

  it("la fiche passe au papier : le calendrier suit, sans redemander ce qui est fait", async () => {
    await dansUnMonde(async (db, m) => {
      const avant = await calendrier(db, m);
      const tva = avant.find((e) => e.kind === "TVA_PM_EDI")!;
      await enPersonne(db, m.expert);
      const { pieceId } = await deposer(db, m, { echeanceId: tva.id });
      await sceller(db, pieceId);
      // Une fiche ne se réécrit pas (R7) : la nouvelle ne change que ce qu'elle dit.
      await rpc(db, "identite", "etablirFiche", [
        { tenantId: m.client, modeDepot: "papier", source: "saisie" },
      ]);
      const apres = await calendrier(db, m);
      const de = (famille: string) =>
        apres
          .filter((e) => e.kind.startsWith(famille) && e.period === tva.period)
          .map((e) => e.kind);
      assert.deepEqual(de("TVA"), ["TVA_PM_EDI"], "faite en ligne, elle ne se redemande pas");
      assert.deepEqual(de("TFP"), ["TFP_PM"], "la TFP passe au dépôt papier");
      assert.ok(
        !apres.some((e) => e.kind.endsWith("_EDI") && e.status !== "fait"),
        "aucune échéance de télédéclaration ne reste à faire",
      );
    });
  });
});
