/**
 * Un jour ne se paie pas deux fois (recette du 11 novembre 2026, point 1.1,
 * migration 20261218090000).
 *
 * La règle : ce que la PME a engagé d'avance reste à elle jusqu'à son
 * échéance ; la comptabilité qui reprend, ou qui monte par-dessus, n'est
 * facturée de cette tranche qu'à partir de cette échéance.
 *
 * Les gestes passent par les vraies portes, sous l'identité de qui les fait
 * (le dirigeant titulaire, l'expert), aujourd'hui ; la facture du mois se lit
 * ensuite jour par jour, pour la comptabilité et pour la PME. Les prix
 * viennent de la grille.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-jour-ne-se-paie-pas-deux-fois.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  changerDOffre,
  couvreDepuisLeDebutDuMois,
  decor,
  enPersonne,
  factureDeLaComptabilite,
  factureDeLaPme,
  facturesDAvance,
  jourParJour,
  millimes,
  ouvrirLePerimetrePme,
  paliers,
  passerEtPayer,
  prix,
  regler,
  uneComptabilite,
} from "./decor-de-facture.ts";
import { ouvrirLOffre } from "./ouvrir-une-offre.ts";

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

/** La frontière de la période courante : le jour où la part de la comptabilité change (R6, D4). */
async function frontiereDe(db: pg.PoolClient, licence: string, jour: string): Promise<string> {
  const { rows } = await db.query<{ f: string }>(
    "select facturation.frontiere_apres($1, $2::date)::text as f",
    [licence, jour],
  );
  return rows[0]!.f;
}

/** Le robot de la frontière pose l'effet de ce que la comptabilité a accepté ou demandé. */
async function robotALaFrontiere(db: pg.PoolClient, frontiere: string): Promise<void> {
  await db.query("select facturation.acces_prendre_effet($1::date)", [frontiere]);
}

describe("un jour ne se paie pas deux fois", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("la comptabilité couvre Solo, le dirigeant paie sa montée en Premium, la comptabilité monte en Team le même jour : elle reste à Solo jusqu'à la frontière de la période payée", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const c = await uneComptabilite(db, d);
      const acces = await couvreDepuisLeDebutDuMois(db, d, c, "solo");
      const [solo, team, premium] = [
        await prix(db, "solo"),
        await prix(db, "team"),
        await prix(db, "premium"),
      ];

      // 2. Le dirigeant monte en Premium et règle l'écart : une période neuve, un cycle plein de
      // l'écart (la PME n'a rien payé d'avance : la comptabilité paie la base).
      const acompte = await changerDOffre(db, d, "premium");
      assert.ok(acompte, "la montée prépare son acompte");
      const ecartDuMois = millimes(premium - solo);
      assert.equal(Number(acompte.montant_ht), ecartDuMois, "un cycle de l'écart");
      await regler(db, d, acompte.paiement_id);
      const frontiere = await frontiereDe(db, d.licence, d.jour);

      // 3. Le même jour, la comptabilité monte en Team : sa part ne change qu'à la frontière.
      const effet = await enPersonne(db, c.expert, async () => {
        const { rows } = await db.query<{ r: { effet: string } }>(
          "select public.acces_changer_offre($1, 'team') as r",
          [acces],
        );
        return rows[0]!.r.effet;
      });
      assert.equal(effet, "frontiere");
      await db.query("reset role");
      await robotALaFrontiere(db, frontiere);

      // Jour par jour : un seul prix chaque jour, ni plus ni moins.
      const jours = await jourParJour(db, d.licence, d.mois, d.moisDApres);
      for (const j of jours) {
        assert.equal(
          millimes(j.comptabilite + j.pme),
          j.jour < d.jour ? solo : premium,
          `${j.jour} : le prix de l'offre, ni plus ni moins`,
        );
      }
      const attendus: Array<[string, string, number, number]> = [
        [d.mois, "solo", solo, 0],
        [d.jour, "premium", solo, millimes(premium - solo)],
        [frontiere, "premium", team, millimes(premium - team)],
      ];
      assert.deepEqual(
        paliers(jours),
        d.jour === d.mois ? attendus.slice(1) : attendus,
        "la comptabilité reste à Solo tant que court la période que le dirigeant a payée",
      );
      assert.equal(
        await factureDeLaComptabilite(db, c.cabinet, d.licence, d.mois),
        solo,
        "la comptabilité : Solo tout le mois, pas un jour de Team",
      );
    });
  });

  it("la PME a payé sa montée, puis accepte la prise en charge : la comptabilité ne reprend qu'à la frontière, après ce que la PME a payé d'avance", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const [solo, team, premium] = [
        await prix(db, "solo"),
        await prix(db, "team"),
        await prix(db, "premium"),
      ];
      const acompte = await changerDOffre(db, d, "premium");
      assert.ok(acompte);
      // R1/R2 : la PME n'a encore rien payé, sa première période est celle de l'offre demandée, entière.
      assert.equal(Number(acompte.montant_ht), millimes(premium));
      await regler(db, d, acompte.paiement_id);
      const frontiere = await frontiereDe(db, d.licence, d.jour);

      const c = await uneComptabilite(db, d);
      const propose = await enPersonne(db, c.expert, async () => {
        const { rows } = await db.query<{ id: string }>(
          "select public.acces_proposer($1, $2, 'team') as id",
          [c.cabinet, d.tenant],
        );
        return rows[0]!.id;
      });
      const reponse = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ r: { statut: string; effet: string } }>(
          "select public.acces_repondre($1, true) as r",
          [propose],
        );
        return rows[0]!.r;
      });
      // R6, D4 : acceptée, la prise en charge attend la frontière ; rien n'est dû à la comptabilité avant.
      assert.equal(reponse.statut, "accepte");
      await db.query("reset role");
      assert.equal(await factureDeLaComptabilite(db, c.cabinet, d.licence, d.mois), 0);
      await robotALaFrontiere(db, frontiere);

      const jours = await jourParJour(db, d.licence, d.mois, d.moisDApres);
      const attendus: Array<[string, string, number, number]> = [
        [d.mois, "solo", 0, solo],
        // La PME a engagé le cycle entier : la comptabilité ne paie qu'à partir de la frontière.
        [d.jour, "premium", 0, premium],
        [frontiere, "premium", team, millimes(premium - team)],
      ];
      assert.deepEqual(paliers(jours), d.jour === d.mois ? attendus.slice(1) : attendus);
    });
  });

  it("périmètre « PME » ouvert : la comptabilité qui monte par-dessus un complément déjà facturé attend la fin de sa période", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const c = await uneComptabilite(db, d);
      const acces = await couvreDepuisLeDebutDuMois(db, d, c, "solo");
      const [solo, team, premium] = [
        await prix(db, "solo"),
        await prix(db, "team"),
        await prix(db, "premium"),
      ];
      await ouvrirLePerimetrePme(db, d);

      await ouvrirLOffre(db, d.titulaire, d.tenant, "premium");
      await passerEtPayer(db, d.jour);
      const [complement, ...autres] = await facturesDAvance(db, d.licence);
      assert.equal(autres.length, 0);
      assert.equal(complement!.nature, "base"); // R2 : la facture d'une période ; « complément » n'existe plus
      assert.equal(complement!.couvre_du, d.jour);
      assert.equal(complement!.part_mensuelle_ht, millimes(premium - solo));
      const echeance = complement!.couvre_au;

      const r = await enPersonne(db, c.expert, async () => {
        const { rows } = await db.query<{ r: { effet: string } }>(
          "select public.acces_changer_offre($1, 'team') as r",
          [acces],
        );
        return rows[0]!.r;
      });
      // R6, D4 : la part de la comptabilité ne change qu'à la frontière de la période payée.
      assert.equal(r.effet, "frontiere");
      assert.deepEqual(paliers(await jourParJour(db, d.licence, d.jour, echeance)), [
        [d.jour, "premium", solo, millimes(premium - solo)],
      ]);
      assert.equal(
        await factureDeLaComptabilite(db, c.cabinet, d.licence, d.mois),
        solo,
        "ce mois-ci : Solo, comme avant",
      );
      // Rien de plus n'est facturé à la PME d'ici là : son complément couvre ces
      // jours. À l'échéance, elle ne paie plus que ce qui dépasse Team.
      await passerEtPayer(db, echeance);
      assert.deepEqual(paliers(await jourParJour(db, d.licence, d.jour, d.moisDApres)), [
        [d.jour, "premium", solo, millimes(premium - solo)],
        [echeance, "premium", team, millimes(premium - team)],
      ]);
      const [, suivante, ...plus] = await facturesDAvance(db, d.licence);
      assert.equal(plus.length, 0);
      assert.equal(suivante!.couvre_du, echeance);
      assert.equal(suivante!.part_mensuelle_ht, millimes(premium - team));
    });
  });
});
