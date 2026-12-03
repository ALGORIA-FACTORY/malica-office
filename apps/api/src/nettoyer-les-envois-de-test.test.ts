/**
 * Les envois d'une société d'essai archivée sont retirés à la sortie ; ceux d'une société active restent.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/nettoyer-les-envois-de-test.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { nettoyerLesEnvoisDesSocietesArchivees } from "./nettoyer-les-envois-de-test.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];

describe("les envois des sociétés d'essai archivées se retirent", { skip: !ADMIN }, () => {
  const pool = new pg.Pool({ connectionString: ADMIN });
  const marque = `nettoyage-${Date.now()}`;
  const societes: string[] = [];
  after(async () => {
    await pool.query(
      `update identity.organizations set archived_at = now(), archived_reason = 'fixture de test automatisé'
        where id = any($1::uuid[]) and archived_at is null`,
      [societes],
    );
    await pool.end();
  });

  const societe = async (nom: string) => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency)
       values ('cabinet', $1, 'TN', 'TND') returning id`,
      [`${nom} ${marque}`],
    );
    societes.push(rows[0]!.id);
    return rows[0]!.id;
  };
  const envoi = async (tenant: string) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query(
        `insert into notif.envois (tenant_id, destinataire, code, canal, sujet_cle, decision)
         values ($1, $2, 'piece.partagee', 'app', $3, 'a_remettre')`,
        [tenant, randomUUID(), randomUUID()],
      );
      await c.query("commit");
    } finally {
      c.release();
    }
  };
  const nombre = async (tenant: string) =>
    Number(
      (
        await pool.query<{ n: string }>(
          "select count(*) as n from notif.envois where tenant_id = $1",
          [tenant],
        )
      ).rows[0]!.n,
    );

  it("retire les envois d'une société archivée, jamais ceux d'une société active", async () => {
    const archivee = await societe("Archivée");
    const active = await societe("Active");
    await envoi(archivee);
    await envoi(archivee);
    await envoi(active);
    await pool.query(
      "update identity.organizations set archived_at = now(), archived_reason = 'épreuve' where id = $1",
      [archivee],
    );
    assert.equal(await nombre(archivee), 2);
    await nettoyerLesEnvoisDesSocietesArchivees(ADMIN!);
    assert.equal(await nombre(archivee), 0, "les envois de la société archivée sont retirés");
    assert.equal(await nombre(active), 1, "ceux d'une société active restent");
  });
});
