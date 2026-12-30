/**
 * Deux envois du même dépôt au même instant n'ouvrent qu'un dépôt (29 décembre 2026).
 *
 * Deux onglets, ou un renvoi pendant qu'un envoi lent est en vol : le second attend le premier,
 * puis reçoit SA pièce. Deux connexions sont nécessaires, donc le décor est réellement inscrit ;
 * les organisations d'essai s'archivent après (R7).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { enPersonne, rpc } from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 3 }) : null;

interface Depot {
  pieceId: string;
  deja: boolean;
}

describe("une clé de dépôt n'ouvre qu'un dépôt", { skip: !pool }, () => {
  let cabinet = "";
  let client = "";
  let expert = "";

  before(async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      expert = randomUUID();
      await personnesDEssai(db, expert);
      const { rows } = await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         select k, 'Dépôts simultanés d''essai', p.jurisdiction, p.currency
           from unnest(array['cabinet', 'pme']) with ordinality as o(k, rang),
                (select jurisdiction, currency from ref.jurisdiction_packs
                  where effective_from <= current_date
                    and (effective_to is null or effective_to > current_date)
                  order by jurisdiction limit 1) p
          order by o.rang
         returning id`,
      );
      [cabinet, client] = rows.map((r) => r.id) as [string, string];
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
        [cabinet, expert],
      );
      await db.query(
        `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
         values ($1, $2, 'actif', current_date)`,
        [client, cabinet],
      );
      await db.query("commit");
    } finally {
      db.release();
    }
  });

  after(async () => {
    await pool!.query(
      `update identity.organizations set archived_at = now(),
              archived_reason = 'fixture de test automatisé' where id = any($1)`,
      [[cabinet, client]],
    );
    await pool!.end();
  });

  /** Rend la main quand cette connexion attend un verrou : le second envoi est bien en vol. */
  async function attend(pid: number): Promise<void> {
    for (let essai = 0; essai < 200; essai += 1) {
      const { rows } = await pool!.query(
        "select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'",
        [pid],
      );
      if (rows.length > 0) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail("le second envoi n'a pas attendu le premier");
  }

  /** Le second envoi part pendant que le premier n'a pas fini ; puis le premier finit. */
  async function auMemeInstant(change: Record<string, unknown> = {}) {
    const [un, deux] = [await pool!.connect(), await pool!.connect()];
    const depot = {
      clientId: client,
      type: "statuts",
      visible: false,
      idempotencyKey: randomUUID(),
    };
    const deposer = (db: pg.PoolClient, d: Record<string, unknown>) =>
      rpc<Depot>(db, "collab", "deposerDocument", [d]);
    try {
      const { rows: lui } = await deux.query<{ pid: number }>("select pg_backend_pid() as pid");
      const pid = lui[0]!.pid;
      for (const db of [un, deux]) {
        await db.query("begin");
        await enPersonne(db, expert);
      }
      const premier = await deposer(un, depot);
      const second = deposer(deux, { ...depot, ...change }).then(
        (r) => r,
        (e: unknown) => e as Error,
      );
      await attend(pid);
      await un.query("commit");
      const recu = await second;
      await deux.query(recu instanceof Error ? "rollback" : "commit");
      const { rows: depots } = await pool!.query(
        `select d.piece_id from capture.pieces p
           join collab.documents_deposes d on d.piece_id = p.id
          where p.idempotency_key = $1`,
        [depot.idempotencyKey],
      );
      return { premier, recu, depots: depots.length };
    } finally {
      un.release();
      deux.release();
    }
  }

  it("le second envoi rend la pièce du premier", async () => {
    const { premier, recu, depots } = await auMemeInstant();
    assert.deepEqual(recu, { pieceId: premier.pieceId, deja: true });
    assert.equal(depots, 1);
  });

  it("le second envoi avec un autre contenu se refuse", async () => {
    const { recu, depots } = await auMemeInstant({ visible: true });
    assert.match(String((recu as Error).message), /refus\.depot\.cle_reprise/);
    assert.equal(depots, 1);
  });
});
