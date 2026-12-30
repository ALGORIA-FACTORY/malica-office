/**
 * Le lien d'un avis ouvre la comptabilité dont il parle.
 *
 * L'espace comptabilité s'ouvre sur la première de la personne ; `?societe=` dit laquelle. Pour qui
 * en a plusieurs, le lien la nomme : la comptabilité elle-même, ou celle qui suit la société de
 * l'avis. Pour qui n'en a qu'une, et dans l'espace de la société, rien ne change.
 *
 * Tout tourne dans une transaction annulée.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { empreinteDe } from "../auth.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;
type Base = pg.PoolClient;

async function aBlanc(corps: (db: Base) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await db.query("update collab.push_devices set revoked_at = now() where revoked_at is null");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function organisation(db: Base, genre: "cabinet" | "pme") {
  const { rows } = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency)
     values ($1, 'Organisation d''essai', 'TN', 'TND') returning id`,
    [genre],
  );
  return rows[0]!.id;
}

/** Une personne, experte de `combien` comptabilités ; la dernière suit une société. */
async function unePersonne(db: Base, combien: number) {
  const id = randomUUID();
  await personnesDEssai(db, id);
  await db.query(
    "insert into identity.profiles (user_id, display_name, locale) values ($1, 'Essai', 'fr')",
    [id],
  );
  await db.query(
    "insert into notif.preferences (user_id, silence_de, silence_a) values ($1, '00:00', '00:00')",
    [id],
  );
  const comptabilites: string[] = [];
  for (let i = 0; i < combien; i++) {
    const c = await organisation(db, "cabinet");
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
      [c, id],
    );
    comptabilites.push(c);
  }
  const societe = await organisation(db, "pme");
  await db.query(
    `insert into identity.engagements (cabinet_org_id, pme_org_id, status, starts_on)
     values ($1, $2, 'actif', date '2020-01-01')`,
    [comptabilites.at(-1), societe],
  );
  return { id, comptabilites, societe };
}

const route = async (db: Base, r: string, personne: string, tenant: string | null) =>
  (
    await db.query<{ r: string }>("select notif.route_de_la_comptabilite($1, $2, $3) as r", [
      r,
      personne,
      tenant,
    ])
  ).rows[0]!.r;

describe("le lien d'un avis ouvre sa comptabilité", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("nomme la comptabilité, la sienne ou celle qui suit la société", async () => {
    await aBlanc(async (db) => {
      const p = await unePersonne(db, 2);
      const seconde = p.comptabilites[1]!;
      assert.equal(
        await route(db, "/cabinet/abonnements", p.id, seconde),
        `/cabinet/abonnements?societe=${seconde}`,
      );
      assert.equal(
        await route(db, "/cabinet/clients?vue=facturation", p.id, p.societe),
        `/cabinet/clients?vue=facturation&societe=${seconde}`,
      );
      // L'espace de la société, et un avis d'aucune de ses comptabilités : la route telle quelle.
      assert.equal(await route(db, "/pme/notifications", p.id, seconde), "/pme/notifications");
      assert.equal(await route(db, "/cabinet/profil", p.id, null), "/cabinet/profil");
      assert.equal(
        await route(db, "/cabinet/profil", p.id, await organisation(db, "cabinet")),
        "/cabinet/profil",
      );
    });
  });

  it("ne change rien pour qui n'a qu'une comptabilité", async () => {
    await aBlanc(async (db) => {
      const p = await unePersonne(db, 1);
      assert.equal(
        await route(db, "/cabinet/abonnements", p.id, p.comptabilites[0]!),
        "/cabinet/abonnements",
      );
    });
  });

  it("le courriel et l'avis du téléphone portent ce lien", async () => {
    await aBlanc(async (db) => {
      const p = await unePersonne(db, 2);
      const seconde = p.comptabilites[1]!;
      const secret = randomUUID();
      await db.query(
        `insert into auth.refresh_tokens (user_id, empreinte, expire_le)
         values ($1, $2, now() + interval '30 days')`,
        [p.id, empreinteDe(secret)],
      );
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [p.id]);
      await db.query("select public.mon_appareil_inscrire('tel-essai', $1)", [empreinteDe(secret)]);
      await db.query("select notif.emettre($1, 'piece.reponse_client', '{}'::jsonb, $2, 'cle')", [
        p.societe,
        p.id,
      ]);
      const attendu = `/cabinet/notifications?societe=${seconde}`;
      const { rows: avis } = await db.query<{ chemin: string }>(
        `select a.chemin
           from notif.reserver_avis(1000000, interval '10 minutes', interval '2 days') a
          where a.code = 'piece.reponse_client'`,
      );
      assert.deepEqual(
        avis.map((a) => a.chemin),
        [attendu],
      );
      const { rows: courriels } = await db.query<{ action_route: string }>(
        `select c.action_route
           from notif.reserver_courriels(1000000, interval '10 minutes') c
           join auth.users u on u.email = c.email
          where u.id = $1 and c.code = 'piece.reponse_client'`,
        [p.id],
      );
      assert.deepEqual(
        courriels.map((c) => c.action_route),
        [attendu],
      );
    });
  });
});
