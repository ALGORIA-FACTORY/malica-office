/**
 * Une place ajoutée au-delà de ce qui est payé attend son paiement ; le dossier reste ouvert.
 *
 * La personne en plus est en pause, les autres non. Sa demande de paiement n'est pas une dette : elle ne
 * ferme rien, ne se rechiffre pas la nuit, et disparaît si la place est retirée. Payée, la place s'ouvre
 * et la période repart ce jour-là, valeur non utilisée déduite.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-place-en-plus-attend-son-paiement.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { ADMIN, auJourDeLaPlateforme, passer, payer, pool, unePlace } from "./decor-d-avance.ts";
import { due, enPlus, unePmeAJour } from "./decor-des-avantages.ts";
import { aBlanc, compter, dossierOuvert, enTour, jourDe } from "./decor-des-silences.ts";

const tout = async (db: pg.PoolClient) => {
  await db.query("reset role");
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
};

/** Les collaborateurs de la société. */
const equipe = async (db: pg.PoolClient, tenant: string) => {
  await db.query("reset role");
  const { rows } = await db.query<{ u: string }>(
    "select user_id as u from identity.memberships where tenant_id = $1 and role = 'collaborateur'",
    [tenant],
  );
  return rows.map((r) => r.u);
};

/** Une personne entre après toutes les autres : l'épreuve tient dans une transaction, l'heure s'avance. */
async function entrer(db: pg.PoolClient, tenant: string): Promise<string> {
  const qui = randomUUID();
  await personnesDEssai(db, qui);
  await db.query(
    `insert into identity.memberships (tenant_id, user_id, role, created_at)
     values ($1, $2, 'collaborateur', clock_timestamp())`,
    [tenant, qui],
  );
  await tout(db);
  return qui;
}

const pause = (db: pg.PoolClient, qui: string, tenant: string) =>
  enTour(db, qui, () => facturation.maPause(db, tenant));

const avis = (db: pg.PoolClient, qui: string, code: string, canal: string) =>
  compter(
    db,
    "select count(*) as n from notif.envois where destinataire = $1 and code = $2 and canal = $3",
    [qui, code, canal],
  );

/** Une société sur Team, ses places comprises occupées et sa période payée le `jour`. */
async function uneEquipeComplete(db: pg.PoolClient) {
  const { pme, jour } = await unePmeAJour(db, "team");
  const { rows } = await db.query<{ n: number }>(
    "select sieges_inclus::int as n from ref.offre_a('team', $1::date)",
    [jour],
  );
  for (let i = 0; i < rows[0]!.n; i++) await unePlace(db, pme.tenant);
  await tout(db);
  return { pme, jour, inclus: rows[0]!.n };
}

describe("une place en plus attend son paiement", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("la dernière personne entrée attend ; le titulaire et les places payées ne bougent pas", async () => {
    await aBlanc(async (db) => {
      const { pme, inclus } = await uneEquipeComplete(db);
      assert.equal(await enPlus(db, pme.licence), null, "les places comprises ne se paient pas");
      const avant = await equipe(db, pme.tenant);
      const nouvelle = await entrer(db, pme.tenant);

      assert.equal(await pause(db, nouvelle, pme.tenant), "place_a_payer");
      for (const qui of [pme.titulaire, ...avant])
        assert.equal(await pause(db, qui, pme.tenant), null);
      assert.equal(await dossierOuvert(db, pme.tenant), true);
      assert.equal(await due(db, pme.licence), null, "ce n'est pas une dette");

      // Le titulaire lit combien et pourquoi ; la personne lit qui doit régler, dans l'application seule.
      const demande = await enPlus(db, pme.licence);
      const { rows } = await db.query<{ corps: string }>(
        `select donnees ->> 'corps' as corps from notif.envois
          where destinataire = $1 and code = 'abonnement.place_en_attente' and canal = 'app'`,
        [pme.titulaire],
      );
      assert.equal(rows.length, 1);
      assert.ok(rows[0]!.corps.includes(`${inclus}`) && rows[0]!.corps.includes("reste ouvert"));
      assert.ok(rows[0]!.corps.includes(Number(demande!.ttc).toFixed(3)), rows[0]!.corps);
      assert.equal(await avis(db, pme.titulaire, "abonnement.place_en_attente", "email"), 1);
      assert.equal(await avis(db, nouvelle, "place.en_attente", "app"), 1);
      assert.equal(await avis(db, nouvelle, "place.en_attente", "email"), 0);
    });
  });

  it("le titulaire et la tour lisent la place qui attend ; une autre personne ne lit rien", async () => {
    await aBlanc(async (db) => {
      const { pme, inclus } = await uneEquipeComplete(db);
      const nouvelle = await entrer(db, pme.tenant);
      const [operateur, etranger] = [randomUUID(), randomUUID()];
      await db.query("reset role");
      await personnesDEssai(db, operateur, etranger);
      await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
      const lire = (qui: string) =>
        enTour(db, qui, async () => ({
          places: (
            await db.query(
              "select sieges_payes::int as p, sieges_en_attente::int as a from facturation.places_v where licence_id = $1",
              [pme.licence],
            )
          ).rows,
          attendent: (
            await db.query<{ u: string }>(
              "select user_id as u from facturation.places_en_attente_v where licence_id = $1",
              [pme.licence],
            )
          ).rows.map((r) => r.u),
          societes: (
            await db.query(
              "select 1 from facturation.societes_en_attente_v where licence_id = $1",
              [pme.licence],
            )
          ).rows.length,
          capacite: (
            await db.query("select places from facturation.ma_capacite_payee($1)", [pme.licence])
          ).rows,
        }));
      const attendu = {
        places: [{ p: inclus, a: 1 }],
        attendent: [nouvelle],
        societes: 0,
        capacite: [{ places: inclus }],
      };
      assert.deepEqual(await lire(pme.titulaire), attendu, "le titulaire");
      assert.deepEqual(await lire(operateur), attendu, "la tour");
      const rien = { places: [], attendent: [], societes: 0, capacite: [] };
      assert.deepEqual(await lire(nouvelle), rien, "la personne en plus");
      assert.deepEqual(await lire(etranger), rien, "une personne d'ailleurs");
    });
  });

  it("la nuit ne repose ni la demande ni l'avis ; un seul rappel avant le terme", async () => {
    await aBlanc(async (db) => {
      const { pme } = await uneEquipeComplete(db);
      await entrer(db, pme.tenant);
      const premiere = await enPlus(db, pme.licence);
      for (let n = 1; n <= 27; n++) {
        const jour = await jourDe(db, n);
        await auJourDeLaPlateforme(db, jour, async () => {
          await passer(db, jour);
          await db.query("reset role");
          await db.query("select notif.prevenir_les_abonnements()");
          assert.equal(await dossierOuvert(db, pme.tenant), true, `[${jour}] ouvert`);
        });
      }
      assert.equal(
        (await enPlus(db, pme.licence))!.paiement,
        premiere!.paiement,
        "la même demande",
      );
      assert.equal(await avis(db, pme.titulaire, "abonnement.place_en_attente", "app"), 1);
      assert.equal(await avis(db, pme.titulaire, "abonnement.place_rappel", "app"), 1);
    });
  });

  it("retirer la place retire sa demande, et le renouvellement ne compte que les places ouvertes", async () => {
    await aBlanc(async (db) => {
      const { pme } = await uneEquipeComplete(db);
      const { rows: attendu } = await db.query<{ ht: string }>(
        "select prix_mensuel_ht::text as ht from ref.offre_a('team', $1::date)",
        [await jourDe(db)],
      );
      const partante = await entrer(db, pme.tenant);
      assert.ok(await enPlus(db, pme.licence));
      const terme = (
        await db.query<{ f: string }>(
          "select max(au_exclu)::text as f from facturation.periodes_payees where licence_id = $1",
          [pme.licence],
        )
      ).rows[0]!.f;
      await db.query("savepoint renouvellement");
      await auJourDeLaPlateforme(db, terme, async () => {
        await passer(db, terme);
        await db.query("reset role");
        const { rows } = await db.query<{ ht: string }>(
          `select m.devis ->> 'ht' as ht from facturation.demande_due_ouverte($1) d
             join facturation.montees_demandees m on m.id = d.demande_id`,
          [pme.licence],
        );
        assert.equal(Number(rows[0]!.ht), Number(attendu[0]!.ht), "sans la place en attente");
      });
      await db.query("rollback to savepoint renouvellement");

      await db.query("delete from identity.memberships where tenant_id = $1 and user_id = $2", [
        pme.tenant,
        partante,
      ]);
      await tout(db);
      assert.equal(await enPlus(db, pme.licence), null, "la demande est partie avec la place");
    });
  });

  it("payée le troisième jour : la place s'ouvre, la période repart, la valeur non utilisée se déduit", async () => {
    await aBlanc(async (db) => {
      const { pme, jour } = await uneEquipeComplete(db);
      const ajout = await jourDe(db, 3);
      await auJourDeLaPlateforme(db, ajout, async () => {
        const nouvelle = await entrer(db, pme.tenant);
        const demande = await enPlus(db, pme.licence);
        // (34 + 8) − 34 × jours restants / jours du cycle, lus dans la base et dans le calendrier.
        const { rows } = await db.query<{ ht: string; ttc: string }>(
          `with g as (select o.prix_mensuel_ht::numeric as prix, o.prix_siege_sup::numeric as siege
                        from ref.offre_a('team', $1::date) o),
                c as (select ($2::date + interval '1 month')::date - $2::date as n),
                h as (select prix + siege - round(prix * (n - 3) / n, 3) as ht from g, c)
           select h.ht::text, (h.ht + round(h.ht * f.taux, 3) + f.timbre)::text as ttc
             from h, facturation.fiscalite_en_vigueur($1::date) f`,
          [ajout, jour],
        );
        assert.equal(Number(demande!.ht), Number(rows[0]!.ht));
        assert.equal(Number(demande!.ttc), Number(rows[0]!.ttc));
        await payer(db, pme, demande!.paiement);
        assert.equal(await pause(db, nouvelle, pme.tenant), null, "la place est ouverte");
        assert.equal(await enPlus(db, pme.licence), null, "plus rien à payer");
      });
    });
  });
});
