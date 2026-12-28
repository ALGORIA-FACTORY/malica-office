/**
 * La question s'encode chez Google, avec le jeton de la machine : l'adresse, le modèle et la
 * dimension viennent de la base, aucune clé n'existe, et une panne se dit sans rien citer.
 *
 * Le fetch est simulé : aucune requête réelle ne part.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { AppelApi } from "../appel-local.ts";
import { empreinteDeLaQuestion } from "./corpus.ts";
import { EncodeurEnEchec, encoderUnTexte, type ReglageDeLEncodeur } from "./encodeur.ts";
import { oublierLeJeton } from "../lecture/acces-fournisseur.ts";
import { executerOutil, type ContexteDesOutils } from "../assistant/outils.ts";

const ENCODEUR: ReglageDeLEncodeur = {
  model: "encodeur-d-essai",
  dimensions: 3,
  url: "https://encodeur-prive.googleapis.com/v1/encodeur-d-essai:predict",
  delaiMs: 12_000,
};
const PAYEUR = { tenantId: "t", agent: "malica.corpus" };

const LOTS = new URL("../../../../../db/corpus/empreintes.mjs", import.meta.url).href;

const originale = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originale;
  oublierLeJeton();
});

/** Simule la machine (son jeton, ou aucun) et l'encodeur ; rend les appels partis à l'encodeur. */
function simuler(
  o: { values?: number[]; statut?: number; sansJeton?: boolean } = {},
): Array<{ url: string; init: RequestInit }> {
  const appels: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (entree: string, init: RequestInit) => {
    if (entree.includes("/computeMetadata/"))
      return o.sansJeton
        ? new Response("absent", { status: 404 })
        : new Response(JSON.stringify({ access_token: "jeton-secret-xyz", expires_in: 3600 }));
    appels.push({ url: entree, init });
    const embeddings = { values: o.values ?? [1, 0, 0], statistics: { token_count: 7 } };
    return new Response(JSON.stringify({ predictions: [{ embeddings }] }), {
      status: o.statut ?? 200,
    });
  }) as typeof fetch;
  return appels;
}

describe("l'encodeur du corpus", () => {
  it("envoie la question à l'adresse de la base, du côté « question », avec le jeton", async () => {
    const appels = simuler();
    const r = await encoder();
    assert.deepEqual(r.rendu, [1, 0, 0]);
    assert.equal(appels.length, 1);
    assert.equal(appels[0]!.url, ENCODEUR.url);
    assert.equal(
      (appels[0]!.init.headers as Record<string, string>)["authorization"],
      "Bearer jeton-secret-xyz",
    );
    assert.deepEqual(JSON.parse(String(appels[0]!.init.body)), {
      instances: [{ content: "taux de TVA ?", task_type: "RETRIEVAL_QUERY" }],
      parameters: { outputDimensionality: 3, autoTruncate: true },
    });
  });

  it("encode un texte de loi du côté « document », et ne le coupe jamais en silence", async () => {
    const appels = simuler();
    await encoderUnTexte("Article 7.", "document", ENCODEUR);
    const corps = JSON.parse(String(appels[0]!.init.body));
    assert.equal(corps.instances[0].task_type, "RETRIEVAL_DOCUMENT");
    assert.equal(corps.parameters.autoTruncate, false);
  });

  it("n'envoie rien sans jeton, ni hors de Google", async () => {
    let appels = simuler({ sansJeton: true });
    const classe = (e: unknown) =>
      e instanceof EncodeurEnEchec && e.classe === "encodeur_non_configure";
    await assert.rejects(() => encoderUnTexte("q", "question", ENCODEUR), classe);
    assert.equal(appels.length, 0);
    appels = simuler();
    const ailleurs = { ...ENCODEUR, url: "https://ailleurs.example/v1/m:predict" };
    await assert.rejects(() => encoderUnTexte("q", "question", ailleurs), classe);
    assert.equal(appels.length, 0);
  });

  it("un lot du corpus garde ce qui est payé, reprend un refus passager et rend l'erreur", async () => {
    const { encoder: encoderUnLot } = (await import(LOTS)) as {
      encoder: (
        textes: string[],
        cote: string,
        modele: object,
        attendre: () => Promise<void>,
      ) => Promise<Array<{ vecteur?: number[]; jetons?: number; erreur?: Error }>>;
    };
    let occupe = 2;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      if (url.includes("/computeMetadata/"))
        return new Response(JSON.stringify({ access_token: "jeton", expires_in: 3600 }));
      const texte = JSON.parse(String(init.body)).instances[0].content as string;
      if (texte === "occupé" && occupe-- > 0) return new Response("", { status: 429 });
      if (texte === "refusé") return new Response("", { status: 400 });
      const statistics = texte === "sans compte" ? {} : { token_count: 5 };
      return new Response(
        JSON.stringify({ predictions: [{ embeddings: { values: [1, 0, 0], statistics } }] }),
      );
    }) as typeof fetch;
    const { delaiMs, ...reste } = ENCODEUR;
    const rendus = await encoderUnLot(
      ["bon", "occupé", "refusé", "sans compte"],
      "document",
      { ...reste, delai_ms: delaiMs },
      async () => {},
    );
    assert.deepEqual(rendus.slice(0, 2), [
      { vecteur: [1, 0, 0], jetons: 5 },
      { vecteur: [1, 0, 0], jetons: 5 },
    ]);
    assert.match(String(rendus[2]!.erreur), /refusé \(400\)/);
    // Sans compte de jetons, aucun plafond ne mordrait.
    assert.match(String(rendus[3]!.erreur), /combien de jetons/);
  });

  /** Encode une question chez un journal qui rend, ou refuse ; dit ce qu'il a reçu et crié. */
  async function encoder(refus?: Error) {
    const lignes: Array<Record<string, unknown>> = [];
    const cris: string[] = [];
    const crier = console.error;
    console.error = (...a: unknown[]) => void cris.push(a.map(String).join(" "));
    const journal = {
      rpc: async (_: string, methode: string, args: unknown[]) => {
        if (methode !== "journaliserAgent") return ENCODEUR;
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
      model: ENCODEUR.model,
      role: "embedding",
      status: "ok",
      tokensIn: 7,
      tokensOut: 0,
      pieceId: null,
      erreur: null,
      coupe: false,
    };
    for (const values of [[1, 0, 0], [1]]) {
      simuler({ values });
      const r = await encoder();
      assert.equal(r.lignes.length, 1);
      const { latencyMs, ...ligne } = r.lignes[0]!;
      assert.equal(typeof latencyMs, "number");
      assert.deepEqual(ligne, attendue);
      // Une empreinte de mauvaise taille ne sert pas, mais elle a coûté.
      assert.equal(r.rendu instanceof EncodeurEnEchec, values.length !== 3);
    }
  });

  it("un journal qui refuse se crie, et la question aboutit", async () => {
    simuler();
    const r = await encoder(new Error("refus.ia.tarif_absent"));
    assert.deepEqual(r.rendu, [1, 0, 0]);
    assert.equal(r.cris.length, 1);
    assert.match(r.cris[0]!, /coût NON journalisé — agent malica\.corpus, modèle encodeur-d-essai/);
  });

  it("dit pourquoi l'encodage échoue, sans le jeton ni l'adresse", async () => {
    simuler({ statut: 404 });
    const { rendu } = await encoder();
    assert.ok(rendu instanceof EncodeurEnEchec);
    assert.match(rendu.diagnostic, /refusé \(HTTP 404\)/u);
    assert.doesNotMatch(rendu.diagnostic + rendu.message, /jeton-secret-xyz|encodeur-prive/u);
  });

  it("l'outil conseil_fiscal rend le diagnostic au modèle, sans rien d'autre", async () => {
    const ctx = {
      conseil: async () => {
        throw new EncodeurEnEchec(
          "corpus : encodage refusé (404) Bearer jeton-secret-xyz https://encodeur-prive.googleapis.com",
          "encodeur du corpus : refusé (HTTP 404) : vérifier l'accès",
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
      assert.match(texte, /HTTP 404.*vérifier l'accès/u);
      assert.doesNotMatch(texte, /jeton-secret-xyz|encodeur-prive/u);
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
