/**
 * Des lectures lancées ensemble sur une même transaction partent l'une après
 * l'autre, dans l'ordre, sans avertissement du pilote ; un échec ne retient pas
 * la connexion.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { fermerLePool, horsRlsAuthentificationSeule } from "./db.ts";

const BASE = process.env["DATABASE_URL"];

describe("les requêtes d'une connexion", { skip: !BASE }, () => {
  after(() => fermerLePool());

  it("lancées ensemble : l'ordre est tenu et le pilote n'avertit de rien", async () => {
    const avertis: string[] = [];
    const noter = (w: Error) => avertis.push(w.message);
    process.on("warning", noter);
    try {
      const rendues = await horsRlsAuthentificationSeule((db) =>
        Promise.all(
          [1, 2, 3, 4, 5].map(async (n) => {
            const { rows } = await db.query<{ n: number; a: string }>(
              "select $1::int as n, clock_timestamp()::text as a",
              [n],
            );
            return rows[0]!;
          }),
        ),
      );
      assert.deepEqual(
        rendues.map((r) => r.n),
        [1, 2, 3, 4, 5],
      );
      const heures = rendues.map((r) => r.a);
      assert.deepEqual(heures, [...heures].sort());
      await new Promise((r) => setImmediate(r));
      assert.deepEqual(avertis, []);
    } finally {
      process.off("warning", noter);
    }
  });

  it("l'une échoue : son erreur remonte, et la connexion sert encore", async () => {
    await assert.rejects(
      horsRlsAuthentificationSeule((db) =>
        Promise.all([db.query("select 1"), db.query("select 1 / 0"), db.query("select 2")]),
      ),
      /division by zero/,
    );
    const { rows } = await horsRlsAuthentificationSeule((db) => db.query("select 3 as n"));
    assert.deepEqual(rows, [{ n: 3 }]);
  });
});
