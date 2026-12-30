/**
 * Le timbre à déclarer se lit par mois : celui des factures, celui des avoirs à la charge de
 * l'émetteur, et celui des avoirs émis avant cette règle, que la tour nomme.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/le-timbre-a-declarer-se-lit-par-mois.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type { TimbreDUnMois } from "@malica/socle/ports/repositories";
import type pg from "pg";

import { tour } from "../depots/tour.ts";

import { ADMIN, enPersonne, pool } from "./decor-d-avance.ts";
import { enTour, unAvoir, uneFactureEmise } from "./decor-d-un-avoir.ts";
import { aBlanc } from "./decor-des-silences.ts";

const mm = (v: string) => Math.round(Number(v) * 1000);

/** Le tarif du timbre du jour, tel que la base le lit : jamais recopié ici. */
async function leTarif(db: pg.PoolClient): Promise<number> {
  await db.query("reset role");
  const { rows } = await db.query<{ timbre: string }>(
    "select timbre::text from facturation.fiscalite_en_vigueur(plateforme.jour_de_la_plateforme())",
  );
  return mm(rows[0]!.timbre);
}

/** Un réglage des avoirs de plus, daté d'aujourd'hui (annulé avec la transaction). */
async function regler(db: pg.PoolClient, timbre: string) {
  await db.query("reset role");
  await db.query(
    `insert into plateforme.reglages_avoirs
       (serie, chiffres, intitule, mention, timbre, imputation_tva, raison_min, seconde_personne_des,
        valide_des, motif, decide_le)
     select serie, chiffres, intitule, mention, $1, imputation_tva, raison_min, seconde_personne_des,
            plateforme.jour_de_la_plateforme(), 'réglage d''essai', clock_timestamp()
       from plateforme.reglages_avoirs order by valide_des desc, rang desc limit 1`,
    [timbre],
  );
}

const VIDE = {
  factures: 0,
  timbre_des_factures: "0",
  avoirs: 0,
  timbre_des_avoirs: "0",
  a_regulariser: [] as string[],
  timbre_a_regulariser: "0",
  total: "0",
};

/** Ce que la tour lit du mois en cours. */
async function leMois(db: pg.PoolClient, operateur: string): Promise<Omit<TimbreDUnMois, "mois">> {
  await db.query("reset role");
  const { rows } = await db.query<{ mois: string }>(
    "select date_trunc('month', plateforme.jour_de_la_plateforme())::date::text as mois",
  );
  const lus = await enTour(db, operateur, () => tour.timbreADeclarer(db));
  return lus.find((m) => m.mois === rows[0]!.mois) ?? { ...VIDE, devise: "" };
}

describe("le timbre à déclarer se lit par mois", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("chaque avoir ajoute son timbre au mois de son émission ; la facture annulée garde le sien", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const tarif = await leTarif(db);
      const avant = await leMois(db, s.operateur);
      const a = await unAvoir(db, s.operateur, facture.id, "Remise accordée après coup", 5);
      await unAvoir(db, s.operateur, facture.id, "Facture établie par erreur");
      const apres = await leMois(db, s.operateur);

      assert.ok(a.numero);
      assert.equal(apres.avoirs - avant.avoirs, 2);
      assert.equal(mm(apres.timbre_des_avoirs) - mm(avant.timbre_des_avoirs), 2 * tarif);
      assert.equal(apres.timbre_des_factures, avant.timbre_des_factures);
      assert.equal(mm(apres.total) - mm(avant.total), 2 * tarif);
      assert.deepEqual(apres.a_regulariser, avant.a_regulariser);
    });
  });

  it("un avoir émis sans timbre avant la règle se nomme et se régularise", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const tarif = await leTarif(db);
      const avant = await leMois(db, s.operateur);
      await regler(db, "aucun");
      const a = await unAvoir(db, s.operateur, facture.id, "Facture établie par erreur");
      assert.deepEqual(await leMois(db, s.operateur), avant, "sans règle, rien ne s'invente");
      await regler(db, "a_charge_emetteur");
      const apres = await leMois(db, s.operateur);

      assert.ok(apres.a_regulariser.includes(a.numero));
      assert.equal(apres.avoirs, avant.avoirs);
      assert.equal(mm(apres.timbre_a_regulariser), apres.a_regulariser.length * tarif);
      // Au pas de la devise : le référentiel range six décimales, l'écran n'en montre pas.
      for (const somme of [apres.timbre_a_regulariser, apres.total]) {
        assert.match(somme, /^\d+\.\d{3}$/);
      }
      assert.equal(mm(apres.total) - mm(avant.total), tarif);
    });
  });

  it("un client ne le lit pas", async () => {
    await aBlanc(async (db) => {
      const { pme } = await uneFactureEmise(db);
      await enPersonne(db, pme.titulaire);
      await assert.rejects(tour.timbreADeclarer(db), /reserve\.plateforme/);
    });
  });
});
