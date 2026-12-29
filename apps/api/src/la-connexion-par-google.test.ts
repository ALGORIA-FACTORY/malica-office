/**
 * La connexion par Google (5 décembre 2026).
 *
 * Trois moitiés :
 *   - le jeton : la vérification, pure, contre des clés de test signées ici — signature,
 *     émetteur, destinataire, expiration, adresse prouvée, clé tournée ;
 *   - le compte, sur la base : créé sans mot de passe, rejoint par l'adresse, retrouvé par
 *     l'identifiant Google ; une adresse seulement déclarée perd son mot de passe et ses sessions ;
 *   - la porte, par le réseau : fermée (404) et absente de `/auth/fournisseurs` sans
 *     `GOOGLE_CLIENT_ID`.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import jwt from "jsonwebtoken";
import pg from "pg";

import { BASE_CONFIGUREE } from "./circuit-d-essai.ts";
import { compteParGoogle, verificateurGoogle } from "./connexion-google.ts";

const CLIENT = "487-essai.apps.googleusercontent.com";

function paire(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256" } };
}

function signer(
  cle: KeyObject,
  kid: string,
  charge: Record<string, unknown>,
  options: jwt.SignOptions = {},
) {
  return jwt.sign(
    {
      sub: "1180000000001",
      email: "Samia@Exemple.tn",
      email_verified: true,
      name: "Samia Ben Ali",
      ...charge,
    },
    cle,
    {
      algorithm: "RS256",
      keyid: kid,
      issuer: "https://accounts.google.com",
      audience: CLIENT,
      expiresIn: "5m",
      ...options,
    },
  );
}

describe("le jeton de Google", () => {
  const a = paire("cle-a");
  const b = paire("cle-b");
  let publiees = [a.jwk];
  let lectures = 0;
  const verifier = verificateurGoogle(async () => {
    lectures++;
    return { cles: publiees, dureeMs: 60_000 };
  });

  it("un jeton bien signé, pour nous, d'une adresse prouvée : le profil, l'adresse en minuscules", async () => {
    const profil = await verifier(signer(a.privateKey, a.kid, {}), CLIENT);
    assert.deepEqual(profil, {
      sujet: "1180000000001",
      email: "samia@exemple.tn",
      nom: "Samia Ben Ali",
      faitAutorite: false,
    });
  });

  it("Google fait autorité sur ses propres adresses et sur celles d'un domaine qu'il tient, pas ailleurs", async () => {
    const autorite = async (charge: Record<string, unknown>) =>
      (await verifier(signer(a.privateKey, a.kid, charge), CLIENT))?.faitAutorite;
    assert.equal(await autorite({ email: "samia@gmail.com" }), true);
    assert.equal(await autorite({ email: "samia@exemple.tn", hd: "exemple.tn" }), true);
    assert.equal(await autorite({ email: "samia@exemple.tn" }), false);
    assert.equal(await autorite({ email: "samia@faux-gmail.com" }), false);
  });

  it("refuse un autre destinataire, un autre émetteur, un jeton expiré, une adresse non prouvée", async () => {
    assert.equal(
      await verifier(signer(a.privateKey, a.kid, {}, { audience: "autre-client" }), CLIENT),
      null,
    );
    assert.equal(
      await verifier(signer(a.privateKey, a.kid, {}, { issuer: "https://faux.example" }), CLIENT),
      null,
    );
    assert.equal(await verifier(signer(a.privateKey, a.kid, {}, { expiresIn: -10 }), CLIENT), null);
    assert.equal(
      await verifier(signer(a.privateKey, a.kid, { email_verified: false }), CLIENT),
      null,
    );
  });

  it("refuse une signature d'une autre clé, un jeton non signé, une chaîne quelconque", async () => {
    const intrus = paire("cle-a");
    assert.equal(await verifier(signer(intrus.privateKey, "cle-a", {}), CLIENT), null);
    const nonSigne = jwt.sign({ sub: "1", email: "x@y.tn", email_verified: true }, "", {
      algorithm: "none",
    });
    assert.equal(await verifier(nonSigne, CLIENT), null);
    assert.equal(await verifier("pas-un-jeton", CLIENT), null);
  });

  it("une clé que Google vient de tourner fait relire la liste une fois", async () => {
    const avant = lectures;
    publiees = [a.jwk, b.jwk];
    const profil = await verifier(signer(b.privateKey, b.kid, {}), CLIENT);
    assert.equal(profil?.email, "samia@exemple.tn");
    assert.equal(lectures, avant + 1);
    // Une clé que personne ne publie : une relecture, puis le refus.
    assert.equal(await verifier(signer(paire("cle-z").privateKey, "cle-z", {}), CLIENT), null);
  });
});

describe("le compte ouvert par Google", { skip: !BASE_CONFIGUREE }, () => {
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  /** Google fait autorité, et rien ne dit que la personne tenait déjà le compte. */
  const entrer = async (qui: { sujet?: string; email: string; nom?: string }, langue?: string) => {
    const r = await compteParGoogle(
      { sujet: randomUUID(), nom: null, faitAutorite: true, ...qui },
      langue,
      { courrier: false, porteur: { session: null, appareil: () => null } },
    );
    assert.ok(r.issue === "ouvert");
    return r;
  };

  after(async () => {
    await admin.end();
    const { fermerLePool } = await import("./db.ts");
    await fermerLePool();
  });

  const adresse = () => `google-${randomUUID()}@exemple.tn`;
  const lire = async (id: string) =>
    (
      await admin.query<{ motdepasse: boolean; prouvee: boolean; fermees: boolean; liens: number }>(
        `select u.encrypted_password is not null as motdepasse,
                u.adresse_confirmee_le is not null as prouvee,
                u.sessions_invalidees_le is not null as fermees,
                (select count(*)::int from auth.identites_externes i where i.user_id = u.id) as liens
           from auth.users u where u.id = $1`,
        [id],
      )
    ).rows[0]!;

  it("une adresse inconnue : le compte naît sans mot de passe, l'adresse prouvée", async () => {
    const email = adresse();
    const r = await entrer({ email, nom: "Sana" }, "fr");
    assert.equal(r.nouveau, true);
    assert.equal(r.utilisateur.email, email);
    assert.deepEqual(await lire(r.utilisateur.id), {
      motdepasse: false,
      prouvee: true,
      fermees: false,
      liens: 1,
    });
  });

  it("une adresse prouvée : le compte est rejoint, son mot de passe reste", async () => {
    const email = adresse();
    const { rows } = await admin.query<{ id: string }>(
      `insert into auth.users (email, encrypted_password, adresse_confirmee_le)
       values ($1, 'empreinte', now()) returning id`,
      [email],
    );
    const r = await entrer({ email });
    assert.equal(r.nouveau, false);
    assert.equal(r.utilisateur.id, rows[0]!.id);
    assert.deepEqual(await lire(rows[0]!.id), {
      motdepasse: true,
      prouvee: true,
      fermees: false,
      liens: 1,
    });
  });

  it("une adresse seulement déclarée : le mot de passe d'un inconnu tombe, ses sessions aussi", async () => {
    const email = adresse();
    const { rows } = await admin.query<{ id: string }>(
      `insert into auth.users (email, encrypted_password) values ($1, 'empreinte') returning id`,
      [email],
    );
    const r = await entrer({ email });
    assert.equal(r.utilisateur.id, rows[0]!.id);
    assert.deepEqual(await lire(rows[0]!.id), {
      motdepasse: false,
      prouvee: true,
      fermees: true,
      liens: 1,
    });
  });

  it("l'identifiant Google retrouve le compte, même quand l'adresse a changé chez Google", async () => {
    const sujet = randomUUID();
    const premier = await entrer({ sujet, email: adresse() }, "fr");
    const ensuite = await entrer({ sujet, email: adresse() }, "fr");
    assert.equal(ensuite.nouveau, false);
    assert.equal(ensuite.utilisateur.id, premier.utilisateur.id);
    assert.equal((await lire(premier.utilisateur.id)).liens, 1);
  });
});

describe(
  "la porte Google par le réseau, sans identifiant de client",
  { skip: !BASE_CONFIGUREE },
  () => {
    let base = "";
    let arret: (() => Promise<void>) | null = null;
    let avant: string | undefined;

    before(async () => {
      avant = process.env["GOOGLE_CLIENT_ID"];
      delete process.env["GOOGLE_CLIENT_ID"];
      const { app } = await import("./app.ts");
      const serveur = app.listen(0);
      await new Promise((resoudre) => serveur.once("listening", resoudre));
      base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
      arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));
    });

    after(async () => {
      if (avant !== undefined) process.env["GOOGLE_CLIENT_ID"] = avant;
      await arret?.();
    });

    it("le bouton n'est pas offert, et la porte est fermée", async () => {
      const f = await fetch(`${base}/auth/fournisseurs`);
      assert.deepEqual(await f.json(), { google: null });
      const r = await fetch(`${base}/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jeton: "x".repeat(40) }),
      });
      assert.equal(r.status, 404);
    });
  },
);
