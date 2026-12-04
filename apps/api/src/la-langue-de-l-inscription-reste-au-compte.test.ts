/**
 * La langue choisie à l'inscription reste au compte (recette du 3 décembre 2026, A-04).
 *
 * Inscrits en arabe ou en anglais, les comptes avaient `identity.profiles.locale = fr` : la langue
 * ne vivait que dans le navigateur. Les courriels (confirmation d'adresse, mot de passe oublié)
 * choisissent leur langue par `notif.langue_de_la_personne`, qui lit ce profil — ils partaient en
 * français. La langue de l'écran part donc avec l'inscription, et le profil naît avec elle, dans la
 * même transaction que le compte : le premier courriel, envoyé aussitôt, la lit déjà.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import pg from "pg";

process.env["AUTH_ESSAIS_PAR_MINUTE"] = "1000";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["DATABASE_URL_ADMIN"] && process.env["JWT_SECRET"],
);

describe("la langue de l'inscription reste au compte", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `langue-${Date.now()}`;
  const MOT_DE_PASSE = "MotDePasseTresLong2026!";
  let base = "";
  let arret: (() => Promise<void>) | null = null;
  let admin: pg.Pool;

  before(async () => {
    admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((resoudre) => serveur.once("listening", resoudre));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));
  });

  after(async () => {
    await arret?.();
    await admin.end();
    const { fermerLePool } = await import("./db.ts");
    await fermerLePool();
  });

  const inscrire = (corps: Record<string, unknown>) =>
    fetch(`${base}/auth/inscription`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ motDePasse: MOT_DE_PASSE, ...corps }),
    });

  async function langueDuCompte(email: string): Promise<string | null> {
    const { rows } = await admin.query<{ locale: string }>(
      `select p.locale from identity.profiles p join auth.users u on u.id = p.user_id
        where u.email = $1`,
      [email],
    );
    return rows[0]?.locale ?? null;
  }

  it("inscrit en arabe, avec un nom : le profil est en arabe", async () => {
    const email = `ar-${marque}@essai.local`;
    assert.equal((await inscrire({ email, nom: "Amel", langue: "ar" })).status, 201);
    assert.equal(await langueDuCompte(email), "ar");
  });

  it("inscrit en anglais, sans nom : le profil naît quand même, en anglais", async () => {
    const email = `en-${marque}@essai.local`;
    assert.equal((await inscrire({ email, langue: "en" })).status, 201);
    assert.equal(await langueDuCompte(email), "en");
  });

  it("le courriel de la personne lit cette langue", async () => {
    const email = `ar2-${marque}@essai.local`;
    assert.equal((await inscrire({ email, langue: "ar" })).status, 201);
    const { rows } = await admin.query<{ langue: string }>(
      `select notif.langue_de_la_personne(u.id) as langue from auth.users u where u.email = $1`,
      [email],
    );
    assert.equal(rows[0]?.langue, "ar");
  });

  it("une langue inconnue est refusée, et rien n'est créé", async () => {
    const email = `xx-${marque}@essai.local`;
    assert.equal((await inscrire({ email, langue: "xx" })).status, 400);
    const { rows } = await admin.query(`select 1 from auth.users where email = $1`, [email]);
    assert.equal(rows.length, 0);
  });

  it("sans langue, rien ne change : le français par défaut", async () => {
    const email = `fr-${marque}@essai.local`;
    assert.equal((await inscrire({ email, nom: "Bilel" })).status, 201);
    assert.equal(await langueDuCompte(email), "fr");
  });
});
