/**
 * Deux montées d'une même transaction se départagent (recette du 13 novembre
 * 2026 : `la-montee-pendant-l-annee`, test 3, rouge sur une base vécue, vert sur
 * une base neuve).
 *
 * `facturation.annuel_de` retenait la montée en vigueur par `order by le desc, created_at desc limit 1` ;
 * `created_at` valait `now()`, figé pendant toute la transaction : deux montées du même jour, passées
 * dans la même transaction, portaient le même instant.
 *
 * Règle simple du 28 novembre 2026 (R2, D4) : une montée pendant l'année est une période neuve de douze
 * mois qui REMPLACE la précédente, avec son engagement. L'épreuve garde son sens : deux montées le même
 * jour, dans la même transaction, se départagent — un instant par période, la dernière remplace la
 * première (qui n'a plus un seul jour effectif), et c'est elle qui est en vigueur.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/deux-montees-se-departagent.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  decor,
  monterLe,
  ouvrirLePerimetrePme,
  passerEtPayer,
  souscrireLAnnee,
} from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("deux montées d'une même transaction", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("portent deux instants distincts, et la dernière est celle qui est en vigueur", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin isolation level repeatable read");
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      await passerEtPayer(db, d.jour);
      // L'année : une montée (D5) qui se paie et repart aujourd'hui.
      await souscrireLAnnee(db, d);
      await monterLe(db, d, "team", d.jour);
      await monterLe(db, d, "premium", d.jour);

      const { rows } = await db.query<{
        offre_code: string;
        instant: string;
        remplace: string | null;
      }>(
        `select p.offre_code, p.cree_le::text as instant, p.remplace_id::text as remplace
           from facturation.periodes_payees p
          where p.licence_id = $1 and p.annuelle
          order by p.cree_le, p.offre_code desc`,
        [d.licence],
      );
      assert.equal(rows.length, 3, "l'année, puis deux montées");
      assert.equal(
        new Set(rows.map((r) => r.instant)).size,
        3,
        "un instant par période, même dans une transaction",
      );
      assert.deepEqual(
        rows.map((r) => r.offre_code),
        ["solo", "team", "premium"],
        "dans l'ordre où elles ont été passées",
      );

      const { rows: en } = await db.query<{ o: string }>(
        "select (facturation.annuel_de($1, current_date)).offre_code as o",
        [d.licence],
      );
      assert.equal(en[0]!.o, "premium", "la dernière montée du jour est celle qui compte");
      const { rows: eff } = await db.query<{ o: string }>(
        "select (facturation.periode_effective($1, current_date)).offre_code as o",
        [d.licence],
      );
      assert.equal(eff[0]!.o, "premium");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
