/**
 * RC-5 — la limite par appelant des portes `/rpc` et `/malica` : la clé, la
 * borne, le refus (clé traduisible + Retry-After), l'indépendance des appelants.
 * Sans base : une petite application express et des identités posées à la main.
 *
 *   node --experimental-strip-types --test src/limite-par-appelant.test.ts
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import express from "express";

import { MESSAGES } from "@malica/socle/messages";

import {
  cleDeLAppelant,
  entierDeLEnvironnement,
  limiteParAppelant,
  REFUS_TROP_D_APPELS,
} from "./limite-par-appelant.ts";

const requete = (p: Record<string, unknown>) => p as unknown as express.Request;

describe("entierDeLEnvironnement", () => {
  it("lit un entier strictement positif", () => {
    assert.equal(entierDeLEnvironnement("X", 7, { X: "42" }), 42);
    assert.equal(entierDeLEnvironnement("X", 7, { X: " 15 " }), 15);
  });
  it("retombe sur le défaut — jamais sur « sans limite » — quand le réglage manque ou est invalide", () => {
    for (const brut of [undefined, "", "0", "-3", "1.5", "abc", "1e3", "99999999999999999999"]) {
      assert.equal(entierDeLEnvironnement("X", 7, { X: brut }), 7, String(brut));
    }
  });
});

describe("cleDeLAppelant", () => {
  it("la clé d'API prime, puis la personne, puis l'adresse", () => {
    assert.equal(
      cleDeLAppelant(requete({ cleApi: { id: "k1" }, utilisateur: { id: "u1" }, ip: "1.2.3.4" })),
      "cle:k1",
    );
    assert.equal(
      cleDeLAppelant(requete({ utilisateur: { id: "u1" }, ip: "1.2.3.4" })),
      "personne:u1",
    );
    assert.equal(cleDeLAppelant(requete({ ip: "1.2.3.4" })), "ip:1.2.3.4");
  });
  it("l'adresse IPv6 est réduite à son préfixe : changer les derniers bits ne change pas de compteur", () => {
    const a = cleDeLAppelant(requete({ ip: "2001:db8:1:2:aaaa:bbbb:cccc:dddd" }));
    const b = cleDeLAppelant(requete({ ip: "2001:db8:1:2:1111:2222:3333:4444" }));
    const autre = cleDeLAppelant(requete({ ip: "2001:db8:9:9:1111:2222:3333:4444" }));
    assert.equal(a, b);
    assert.notEqual(a, autre);
  });
});

describe("limiteParAppelant", () => {
  let serveur: ReturnType<typeof express.application.listen>;
  let base = "";

  before(async () => {
    const app = express();
    app.set("trust proxy", 1);
    // L'identité vient d'un en-tête d'essai : le vrai intergiciel d'identité est posé AVANT en production.
    app.use((req, _res, next) => {
      const personne = req.headers["x-personne"];
      const cle = req.headers["x-cle"];
      if (typeof personne === "string") req.utilisateur = { id: personne, email: "x@essai.local" };
      if (typeof cle === "string") {
        req.cleApi = { id: cle, tenantId: "t", portees: [], auNomDe: personne as string };
      }
      next();
    });
    app.use("/a", limiteParAppelant({ porte: "a", parMinute: 3 }));
    app.use("/b", limiteParAppelant({ porte: "b", parMinute: 3 }));
    app.get(["/a", "/b"], (_req, res) => res.json({ ok: true }));
    serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => serveur.close(() => r())));

  const appeler = (chemin: string, en: Record<string, string>) =>
    fetch(`${base}${chemin}`, { headers: en });

  it("laisse passer jusqu'à la borne, puis refuse en 429 avec une clé et Retry-After", async () => {
    const en = { "x-personne": "p-borne" };
    for (let i = 0; i < 3; i += 1)
      assert.equal((await appeler("/a", en)).status, 200, `appel ${i + 1}`);
    const refuse = await appeler("/a", en);
    assert.equal(refuse.status, 429);
    assert.deepEqual(await refuse.json(), { erreur: REFUS_TROP_D_APPELS });
    assert.ok(Number(refuse.headers.get("retry-after")) > 0);
  });

  it("chaque personne a son compteur : l'une épuisée, l'autre passe", async () => {
    const epuisee = { "x-personne": "p-epuisee" };
    for (let i = 0; i < 4; i += 1) await appeler("/a", epuisee);
    assert.equal((await appeler("/a", epuisee)).status, 429);
    assert.equal((await appeler("/a", { "x-personne": "p-voisine" })).status, 200);
  });

  it("une clé d'API a son propre compteur, distinct de celui de la personne qui l'a créée", async () => {
    const cle = { "x-personne": "p-createur", "x-cle": "k-cabinet" };
    for (let i = 0; i < 4; i += 1) await appeler("/a", cle);
    assert.equal((await appeler("/a", cle)).status, 429);
    assert.equal((await appeler("/a", { "x-personne": "p-createur" })).status, 200);
  });

  it("deux portes ne partagent pas leur compteur", async () => {
    const en = { "x-personne": "p-deux-portes" };
    for (let i = 0; i < 4; i += 1) await appeler("/a", en);
    assert.equal((await appeler("/a", en)).status, 429);
    assert.equal((await appeler("/b", en)).status, 200);
  });

  it("sans identité, le repli est l'adresse IP", async () => {
    const en = { "x-forwarded-for": "198.51.100.7" };
    for (let i = 0; i < 4; i += 1) await appeler("/a", en);
    assert.equal((await appeler("/a", en)).status, 429);
    assert.equal((await appeler("/a", { "x-forwarded-for": "198.51.100.8" })).status, 200);
  });
});

describe("le refus se traduit", () => {
  it("la clé du refus existe en français, en anglais et en arabe", () => {
    for (const langue of ["fr", "en", "ar"] as const) {
      const dit = (MESSAGES[langue] as Record<string, string>)[REFUS_TROP_D_APPELS];
      assert.ok(dit && dit.length > 10, langue);
    }
  });
});
