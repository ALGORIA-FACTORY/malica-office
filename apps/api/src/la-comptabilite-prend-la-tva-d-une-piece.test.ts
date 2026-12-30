/**
 * La case « Prendre dans la déclaration » et le registre des déclarations de TVA
 * (maquette validée le 27 décembre 2026).
 *
 * Vide au départ, cochée par la comptabilité ; elle déplace la TVA, jamais l'écriture ; un mois
 * déposé est figé ; une vente en retard appelle une rectificative ; le crédit se reporte.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import type {
  DeclarationDeTva,
  Echeance,
  TvaADeclarer,
  TvaDeLaPiece,
} from "@malica/socle/ports/repositories";

import type { Utilisateur } from "./auth.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { AVANT, BASE_CONFIGUREE, FACTURE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";
import { creerAppelLocal } from "./malica/appel-local.ts";
import { executerOutil } from "./malica/assistant/outils.ts";
import { JOUR_D_ESSAI } from "./scan/lecture-d-essai.ts";

const [M1, M2] = [AVANT.du.slice(0, 7), FACTURE.du.slice(0, 7)] as [string, string];

describe("la comptabilité prend la TVA d'une pièce", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  before(async () => {
    essais = await ouvrirLesDossiersATva("tva-prise");
  });
  after(() => essais.fermer());

  /** Un dossier dont les deux derniers mois de TVA sont au calendrier. */
  const monter = async () => {
    const s = await essais.monter();
    const { admin, rpc } = essais;
    const { rows } = await admin.query<{ code: string }>(
      `select code from ref.fiscal_obligations
        where jurisdiction = 'TN' and exige_assujettissement_tva and document_type is not null
        order by code limit 1`,
    );
    for (const mois of [M1, M2])
      await admin.query(
        `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id)
         values ($1, $2, 'TVA', $3,
                 (to_date($3 || '-20', 'YYYY-MM-DD') + interval '1 month')::date, $4)
         on conflict do nothing`,
        [s.pme, rows[0]!.code, mois, essais.packId],
      );
    const caseDe = (id: string, qui: Utilisateur = s.expert) =>
      rpc(qui, "office.tvaDeLaPiece", id) as Promise<TvaDeLaPiece | null>;
    const prendre = (id: string, mois: string | null, qui: Utilisateur = s.expert) =>
      rpc(qui, "office.prendreDansLaDeclaration", id, mois);
    const aDeclarer = (mois: string) =>
      rpc(s.expert, "office.tvaADeclarer", s.pme, mois) as Promise<TvaADeclarer>;
    const registre = (qui: Utilisateur = s.dirigeant) =>
      rpc(qui, "office.declarationsDeTva", s.pme) as Promise<DeclarationDeTva[]>;
    const echeance = async (mois: string) =>
      ((await rpc(s.expert, "collab.echeances", [s.pme])) as Echeance[]).find(
        (e) => e.estTva && e.period === mois,
      )!;
    /** Le dépôt et son PDF ; `tva` corrige les montants proposés par le calcul. */
    const declarer = async (mois: string, tva: Record<string, unknown> | null = {}) => {
      const c = await aDeclarer(mois);
      const { pieceId } = (await rpc(s.expert, "collab.deposerDocument", {
        clientId: s.pme,
        type: "declaration_impot",
        echeanceId: (await echeance(mois)).id,
        visible: true,
        idempotencyKey: randomUUID(),
        tva: tva && {
          collectee: c.collectee,
          deductible: c.deductible,
          credit: c.credit ?? "0",
          deposeeLe: JOUR_D_ESSAI,
          ...tva,
        },
      })) as { pieceId: string };
      return pieceId;
    };
    const sceller = (piece: string) =>
      sousIdentiteDuServeur(s.expert.id, (db) =>
        db.query("select public.capture_sceller_empreinte($1, $2)", [
          piece,
          piece.replaceAll("-", "").padEnd(64, "0"),
        ]),
      );
    const inscrite = async (sens: "facture_achat" | "facture_vente", jour?: string) => {
      const id = await s.piece(sens, "Ramettes de papier", jour);
      await s.valider(id);
      return id;
    };
    /** Ce que lit « Parler à Malica », par l'outil nommé. */
    const outil = async (nom: string, entree: object = {}, qui: Utilisateur = s.dirigeant) => {
      const comptabilite = qui === s.expert;
      const r = await executerOutil(
        {
          api: creerAppelLocal((geste) => sousIdentite(qui.id, geste)),
          tenantId: comptabilite ? s.cabinet : s.pme,
          locale: "fr",
          organisation: {
            jurisdiction: "TN",
            currency: "TND",
            kind: comptabilite ? "cabinet" : "pme",
          },
          // Le mandat d'essai commence aujourd'hui.
          aujourdhui: comptabilite ? new Date().toISOString().slice(0, 10) : JOUR_D_ESSAI,
          conseil: () => assert.fail("aucun conseil ici"),
          idProposition: randomUUID,
        },
        nom,
        entree,
      );
      assert.ok(r.ok);
      return r.sources[0]!.texte;
    };
    return {
      ...s,
      outil,
      caseDe,
      prendre,
      aDeclarer,
      registre,
      echeance,
      declarer,
      sceller,
      inscrite,
    };
  };

  const refuse = (geste: Promise<unknown>, cle: string) =>
    assert.rejects(geste, (e: Error) => e.message.includes(cle) || assert.fail(e.message));

  it("vide au départ ; cochée, la TVA entre ; décochée, elle attend, l'écriture ne bouge pas", async () => {
    const s = await monter();
    const achat = await s.inscrite("facture_achat", AVANT.le);
    const vide = (await s.caseDe(achat))!;
    assert.deepEqual(
      [vide.pris, vide.figee, vide.vente, vide.moisDeLaPiece, vide.mois.map((m) => m.mois)],
      [null, null, false, M1, [M1, M2]],
    );
    let c = await s.aDeclarer(M1);
    assert.deepEqual([c.deductible, c.pieces, c.credit], ["0.000", [], null]);
    assert.deepEqual(
      c.aCocher.map((p) => [p.pieceId, p.jour]),
      [[achat, AVANT.le]],
    );

    await s.prendre(achat, M2);
    assert.deepEqual([(await s.caseDe(achat))!.pris, (await s.aDeclarer(M1)).pieces], [M2, []]);
    c = await s.aDeclarer(M2);
    assert.deepEqual([c.deductible, c.pieces, c.aCocher], ["234.566", [achat], []]);
    const { rows } = await essais.admin.query<{ j: string }>(
      "select date_ecriture::text as j from socle.ecritures where piece_id = $1",
      [achat],
    );
    assert.deepEqual(rows, [{ j: AVANT.le }], "l'écriture garde sa date");
    // Les autres écrans suivent le même mois.
    assert.deepEqual(
      (await s.transmis(FACTURE)).map((x) => x.pieceId),
      [achat],
    );

    await s.prendre(achat, null);
    assert.equal((await s.aDeclarer(M2)).deductible, "0.000");
    // Le dirigeant voit la case, il ne la coche pas.
    assert.equal((await s.caseDe(achat, s.dirigeant))!.pris, null);
    await refuse(s.prendre(achat, M1, s.dirigeant), "refus.tva.reserve");
  });

  it("ni avant la facture, ni hors du calendrier", async () => {
    const s = await monter();
    const achat = await s.inscrite("facture_achat");
    await refuse(s.prendre(achat, M1), "refus.tva.avant_la_facture");
    await refuse(s.prendre(achat, "2031-01"), "refus.tva.mois");
  });

  it("le dépôt fige sa liste ; un achat oublié passe au mois suivant ; le crédit se reporte", async () => {
    const s = await monter();
    const achat = await s.inscrite("facture_achat", AVANT.le);
    await s.prendre(achat, M1);
    await refuse(s.declarer(M1, null), "refus.tva.montants");
    await refuse(s.declarer(M1, { deductible: "200.000" }), "refus.tva.motif");
    await refuse(s.declarer(M1, { deposeeLe: "2099-01-01" }), "refus.tva.jour");
    await refuse(s.declarer(M1, { collectee: "1.23456" }), "refus.tva.montants");

    const pdf = await s.declarer(M1);
    assert.deepEqual(await s.registre(), [], "rien n'est déclaré avant l'arrivée du PDF");
    await s.sceller(pdf);
    const [d] = await s.registre();
    assert.deepEqual(
      [d!.periode, d!.version, d!.deductible, d!.aPayer, d!.creditReporte, d!.pieceId, d!.motif],
      [M1, 1, "234.566", "0.000", "234.566", pdf, null],
    );
    assert.equal((await s.echeance(M1)).status, "fait");
    assert.equal((await s.caseDe(achat))!.figee, M1);
    await refuse(s.prendre(achat, null), "refus.tva.piece_declaree");

    // Un envoi rejoué ne revérifie pas une liste déjà reçue.
    const rejoue = await essais.admin.query(
      `insert into collab.depots_recus (depot_id, tenant_id)
       select r.depot_id, r.tenant_id from collab.depots_recus r where r.tenant_id = $1
       on conflict (depot_id) do nothing`,
      [s.pme],
    );
    assert.equal(rejoue.rowCount, 0);

    const oublie = await s.inscrite("facture_achat", AVANT.le);
    assert.equal((await s.caseDe(oublie))!.defaut, M2);
    await refuse(s.prendre(oublie, M1), "refus.tva.mois_declare");
    await s.prendre(oublie, M2);
    const c = await s.aDeclarer(M2);
    assert.deepEqual([c.credit, c.deductible], ["234.566", "234.566"]);

    // « Parler à Malica » dit la déclaration déposée, puis le crédit repris au mois suivant.
    const dite = (mois: string) => s.outil("tva_du_mois", { mois });
    assert.match(await dite(M1), /déposée le .*Crédit reporté sur le mois suivant : 234,566 TND/su);
    assert.match(await dite(M2), /Crédit repris .* : 234,566 TND\.\nSolde : -469,132 TND/u);
  });

  it("la TVA retenue à un fournisseur étranger se dépose à part, et son écart s'explique", async () => {
    const s = await monter();
    await refuse(s.declarer(M1, { tvaRetenue: "1900.000" }), "refus.tva.motif");
    await refuse(s.declarer(M1, { tvaRetenue: "-1", motif: "Essai" }), "refus.tva.montants");
    await s.sceller(await s.declarer(M1, { tvaRetenue: "1900.000", motif: "Payée à part" }));
    const [d] = await s.registre();
    // Elle ne change ni le solde ni le crédit reporté.
    assert.deepEqual(
      [d!.tvaRetenue, d!.aPayer, d!.creditReporte, d!.motif],
      ["1900.000", "0.000", "0.000", "Payée à part"],
    );
  });

  it("une pièce cochée que le dépôt n'a pas comptée revient à cocher", async () => {
    const s = await monter();
    const achat = await s.inscrite("facture_achat", AVANT.le);
    const depot = await s.declarer(M1);
    // Cochée entre le calcul du dépôt et l'arrivée de son PDF : elle n'est pas dans la liste.
    await s.prendre(achat, M1);
    await s.sceller(depot);
    assert.equal((await s.caseDe(achat))!.figee, null);
    assert.deepEqual(
      (await s.aDeclarer(M2)).aCocher.map((p) => p.pieceId),
      [achat],
    );
    await s.prendre(achat, M2);
    const c = await s.aDeclarer(M2);
    assert.deepEqual([c.deductible, c.aCocher], ["234.566", []]);
  });

  it("une pièce passée ailleurs avant l'arrivée du PDF : le dépôt est refusé, puis se refait", async () => {
    const s = await monter();
    const achat = await s.inscrite("facture_achat", AVANT.le);
    await s.prendre(achat, M1);
    const abandonne = await s.declarer(M1);
    // Le PDF n'est pas arrivé : la comptabilité peut encore changer d'avis.
    await s.prendre(achat, M2);
    await refuse(s.sceller(abandonne), "refus.tva.liste");
    assert.deepEqual(await s.registre(), []);
    assert.notEqual((await s.echeance(M1)).status, "fait");
    await s.sceller(await s.declarer(M2));
    await refuse(s.sceller(abandonne), "refus.tva.liste");
    await s.sceller(await s.declarer(M1));
    assert.deepEqual(
      (await s.registre()).map((d) => [d.periode, d.deductible]),
      [
        [M2, "234.566"],
        [M1, "0.000"],
      ],
      "la même TVA n'est déclarée qu'une fois",
    );
  });

  it("une vente en retard appelle une rectificative, qui la déclare et corrige le crédit repris", async () => {
    const s = await monter();
    await s.prendre(await s.inscrite("facture_achat", AVANT.le), M1);
    await s.sceller(await s.declarer(M1));
    await s.sceller(await s.declarer(M2, { credit: "200.000", motif: "Report limité" }));
    assert.equal((await s.echeance(M2)).tvaARevoir, null, "l'écart de crédit est expliqué");

    const vente = await s.inscrite("facture_vente", AVANT.le);
    assert.equal((await s.caseDe(vente))!.defaut, M1, "une vente reste dans son mois");
    assert.equal((await s.echeance(M1)).tvaARevoir, null);
    await s.prendre(vente, M1);
    assert.equal((await s.echeance(M1)).tvaARevoir, "rectificative");
    await s.sceller(await s.declarer(M1));
    assert.equal((await s.echeance(M1)).tvaARevoir, null);
    assert.equal((await s.echeance(M2)).tvaARevoir, "credit", "le crédit repris n'existe plus");
    const [derniere, premiere] = (await s.registre()).filter((d) => d.periode === M1);
    assert.deepEqual(
      [derniere!.version, derniere!.derniere, derniere!.collectee, derniere!.creditReporte],
      [2, true, "234.566", "0.000"],
    );
    assert.deepEqual([premiere!.version, premiere!.derniere], [1, false]);
  });

  it("« Parler à Malica » dit la déclaration déposée à revoir, sans la dire en retard", async () => {
    const s = await monter();
    await s.prendre(await s.inscrite("facture_achat", AVANT.le), M1);
    await s.sceller(await s.declarer(M1));
    await s.sceller(await s.declarer(M2, { credit: "200.000", motif: "Report limité" }));
    const vente = await s.inscrite("facture_vente", AVANT.le);
    const lire = async () => ({
      m1: await s.outil("tva_du_mois", { mois: M1 }),
      m2: await s.outil("tva_du_mois", { mois: M2 }),
      dossier: await s.outil("echeances_fiscales"),
      tout: await s.outil("echeances_fiscales", { toutes: true }),
      clients: await s.outil("echeances_des_clients", { jours: 90 }, s.expert),
    });
    const RECTIFICATIVE = "Rectificative à déposer";
    const CREDIT = "Crédit repris à revoir";

    const avant = await lire();
    for (const t of Object.values(avant)) assert.doesNotMatch(t, /à revoir|Rectificative/u);
    assert.match(avant.dossier, /restant à faire : 0\./u);

    await s.prendre(vente, M1);
    const apres = await lire();
    assert.ok(apres.m1.includes(RECTIFICATIVE));
    assert.doesNotMatch(apres.m2, /à revoir/u);
    for (const t of [apres.dossier, apres.tout]) {
      assert.match(t, /En retard : 0\. À venir : 0\. Déposées, à revoir : 1\./u);
      assert.ok(t.includes(`déposée, à revoir : « ${RECTIFICATIVE} »`));
      assert.doesNotMatch(t, /EN RETARD/u);
    }
    assert.match(apres.dossier, /restant à faire : 1\./u);
    assert.match(apres.clients, /En retard : 0, .* : 0\./u);
    assert.match(apres.clients, /Déjà déposées, à revoir : 1, chez 1 client/u);
    assert.ok(apres.clients.includes(`« ${RECTIFICATIVE} »`));

    // La rectificative déposée, c'est le crédit repris au mois suivant qui attend.
    await s.sceller(await s.declarer(M1));
    const enfin = await lire();
    assert.doesNotMatch(enfin.m1, /à revoir/u);
    for (const t of [enfin.m2, enfin.dossier, enfin.clients]) assert.ok(t.includes(CREDIT));
  });

  it("une prestation encaissée avant sa facture est due au mois de l'encaissement", async () => {
    const s = await monter();
    for (const [designation, du] of [
      ["Prestation de maintenance", M1],
      ["Ramettes de papier", M2],
    ] as const) {
      const id = await s.piece("facture_vente", designation);
      await s.regler(id, null);
      await s.valider(id);
      const avant = (await s.caseDe(id))!;
      assert.deepEqual([avant.moisDeLaPiece, avant.defaut], [du, du], designation);
      await s.prendre(id, M2);
      assert.equal((await s.caseDe(id))!.moisDeLaPiece, du, "le choix ne change pas le mois dû");
      await s.prendre(id, du);
      assert.ok((await s.aDeclarer(du)).pieces.includes(id));
    }
  });

  it("une pièce inscrite avant la case garde son mois, sans rien à cocher", async () => {
    const s = await monter();
    const achat = await s.inscrite("facture_achat", AVANT.le);
    await essais.admin.query("alter table socle.ecritures disable trigger user");
    try {
      await essais.admin.query(
        "update socle.ecritures set booked_at = timestamptz '2026-01-01' where piece_id = $1",
        [achat],
      );
    } finally {
      await essais.admin.query("alter table socle.ecritures enable trigger user");
    }
    assert.equal(await s.caseDe(achat), null);
    const c = await s.aDeclarer(M1);
    assert.deepEqual([c.pieces, c.aCocher], [[achat], []]);
  });

  it("chacun lit dans la TVA du mois les pièces qu'il lit, et le total suit son droit", async () => {
    const s = await monter();
    const { admin, rpc } = essais;
    const declaree = await s.inscrite("facture_achat", AVANT.le);
    await s.prendre(declaree, M1);
    await s.sceller(await s.declarer(M1));
    const attend = await s.inscrite("facture_achat");
    const sami = await compteDEssai(`tva-${randomUUID()}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(sami);
    // Le nombre de places de l'offre n'est pas l'objet : la ligne se pose sans ses déclencheurs.
    const c = await admin.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [s.pme, sami.id],
      );
      await c.query("commit");
    } finally {
      c.release();
    }
    const vu = async (qui: Utilisateur) => {
      const calcul = (await rpc(qui, "office.tvaADeclarer", s.pme, M2)) as TvaADeclarer;
      const { rows } = await sousIdentite(qui.id, (db) =>
        db.query<{ id: string }>(
          "select piece_id as id from app.tva_hors_du_calcul($1, $2, '{}', $3::uuid[])",
          [s.pme, M2, [attend]],
        ),
      );
      return [calcul.aCocher.map((x) => x.pieceId), rows.map((x) => x.id), calcul.credit];
    };
    const entier = await vu(s.dirigeant);
    assert.deepEqual(entier.slice(0, 2), [[attend], [attend]]);
    assert.ok(Number(entier[2]) > 0, "le crédit du mois déposé se reporte");
    assert.deepEqual(await vu(s.expert), entier);
    assert.deepEqual(await vu(sami), [[], [], null]);

    // Sa pièce à lui : il la lit, ici comme ailleurs.
    await admin.query("alter table capture.pieces disable trigger user");
    try {
      await admin.query("update capture.pieces set created_by = $2 where id = $1", [
        attend,
        sami.id,
      ]);
    } finally {
      await admin.query("alter table capture.pieces enable trigger user");
    }
    assert.deepEqual(await vu(sami), [[attend], [attend], null]);
  });
});
