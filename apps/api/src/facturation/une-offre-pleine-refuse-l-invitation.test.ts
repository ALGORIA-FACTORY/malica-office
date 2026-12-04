/**
 * Une offre sans place libre refuse l'invitation, pas l'acceptation (recette H, H-13).
 *
 * Sur Basic (0 place), `collab.inviter` acceptait d'inviter un collaborateur ; l'invité cliquait
 * « Rejoindre » et lisait « Toutes les places de cette offre sont prises (0 au total) », sans
 * savoir quoi faire. Le refus vient maintenant AU MOMENT D'INVITER, avec la même clé : celui qui
 * invite est le seul à pouvoir changer d'offre ou libérer une place. Une offre qui a une place
 * libre invite comme avant ; un cabinet (sans licence de PME) n'est pas concerné.
 *
 * Tout se passe dans une transaction annulée.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";
import { personnesDEssai } from "../personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function societe(db: pg.PoolClient, offre: string) {
  const principal = randomUUID();
  const org = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency)
     values ('pme', 'Offre pleine d''essai', 'TN', 'TND') returning id`,
  );
  const tenant = org.rows[0]!.id;
  await personnesDEssai(db, principal);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, principal],
  );
  const l = await db.query<{ id: string }>(
    `insert into facturation.licences (titulaire, offre_code, offre_depuis)
     values ($1, $2, current_date) returning id`,
    [principal, offre],
  );
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [l.rows[0]!.id, tenant],
  );
  return { tenant, principal, licence: l.rows[0]!.id };
}

async function inviter(db: pg.PoolClient, qui: string, tenant: string, email: string) {
  await db.query("savepoint inviter");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
  try {
    await db.query("select public.cabinet_inviter($1, $2, 'collaborateur')", [tenant, email]);
    await db.query("reset role");
    await db.query("release savepoint inviter");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint inviter");
    await db.query("reset role");
    return (e as Error).message;
  }
}

describe("une offre sans place libre refuse l'invitation (H-13)", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("Basic (0 place) : l'invitation se refuse tout de suite, par la clé de l'offre pleine", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const s = await societe(db, "basic");
      const { rows } = await db.query<{ sieges_max: number | null }>(
        "select sieges_max from facturation.droits_v where licence_id = $1",
        [s.licence],
      );
      assert.equal(rows[0]?.sieges_max, 0, "le jeu d'essai : Basic n'a aucune place");
      const refus = await inviter(db, s.principal, s.tenant, `h13-${randomUUID()}@essai.local`);
      assert.match(refus ?? "", /^refus\.place\.offre_pleine\?places=0$/);
      const n = await db.query<{ n: string }>(
        "select count(*) as n from identity.invitations where tenant_id = $1",
        [s.tenant],
      );
      assert.equal(Number(n.rows[0]!.n), 0, "aucune invitation n'est créée");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  it("une offre qui a une place libre invite comme avant", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const s = await societe(db, "team");
      const refus = await inviter(db, s.principal, s.tenant, `h13-${randomUUID()}@essai.local`);
      assert.equal(refus, null);
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
