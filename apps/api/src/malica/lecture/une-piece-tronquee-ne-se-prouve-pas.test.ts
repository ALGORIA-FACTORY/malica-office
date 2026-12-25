/**
 * Une pièce dont des pages n'ont pas été lues ne sort jamais prouvée, par aucun chemin.
 *
 * Audit du 25 décembre 2026 (B-01) : le compte des pages non lues ne sortait que par un des cinq
 * retours de `runVisionRead`, n'était jamais gardé en base, et la relecture sous un autre type
 * l'ignorait. Une facture lue sur une partie de ses pages sortait « prouvée ».
 */
import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "../../circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "../../db.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { creerAppelLocal, type AppelApi } from "../appel-local.ts";
import { executerRpc } from "../../rpc.ts";
import { complete, lecteurs } from "./lectures-d-essai.ts";
import { imageGrise, pdfDEssai, pleinePage } from "./pdf-d-essai.ts";
import { readPieceFlow, relireSousLeTypeChoisi } from "./read-flow.ts";
import { runVisionRead, type VisionSelection } from "./vision.ts";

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
const SELECTION = {} as VisionSelection;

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
    ...params,
  });

describe("chaque retour de la lecture porte ses pages non lues", () => {
  const maillon = {
    rang: 1,
    fournisseur: "anthropic",
    modele: "essai",
    role: "chat",
    periode: "mois",
    plafond: 500,
    depense: 0,
    epuise: false,
  } as const;
  const retours: Record<string, Partial<Params>> = {
    "le sudoku d'abord": { sudokuDAbord: async () => SELECTION },
    "la recette": { parRecette: async () => ({ selection: SELECTION, dureeMs: 1 }) },
    "la pièce hors facture": { grilleHorsFacture: async () => "releve_bancaire" },
    "l'arrêt sans modèle": { designation: { chaine: async () => [] } },
    "la désignation": {
      designation: {
        chaine: async () => [maillon],
        appeler: async () => ({ answer: "{}", tokensIn: 1, tokensOut: 1, latencyMs: 1 }),
      },
    },
  };
  for (const [nom, params] of Object.entries(retours))
    it(nom, async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      globalThis.fetch = (async () => page()) as typeof fetch;
      assert.equal((await lire(params)).pagesNonLues, 2);
    });
});

describe("une pièce tronquée, en base", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let api: AppelApi;

  before(async () => {
    s = await monterUneSociete(`tronquee-${Date.now()}`);
    const reelle = creerAppelLocal((t) => sousIdentite(s.gens.amel.id, t));
    api = {
      rpc: (depot, methode, args) => reelle.rpc(depot, methode, args),
      contenu: async () => ({ octets: new Uint8Array([1, 2, 3]), type: "image/jpeg" }),
    };
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });
  const rpc = (depot: string, methode: string, args: unknown[]) =>
    sousIdentite(s.gens.amel.id, (db) => executerRpc(db, { depot, methode, args }));

  /** La dernière inscription des champs lus. */
  async function inscrits(piece: string) {
    const { rows } = await s.admin.query<{ issue: string; statut: string; avertissement: string }>(
      `select issue, statut, avertissement from capture.champs_lus
        where piece_id = $1 and champ_code is not null
          and created_at = (select max(created_at) from capture.champs_lus where piece_id = $1)`,
      [piece],
    );
    return rows;
  }
  const lue = async (pagesNonLues: number) => {
    const piece = await s.deposer("amel", "entite");
    await readPieceFlow(
      api,
      piece,
      lecteurs([() => ({ ...complete("PP-OCR"), ...(pagesNonLues ? { pagesNonLues } : {}) })]),
    );
    return piece;
  };

  it("la même facture : prouvée entière, signalée tronquée", async () => {
    const entiere = await inscrits(await lue(0));
    assert.ok(
      entiere.some((c) => c.statut === "prouve"),
      "le témoin est prouvé",
    );

    const piece = await lue(2);
    const champs = await inscrits(piece);
    assert.ok(champs.length > 0);
    assert.ok(champs.every((c) => c.statut !== "prouve" && c.issue !== "prouvee"));
    assert.ok(champs.every((c) => c.avertissement === "lecture_tronquee"));

    // Le compte se garde avec la lecture : c'est ce que lisent le jugement et l'écran du cabinet.
    const { rows } = await s.admin.query(
      `select f from capture.extractions, jsonb_array_elements(flags) f
        where piece_id = $1 and f ->> 'code' = 'lecture_tronquee'`,
      [piece],
    );
    assert.deepEqual(rows, [{ f: { field: "pages", code: "lecture_tronquee", detail: "2" } }]);
  });

  it("reste tronquée quand la personne change son type", async () => {
    const piece = await lue(2);
    await rpc("capture", "preciser", [piece, "grille", "cheque"]);
    assert.deepEqual(await relireSousLeTypeChoisi(api, piece), { issue: "relue" });
    const champs = await inscrits(piece);
    assert.ok(champs.every((c) => c.statut !== "prouve" && c.issue !== "prouvee"));
    const contexte = (await api.rpc("capture", "contexteLecture", [piece])) as {
      piece: { pagesNonLues: number };
    };
    assert.equal(contexte.piece.pagesNonLues, 2);
  });
});
