/**
 * Quand le courrier est configuré, l'inscription répond la même chose que l'adresse ait déjà un accès
 * ou non, et le courriel dit la suite à qui le lit. Un accès neuf s'ouvre une fois son adresse
 * prouvée ; d'ici là, la connexion y répond comme à un mot de passe faux.
 *
 * Par le réseau, contre la vraie application ; les courriels vers Brevo sont interceptés.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import pg from "pg";

process.env["AUTH_ESSAIS_PAR_MINUTE"] = "5000";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["DATABASE_URL_ADMIN"] && process.env["JWT_SECRET"],
);
const COURRIER = {
  BREVO_API_KEY: "cle-d-essai",
  MALICA_COURRIEL_EXPEDITEUR: "essai@essai.local",
  MALICA_URL_PUBLIQUE: "https://essai.local",
};

describe("l'inscription répond pareil pour toute adresse", { skip: !BASE_CONFIGUREE }, () => {
  const marque = Date.now();
  const MIEN = "MotDePasseTresLong2026!";
  const AUTRE = "UnAutreMotDePasseLong2026!";
  const vraiFetch = globalThis.fetch;
  const partis: Array<{ a: string; sujet: string; html: string }> = [];
  let attendus: Array<() => void> = [];
  let base = "";
  let admin: pg.Client;
  let arret: (() => Promise<void>) | null = null;

  before(async () => {
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((r) => serveur.close(() => r()));
    admin = new pg.Client({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    await admin.connect();
    globalThis.fetch = async (entree, init) => {
      if (!String(entree).startsWith("https://api.brevo.com/")) return vraiFetch(entree, init);
      const c = JSON.parse(String(init?.body)) as {
        to: Array<{ email: string }>;
        subject: string;
        htmlContent: string;
      };
      partis.push({ a: c.to[0]!.email, sujet: c.subject, html: c.htmlContent });
      for (const dire of attendus.splice(0)) dire();
      return new Response("{}", { status: 201 });
    };
    Object.assign(process.env, COURRIER);
  });

  after(async () => {
    globalThis.fetch = vraiFetch;
    for (const cle of Object.keys(COURRIER)) delete process.env[cle];
    await admin?.end();
    await arret?.();
    const { fermerLePool } = await import("./db.ts");
    await fermerLePool();
  });

  beforeEach(() => {
    partis.length = 0;
    attendus = [];
  });

  const poster = async (chemin: string, corps: unknown) => {
    const r = await vraiFetch(`${base}${chemin}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
    });
    return { statut: r.status, corps: await r.text(), cookies: r.headers.getSetCookie() };
  };
  /** Inscrit, et attend le courriel : il part après la réponse. */
  async function inscrire(email: string, motDePasse: string) {
    const parti = new Promise<void>((dire) => attendus.push(dire));
    const reponse = await poster("/auth/inscription", {
      email,
      motDePasse,
      nom: "Personne",
      attendLeLien: true,
    });
    await parti;
    return reponse;
  }
  const connecter = async (email: string, motDePasse: string) =>
    (await poster("/auth/connexion", { email, motDePasse })).statut;
  const adresse = (nom: string) => `inscription-${nom}-${marque}@essai.local`;
  const secretDe = (html: string) => /confirmer-adresse#([\w-]{43})/.exec(html)![1]!;
  const suivreLeLien = async (html: string) =>
    (await poster("/auth/adresse/confirmer", { secret: secretDe(html) })).statut;

  it("la même réponse, et à chaque adresse le courriel qui la concerne", async () => {
    const { creerCompte } = await import("./auth.ts");
    const [existante, neuve] = [adresse("existante"), adresse("neuve")];
    await creerCompte(existante, MIEN, "Personne", "ar");
    const vueExistante = await inscrire(existante, AUTRE);
    const vueNeuve = await inscrire(neuve, AUTRE);
    assert.deepEqual(vueNeuve, vueExistante);
    assert.deepEqual(vueNeuve, { statut: 202, corps: '{"demande":"reçue"}', cookies: [] });
    // La connexion ne dit pas davantage laquelle vient de naître.
    assert.equal(await connecter(existante, AUTRE), 401);
    assert.equal(await connecter(neuve, AUTRE), 401);

    assert.deepEqual(
      partis.map((c) => c.a),
      [existante, neuve],
    );
    assert.match(partis[0]!.sujet, /لديكم حساب/, "dans la langue de la personne");
    assert.match(partis[0]!.html, /href="https:\/\/essai\.local\/auth"/);
    assert.doesNotMatch(partis[0]!.html, /confirmer-adresse/);
    // Le mot de passe du titulaire n'a pas bougé.
    assert.equal(await connecter(existante, MIEN), 200);
  });

  it("le lien reçu ouvre l'accès neuf", async () => {
    const email = adresse("ouvre");
    await inscrire(email, MIEN);
    assert.equal(await connecter(email, MIEN), 401);
    assert.equal(await suivreLeLien(partis[0]!.html), 200);
    assert.equal(await connecter(email, MIEN), 200);
  });

  it("un compte d'avant, à l'adresse jamais confirmée, entre toujours avec son mot de passe", async () => {
    const email = adresse("d-avant");
    // Né comme avant : ouvert aussitôt, son adresse seulement déclarée.
    const { creerCompte } = await import("./auth.ts");
    const compte = await creerCompte(email, MIEN);
    const etat = async () =>
      (
        await admin.query(
          "select id, adresse_confirmee_le, attend_sa_preuve from auth.users where email = $1",
          [email],
        )
      ).rows;
    const avant = [{ id: compte!.id, adresse_confirmee_le: null, attend_sa_preuve: false }];
    assert.deepEqual(await etat(), avant);
    assert.equal(await connecter(email, MIEN), 200);

    // Une nouvelle inscription à cette adresse ne le remplace pas et ne le ferme pas.
    assert.equal((await inscrire(email, AUTRE)).statut, 202);
    assert.deepEqual(await etat(), avant);
    assert.equal(await connecter(email, MIEN), 200);
    assert.equal(await connecter(email, AUTRE), 401);
  });

  it("un accès jamais ouvert se redemande : le dernier remplace l'autre, avec ses liens", async () => {
    const email = adresse("reprise");
    await inscrire(email, AUTRE);
    await inscrire(email, MIEN);
    const [ancien, neuf] = partis.map((c) => c.html);
    assert.equal(await suivreLeLien(ancien!), 410, "le lien d'avant n'ouvre plus rien");
    assert.equal(await suivreLeLien(neuf!), 200);
    assert.equal(await connecter(email, AUTRE), 401, "le mot de passe d'avant non plus");
    assert.equal(await connecter(email, MIEN), 200);
  });

  it("une réinitialisation ouvre aussi l'accès : son lien prouve l'adresse", async () => {
    const email = adresse("oubli");
    await inscrire(email, AUTRE);
    const { demanderReinitialisation } = await import("./auth.ts");
    const { secret } = (await demanderReinitialisation(email))!;
    const r = await poster("/auth/reinitialiser", { secret, motDePasse: MIEN });
    assert.equal(r.statut, 200);
    assert.equal(await connecter(email, MIEN), 200);
    const { rows } = await admin.query<{ ok: boolean }>(
      `select adresse_confirmee_le is not null and not attend_sa_preuve as ok
         from auth.users where email = $1`,
      [email],
    );
    assert.equal(rows[0]!.ok, true);
  });

  it("un écran qui ne sait pas attendre le lien est prié de se mettre à jour, rien n'est créé", async () => {
    const { creerCompte } = await import("./auth.ts");
    const [existante, neuve] = [adresse("ancienne"), adresse("ancienne-neuve")];
    await creerCompte(existante, MIEN);
    // Le corps qu'envoient les écrans livrés avant l'attente.
    const demander = (email: string) =>
      poster("/auth/inscription", { email, motDePasse: AUTRE, nom: "Personne", langue: "fr" });
    const reponse = await demander(neuve);
    assert.deepEqual(reponse, {
      statut: 426,
      corps: '{"erreur":"mise à jour requise","versionMinimale":null}',
      cookies: [],
    });
    assert.deepEqual(await demander(existante), reponse);
    const { rowCount } = await admin.query("select 1 from auth.users where email = $1", [neuve]);
    assert.equal(rowCount, 0);
    assert.equal(partis.length, 0);
  });

  it("un envoi lent ne retient aucune réponse : ni l'inscription, ni le mot de passe oublié", async () => {
    const { creerCompte } = await import("./auth.ts");
    const email = adresse("lente");
    await creerCompte(email, MIEN);
    const intercepte = globalThis.fetch;
    let liberer = () => {};
    const envoi = new Promise<void>((r) => (liberer = r));
    globalThis.fetch = async (entree, init) => {
      await envoi;
      return intercepte(entree, init);
    };
    try {
      assert.equal(
        (await poster("/auth/inscription", { email, motDePasse: AUTRE, attendLeLien: true }))
          .statut,
        202,
      );
      assert.equal((await poster("/auth/mot-de-passe-oublie", { email })).statut, 202);
      assert.equal(partis.length, 0, "les réponses sont parties avant les courriels");
    } finally {
      const partisTous = [0, 1].map(() => new Promise<void>((dire) => attendus.push(dire)));
      liberer();
      await Promise.all(partisTous);
      globalThis.fetch = intercepte;
    }
  });
});
