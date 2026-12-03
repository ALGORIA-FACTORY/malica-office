/**
 * Une descente n'efface pas une montée (recette du 11 novembre 2026, point
 * 1.4, migration 20261218090000).
 *
 * Solo → Premium, puis Premium → Team avant d'avoir réglé : la somme à régler
 * disparaissait. La règle : une montée engagée par la PME reste due jusqu'à
 * son échéance — la fin du mois, périmètre « PME » coupé ; la fin de la
 * période déjà facturée, périmètre ouvert. Les deux régimes sont éprouvés,
 * par les vraies portes, sous l'identité du dirigeant titulaire.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-descente-n-efface-pas-une-montee.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  changerDOffre,
  couvreDepuisLeDebutDuMois,
  decor,
  enPersonne,
  facturesDAvance,
  ouvrirLePerimetrePme,
  passerEtPayer,
  prix,
  regler,
  uneComptabilite,
  type Decor,
} from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin isolation level repeatable read");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

/** Un abonné qui a payé sa période en cours (R1) : le périmètre « PME » ouvert, le robot passé, l'argent entré. */
async function unAbonne(db: pg.PoolClient, offre: string): Promise<Decor> {
  const d = await decor(db, offre);
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, d.jour);
  return d;
}

const etatsDesDemandes = (db: pg.PoolClient, d: Decor) =>
  enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ paiement_id: string; etat: string }>(
      `select paiement_id, etat from facturation.paiements_en_ligne_v
        where licence_id = $1 and objet = 'montee_demandee'`,
      [d.licence],
    );
    return new Map(rows.map((r) => [r.paiement_id, r.etat]));
  });

const offreCourante = async (db: pg.PoolClient, d: Decor) =>
  (
    await db.query<{ offre_code: string }>(
      "select offre_code from facturation.forfait_courant_v where licence_id = $1",
      [d.licence],
    )
  ).rows[0]!.offre_code;

const nbFactures = async (db: pg.PoolClient, d: Decor) =>
  Number(
    (
      await db.query<{ n: string }>(
        "select count(*)::text as n from facturation.factures where licence_id = $1",
        [d.licence],
      )
    ).rows[0]!.n,
  );

/**
 * Règle simple du 28 novembre 2026 : une montée est une demande à payer qui remplace la période (R2) ;
 * une descente ne s'applique qu'au renouvellement, sans facture ni avoir (R3). Elle n'efface donc
 * jamais la montée demandée : la demande reste à payer, et payée elle ouvre sa période.
 */
describe("une descente n'efface pas une montée", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("périmètre coupé : la montée est refusée, nommée, et la descente ne coûte rien (R8)", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await assert.rejects(
        enPersonne(db, d.titulaire, () =>
          db.query("select public.forfait_demander('premium', $1)", [d.tenant]),
        ),
        /refus\.forfait\.(perimetre_coupe|paiement_indisponible)/,
      );
      assert.equal(await offreCourante(db, d), "solo", "rien ne s'ouvre, rien n'est dû");
      assert.equal(await nbFactures(db, d), 0);
    });
  });

  it("Team → Premium puis Solo le même jour, sans avoir réglé : la montée reste à régler, la descente est programmée", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db, "team");
      const avant = await nbFactures(db, d);
      const acompte = await changerDOffre(db, d, "premium");
      assert.ok(acompte, "la montée prépare sa demande");

      // La descente vers Solo, le même jour : programmée au renouvellement, ni facture ni avoir (R3).
      await changerDOffre(db, d, "solo");
      assert.equal(await offreCourante(db, d), "team", "la période payée garde son offre (R3)");
      assert.equal(await nbFactures(db, d), avant, "ni facture, ni avoir");
      assert.equal(
        (await etatsDesDemandes(db, d)).get(acompte.paiement_id),
        "a_payer",
        "la montée reste à régler : la descente ne l'efface pas",
      );

      // Remonter vers Premium ne se paie pas une seconde fois : la même demande.
      const remontee = await changerDOffre(db, d, "premium");
      assert.equal(remontee?.paiement_id, acompte.paiement_id, "la même demande, pas une seconde");
      assert.equal(
        [...(await etatsDesDemandes(db, d)).values()].filter((e) => e === "a_payer").length,
        1,
        "une seule demande à payer",
      );

      // Payée, elle ouvre Premium.
      await regler(db, d, acompte.paiement_id);
      assert.equal(await offreCourante(db, d), "premium");
    });
  });

  it("une montée remplacée par une montée plus haute ne se paie toujours plus (2 novembre)", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db, "solo");
      const premiere = await changerDOffre(db, d, "team");
      const seconde = await changerDOffre(db, d, "premium");
      assert.ok(premiere && seconde);
      const etats = await etatsDesDemandes(db, d);
      assert.equal(etats.get(premiere.paiement_id), "remplace");
      assert.equal(etats.get(seconde.paiement_id), "a_payer");
    });
  });

  it("une descente sans montée dans le mois : programmée au renouvellement, sans prorata ni avoir (R3)", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db, "team");
      const avant = await nbFactures(db, d);
      assert.equal(await changerDOffre(db, d, "solo"), null, "rien à régler");
      assert.equal(
        await offreCourante(db, d),
        "team",
        "Team court jusqu'à la fin de la période payée",
      );
      assert.equal(await nbFactures(db, d), avant, "ni facture ni avoir");
    });
  });

  it("deux payeurs : la comptabilité paie Team, le dirigeant monte en Premium puis redescend — sa montée reste due", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "team");
      const c = await uneComptabilite(db, d);
      await couvreDepuisLeDebutDuMois(db, d, c, "team");
      await ouvrirLePerimetrePme(db, d);
      const acompte = await changerDOffre(db, d, "premium");
      assert.ok(acompte);
      await changerDOffre(db, d, "team");
      assert.equal(
        (await etatsDesDemandes(db, d)).get(acompte.paiement_id),
        "a_payer",
        "la descente n'efface pas la montée de la PME",
      );
    });
  });

  it("la montée reste due après la descente, sans avoir ; payée, sa facture de montée naît, puis l'échéance suit l'offre descendue", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db, "team");
      const [solo, team, premium] = [
        await prix(db, "solo"),
        await prix(db, "team"),
        await prix(db, "premium"),
      ];
      const [base] = await facturesDAvance(db, d.licence);
      assert.equal(base!.nature, "base");
      assert.equal(base!.part_mensuelle_ht, team);

      const aPayer = await changerDOffre(db, d, "premium");
      assert.ok(aPayer, "la montée se règle en ligne");
      assert.equal((await facturesDAvance(db, d.licence)).length, 1, "R1 : rien avant le paiement");

      await changerDOffre(db, d, "solo"); // la descente : ni avoir ni facture
      assert.equal((await facturesDAvance(db, d.licence)).length, 1);
      assert.equal((await etatsDesDemandes(db, d)).get(aPayer.paiement_id), "a_payer");

      await regler(db, d, aPayer.paiement_id);
      const montee = (await facturesDAvance(db, d.licence)).find((f) => f.nature === "montee");
      assert.ok(montee, "payée, la montée a sa facture");
      assert.equal(montee.couvre_du, d.jour, "la période repart le jour de la demande");
      assert.ok(premium > team && team > solo);
    });
  });
});
