/**
 * AST-01 — l'assistant répondait « erreur côté serveur » parce que l'adresse de
 * l'encodeur se doublait : `QWEN_BASE_URL` de `infra/env.exemple` porte déjà
 * `/compatible-mode/v1`, et `corpus.ts` l'ajoutait une seconde fois (404).
 *
 * Le fetch est simulé : aucune requête réelle ne part.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { AppelApi } from "../appel-local.ts";
import { EncodeurEnEchec, empreinteDeLaQuestion } from "./corpus.ts";
import { origineQwen } from "@malica/socle/origine-qwen";
import { executerOutil, type ContexteDesOutils } from "../assistant/outils.ts";

const FINALE = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/embeddings";

const api = {
  rpc: async () => ({ model: "text-embedding-v4", dimensions: 3 }),
} as unknown as AppelApi;

const originale = globalThis.fetch;
const env = { base: process.env["QWEN_BASE_URL"], cle: process.env["QWEN_API_KEY"] };

afterEach(() => {
  globalThis.fetch = originale;
  for (const [nom, v] of [
    ["QWEN_BASE_URL", env.base],
    ["QWEN_API_KEY", env.cle],
  ] as const) {
    if (v === undefined) delete process.env[nom];
    else process.env[nom] = v;
  }
});

function simuler(statut = 200): string[] {
  const appels: string[] = [];
  globalThis.fetch = (async (entree: string | URL | Request) => {
    appels.push(
      typeof entree === "string" ? entree : entree instanceof URL ? entree.href : entree.url,
    );
    return statut === 200
      ? new Response(JSON.stringify({ data: [{ embedding: [1, 0, 0] }] }), { status: 200 })
      : new Response("introuvable", { status: statut });
  }) as typeof fetch;
  return appels;
}

describe("l'adresse de l'encodeur du corpus", () => {
  for (const base of [
    "https://dashscope-intl.aliyuncs.com",
    "https://dashscope-intl.aliyuncs.com/",
    "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/",
    "https://dashscope-intl.aliyuncs.com/compatible-mode",
  ]) {
    it(`reste unique avec QWEN_BASE_URL = ${base}`, async () => {
      process.env["QWEN_BASE_URL"] = base;
      process.env["QWEN_API_KEY"] = "cle-d-essai";
      const appels = simuler();
      await empreinteDeLaQuestion(api, "taux de TVA ?");
      assert.deepEqual(appels, [FINALE]);
    });
  }

  it("a un seul point de normalisation, partagé", () => {
    assert.equal(
      origineQwen("https://h.example/compatible-mode/v1/"),
      origineQwen("https://h.example"),
    );
  });

  it("dit pourquoi l'encodage échoue, sans la clé ni l'adresse", async () => {
    process.env["QWEN_BASE_URL"] = "https://dashscope-intl.aliyuncs.com";
    process.env["QWEN_API_KEY"] = "cle-secrete-xyz";
    simuler(404);
    await assert.rejects(
      () => empreinteDeLaQuestion(api, "q"),
      (e: unknown) => {
        assert.ok(e instanceof EncodeurEnEchec);
        assert.match(e.diagnostic, /refusé \(HTTP 404\).*QWEN_BASE_URL/u);
        assert.doesNotMatch(e.diagnostic, /cle-secrete-xyz|dashscope/u);
        return true;
      },
    );
  });

  it("l'outil conseil_fiscal rend le diagnostic au modèle, sans rien d'autre", async () => {
    const ctx = {
      conseil: async () => {
        throw new EncodeurEnEchec(
          "corpus : encodage refusé (404) Bearer cle-secrete-xyz https://dashscope-intl.aliyuncs.com",
          "encodeur du corpus : refusé (HTTP 404) : vérifier QWEN_BASE_URL",
          "encodeur_refus_http",
          { statut: 404 },
        );
      },
    } as unknown as ContexteDesOutils;
    const bruit = console.error;
    console.error = () => {};
    try {
      const r = await executerOutil(ctx, "conseil_fiscal", { question: "taux de TVA ?" });
      const texte = JSON.stringify(r);
      assert.match(texte, /HTTP 404.*QWEN_BASE_URL/u);
      assert.doesNotMatch(texte, /cle-secrete-xyz|dashscope/u);
    } finally {
      console.error = bruit;
    }
  });

  it("une panne sans diagnostic garde le message d'avant", async () => {
    const ctx = {
      conseil: async () => {
        throw new Error("boum");
      },
    } as unknown as ContexteDesOutils;
    const bruit = console.error;
    console.error = () => {};
    try {
      const r = await executerOutil(ctx, "conseil_fiscal", { question: "taux de TVA ?" });
      assert.match(JSON.stringify(r), /La lecture a échoué côté serveur\. Dis à la personne/u);
    } finally {
      console.error = bruit;
    }
  });
});
