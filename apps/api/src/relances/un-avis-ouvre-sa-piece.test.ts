/**
 * Toucher un avis ouvre la pièce dont il parle.
 *
 * Une seule pièce à voir : elle s'ouvre, dans la société ou la comptabilité qui la porte. Plusieurs,
 * aucune, ou une pièce qui n'existe plus : la liste des alertes, comme avant.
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
const LISTE = "/pme/notifications";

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

const membre = (db: Base, tenant: string, personne: string, role: string) =>
  db.query("insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)", [
    tenant,
    personne,
    role,
  ]);

/** Une personne dont le téléphone peut sonner à toute heure. */
async function unePersonne(db: Base) {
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
  const secret = randomUUID();
  await db.query(
    `insert into auth.refresh_tokens (user_id, empreinte, expire_le)
     values ($1, $2, now() + interval '30 days')`,
    [id, empreinteDe(secret)],
  );
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
  await db.query("select public.mon_appareil_inscrire('tel-essai', $1)", [empreinteDe(secret)]);
  return id;
}

async function dirigeant(db: Base) {
  const id = await unePersonne(db);
  const societe = await organisation(db, "pme");
  await membre(db, societe, id, "dirigeant");
  return { id, societe };
}

async function piece(db: Base, tenant: string, auteur: string) {
  const { rows } = await db.query<{ id: string }>(
    `insert into capture.pieces (tenant_id, created_by, source, vis, storage_path, idempotency_key)
     values ($1, $2, 'photo', 'personnel', 'essai/' || gen_random_uuid(), gen_random_uuid()::text) returning id`,
    [tenant, auteur],
  );
  return rows[0]!.id;
}

const alerte = (db: Base, tenant: string, personne: string, piece: string | null, code: string) =>
  db.query("select notif.emettre($1, $2, $3::jsonb, $4, $5)", [
    tenant,
    code,
    JSON.stringify(piece ? { piece_id: piece } : {}),
    personne,
    piece ?? "sans-piece",
  ]);
const retour = (db: Base, tenant: string, personne: string, p: string | null) =>
  alerte(db, tenant, personne, p, "piece.retournee");

const chemins = async (db: Base) =>
  (
    await db.query<{ chemin: string }>(
      "select chemin from notif.reserver_avis(1000000, interval '10 minutes', interval '2 days')",
    )
  ).rows.map((r) => r.chemin);

describe("un avis touché ouvre sa pièce", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une seule pièce s'ouvre, même si l'alerte est venue deux fois", async () => {
    await aBlanc(async (db) => {
      const { id, societe } = await dirigeant(db);
      const p = await piece(db, societe, id);
      await retour(db, societe, id, p);
      await retour(db, societe, id, p);
      assert.deepEqual(await chemins(db), [`/pme/piece/${p}`]);
    });
  });

  it("plusieurs pièces mènent à la liste, y compris une alerte d'avant restée non lue", async () => {
    await aBlanc(async (db) => {
      const { id, societe } = await dirigeant(db);
      await retour(db, societe, id, await piece(db, societe, id));
      await chemins(db); // la première a déjà sonné
      const seconde = await piece(db, societe, id);
      await retour(db, societe, id, seconde);
      assert.deepEqual(await chemins(db), [LISTE]);
    });
  });

  it("une alerte déjà lue ne compte plus", async () => {
    await aBlanc(async (db) => {
      const { id, societe } = await dirigeant(db);
      await retour(db, societe, id, await piece(db, societe, id));
      await chemins(db);
      await db.query(
        `insert into notif.suites (envoi_id, tenant_id, destinataire, nature)
         select id, tenant_id, destinataire, 'lue' from notif.envois
          where destinataire = $1 and canal = 'app'`,
        [id],
      );
      const seconde = await piece(db, societe, id);
      await retour(db, societe, id, seconde);
      assert.deepEqual(await chemins(db), [`/pme/piece/${seconde}`]);
    });
  });

  it("sans pièce, ou quand elle n'existe plus, la liste s'ouvre", async () => {
    await aBlanc(async (db) => {
      const { id, societe } = await dirigeant(db);
      await retour(db, societe, id, null);
      assert.deepEqual(await chemins(db), [LISTE]);
    });
    await aBlanc(async (db) => {
      const { id, societe } = await dirigeant(db);
      await retour(db, societe, id, randomUUID());
      assert.deepEqual(await chemins(db), [LISTE]);
    });
  });

  it("qui a plusieurs sociétés arrive dans celle de la pièce", async () => {
    await aBlanc(async (db) => {
      const { id, societe } = await dirigeant(db);
      await membre(db, await organisation(db, "pme"), id, "dirigeant");
      const p = await piece(db, societe, id);
      await retour(db, societe, id, p);
      assert.deepEqual(await chemins(db), [`/pme/piece/${p}?societe=${societe}`]);
    });
  });

  it("à la comptabilité aussi, dans la sienne", async () => {
    await aBlanc(async (db) => {
      const id = await unePersonne(db);
      const societe = await organisation(db, "pme");
      await membre(db, await organisation(db, "cabinet"), id, "expert");
      const seconde = await organisation(db, "cabinet");
      await membre(db, seconde, id, "expert");
      await db.query(
        `insert into identity.engagements (cabinet_org_id, pme_org_id, status, starts_on)
         values ($1, $2, 'actif', date '2020-01-01')`,
        [seconde, societe],
      );
      const p = await piece(db, societe, id);
      await alerte(db, societe, id, p, "piece.reponse_client");
      assert.deepEqual(await chemins(db), [`/cabinet/piece/${p}?societe=${seconde}`]);
    });
  });
});
