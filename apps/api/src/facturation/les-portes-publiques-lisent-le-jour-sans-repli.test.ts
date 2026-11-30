/**
 * Les portes publiques lisent le jour de la plateforme sans repli sur la date de session (S1, T14).
 *
 * `plateforme.jour_de_la_plateforme()` retombait sur `current_date` (le jour de la session) quand aucun
 * émetteur n'est en vigueur, et quatre portes publiques la lisaient avant de refuser. Ici, sans émetteur :
 *   - `forfait_demander` refuse `refus.forfait.paiement_indisponible` d'emblée ;
 *   - `annuel_souscrire` refuse `refus.annuel.ferme` (motif `paiement_indisponible`), `mon_annuel` dit
 *     l'état fermé `paiement_indisponible` ;
 *   - `forfait_changer` (jour par défaut) lève `refus.referentiel.manquant` et n'écrit rien : il ne date
 *     jamais un changement du jour de la session ;
 * et avec un émetteur, le jour lu est celui de la plateforme.
 * Un garde de catalogue empêche le retour du repli : une seule fonction lit encore le lecteur tolérant, le
 * déclencheur qui date un changement de statut (il ne doit pas dépendre de l'émetteur).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/les-portes-publiques-lisent-le-jour-sans-repli.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, aBlanc, pool } from "./decor-d-avance.ts";
import { decor, enPersonne, ouvrirLePerimetrePme } from "./decor-de-facture.ts";

/** L'émetteur disparaît (la désignation est retirée) : aucun jour de plateforme n'existe plus. */
async function sansEmetteur(db: pg.PoolClient) {
  await db.query("set local session_replication_role = replica");
  await db.query("delete from facturation.emetteurs");
  await db.query("set local session_replication_role = origin");
}

describe("les portes publiques lisent le jour sans repli", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("sans émetteur, chaque porte se refuse par sa clé nommée, et ne date rien du jour de la session", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      await sansEmetteur(db);
      const historique = async () =>
        Number(
          (
            await db.query<{ n: string }>(
              "select count(*)::text as n from facturation.forfait_historique where licence_id = $1",
              [d.licence],
            )
          ).rows[0]!.n,
        );
      const avant = await historique();

      await assert.rejects(
        () =>
          enPersonne(db, d.titulaire, () =>
            db.query("select public.forfait_demander('team', $1)", [d.tenant]),
          ),
        /refus\.forfait\.paiement_indisponible/,
      );
      const { rows } = await db.query<{ r: { annuel_ouvert: boolean } }>(
        "select public.abonnement_reglage() as r",
      );
      if (rows[0]!.r.annuel_ouvert) {
        const etat = await enPersonne(db, d.titulaire, async () => {
          const { rows: e } = await db.query<{ r: { ferme: string | null; en_cours: unknown } }>(
            "select public.mon_annuel($1) as r",
            [d.tenant],
          );
          return e[0]!.r;
        });
        assert.equal(etat.ferme, "paiement_indisponible", "l'état fermé se dit, nommé");
        assert.equal(etat.en_cours, null);
        await assert.rejects(
          () =>
            enPersonne(db, d.titulaire, () =>
              db.query("select public.annuel_souscrire($1)", [d.tenant]),
            ),
          /refus\.annuel\.ferme.*paiement_indisponible|paiement_indisponible.*refus\.annuel\.ferme/s,
        );
      }
      // `forfait_changer` n'est pas une porte de l'application : le propriétaire de la base l'appelle, pour
      // le titulaire.
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [d.titulaire]);
      await db.query("savepoint essai");
      await assert.rejects(
        () => db.query("select public.forfait_changer('team', $1, null)", [d.tenant]),
        /refus\.referentiel\.manquant/,
        "un changement d'offre sans jour de plateforme ne se date pas du jour de la session",
      );
      await db.query("rollback to savepoint essai");
      assert.equal(await historique(), avant, "aucun changement n'a été écrit");
    });
  });

  it("avec un émetteur, le jour lu est celui de la plateforme ; sans émetteur, `null`, jamais le jour de la session", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const lire = async () =>
        (
          await db.query<{ strict: string | null; ou_null: string | null; emetteur: boolean }>(
            `select facturation.jour_de_la_plateforme()::text as strict,
                    facturation.jour_de_la_plateforme_ou_null()::text as ou_null,
                    facturation.emetteur_en_vigueur() as emetteur`,
          )
        ).rows[0]!;
      const { rows } = await db.query<{ jour: string }>(
        "select (now() at time zone plateforme.fuseau_de_la_plateforme())::date::text as jour",
      );
      const avec = await lire();
      assert.equal(avec.emetteur, true);
      assert.equal(avec.strict, rows[0]!.jour);
      assert.equal(avec.ou_null, rows[0]!.jour);

      await sansEmetteur(db);
      assert.equal(
        (await db.query("select facturation.emetteur_en_vigueur() as e")).rows[0]!.e,
        false,
      );
      assert.equal(
        (await db.query("select facturation.jour_de_la_plateforme_ou_null() as j")).rows[0]!.j,
        null,
      );
      await db.query("savepoint essai");
      await assert.rejects(
        () => db.query("select facturation.jour_de_la_plateforme()"),
        /refus\.referentiel\.manquant/,
      );
    });
  });

  it("une seule fonction lit encore le lecteur tolérant : le déclencheur de statut de licence", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ fonction: string }>(
        `select p.oid::regprocedure::text as fonction
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema', 'extensions')
            and p.prosrc ~ 'plateforme\\.jour_de_la_plateforme'
          order by 1`,
      );
      assert.deepEqual(
        rows.map((r) => r.fonction),
        ["facturation.le_statut_inscrit_le_service()"],
      );
    });
  });
});
