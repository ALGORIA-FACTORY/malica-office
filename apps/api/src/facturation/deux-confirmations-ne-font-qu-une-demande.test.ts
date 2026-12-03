/**
 * B-02 (recette du 3 décembre 2026) — un double clic sur « Confirmer : passer à Solo » ne fait
 * qu'une demande.
 *
 * Constaté : deux appels de `forfait_demander` à 0,3 ms d'écart ont ouvert DEUX demandes et DEUX
 * paiements ; le premier, aussitôt « remplacé », était celui que l'écran ouvrait. La base rendait
 * déjà la demande encore à payer à un second appel qui la VOYAIT ; deux appels simultanés ne se
 * voyaient pas.
 *
 * Attendu :
 *   - deux demandes identiques l'une après l'autre rendent le même paiement (une seule demande) ;
 *   - un second appel pour la même licence ATTEND que le premier ait fini : il ne peut donc plus
 *     ouvrir sa propre demande sans voir celle du premier.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test --test-concurrency=1 src/facturation/deux-confirmations-ne-font-qu-une-demande.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";

import {
  ADMIN,
  aBlanc,
  demander,
  enPersonne,
  jourDe,
  pool,
  regler,
  socle,
} from "./decor-d-avance.ts";
import { uneOrganisation } from "./decor-de-facture.ts";

describe("B-02 : deux confirmations ne font qu'une demande", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("deux demandes de suite rendent le même paiement, et une demande simultanée attend la première", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await enPersonne(db, s.operateur);
      await db.query(
        "select plateforme.abonnement_regler(1::smallint, true, 2::smallint, 14::smallint, 14::smallint, 14::smallint, 30::smallint, 'Essai gratuit')",
      );
      await db.query("reset role");

      const titulaire = randomUUID();
      await personnesDEssai(db, titulaire);
      await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
        titulaire,
        "Amira Trabelsi",
      ]);
      const tenant = await uneOrganisation(db, "pme", "Double clic");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [tenant, titulaire],
      );
      const { rows: nee } = await db.query<{ l: string }>(
        "select facturation.licence_naitre($1, $2, null, $3::date) as l",
        [tenant, titulaire, await jourDe(db)],
      );
      const licence = nee[0]!.l;
      const pme = { titulaire, tenant, licence };

      const premiere = await demander(db, pme, "solo");
      const seconde = await demander(db, pme, "solo");
      assert.ok(premiere.paiement, "la conversion de l'essai se paie");
      assert.equal(seconde.paiement?.paiement_id, premiere.paiement.paiement_id);
      const { rows: n } = await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.montees_demandees where licence_id = $1",
        [licence],
      );
      assert.equal(n[0]!.n, 1, "une seule demande");

      // Un second appel, sur une autre connexion, pendant que la première transaction court.
      const autre = new pg.Client({ connectionString: ADMIN });
      await autre.connect();
      try {
        await autre.query("set lock_timeout = '300ms'");
        await assert.rejects(
          autre.query(
            "select facturation.montee_demandee_ouvrir($1, $2, '{}'::jsonb, 'x', $3, null, 0)",
            [licence, tenant, titulaire],
          ),
          (e: { code?: string }) => e.code === "55P03",
          "le second appel attend la fin du premier",
        );
      } finally {
        await autre.end();
      }
    });
  });
});
