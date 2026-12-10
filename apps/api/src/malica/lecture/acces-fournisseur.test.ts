/**
 * L'accès à un fournisseur d'IA branché par la tour : seul un secret d'IA part, et seulement là
 * où il doit aller. Sans réseau : `fetch` est injecté.
 *
 *   node --experimental-strip-types --test src/malica/lecture/acces-fournisseur.test.ts
 */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  estChezGoogle,
  estUneCleDIa,
  oublierLeJeton,
  secretDuFournisseur,
} from "./acces-fournisseur.ts";

const GOOGLE = "https://aiplatform.eu.rep.googleapis.com/v1/projects/p/locations/eu/x";

describe("une clé ne se nomme que parmi les clés d'IA", () => {
  it("les deux d'avant le registre, et IA_…_API_KEY", () => {
    for (const n of [
      "ANTHROPIC_API_KEY",
      "DEEPSEEK_API_KEY",
      "IA_MISTRAL_API_KEY",
      "IA_OPEN_AI_API_KEY",
    ])
      assert.ok(estUneCleDIa(n), n);
  });
  it("jamais une autre", () => {
    for (const n of [
      "BREVO_API_KEY",
      "JWT_SECRET",
      "DATABASE_URL",
      "IA_API_KEY",
      "ia_x_api_key",
      "IA_X_API_KEY_2",
    ])
      assert.ok(!estUneCleDIa(n), n);
  });
  it("la valeur se lit dans l'environnement ; un nom refusé rend undefined, même s'il existe", async () => {
    const env = { IA_MISTRAL_API_KEY: " k1 ", BREVO_API_KEY: "secret" };
    assert.equal(
      await secretDuFournisseur({ acces: "cle", cleEnv: "IA_MISTRAL_API_KEY" }, GOOGLE, { env }),
      "k1",
    );
    assert.equal(
      await secretDuFournisseur({ acces: "cle", cleEnv: "BREVO_API_KEY" }, GOOGLE, { env }),
      undefined,
    );
    assert.equal(
      await secretDuFournisseur({ acces: "cle", cleEnv: "DEEPSEEK_API_KEY" }, GOOGLE, { env }),
      undefined,
    );
  });
});

describe("le jeton de la machine ne part que vers Google", () => {
  beforeEach(oublierLeJeton);

  it("hôtes", () => {
    assert.ok(estChezGoogle(GOOGLE));
    assert.ok(
      estChezGoogle("https://generativelanguage.googleapis.com/v1beta/models/m:generateContent"),
    );
    assert.ok(!estChezGoogle("http://aiplatform.googleapis.com/x"));
    assert.ok(!estChezGoogle("https://googleapis.com.example.com/x"));
    assert.ok(!estChezGoogle("https://evilgoogleapis.com/x"));
    assert.ok(!estChezGoogle("pas une url"));
  });

  it("hors de Google : le serveur de métadonnées n'est même pas interrogé", async () => {
    const fetch = (() => assert.fail("aucun appel attendu")) as typeof globalThis.fetch;
    assert.equal(
      await secretDuFournisseur({ acces: "gcp" }, "https://api.example.com/x", { fetch }),
      undefined,
    );
  });

  it("le jeton se lit au serveur de métadonnées, se garde, et se renouvelle avant d'expirer", async () => {
    let appels = 0;
    const fetch = ((url: string | URL | Request, init?: RequestInit) => {
      appels += 1;
      assert.match(String(url), /^http:\/\/169\.254\.169\.254\/computeMetadata\/v1\//);
      assert.equal((init?.headers as Record<string, string>)["Metadata-Flavor"], "Google");
      return Promise.resolve(
        Response.json({ access_token: `j${String(appels)}`, expires_in: 3600 }),
      );
    }) as typeof globalThis.fetch;
    let t = 1_000_000;
    const maintenant = () => t;
    assert.equal(await secretDuFournisseur({ acces: "gcp" }, GOOGLE, { fetch, maintenant }), "j1");
    t += 30 * 60_000;
    assert.equal(await secretDuFournisseur({ acces: "gcp" }, GOOGLE, { fetch, maintenant }), "j1");
    t += 29 * 60_000;
    assert.equal(await secretDuFournisseur({ acces: "gcp" }, GOOGLE, { fetch, maintenant }), "j2");
  });

  it("hors de Google Cloud (pas de serveur de métadonnées) : undefined, jamais une exception", async () => {
    const fetch = (() => Promise.reject(new Error("ECONNREFUSED"))) as typeof globalThis.fetch;
    assert.equal(await secretDuFournisseur({ acces: "gcp" }, GOOGLE, { fetch }), undefined);
  });
});
