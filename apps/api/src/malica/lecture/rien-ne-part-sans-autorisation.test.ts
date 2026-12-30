/**
 * Le réglage d'envoi de l'organisation tient sur TOUS les envois de la lecture : Google, la
 * chaîne de désignation (Claude, DeepSeek), le départage de la carte fiscale. (Les zones
 * sont éprouvées dans `zones-par-ia.test.ts`.)
 *
 * Toutes les clés sont posées et le réseau est remplacé par un relevé des hôtes demandés : ce qui
 * est mesuré est ce qui SERAIT parti, pas ce qu'une variable absente empêchait.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";

import { chaineDeBanc } from "./designation.ts";
import { EnvoiNonAutorise, porteDEnvoi } from "./envoi-externe.ts";
import { refermerLeCoupeCircuit } from "./paddle.ts";
import { imageGrise, pdfDEssai, pleinePage } from "./pdf-d-essai.ts";
import { googleDEssai } from "./lectures-d-essai.ts";
import type { PageToken } from "./token-plan.ts";
import { relever, runVisionRead } from "./vision.ts";

const CLES = {
  OCR_URL: "http://ocr.invalid",
  ANTHROPIC_API_KEY: "cle-d-essai",
  DEEPSEEK_API_KEY: "cle-d-essai",
};
const PLAN: PageToken[] = [
  { page: 1, ordinal: 0, text: "ATLAS", x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.12 },
];
const IMAGE = { dataUrl: "data:image/png;base64,AA==", mime: "image/png", cote: 1600 };

describe("rien ne part sans autorisation", () => {
  const vraiFetch = globalThis.fetch;
  const avant = new Map(Object.keys(CLES).map((c) => [c, process.env[c]]));
  let hotes: string[] = [];

  beforeEach(() => {
    Object.assign(process.env, CLES);
    hotes = [];
    // PaddleOCR est TOMBÉ (500) : la situation où la page bascule chez Google.
    globalThis.fetch = (async (url: string | URL | Request) => {
      const hote = new URL(String(url instanceof Request ? url.url : url)).host;
      if (hote === "ocr.invalid") return new Response("", { status: 500 });
      hotes.push(hote);
      return new Response("", { status: 400 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = vraiFetch;
    refermerLeCoupeCircuit();
    for (const [c, v] of avant)
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
  });

  const designer = (niveau: string) =>
    runVisionRead({
      dataUrl: "data:,",
      tokens: PLAN,
      taxCodes: [],
      envoi: porteDEnvoi(niveau),
      designation: { chaine: async () => chaineDeBanc("anthropic", "claude-sonnet-5-5") },
    });

  it("l'image : elle ne part qu'au niveau texte_et_image", async () => {
    const google = googleDEssai(async () => {
      hotes.push("google");
      return PLAN;
    });
    for (const niveau of ["aucun", "texte"]) {
      await assert.rejects(relever({ ...IMAGE, google, envoi: porteDEnvoi(niveau) }));
      assert.deepEqual(hotes, [], niveau);
    }
    // Une porte oubliée par l'appelant n'envoie rien non plus.
    await assert.rejects(relever({ ...IMAGE, google }));
    assert.deepEqual(hotes, []);
    await relever({ ...IMAGE, google, envoi: porteDEnvoi("texte_et_image") });
    assert.deepEqual(hotes, ["google"]);
  });

  it("l'envoi coupé, le lecteur local lit la photo ; s'il manque, un code le dit", async () => {
    const lignes = (textes: string[]) =>
      textes.map((texte, i) => ({ texte, boite: [0.1, i / 10, 0.3, i / 10 + 0.02], confiance: 1 }));
    let page: string[] = [];
    let service = true;
    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = new URL(String(url instanceof Request ? url.url : url));
      if (u.host !== "ocr.invalid") hotes.push(u.host);
      if (!service || u.pathname !== "/lire") return new Response("", { status: 500 });
      return new Response(`${JSON.stringify({ vague: 2, lignes: lignes(page) })}\n`);
    }) as typeof fetch;

    for (const niveau of ["aucun", "texte"]) {
      const envoi = porteDEnvoi(niveau);
      page = ["ATLAS"];
      service = true;
      const lu = await relever({ ...IMAGE, envoi });
      assert.deepEqual([lu.lecteur, lu.tokens.map((t) => t.text)], ["paddle", ["ATLAS"]], niveau);
      page = [];
      await assert.rejects(relever({ ...IMAGE, envoi }), /^Error: lecture\.page_muette$/u);
      service = false;
      await assert.rejects(relever({ ...IMAGE, envoi }), /lecture\.lecteur_indisponible/u);
      delete process.env["OCR_URL"];
      await assert.rejects(relever({ ...IMAGE, envoi }), /lecture\.lecteur_indisponible/u);
      process.env["OCR_URL"] = CLES.OCR_URL;
    }
    assert.deepEqual(hotes, []);
  });

  it("l'envoi coupé, une page muette ne fait pas perdre les pages que le lecteur local a lues", async () => {
    const scan = { contenu: pleinePage("Im0"), images: { Im0: imageGrise() } };
    let appels = 0;
    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = new URL(String(url instanceof Request ? url.url : url));
      if (u.host !== "ocr.invalid") hotes.push(u.host);
      if (u.pathname !== "/lire") return new Response("", { status: 500 });
      appels += 1;
      const lue = [{ texte: "ATLAS", boite: [0.1, 0.1, 0.3, 0.12], confiance: 1 }];
      return new Response(`${JSON.stringify({ vague: 2, lignes: appels === 1 ? lue : [] })}\n`);
    }) as typeof fetch;
    const lu = await relever({
      dataUrl: "data:,",
      mime: "application/pdf",
      bytes: pdfDEssai([scan, scan]),
      cote: 1600,
      pagesMax: REGLES_DE_LECTURE_D_ESSAI.pagesMax,
      reglagesDuPdf: REGLES_DE_LECTURE_D_ESSAI.pdf,
      envoi: porteDEnvoi("texte"),
    });
    assert.deepEqual([lu.tokens.map((t) => t.text), lu.pagesNonLues], [["ATLAS"], 1]);
    assert.deepEqual(hotes, []);
  });

  it("le texte : au niveau aucun, le moteur reste seul et la lecture aboutit sans rien affirmer", async () => {
    const lu = await designer("aucun");
    assert.deepEqual(hotes, []);
    assert.equal(lu.sansModele, "arret.envoi_non_autorise");
    assert.equal(lu.selection.totals.ttc, null);
    assert.equal(lu.tokens.length, PLAN.length, "le relevé, lui, est rendu");
  });

  it("le texte : aux niveaux texte et texte_et_image, le désignateur est appelé", async () => {
    for (const niveau of ["texte", "texte_et_image"]) {
      hotes = [];
      await assert.rejects(designer(niveau));
      assert.deepEqual(hotes, ["api.anthropic.com"], niveau);
    }
  });

  it("la porte refuse d'elle-même, sans exécuter l'appel ; un niveau inconnu est une erreur", async () => {
    let execute = false;
    await assert.rejects(
      porteDEnvoi("texte").envoyer("image", async () => {
        execute = true;
      }),
      EnvoiNonAutorise,
    );
    assert.equal(execute, false);
    for (const n of [null, undefined, "", "tout", "toString"])
      assert.throws(() => porteDEnvoi(n), /niveau inconnu/);
  });
});
