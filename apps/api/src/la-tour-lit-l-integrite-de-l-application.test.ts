/**
 * La tour lit l'intégrité de l'application Android (29 décembre 2026).
 *
 * Le verdict Play Integrity va au journal des opérations, que nul client ne lit. `tour.integrite`
 * le rend à l'opérateur seul, sur la durée que le journal conserve, et chaque clé du verdict que
 * le serveur écrit y arrive : `detail_borne` écarte sans bruit une clé que l'étape n'autorise pas.
 *
 *   npm run test --workspace @malica/api -- src/la-tour-lit-l-integrite-de-l-application.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type { IntegriteDeLaTour } from "@malica/socle/ports/repositories";
import pg from "pg";

import { lireLeVerdict } from "./integrite-play.ts";
import { personnesDEssai } from "./personne-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;
const JOUR_MS = 86_400_000;

/** Un verdict tel que le serveur le consigne, toutes ses clés présentes. */
const VERDICT = lireLeVerdict(
  {
    requestDetails: {},
    deviceIntegrity: {
      deviceRecognitionVerdict: ["MEETS_DEVICE_INTEGRITY"],
      recentDeviceActivity: { deviceActivityLevel: "LEVEL_2" },
      deviceAttributes: { sdkVersion: 35 },
    },
    environmentDetails: {
      playProtectVerdict: "POSSIBLE_RISK",
      appAccessRiskVerdict: { appsDetected: ["KNOWN_INSTALLED", "UNKNOWN_CAPTURING"] },
    },
  },
  randomUUID(),
);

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

/** Inscrit un contrôle par la seule porte du journal, comme l'API. */
async function consigner(
  db: pg.PoolClient,
  quoi: { version: string; issue?: string; detail?: object; ilYA?: number },
) {
  const debut = new Date(Date.now() - (quoi.ilYA ?? 0)).toISOString();
  await db.query("select observabilite.consigner($1::jsonb)", [
    JSON.stringify([
      {
        trace: { id: randomUUID(), origine: "api", version: quoi.version, debut },
        etape: "integrite",
        issue: quoi.issue ?? "ok",
        cle: "integrite",
        debut,
        detail: quoi.detail ?? VERDICT,
      },
    ]),
  ]);
}

const operateur = async (db: pg.PoolClient, id: string) => {
  await db.query("insert into app.platform_operators (user_id) values ($1)", [id]);
};

const lire = (db: pg.PoolClient) =>
  executerRpc(db, {
    depot: "tour",
    methode: "integrite",
    args: [],
  }) as Promise<IntegriteDeLaTour>;

describe("tour.integrite", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("garde chaque clé du verdict avec sa valeur, et la rend à l'opérateur", async () => {
    const vu = await sousIdentite(async (db, id) => {
      await operateur(db, id);
      await consigner(db, { version: "essai-verdict" });
    }, lire);
    const verdict = vu.derniers.find((v) => v.version === "essai-verdict");
    assert.deepEqual(verdict?.detail, { ...VERDICT });
    assert.equal(verdict?.societe, null);
  });

  it("compte chaque issue et range les verdicts du plus récent au plus ancien", async () => {
    const { avant, vu } = await sousIdentite(operateur, async (db) => {
      const moi = "select set_config('request.jwt.claim.sub', $1, true)";
      const { rows } = await db.query<{ id: string }>("select auth.uid() as id");
      const avant = (await lire(db)).compte;
      // Le journal s'écrit hors de toute session : le serveur seul le tient.
      await db.query("reset role");
      await db.query(moi, [""]);
      await consigner(db, { version: "essai-1", ilYA: 60_000 });
      await consigner(db, { version: "essai-2", issue: "refus", ilYA: 30_000 });
      await consigner(db, {
        version: "essai-3",
        issue: "erreur",
        detail: { erreur: "jeton Play illisible (403)" },
      });
      await db.query("set local role authenticated");
      await db.query(moi, [rows[0]!.id]);
      return { avant, vu: await lire(db) };
    });
    assert.deepEqual(vu.compte, {
      ok: avant.ok + 1,
      refus: avant.refus + 1,
      erreur: avant.erreur + 1,
    });
    assert.deepEqual(
      vu.derniers.filter((v) => v.version?.startsWith("essai-")).map((v) => v.version),
      ["essai-3", "essai-2", "essai-1"],
    );
  });

  it("couvre les jours que le journal conserve, et suit ce réglage", async () => {
    const vu = await sousIdentite(async (db, id) => {
      await operateur(db, id);
      await db.query(
        `insert into observabilite.reglages (retention_jours, motif, decide_par, decide_le)
         values (10, 'essai de la durée', 'essai', now())`,
      );
      await consigner(db, { version: "essai-dedans", ilYA: 9 * JOUR_MS });
      await consigner(db, { version: "essai-dehors", ilYA: 11 * JOUR_MS });
    }, lire);
    assert.equal(vu.jours, 10);
    const versions = vu.derniers.map((v) => v.version);
    assert.ok(versions.includes("essai-dedans"));
    assert.ok(!versions.includes("essai-dehors"));
  });

  it("est refusée à qui n'est pas opérateur", async () => {
    await sousIdentite(
      async () => undefined,
      async (db) => {
        await assert.rejects(lire(db), /refus\.reserve\.plateforme/);
      },
    );
  });
});
