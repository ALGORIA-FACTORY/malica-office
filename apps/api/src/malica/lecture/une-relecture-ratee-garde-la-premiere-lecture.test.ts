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
import { runVisionRead } from "./vision.ts";

const FETCH_D_ORIGINE = globalThis.fetch;
const CLES = ["OCR_URL", "QWEN_API_KEY", "QWEN_BASE_URL"] as const;
const AVANT = CLES.map((c) => [c, process.env[c]] as const);
afterEach(() => {
  globalThis.fetch = FETCH_D_ORIGINE;
  for (const [cle, valeur] of AVANT)
    if (valeur === undefined) delete process.env[cle];
    else process.env[cle] = valeur;
});

const cinqPages = pdfDEssai(
  Array.from({ length: 5 }, () => ({
    contenu: pleinePage("Im0"),
    images: { Im0: imageGrise() },
  })),
);
const ligneLue = (texte: string) =>
  new Response(
    `${JSON.stringify({
      vague: 2,
      lignes: [{ texte, boite: [0.1, 0.05, 0.6, 0.08], confiance: 0.98 }],
      modele: "paddleocr-essai",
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
    process.env["QWEN_BASE_URL"] = "http://qwen.essai";
    let muet = false;
    globalThis.fetch = (async (url: unknown) => {
      if (String(url).startsWith("http://qwen.essai"))
        return Response.json({
          output: {
            choices: [
              {
                message: {
                  content: [
                    {
                      ocr_result: {
                        processed_text: JSON.stringify([
                          { text: "SOLDE 60,500", rotate_rect: [300, 100, 200, 20, 0] },
                        ]),
                      },
                    },
                  ],
                },
              },
            ],
          },
        });
      return muet ? new Response(`${JSON.stringify({ vague: 2, lignes: [] })}\n`) : page();
    }) as typeof fetch;
    const lu = await lire({
      ...horsFacture,
      grilleHorsFacture: async () => {
        // La première lecture est faite ; à la relecture, l'OCR ne voit plus rien.
        muet = true;
        process.env["QWEN_API_KEY"] = "cle-d-essai";
        return "releve_bancaire";
      },
    });
    assert.equal(lu.lecteur, "vision");
    assert.ok(lu.tokens.some((t) => t.text === "SOLDE"));
    assert.ok(!lu.readModel.includes("paddle"), lu.readModel);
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
