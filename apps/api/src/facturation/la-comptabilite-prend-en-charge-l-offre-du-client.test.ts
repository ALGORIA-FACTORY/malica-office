/**
 * La comptabilité prend en charge l'offre que le client a prise à sa charge
 * (recette du 13 novembre 2026, B7), et l'arrêt dit l'offre du client (B6).
 *
 * Couvert en Team, monté en Premium à sa charge : « Prendre en charge
 * Premium » est accepté par la porte, et CHAQUE JOUR le prix de l'offre se
 * partage entre la comptabilité et la société, ni plus ni moins. Quand la
 * comptabilité arrête, la société paie l'offre entière dès le jour de
 * l'arrêt — mesuré jour par jour, aucun jour sans payeur, aucun payé deux fois
 * — et l'alerte nomme Premium, l'offre que la société garde.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-comptabilite-prend-en-charge-l-offre-du-client.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { facturation } from "../depots/facturation.ts";

import { auJourDeLaPlateforme, passer } from "./decor-d-avance.ts";
import {
  changerDOffre,
  couvreDepuisLeDebutDuMois,
  decor,
  enPersonne,
  jourParJour,
  millimes,
  ouvrirLePerimetrePme,
  paliers,
  passerEtPayer,
  prix,
  regler,
  uneComptabilite,
} from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function lendemain(db: pg.PoolClient, jour: string): Promise<string> {
  const { rows } = await db.query<{ j: string }>("select ($1::date + 1)::text as j", [jour]);
  return rows[0]!.j;
}

describe("la comptabilité prend en charge l'offre du client", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("B7 : couvert en Team, monté en Premium : la comptabilité prend Premium en charge, et chaque jour se paie une fois", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "team");
      const c = await uneComptabilite(db, d);
      const acces = await couvreDepuisLeDebutDuMois(db, d, c, "team");
      const [team, premium] = [await prix(db, "team"), await prix(db, "premium")];
      const acompte = await changerDOffre(db, d, "premium");
      assert.ok(acompte, "le client règle l'écart du mois");
      // R1/R2 : la montée s'ouvre au paiement, pas à la demande.
      await regler(db, d, acompte.paiement_id);

      const effet = await enPersonne(db, c.expert, async () => {
        const { rows } = await db.query<{ r: { effet: string } }>(
          "select public.acces_changer_offre($1, 'premium') as r",
          [acces],
        );
        return rows[0]!.r.effet;
      });
      // D4 : la comptabilité qui change de part n'est prise en compte qu'à la frontière de la période.
      assert.equal(effet, "frontiere");
      const { rows: fr } = await db.query<{ f: string }>(
        "select facturation.frontiere_apres($1, $2::date)::text as f",
        [d.licence, d.jour],
      );
      const frontiere = fr[0]!.f;
      // Le robot de la frontière pose l'effet de la prise en charge.
      await db.query("reset role");
      await db.query("select facturation.acces_prendre_effet($1::date)", [frontiere]);

      const jours = await jourParJour(db, d.licence, d.mois, d.moisDApres);
      for (const j of jours) {
        assert.equal(
          millimes(j.comptabilite + j.pme),
          j.jour < d.jour ? team : premium,
          `${j.jour} : le prix de l'offre due, ni plus ni moins`,
        );
        // Jusqu'à la frontière la comptabilité paie Team ; la société complète Premium qu'elle a réglé.
        if (j.jour < frontiere) {
          assert.equal(
            millimes(j.comptabilite),
            team,
            `${j.jour} : la comptabilité paie encore Team`,
          );
        }
      }
      // À la frontière, la comptabilité paie Premium en entier et la société plus rien.
      const apres = jours.filter((j) => j.jour >= frontiere);
      assert.ok(apres.length > 0);
      for (const j of apres) {
        assert.equal(j.offre, "premium", `${j.jour} : Premium`);
        assert.equal(millimes(j.comptabilite), premium, `${j.jour} : la comptabilité paie Premium`);
        assert.equal(j.pme, 0, `${j.jour} : la société ne paie plus rien`);
      }
      assert.ok(paliers(jours).length >= 2);
    });
  });

  it("B6 : la comptabilité arrête alors que le client est monté : la société paie l'offre entière dès l'arrêt, et l'alerte dit Premium", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "team");
      const c = await uneComptabilite(db, d);
      const acces = await couvreDepuisLeDebutDuMois(db, d, c, "team");
      const [team, premium] = [await prix(db, "team"), await prix(db, "premium")];
      // R1/R2 (règle simple du 28 novembre 2026) : la montée s'ouvre au paiement, pas à la demande.
      const acompte = await changerDOffre(db, d, "premium");
      await regler(db, d, acompte!.paiement_id);

      const r = await enPersonne(db, c.expert, async () => {
        const { rows } = await db.query<{ r: { effet: string } }>(
          "select public.acces_arreter($1) as r",
          [acces],
        );
        return rows[0]!.r;
      });
      // D4 : l'arrêt prend effet à la frontière de la période, la comptabilité paie jusque-là.
      assert.equal(r.effet, "frontiere");
      const { rows: fr } = await db.query<{ f: string }>(
        "select facturation.frontiere_apres($1, $2::date)::text as f",
        [d.licence, d.jour],
      );
      const frontiere = fr[0]!.f;
      // Le robot de la frontière pose la fin de la prise en charge.
      await db.query("reset role");
      await db.query("select facturation.acces_prendre_effet($1::date)", [frontiere]);

      // Jour par jour, ce mois-ci et le suivant : un payeur chaque jour, pour le prix dû.
      const jours = await jourParJour(db, d.licence, d.mois, d.moisDApres);
      for (const j of jours) {
        const du = j.jour < d.jour ? team : premium;
        assert.equal(millimes(j.comptabilite + j.pme), du, `${j.jour} : le prix de l'offre due`);
        if (j.jour >= frontiere) {
          assert.equal(j.comptabilite, 0, `${j.jour} : la comptabilité ne paie plus`);
          assert.equal(millimes(j.pme), premium, `${j.jour} : la société paie Premium en entier`);
        } else {
          assert.equal(millimes(j.comptabilite), team, `${j.jour} : couvert par la comptabilité`);
        }
      }

      const n = await db.query<{ payload: { offre: string; offre_couverte: string } }>(
        "select donnees as payload from notif.envois where tenant_id = $1 and code = 'acces.arrete' and canal = 'app' and destinataire = $2",
        [d.tenant, d.titulaire],
      );
      assert.equal(n.rows.length, 1);
      assert.equal(n.rows[0]!.payload.offre, "premium", "l'alerte dit l'offre que le client garde");
      assert.equal(
        n.rows[0]!.payload.offre_couverte,
        "team",
        "l'offre couverte reste dite, à part",
      );
    });
  });

  it("B6 : sans montée du client, l'alerte dit l'offre couverte, qui est aussi la sienne", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "team");
      const c = await uneComptabilite(db, d);
      const acces = await couvreDepuisLeDebutDuMois(db, d, c, "team");
      await enPersonne(db, c.expert, () => db.query("select public.acces_arreter($1)", [acces]));
      const n = await db.query<{ payload: { offre: string } }>(
        "select donnees as payload from notif.envois where tenant_id = $1 and code = 'acces.arrete' and canal = 'app' and destinataire = $2",
        [d.tenant, d.titulaire],
      );
      assert.equal(n.rows[0]!.payload.offre, "team");
    });
  });

  for (const depart of ["sans période en cours", "en cours de période payée"] as const) {
    it(`l'offre prise en charge est celle que le client reçoit, ${depart}`, async () => {
      await aBlanc(async (db) => {
        const paye = depart === "en cours de période payée";
        const d = await decor(db, "basic");
        const c = await uneComptabilite(db, d);
        await ouvrirLePerimetrePme(db, d);
        if (paye) await passerEtPayer(db, d.jour);

        const { id } = await enPersonne(db, c.expert, () =>
          facturation.proposerAbonnement(db, c.cabinet, d.tenant, "team"),
        );
        await enPersonne(db, d.titulaire, () => facturation.repondreAbonnement(db, id, true));
        const { rows: fr } = await db.query<{ f: string }>(
          "select case when $3 then facturation.frontiere_apres($1, $2::date) else $2::date end::text as f",
          [d.licence, d.jour, paye],
        );
        const effet = fr[0]!.f;
        await auJourDeLaPlateforme(db, effet, async () => {
          await passer(db, effet);
          const [pris] = await enPersonne(db, d.titulaire, () =>
            facturation.abonnementsPourMoi(db, d.tenant),
          );
          assert.equal(pris!.statut, "actif", "la prise en charge a pris effet");
          assert.equal(pris!.offre_code, "team", "et elle dit Team");
          const forfait = await enPersonne(db, d.titulaire, () =>
            facturation.monForfait(db, d.tenant),
          );
          assert.equal(forfait.offre, "team", "le client a l'offre que sa comptabilité paie");
          const [jour] = await jourParJour(db, d.licence, effet, await lendemain(db, effet));
          assert.equal(jour!.comptabilite, await prix(db, "team"), "au prix de Team");
        });
      });
    });
  }
});
