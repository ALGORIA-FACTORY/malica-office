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

const PAYEUR = { tenantId: "t", agent: "malica.corpus" };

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
      await empreinteDeLaQuestion(api, PAYEUR, "taux de TVA ?");
      assert.deepEqual(appels, [FINALE]);
    });
  }

  /** Encode une question chez un journal qui rend, ou refuse ; dit ce qu'il a reçu et crié. */
  async function encoder(embedding: number[], refus?: Error) {
    process.env["QWEN_BASE_URL"] = "https://h.example";
    process.env["QWEN_API_KEY"] = "cle-d-essai";
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: [{ embedding }], usage: { prompt_tokens: 7 } }), {
        status: 200,
      })) as typeof fetch;
    const lignes: Array<Record<string, unknown>> = [];
    const cris: string[] = [];
    const crier = console.error;
    console.error = (...a: unknown[]) => void cris.push(a.map(String).join(" "));
    const journal = {
      rpc: async (_: string, methode: string, args: unknown[]) => {
        if (methode !== "journaliserAgent") return { model: "text-embedding-v4", dimensions: 3 };
        lignes.push(args[0] as Record<string, unknown>);
        if (refus) throw refus;
        return "ligne";
      },
    } as unknown as AppelApi;
    try {
      const rendu = await empreinteDeLaQuestion(journal, PAYEUR, "taux de TVA ?").catch(
        (e: Error) => e,
      );
      return { rendu, lignes, cris };
    } finally {
      console.error = crier;
    }
  }

  it("se paie : une ligne au journal, chez qui demande, au rôle de l'encodeur", async () => {
    const attendue = {
      ...PAYEUR,
      model: "text-embedding-v4",
      role: "embedding",
      status: "ok",
      tokensIn: 7,
      tokensOut: 0,
      pieceId: null,
      erreur: null,
      coupe: false,
    };
    for (const vecteur of [[1, 0, 0], [1]]) {
      const r = await encoder(vecteur);
      assert.equal(r.lignes.length, 1);
      const { latencyMs, ...ligne } = r.lignes[0]!;
      assert.equal(typeof latencyMs, "number");
      assert.deepEqual(ligne, attendue);
      // Une empreinte de mauvaise taille ne sert pas, mais elle a coûté.
      assert.equal(r.rendu instanceof EncodeurEnEchec, vecteur.length !== 3);
    }
  });

  it("un journal qui refuse se crie, et la question aboutit", async () => {
    const r = await encoder([1, 0, 0], new Error("refus.ia.tarif_absent"));
    assert.deepEqual(r.rendu, [1, 0, 0]);
    assert.equal(r.cris.length, 1);
    assert.match(
      r.cris[0]!,
      /coût NON journalisé — agent malica\.corpus, modèle text-embedding-v4/,
    );
  });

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
      () => empreinteDeLaQuestion(api, PAYEUR, "q"),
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
