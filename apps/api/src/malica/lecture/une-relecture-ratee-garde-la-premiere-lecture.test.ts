/**
 * Une pièce hors facture relue sous les bornes de sa grille.
 *
 * Audit du 25 décembre 2026 (B-02) : elle gardait l'identité de son PREMIER lecteur alors qu'un
 * autre l'avait relue — ses mots passaient pour ceux de l'OCR — et une panne pendant la relecture
 * lui faisait perdre sa première lecture, pourtant valide.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { imageGrise, pdfDEssai, pleinePage } from "./pdf-d-essai.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { googleDEssai } from "./lectures-d-essai.ts";
import { runVisionRead } from "./vision.ts";

const FETCH_D_ORIGINE = globalThis.fetch;
const AVANT = process.env["OCR_URL"];
afterEach(() => {
  globalThis.fetch = FETCH_D_ORIGINE;
  if (AVANT === undefined) delete process.env["OCR_URL"];
  else process.env["OCR_URL"] = AVANT;
});

const cinqPages = pdfDEssai(
  Array.from({ length: 5 }, () => ({
    contenu: pleinePage("Im0"),
    images: { Im0: imageGrise() },
  })),
);
const ligneLue = (texte: string, modele = "paddleocr-essai") =>
  new Response(
    `${JSON.stringify({
      vague: 2,
      lignes: [{ texte, boite: [0.1, 0.05, 0.6, 0.08], confiance: 0.98 }],
      modele,
    })}\n`,
  );
const page = () => ligneLue("FACTURE 12 total 60,500");

type Params = Parameters<typeof runVisionRead>[0];
const lire = (params: Partial<Params>) =>
  runVisionRead({
    dataUrl: "data:,",
    mime: "application/pdf",
    bytes: cinqPages,
    taxCodes: [],
    pagesMax: 3,
    cote: REGLES_DE_LECTURE_D_ESSAI.cotes.lecture,
    reglagesDuPdf: REGLES_DE_LECTURE_D_ESSAI.pdf,
    envoi: porteDEnvoi("texte_et_image"),
    ...params,
  });

describe("la relecture sous les bornes de la grille", () => {
  const horsFacture: Partial<Params> = {
    pagesMax: 5,
    grilleHorsFacture: async () => "releve_bancaire",
    bornesDeLaGrille: async () => ({ cote: 4000, cadrer: true, pagesMax: 5 }),
  };

  it("porte l'identité du lecteur qui a relu", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    let relit = false;
    globalThis.fetch = (async () =>
      relit ? ligneLue("SOLDE 60,500", "paddleocr-relu") : page()) as typeof fetch;
    const lu = await lire({
      ...horsFacture,
      grilleHorsFacture: async () => {
        relit = true;
        return "releve_bancaire";
      },
    });
    assert.ok(lu.tokens.some((t) => t.text === "SOLDE"));
    assert.equal(lu.readModel, "paddleocr-relu");
  });

  it("muette, garde la première lecture, et n'envoie aucune page chez Google", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    let muet = false;
    globalThis.fetch = (async () =>
      muet
        ? new Response(`${JSON.stringify({ vague: 2, lignes: [] })}\n`)
        : page()) as typeof fetch;
    let parti = 0;
    const lu = await lire({
      ...horsFacture,
      google: googleDEssai(async () => {
        parti += 1;
        return [];
      }),
      grilleHorsFacture: async () => {
        muet = true;
        return "releve_bancaire";
      },
    });
    assert.equal(lu.lecteur, "paddle");
    assert.ok(lu.tokens.some((t) => t.text === "60,500"));
    assert.equal(parti, 0);
  });

  it("qui échoue laisse la première lecture en place", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    let panne = false;
    globalThis.fetch = (async () => {
      if (panne) throw new Error("connexion coupée");
      return page();
    }) as typeof fetch;
    const lu = await lire({
      ...horsFacture,
      grilleHorsFacture: async () => {
        panne = true;
        return "releve_bancaire";
      },
    });
    assert.equal(lu.lecteur, "paddle");
    assert.ok(lu.tokens.some((t) => t.text === "60,500"));
  });
});
