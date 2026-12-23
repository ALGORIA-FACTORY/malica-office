/**
 * La tour lit l'intégrité de l'application Android (23 décembre 2026).
 *
 * Le verdict Play Integrity va au journal d'observabilité, que nul client ne
 * lit. `tour.integrite` le rend à l'opérateur seul, et chaque clé du verdict
 * que le serveur écrit doit y survivre : `detail_borne` écarte sans bruit une
 * clé que l'étape n'autorise pas (ce qui arrivait aux quatre ajoutées le
 * 22 décembre).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-tour-lit-l-integrite-de-l-application.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { lireLeVerdict } from "./integrite-play.ts";
import { personnesDEssai } from "./personne-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

/** Un verdict tel que le serveur le consigne, toutes ses clés présentes. */
const VERDICT = lireLeVerdict({ requestDetails: {} }, randomUUID());

async function sousIdentite<T>(
  preparer: (db: pg.PoolClient, id: string) => Promise<void>,
  corps: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const id = randomUUID();
    await personnesDEssai(db, id);
    await preparer(db, id);
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
    return await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

/** Inscrit un verdict par la seule porte du journal, comme l'API. */
async function consignerUnVerdict(db: pg.PoolClient, detail: object) {
  const trace = randomUUID();
  const debut = new Date().toISOString();
  await db.query("select observabilite.consigner($1::jsonb)", [
    JSON.stringify([
      {
        trace: { id: trace, origine: "api", version: "0.2.164", debut },
        etape: "integrite",
        issue: "ok",
        cle: "integrite",
        debut,
        detail,
      },
    ]),
  ]);
}

describe("tour.integrite", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("garde chaque clé du verdict, et la rend à l'opérateur", async () => {
    const reponse = (await sousIdentite(
      async (db, id) => {
        await db.query("insert into app.platform_operators (user_id) values ($1)", [id]);
        await consignerUnVerdict(db, VERDICT);
      },
      (db) => executerRpc(db, { depot: "tour", methode: "integrite", args: [] }),
    )) as { compte: { ok: number }; derniers: Array<{ version: string; detail: object }> };
    assert.ok(reponse.compte.ok >= 1);
    const dernier = reponse.derniers[0]!;
    assert.equal(dernier.version, "0.2.164");
    assert.deepEqual(Object.keys(dernier.detail).sort(), Object.keys(VERDICT).sort());
  });

  it("est refusée à qui n'est pas opérateur", async () => {
    await sousIdentite(
      async () => undefined,
      async (db) => {
        await assert.rejects(
          executerRpc(db, { depot: "tour", methode: "integrite", args: [] }),
          /refus\.reserve\.plateforme/,
        );
      },
    );
  });
});
