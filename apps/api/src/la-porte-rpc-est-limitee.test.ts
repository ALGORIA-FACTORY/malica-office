/**
 * RC-5 — l'application réelle : `POST /rpc` et `/malica` refusent en 429 au-delà
 * de la borne par appelant, sans toucher aux autres personnes ni aux appels
 * normaux. Les bornes sont posées PAR L'ENVIRONNEMENT avant le chargement de
 * l'application, comme en production (`RPC_APPELS_PAR_MINUTE`,
 * `MALICA_APPELS_PAR_MINUTE`).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test --test-concurrency=1 src/la-porte-rpc-est-limitee.test.ts
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { creerCompte, emettreJeton, type Utilisateur } from "./auth.ts";
import { fermerLePool } from "./db.ts";
import { REFUS_TROP_D_APPELS } from "./limite-par-appelant.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

const BORNE_RPC = 4;
const BORNE_MALICA = 3;

describe(
  "la porte /rpc et la porte /malica sont limitées par appelant",
  { skip: !BASE_CONFIGUREE },
  () => {
    const marque = `rc5-${Date.now()}`;
    let base = "";
    let arret: (() => Promise<void>) | null = null;
    let a: Utilisateur;
    let b: Utilisateur;
    const avant = {
      rpc: process.env["RPC_APPELS_PAR_MINUTE"],
      malica: process.env["MALICA_APPELS_PAR_MINUTE"],
    };

    const jeton = (u: Utilisateur) => `Bearer ${emettreJeton(u, new Date())}`;
    const rpc = (u: Utilisateur) =>
      fetch(`${base}/rpc`, {
        method: "POST",
        headers: { authorization: jeton(u), "content-type": "application/json" },
        body: JSON.stringify({ depot: "identite", methode: "listMyOrganizations", args: [] }),
      });
    const malica = (u: Utilisateur) =>
      fetch(`${base}/malica/pv`, {
        method: "POST",
        headers: { authorization: jeton(u), "content-type": "application/json" },
        // Saisie refusée (400) avant tout travail : on ne mesure que la porte.
        body: JSON.stringify({}),
      });

    before(async () => {
      process.env["RPC_APPELS_PAR_MINUTE"] = String(BORNE_RPC);
      process.env["MALICA_APPELS_PAR_MINUTE"] = String(BORNE_MALICA);
      const { app } = await import("./app.ts");
      const serveur = app.listen(0);
      await new Promise((r) => serveur.once("listening", r));
      base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
      arret = () => new Promise<void>((r) => serveur.close(() => r()));
      const mdp = "MotDePasseTresLong2026!";
      const [x, y] = await Promise.all([
        creerCompte(`a-${marque}@essai.local`, mdp),
        creerCompte(`b-${marque}@essai.local`, mdp),
      ]);
      assert.ok(x && y);
      a = x;
      b = y;
    });

    after(async () => {
      for (const [nom, v] of [
        ["RPC_APPELS_PAR_MINUTE", avant.rpc],
        ["MALICA_APPELS_PAR_MINUTE", avant.malica],
      ] as const) {
        if (v === undefined) delete process.env[nom];
        else process.env[nom] = v;
      }
      await arret?.();
      await fermerLePool();
    });

    it("/rpc : les appels normaux passent, le suivant est refusé en 429 lisible, un voisin passe", async () => {
      for (let i = 0; i < BORNE_RPC; i += 1) {
        const r = await rpc(a);
        assert.equal(r.status, 200, `appel ${i + 1} : ${await r.text()}`);
      }
      const refuse = await rpc(a);
      assert.equal(refuse.status, 429);
      assert.deepEqual(await refuse.json(), { erreur: REFUS_TROP_D_APPELS });
      assert.ok(Number(refuse.headers.get("retry-after")) > 0);
      assert.equal((await rpc(b)).status, 200);
    });

    it("/malica : au-delà de la borne, 429 ; en deçà, la route répond comme avant", async () => {
      for (let i = 0; i < BORNE_MALICA; i += 1) {
        const r = await malica(b);
        assert.equal(r.status, 400, `appel ${i + 1}`);
        assert.deepEqual(await r.json(), { erreur: "refus.saisie.mal_formee" });
      }
      const refuse = await malica(b);
      assert.equal(refuse.status, 429);
      assert.deepEqual(await refuse.json(), { erreur: REFUS_TROP_D_APPELS });
    });

    it("/malica et /rpc ne partagent pas leur compteur", async () => {
      // `b` a épuisé /malica ci-dessus ; sa porte /rpc est entière (un seul appel y a été fait).
      assert.equal((await rpc(b)).status, 200);
    });

    it("sans identité : 401, avant la limite — l'inconnu ne consomme le compteur de personne", async () => {
      const r = await fetch(`${base}/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ depot: "identite", methode: "listMyOrganizations", args: [] }),
      });
      assert.equal(r.status, 401);
    });
  },
);
