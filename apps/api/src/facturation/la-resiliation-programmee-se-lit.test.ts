/**
 * B-04 (recette du 3 décembre 2026) — la résiliation se fait depuis Réglages › Abonnement ; l'écran
 * doit savoir si une résiliation est déjà programmée pour dire sa date et offrir de l'annuler.
 *
 * `public.ma_resiliation(p_tenant)` : la date d'effet de la résiliation programmée de la licence de
 * la société, pour le propriétaire principal seul (comme `abonnement_resilier`) ; `null` sinon.
 * B-17 (re-test du 4 décembre 2026) : une licence déjà résiliée rend la date de sa résiliation
 * appliquée (`appliquee: true`).
 * Aucune règle neuve : la résiliation et son annulation restent `abonnement_resilier` et
 * `abonnement_resiliation_annuler`.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-resiliation-programmee-se-lit.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";

import { decor, enPersonne } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("B-04 : la résiliation programmée se lit", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le titulaire lit sa date, un autre membre ne lit rien, l'annulation l'efface", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const d = await decor(db, "team");
      const collegue = randomUUID();
      await personnesDEssai(db, collegue);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [d.tenant, collegue],
      );
      const lire = (qui: string) =>
        enPersonne(db, qui, async () => {
          const { rows } = await db.query<{ r: { effet_le: string } | null }>(
            "select public.ma_resiliation($1) as r",
            [d.tenant],
          );
          return rows[0]!.r;
        });

      assert.equal(await lire(d.titulaire), null, "rien de programmé");

      // Une résiliation programmée à la fin d'une période payée (le décor n'en a pas : on la pose).
      await db.query(
        `insert into facturation.resiliations (licence_id, effet_le, demandee_par)
         values ($1, $2::date, $3)`,
        [d.licence, d.moisDApres, d.titulaire],
      );
      assert.deepEqual(await lire(d.titulaire), { effet_le: d.moisDApres, appliquee: false });
      assert.equal(await lire(collegue), null, "le propriétaire principal seul");

      await enPersonne(db, d.titulaire, () =>
        db.query("select public.abonnement_resiliation_annuler($1)", [d.tenant]),
      );
      assert.equal(await lire(d.titulaire), null, "annulée, elle ne se lit plus");

      // B-17 : une résiliation effective (rien de payé qui court : le jour même) se lit aussi,
      // avec sa date, pour que l'écran dise l'état réel de la licence.
      const { rows: r } = await enPersonne(db, d.titulaire, () =>
        db.query<{ r: { immediate: boolean; effet_le: string } }>(
          "select public.abonnement_resilier($1) as r",
          [d.tenant],
        ),
      );
      assert.equal(r[0]!.r.immediate, true, "sans période payée, la résiliation vaut le jour même");
      assert.deepEqual(await lire(d.titulaire), { effet_le: r[0]!.r.effet_le, appliquee: true });
      assert.equal(await lire(collegue), null, "toujours le propriétaire principal seul");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
