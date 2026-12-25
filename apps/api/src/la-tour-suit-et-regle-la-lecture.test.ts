/**
 * Lot 3 du plan « 100 % câblé » : la tour suit la lecture et règle ce que la base portait sans porte.
 *
 * Ce qui est éprouvé, sous le VRAI rôle (`authenticated`, la personne en claim) et par la route :
 *   - le parcours d'une pièce ne rend aucun montant, exige un motif, s'inscrit au journal, et ne montre
 *     jamais une pièce personnelle ;
 *   - un seuil d'organisation peut être plus exigeant que le général, jamais moins ; un maximum à zéro ne
 *     bouge pas ;
 *   - un plafond propre baisse le plafond général, et le retirer le rend ;
 *   - l'assistant se lit en nombres ;
 *   - une réquisition demande deux opérateurs différents, puis se sert ;
 *   - un établissement se ferme depuis la tour, avec un motif, sauf le dernier et sauf pièces en cours.
 *
 * Tout dans une transaction annulée. Données FICTIVES.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { personnesDEssai } from "./personne-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;
after(() => pool?.end());

const PROMOTION = "fabrique.seuil.promotion";

interface Monde {
  premier: string;
  second: string;
  dirigeant: string;
  pme: string;
  siege: string;
  magasin: string;
}

async function aBlanc(corps: (db: pg.PoolClient, m: Monde) => Promise<void>): Promise<void> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const [premier, second, dirigeant] = [randomUUID(), randomUUID(), randomUUID()];
    await personnesDEssai(db, premier, second, dirigeant);
    await db.query(
      "insert into app.platform_operators (user_id, note) values ($1, 'recette'), ($2, 'recette')",
      [premier, second],
    );
    const pme = (
      await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         values ('pme', 'PME du suivi', 'TN', 'TND') returning id`,
      )
    ).rows[0]!.id;
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
      [pme, dirigeant],
    );
    await db.query("delete from identity.entities where tenant_id = $1", [pme]);
    const etab = async (code: string, principal: boolean) =>
      (
        await db.query<{ id: string }>(
          `insert into identity.entities (tenant_id, code, name, is_default)
           values ($1, $2, $2, $3) returning id`,
          [pme, code, principal],
        )
      ).rows[0]!.id;
    const siege = await etab("SIEGE", true);
    const magasin = await etab("MAGASIN", false);
    await corps(db, { premier, second, dirigeant, pme, siege, magasin });
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function sous(db: pg.PoolClient, personne: string): Promise<void> {
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
}
const revenir = (db: pg.PoolClient) => db.query("reset role");

/** Un geste de la tour par la route ; `any` : chaque épreuve lit la forme qu'elle vérifie. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const geste = (db: pg.PoolClient, methode: string, ...args: unknown[]): Promise<any> =>
  executerRpc(db, { depot: "tour", methode, args });

async function refuse(db: pg.PoolClient, cle: RegExp, corps: () => Promise<unknown>) {
  await db.query("savepoint refus");
  await assert.rejects(corps, cle);
  await db.query("rollback to savepoint refus");
}

async function piece(db: pg.PoolClient, m: Monde, entite: string, vis: string, statut: string) {
  return (
    await db.query<{ id: string }>(
      `insert into capture.pieces (tenant_id, entity_id, vis, source, storage_path, status,
                                   idempotency_key, created_by)
       values ($1, $2, $3::app.vis_t, 'pdf', $4, $5, $4, $6) returning id`,
      [m.pme, entite, vis, `essai/${randomUUID()}.pdf`, statut, m.dirigeant],
    )
  ).rows[0]!.id;
}

describe("la tour suit et règle la lecture", { skip: !pool }, () => {
  it("le parcours d'une pièce : ses étapes, aucun montant, un motif, une trace au journal", () =>
    aBlanc(async (db, m) => {
      const id = await piece(db, m, m.siege, "entite", "capturee");
      const personnelle = await piece(db, m, m.siege, "personnel", "capturee");
      const trace = randomUUID();
      await db.query(
        `insert into observabilite.traces (id, tenant_id, piece_id, origine, version, debut)
         values ($1, $2, $3, (enum_range(null::observabilite.origine_t))[1], 'essai', now())`,
        [trace, m.pme, id],
      );
      const evenement = (etape: string, issue: string, detail: object) =>
        db.query(
          `insert into observabilite.evenements (trace_id, piece_id, etape, issue, cle, debut, duree_ms, detail)
           values ($1, $2, $3, $4::observabilite.issue_t, gen_random_uuid()::text, clock_timestamp(), 12, $5)`,
          [trace, id, etape, issue, JSON.stringify(detail)],
        );
      await evenement("extraction", "ok", { base_ht: "1234.560", ttc: "1470.126" });
      await evenement("sudoku", "refus", { raison: "somme_des_lignes", ttc: "1470.126" });

      await sous(db, m.premier);
      await refuse(db, /refus\.(motif|saisie)/, () => geste(db, "parcoursDUnePiece", id, " "));
      await refuse(db, /refus\.introuvable\.piece/, () =>
        geste(db, "parcoursDUnePiece", personnelle, "Demande de la société"),
      );
      const vu = await geste(db, "parcoursDUnePiece", id.slice(0, 13), "Demande de la société");
      assert.equal(vu.piece.id, id);
      assert.equal(vu.piece.societe, "PME du suivi");
      assert.deepEqual(
        vu.etapes.map((e: { etape: string; issue: string; code: string | null }) => [
          e.etape,
          e.issue,
          e.code,
        ]),
        [
          ["extraction", "ok", null],
          ["sudoku", "refus", "somme_des_lignes"],
        ],
      );
      assert.doesNotMatch(JSON.stringify(vu), /1470|1234/);
      await revenir(db);
      const { rows } = await db.query<{ detail: Record<string, string> }>(
        "select detail from audit.journal_plateforme where acte = 'piece.parcours_consulte' and detail ->> 'piece' = $1",
        [id],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.detail["motif"], "Demande de la société");
    }));

  it("un seuil d'organisation : plus exigeant, jamais moins ; zéro montant faux ne bouge pas", () =>
    aBlanc(async (db, m) => {
      const min = `${PROMOTION}.min.exactitude_champs_critiques`;
      const faux = `${PROMOTION}.max.montants_faux_acceptes`;
      await sous(db, m.premier);
      const avant = await geste(db, "seuilsDeLecture", m.pme);
      const de = (l: { code: string }[], code: string) =>
        l.find((s) => s.code === code) as unknown as {
          general: number;
          propre: number | null;
          modifiable: boolean;
        };
      assert.equal(de(avant, min).propre, null);
      assert.equal(de(avant, faux).modifiable, false);
      await refuse(db, /refus\.seuil\.moins_exigeant/, () =>
        geste(db, "reglerSeuilDeLecture", m.pme, min, "0.9", "Essai"),
      );
      await refuse(db, /refus\.seuil\.moins_exigeant/, () =>
        geste(db, "reglerSeuilDeLecture", m.pme, faux, "1", "Essai"),
      );
      const apres = await geste(
        db,
        "reglerSeuilDeLecture",
        m.pme,
        min,
        "0.99",
        "Dossiers sensibles",
      );
      assert.equal(Number(de(apres, min).propre), 0.99);
      const rendu = await geste(db, "reglerSeuilDeLecture", m.pme, min, null, "Retour au général");
      assert.equal(de(rendu, min).propre, null);
    }));

  it("un plafond propre baisse le général, ne le relève pas, et se retire", () =>
    aBlanc(async (db, m) => {
      const general = Number(
        (
          await db.query<{ p: string }>(
            "select plafond_usd_par_org_mois as p from plateforme.reglages_ia order by decide_le desc, id desc limit 1",
          )
        ).rows[0]!.p,
      );
      const bas = String(general / 2);
      await sous(db, m.premier);
      await refuse(db, /refus\.plafond\.propre_a_baisser/, () =>
        geste(db, "reglerPlafondPropre", m.pme, String(general + 1), "Essai"),
      );
      const liste = await geste(db, "reglerPlafondPropre", m.pme, bas, "Dépense inhabituelle");
      const ligne = liste.find((p: { organisation_id: string }) => p.organisation_id === m.pme);
      assert.equal(Number(ligne.plafond), general / 2);
      await revenir(db);
      const plafond = async () =>
        Number(
          (await db.query<{ p: string }>("select app.plafond_ia_de($1) as p", [m.pme])).rows[0]!.p,
        );
      assert.equal(await plafond(), general / 2);
      await sous(db, m.premier);
      await geste(db, "retirerPlafondPropre", m.pme, "Dépense revenue à la normale");
      await revenir(db);
      assert.equal(await plafond(), general);
    }));

  it("la dépense du mois se dit par modèle, et l'assistant en nombres", () =>
    aBlanc(async (db, m) => {
      await db.query(
        `insert into agents.agent_runs (tenant_id, agent, model, sovereign, cost, latency_ms, status, created_by)
         values ($1, 'essai.lot3', 'modele-d-essai', true, 0.5, 100, 'ok', $2),
                ($1, 'essai.lot3', 'modele-d-essai', true, 0, 300, 'error', $2)`,
        [m.pme, m.dirigeant],
      );
      await sous(db, m.premier);
      const qualiteAvant = await geste(db, "qualiteDeLAssistant");
      const mois = await geste(db, "depenseIaDuMois");
      const essai = mois.modeles.find((x: { modele: string }) => x.modele === "modele-d-essai");
      assert.deepEqual(
        [essai.appels, essai.echecs, essai.latence_ms, Number(essai.cout)],
        [2, 1, 200, 0.5],
      );
      await revenir(db);
      await db.query(
        `insert into agents.reponse_verdicts (tenant_id, verdict, attendu, created_by)
         values ($1, 'faux', 'texte qui ne doit pas sortir', $2)`,
        [m.pme, m.dirigeant],
      );
      await db.query(
        `insert into agents.reponse_controles (tenant_id, controle, suite, detail)
         values ($1, 'essai', 'retirer', 'texte qui ne doit pas sortir')`,
        [m.pme],
      );
      await sous(db, m.premier);
      const qualite = await geste(db, "qualiteDeLAssistant");
      assert.equal(qualite.fausses, qualiteAvant.fausses + 1);
      assert.equal(qualite.controles.retirer, (qualiteAvant.controles.retirer ?? 0) + 1);
      assert.doesNotMatch(JSON.stringify(qualite), /sortir/);
    }));

  it("une réquisition : deux opérateurs, puis la remise au journal du client", () =>
    aBlanc(async (db, m) => {
      const demande = {
        organisationId: m.pme,
        autorite: "controle_fiscal",
        reference: "ESSAI-1",
        portee: "metadonnees",
        motif: "Avis de contrôle",
        closeLe: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10),
      };
      await sous(db, m.premier);
      await refuse(db, /refus\.requisition\.echeance_passee/, () =>
        geste(db, "deposerRequisition", { ...demande, closeLe: "2020-01-01" }),
      );
      const deposee = (await geste(db, "deposerRequisition", demande)).find(
        (r: { reference: string; societe: string }) => r.societe === "PME du suivi",
      );
      assert.equal(deposee.depose_par_moi, true);
      await refuse(db, /refus\.requisition\.meme_signataire/, () =>
        geste(db, "signerRequisition", deposee.id),
      );
      await refuse(db, /refus\.requisition\.seconde_signature/, () =>
        geste(db, "servirRequisition", deposee.id),
      );
      await sous(db, m.second);
      await geste(db, "signerRequisition", deposee.id);
      await refuse(db, /refus\.requisition\.deja_signee/, () =>
        geste(db, "signerRequisition", deposee.id),
      );
      const remise = await geste(db, "servirRequisition", deposee.id);
      assert.equal(remise.pieces, 0);
      const servie = (await geste(db, "requisitions")).find(
        (r: { id: string }) => r.id === deposee.id,
      );
      assert.ok(servie.servie_le);
    }));

  it("un établissement se ferme depuis la tour, motif à l'appui ; ni le dernier, ni avec des pièces en cours", () =>
    aBlanc(async (db, m) => {
      const enCours = await piece(db, m, m.magasin, "entite", "lue");
      await sous(db, m.premier);
      const liste = await geste(db, "etablissements", m.pme);
      assert.deepEqual(
        liste.map((e: { nom: string; pieces_en_cours: number }) => [e.nom, e.pieces_en_cours]),
        [
          ["SIEGE", 0],
          ["MAGASIN", 1],
        ],
      );
      await refuse(db, /refus\./, () => geste(db, "fermerEtablissement", m.magasin, ""));
      assert.deepEqual(
        await geste(db, "fermerEtablissement", m.magasin, "Demande écrite").then(
          (r: { archive: boolean; pieces: number }) => [r.archive, r.pieces],
        ),
        [false, 1],
      );
      await revenir(db);
      await db.query("update capture.pieces set status = 'comptabilisee' where id = $1", [enCours]);
      await sous(db, m.premier);
      assert.equal(
        (await geste(db, "fermerEtablissement", m.magasin, "Demande écrite")).archive,
        true,
      );
      await refuse(db, /refus\.etablissement\.dernier/, () =>
        geste(db, "fermerEtablissement", m.siege, "Demande écrite"),
      );
    }));
});
