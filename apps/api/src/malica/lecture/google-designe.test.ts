/**
 * Google désigne : ce que le serveur accepte de la base, et ce qu'il envoie.
 *
 * Sans base ni réseau : la chaîne vient telle que `public.designation_chaine` la rend, `fetch` est
 * remplacé.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import type { PageToken } from "./token-plan.ts";
import { oublierLeJeton } from "./acces-fournisseur.ts";
import { lireLaChaine } from "./designation.ts";
import { envoyerAGemini } from "./gemini.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { runVisionRead } from "./vision.ts";

const URL_GOOGLE = "https://aiplatform.eu.rep.googleapis.com/v1/m/gemini-essai:generateContent";
const MAILLON = {
  rang: 1,
  fournisseur: "vertex-eu",
  modele: "gemini-essai",
  role: "chat",
  periode: "mois",
  plafond: 5,
  depense: 0,
  epuise: false,
  protocole: "gemini",
  url: URL_GOOGLE,
  acces: "gcp",
  cle_env: null,
  delai_ms: 90_000,
};
const reponse = (texte: string, fin = "STOP") => ({
  candidates: [
    {
      finishReason: fin,
      content: { parts: [{ text: "réflexion", thought: true }, { text: texte }] },
    },
  ],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 5 },
});

describe("la chaîne accepte Google, et seulement avec un accès sûr", () => {
  it("lit l'adresse, l'accès et le délai", () => {
    assert.deepEqual(lireLaChaine([MAILLON])[0]!.gemini, {
      url: URL_GOOGLE,
      acces: { acces: "gcp" },
      delaiMs: 90_000,
    });
  });

  it("refuse un jeton de la machine hors de Google, http, un autre protocole, un délai absent", () => {
    for (const tort of [
      { url: "https://exemple.invalid/x" },
      { url: URL_GOOGLE.replace("https", "http") },
      { protocole: "openai" },
      { delai_ms: null },
      { acces: "cle", cle_env: "JWT_SECRET" },
    ])
      assert.throws(() => lireLaChaine([{ ...MAILLON, ...tort }]), /designation\.chaine_illisible/);
  });
});

describe("l'appel", () => {
  it("rend le texte sans la réflexion, compte la réflexion en sortie, dit une réponse coupée", async () => {
    const r = await envoyerAGemini({
      url: URL_GOOGLE,
      acces: "gcp",
      secret: "jeton",
      corps: {},
      fetch: async () => Response.json(reponse("{}", "MAX_TOKENS")),
    });
    assert.deepEqual([r.answer, r.tokensIn, r.tokensOut, r.coupee], ["{}", 100, 15, true]);
  });

  it("sans secret, rien ne part", async () => {
    await assert.rejects(
      envoyerAGemini({
        url: URL_GOOGLE,
        acces: "gcp",
        secret: undefined,
        corps: {},
        fetch: () => assert.fail("rien ne devait partir"),
      }),
      /accès absent/,
    );
  });
});

describe("la lecture désigne par Google", () => {
  const vrai = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = vrai;
    oublierLeJeton();
  });

  it("avec le jeton de la machine, la même invite, et la page jamais envoyée", async () => {
    const envois: Array<{ url: string; auth: string | null; corps: string }> = [];
    globalThis.fetch = async (cible, init) => {
      const url = String(cible);
      if (url.startsWith("http://169.254.169.254/"))
        return Response.json({ access_token: "jeton-machine", expires_in: 3600 });
      const auth = new Headers(init?.headers).get("authorization");
      envois.push({ url, auth, corps: String(init?.body) });
      return Response.json(reponse('{"totals":{"ttc":{"page":1,"ordinal":1}}}'));
    };
    const lecture = await runVisionRead({
      envoi: porteDEnvoi("texte"),
      dataUrl: "data:image/png;base64,",
      tokens: ["TOTAL", "100,000"].map((text, ordinal) => ({
        page: 1,
        ordinal,
        text,
        x0: 0.1 + ordinal * 0.2,
        y0: 0.1,
        x1: 0.2 + ordinal * 0.2,
        y1: 0.12,
      })) as PageToken[],
      releveur: "pdf-text",
      taxCodes: [],
      designation: { chaine: async () => lireLaChaine([MAILLON]) },
    });
    assert.equal(envois.length, 1);
    assert.equal(lecture.selection.totals?.ttc?.ordinal, 1, "ce que Google désigne est lu");
    assert.equal(envois[0]!.url, URL_GOOGLE);
    assert.equal(envois[0]!.auth, "Bearer jeton-machine");
    assert.match(envois[0]!.corps, /TOTAL/);
    assert.doesNotMatch(envois[0]!.corps, /inlineData/);
  });
});
