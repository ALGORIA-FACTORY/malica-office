/**
 * Les avis du téléphone, de la décision à la remise.
 *
 *   - un appareil suit sa session : le jeton long tourne, il suit ; la session se ferme, il se tait ;
 *   - une décision prise pendant le silence n'est pas perdue : elle attend le matin ;
 *   - plusieurs avis d'un même genre sonnent une fois ; un avis déjà lu ne sonne plus ;
 *   - le texte ne porte ni nom, ni montant ;
 *   - une adresse morte retire ce téléphone-là, pas les autres.
 *
 * Tout tourne dans une transaction annulée ; aucun appel ne part vers Google.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { empreinteDe } from "../auth.ts";
import type { Requete } from "../db.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { tourDesAvis } from "./avis.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 2 }) : null;
const ENV = { FIREBASE_PROJET: "projet-d-essai" };
const RESERVER =
  "select * from notif.reserver_avis(1000000, interval '10 minutes', interval '2 days')";

type Base = pg.PoolClient;

async function aBlanc(corps: (db: Base) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    // Aucun avis d'une autre épreuve : la file de celle-ci est la seule vivante.
    await db.query("update collab.push_devices set revoked_at = now() where revoked_at is null");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function unePersonne(db: Base) {
  const id = randomUUID();
  await personnesDEssai(db, id);
  const { rows } = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency)
     values ('pme', 'Société d''essai', 'TN', 'TND') returning id`,
  );
  const tenant = rows[0]!.id;
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, id],
  );
  await db.query(
    "insert into identity.profiles (user_id, display_name, locale) values ($1, 'Essai', 'fr')",
    [id],
  );
  // Ni silence, ni rendez-vous : chaque épreuve règle ce qu'elle éprouve.
  await db.query(
    "insert into notif.preferences (user_id, silence_de, silence_a) values ($1, '00:00', '00:00')",
    [id],
  );
  return { id, tenant };
}

async function uneSession(db: Base, personne: string) {
  const secret = randomUUID();
  const { rows } = await db.query<{ id: string }>(
    `insert into auth.refresh_tokens (user_id, empreinte, expire_le)
     values ($1, $2, now() + interval '30 days') returning id`,
    [personne, empreinteDe(secret)],
  );
  return { id: rows[0]!.id, secret };
}

async function inscrire(db: Base, personne: string, adresse: string, secret: string) {
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
  await db.query("select public.mon_appareil_inscrire($1, $2)", [adresse, empreinteDe(secret)]);
}

const adresses = async (db: Base, personne: string) =>
  (
    await db.query<{ adresse: string }>(
      "select adresse from notif.appareils_vivants($1) order by adresse",
      [personne],
    )
  ).rows.map((r) => r.adresse);

const emettre = (db: Base, tenant: string, personne: string, cle: string, donnees = "{}") =>
  db.query("select notif.emettre($1, 'piece.retournee', $2::jsonb, $3, $4)", [
    tenant,
    donnees,
    personne,
    cle,
  ]);

interface MessageFcm {
  token: string;
  notification?: unknown;
  data: { code: string; titre: string; corps: string; chemin: string };
}

/** Le travailleur sur la connexion de l'épreuve, et un Google qui répond ce qu'on lui dit. */
function google(db: Base, repondre: (adresse: string) => { statut: number; corps?: unknown }) {
  const messages: MessageFcm[] = [];
  const tour = () =>
    tourDesAvis({
      executer: (travail) => travail(db as unknown as Requete),
      env: ENV,
      jeton: async () => "jeton-d-essai",
      fetchImpl: (async (_url: string, init: { body: string }) => {
        const { message } = JSON.parse(init.body) as { message: MessageFcm };
        messages.push(message);
        const r = repondre(message.token);
        return new Response(JSON.stringify(r.corps ?? {}), { status: r.statut });
      }) as unknown as typeof fetch,
    });
  return { messages, tour };
}

describe("un avis sonne sur le téléphone", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("l'appareil suit la session qui tourne, et se tait quand elle se ferme", async () => {
    await aBlanc(async (db) => {
      const { id } = await unePersonne(db);
      const s1 = await uneSession(db, id);
      await inscrire(db, id, "tel-1", s1.secret);
      const s2 = await uneSession(db, id);
      await db.query(
        "update auth.refresh_tokens set revoque_le = now(), remplace_par = $2 where id = $1",
        [s1.id, s2.id],
      );
      assert.deepEqual(await adresses(db, id), ["tel-1"], "le jeton a tourné, le téléphone suit");
      await db.query("update auth.refresh_tokens set revoque_le = now() where id = $1", [s2.id]);
      assert.deepEqual(await adresses(db, id), [], "session fermée");
    });
  });

  it("une session fermée, ou celle d'un autre, n'inscrit rien", async () => {
    await aBlanc(async (db) => {
      const a = await unePersonne(db);
      const b = await unePersonne(db);
      const s = await uneSession(db, a.id);
      await db.query("savepoint avant");
      await assert.rejects(inscrire(db, b.id, "tel-1", s.secret), /refus\.avis\.session/);
      await db.query("rollback to avant");
      await db.query("update auth.refresh_tokens set revoque_le = now() where id = $1", [s.id]);
      await assert.rejects(inscrire(db, a.id, "tel-1", s.secret), /refus\.avis\.session/);
    });
  });

  it("un téléphone qui change de mains ne sonne plus pour la personne d'avant", async () => {
    await aBlanc(async (db) => {
      const a = await unePersonne(db);
      const b = await unePersonne(db);
      await inscrire(db, a.id, "tel-1", (await uneSession(db, a.id)).secret);
      await inscrire(db, b.id, "tel-1", (await uneSession(db, b.id)).secret);
      assert.deepEqual(await adresses(db, a.id), []);
      assert.deepEqual(await adresses(db, b.id), ["tel-1"]);
      // Le retirer ne vaut que pour soi.
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [a.id]);
      await db.query("select public.mon_appareil_retirer('tel-1')");
      assert.deepEqual(await adresses(db, b.id), ["tel-1"]);
    });
  });

  it("personne ne lit l'adresse d'un téléphone par l'API", async () => {
    await aBlanc(async (db) => {
      await db.query("set local role authenticated");
      await assert.rejects(db.query("select token from collab.push_devices"), /permission denied/);
    });
  });

  it("le silence et le matin attendent, ils ne perdent rien", async () => {
    const sonne = async (decide: string, cadence: string, maintenant: string) =>
      (
        await pool!.query<{ r: boolean }>(
          "select notif.avis_peut_sonner($1, $2, '21:00', '07:00', 'Africa/Tunis', $3) as r",
          [decide, cadence, maintenant],
        )
      ).rows[0]!.r;
    // Tunis vaut UTC+1.
    assert.equal(await sonne("2026-12-29T21:30Z", "echeance", "2026-12-29T21:31Z"), false);
    assert.equal(await sonne("2026-12-29T21:30Z", "echeance", "2026-12-30T05:59Z"), false);
    assert.equal(await sonne("2026-12-29T21:30Z", "echeance", "2026-12-30T06:00Z"), true);
    assert.equal(await sonne("2026-12-29T09:00Z", "echeance", "2026-12-29T09:00Z"), true);
    assert.equal(await sonne("2026-12-29T09:00Z", "matin", "2026-12-29T15:00Z"), false);
    assert.equal(await sonne("2026-12-29T09:00Z", "matin", "2026-12-30T06:00Z"), true);
    assert.equal(await sonne("2026-12-29T09:00Z", "jamais", "2026-12-30T06:00Z"), false);
  });

  it("décidé pendant le silence, l'avis reste en file", async () => {
    await aBlanc(async (db) => {
      const { id, tenant } = await unePersonne(db);
      await inscrire(db, id, "tel-1", (await uneSession(db, id)).secret);
      const silence = (de: string, a: string) =>
        db.query(
          `update notif.preferences
              set silence_de = ((now() at time zone fuseau) + $2::interval)::time,
                  silence_a = ((now() at time zone fuseau) + $3::interval)::time
            where user_id = $1`,
          [id, de, a],
        );
      await silence("-1 hour", "1 hour");
      await emettre(db, tenant, id, "p1");
      assert.equal((await db.query(RESERVER)).rows.length, 0, "rien ne sonne");
      await silence("-2 hours", "-1 hour");
      assert.equal((await db.query(RESERVER)).rows.length, 1, "le silence passé, il sonne");
    });
  });

  it("trois pièces retournées sonnent une fois, sans nom ni montant, vers son écran", async () => {
    await aBlanc(async (db) => {
      const { id, tenant } = await unePersonne(db);
      await inscrire(db, id, "tel-1", (await uneSession(db, id)).secret);
      for (const cle of ["p1", "p2", "p3"])
        await emettre(db, tenant, id, cle, '{"client": "NOM-SECRET", "montant": "1234,500"}');
      const g = google(db, () => ({ statut: 200 }));
      assert.equal((await g.tour()).remis, 1);
      assert.equal(g.messages.length, 1);
      const m = g.messages[0]!;
      assert.equal(m.notification, undefined, "l'application le dessine, pas Google");
      assert.deepEqual([m.data.code, m.data.titre], ["piece.retournee", "Une pièce à revoir"]);
      assert.ok(m.data.corps.length > 0);
      assert.equal(m.data.chemin, "/pme/notifications");
      assert.doesNotMatch(JSON.stringify(m), /NOM-SECRET|1234/);
      assert.equal((await g.tour()).remis, 0, "les trois sont remises");
      assert.equal(g.messages.length, 1);
    });
  });

  it("aucun texte d'avis diffusé ne porte de valeur, et chacun existe en trois langues", async () => {
    const { rows } = await pool!.query<{ gabarit: string; langues: number; jetons: boolean }>(
      `select d.gabarit, count(distinct g.locale)::int as langues,
              bool_or(g.titre || g.corps like '%{{%') as jetons
         from notif.diffusions d
         left join lateral (
           select distinct on (x.locale) x.* from notif.gabarits x
            where x.code = d.gabarit and x.canal = 'push' and x.effective_from <= current_date
            order by x.locale, x.effective_from desc) g on true
        where d.canal = 'push' group by d.gabarit`,
    );
    assert.ok(rows.length > 0);
    for (const r of rows) assert.deepEqual([r.langues, r.jetons], [3, false], r.gabarit);
  });

  it("lu dans l'application, l'avis ne sonne plus", async () => {
    await aBlanc(async (db) => {
      const { id, tenant } = await unePersonne(db);
      await inscrire(db, id, "tel-1", (await uneSession(db, id)).secret);
      await emettre(db, tenant, id, "p1");
      await db.query(
        `insert into notif.suites (envoi_id, tenant_id, destinataire, nature)
         select id, tenant_id, destinataire, 'lue' from notif.envois
          where destinataire = $1 and canal = 'app'`,
        [id],
      );
      assert.equal((await db.query(RESERVER)).rows.length, 0);
    });
  });

  it("une adresse morte retire ce téléphone seulement", async () => {
    await aBlanc(async (db) => {
      const { id, tenant } = await unePersonne(db);
      await inscrire(db, id, "mort", (await uneSession(db, id)).secret);
      await inscrire(db, id, "vivant", (await uneSession(db, id)).secret);
      await emettre(db, tenant, id, "p1");
      const g = google(db, (adresse) =>
        adresse === "vivant"
          ? { statut: 200 }
          : { statut: 404, corps: { error: { details: [{ errorCode: "UNREGISTERED" }] } } },
      );
      const r = await g.tour();
      assert.deepEqual([r.remis, r.appareilsPerdus], [1, 1]);
      assert.deepEqual(await adresses(db, id), ["vivant"]);
    });
  });

  it("Google en panne : le téléphone reste inscrit et l'avis repart plus tard", async () => {
    await aBlanc(async (db) => {
      const { id, tenant } = await unePersonne(db);
      await inscrire(db, id, "tel-1", (await uneSession(db, id)).secret);
      await emettre(db, tenant, id, "p1");
      const g = google(db, () => ({ statut: 503, corps: { error: { status: "UNAVAILABLE" } } }));
      assert.equal((await g.tour()).echecs, 1);
      assert.deepEqual(await adresses(db, id), ["tel-1"]);
      const { rows } = await db.query<{ etat: string }>(
        "select etat from notif.envois_v where destinataire = $1 and canal = 'push'",
        [id],
      );
      assert.deepEqual(rows, [{ etat: "a_reessayer" }]);
      assert.equal((await db.query(RESERVER)).rows.length, 0, "pas avant la fin de la réservation");
    });
  });

  it("sans projet, ou mal formé, rien n'est réservé", async () => {
    for (const FIREBASE_PROJET of [undefined, "", "../autre", "A B"]) {
      const r = await tourDesAvis({
        env: { FIREBASE_PROJET },
        executer: () => assert.fail("la base ne doit pas être appelée"),
      });
      assert.equal(r.ferme, true);
    }
  });
});
