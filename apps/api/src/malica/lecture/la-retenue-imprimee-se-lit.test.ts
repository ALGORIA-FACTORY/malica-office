/**
 * La retenue à la source imprimée sur la facture se lit, quelle que soit la mise en page.
 *
 * ================================================================== POURQUOI
 *
 * Recette du 27 novembre 2026 (OCR-22, OCR-35, OCR-43), audit du 1er décembre : sur les pièces
 * qui déduisent une retenue (« Retenue à la source 1,5 % 145,882 » puis « Net à payer
 * 9 579,617 »), la retenue et le net n'étaient jamais lus : la colonne « Retenue » de la
 * bibliothèque restait « — », le « Net à payer » valait le TTC.
 *
 * Cause, mesurée sur ces fixtures synthétiques avant la correction : la grille `facture` ne
 * savait prouver la retenue que dans UNE mise en page — TTC imprimé AVANT le timbre, retenue
 * imprimée en NÉGATIF (« -14,280 », la note d'honoraires de MAP). Une facture dont le TTC
 * contient déjà le timbre, ou dont la retenue est imprimée sans signe (la forme courante),
 * était prouvée par son TTC seul, et le net comme la retenue étaient ignorés.
 *
 * ================================================================ CE QUI SE TIENT
 *
 * - Les quatre mises en page (TTC avec ou hors timbre × retenue signée ou non) se prouvent :
 *   le net à payer devient le total au rôle `ttc`, la retenue est citée sur son jeton — la
 *   convention déjà posée (`sudoku.ts`, « le total est le net qu'elle laisse »).
 * - Une retenue que le net ne ferme pas n'est pas lue : le moteur prouve, il ne devine pas (R2).
 * - Une facture sans retenue garde son TTC, intact.
 * - Ce sont des FIXTURES SYNTHÉTIQUES, mises en page comme les pièces décrites en recette : une
 *   pièce réelle reste à rejouer (voir le rapport de la mission).
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../client-en-file.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { deviseDEssai, devisesDEssai } from "../../scan/devise-d-essai.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { buildExtractFromTokenPlan } from "./read-piece.ts";
import {
  GRILLE_DE_LA_LECTURE_CITEE,
  creerLeSudoku,
  lireLeContexteDuSudoku,
  type ContexteDuSudoku,
  type ContexteDuSudokuBranche,
} from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";
import { runVisionRead } from "./vision.ts";

const MOTEUR = moteurDisponible();
const BASE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-11-10";
const devise = deviseDEssai(3);
// Matricules d'essai : le dossier est ALGORIA FACTORY, le fournisseur une société fictive.
const MF_DOSSIER = "1876543W/A/M/000";
const MF_FOURNISSEUR = "1234567A/A/M/000";

const mot = (o: number, y: number, x: number, text: string): PageToken => ({
  page: 1,
  ordinal: o,
  text,
  x0: x,
  y0: y,
  x1: x + text.length * 0.008,
  y1: y + 0.015,
  confidence: 0.95,
});

/** L'en-tête d'une facture d'achat fictive, puis une rangée par `[libellé, montant]`. */
function piece(
  rangees: ReadonlyArray<readonly [string, string]>,
  /** `mots` : un jeton par mot (la couche de texte d'un PDF) ; `boites` : un jeton par libellé (l'OCR d'une photo). */
  forme: "mots" | "boites",
): PageToken[] {
  const entete: Array<[number, number, string]> = [
    [0.05, 0.05, "SOCIETE"],
    [0.05, 0.12, "ALPHA"],
    [0.05, 0.19, "SARL"],
    [0.07, 0.05, "MF"],
    [0.07, 0.09, ":"],
    [0.07, 0.12, MF_FOURNISSEUR],
    [0.12, 0.05, "Facture"],
    [0.12, 0.13, "N°"],
    [0.12, 0.17, "2026-0042"],
    [0.14, 0.05, "Date"],
    [0.14, 0.1, ":"],
    [0.14, 0.13, "10/11/2026"],
    [0.18, 0.55, "Client"],
    [0.18, 0.62, ":"],
    [0.18, 0.65, "ALGORIA"],
    [0.18, 0.72, "FACTORY"],
    [0.2, 0.55, "MF"],
    [0.2, 0.6, ":"],
    [0.2, 0.7, MF_DOSSIER],
  ];
  const jetons: PageToken[] = [];
  let ordinal = 0;
  for (const [y, x, texte] of entete) jetons.push(mot(ordinal++, y, x, texte));
  let y = 0.38;
  for (const [libelle, montant] of rangees) {
    let x = 0.54;
    for (const m of forme === "mots" ? libelle.split(" ") : [libelle]) {
      jetons.push(mot(ordinal++, y, x, m));
      x += m.length * 0.008 + 0.01;
    }
    jetons.push(mot(ordinal++, y, 0.84, montant));
    y += 0.025;
  }
  return jetons;
}

/** La retenue : 1,5 % de 9 725,499 = 145,882 ; net 9 579,617 (TTC avec le timbre de 1,000). */
const TTC_AVEC_TIMBRE = [
  ["Total HT", "8 171,848"],
  ["TVA 19 %", "1 552,651"],
  ["Timbre fiscal", "1,000"],
  ["Total TTC", "9 725,499"],
] as const;

const CAS: Record<
  string,
  {
    rangees: ReadonlyArray<readonly [string, string]>;
    ttc: string | null;
    retenue: string | null;
    texteRetenue?: string;
  }
> = {
  "TTC avec le timbre, retenue sans signe, avec son taux": {
    rangees: [
      ...TTC_AVEC_TIMBRE,
      ["Retenue à la source 1,5 %", "145,882"],
      ["Net à payer", "9 579,617"],
    ],
    ttc: "9579.617",
    retenue: "145.882",
  },
  "TTC avec le timbre, retenue sans signe, sans taux": {
    rangees: [
      ["Total HT", "14 194,877"],
      ["TVA 19 %", "2 697,027"],
      ["Timbre", "1,000"],
      ["Total TTC", "16 892,904"],
      ["Retenue à la source", "253,394"],
      ["Net à payer", "16 639,510"],
    ],
    ttc: "16639.510",
    retenue: "253.394",
  },
  "TTC avec le timbre, retenue imprimée en négatif": {
    rangees: [
      ...TTC_AVEC_TIMBRE,
      ["Retenue à la source 1,5 %", "-145,882"],
      ["Net à payer", "9 579,617"],
    ],
    ttc: "9579.617",
    retenue: "-145.882",
  },
  "TTC hors timbre, retenue sans signe, timbre après": {
    rangees: [
      ["Total HT", "400,000"],
      ["TVA 19 %", "76,000"],
      ["Total TTC", "476,000"],
      ["Retenue à la source 3 %", "14,280"],
      ["Timbre", "1,000"],
      ["Net à payer", "462,720"],
    ],
    ttc: "462.720",
    retenue: "14.280",
  },
  "TTC hors timbre, retenue négative (la note d'honoraires de MAP)": {
    rangees: [
      ["Total HT", "400,000"],
      ["TVA 19 %", "76,000"],
      ["Total TTC", "476,000"],
      ["Retenue à la source 3 %", "-14,280"],
      ["Timbre", "1,000"],
      ["Net à payer", "462,720"],
    ],
    ttc: "462.720",
    retenue: "-14.280",
  },
  "sans retenue, le net à payer vaut le TTC : le TTC reste le TTC": {
    rangees: [...TTC_AVEC_TIMBRE, ["Net à payer", "9 725,499"]],
    ttc: "9725.499",
    retenue: null,
  },
  "une retenue sans signe à un taux que le référentiel ne connaît pas n'est pas lue (le net n'est pas pris pour elle)":
    {
      rangees: [
        ...TTC_AVEC_TIMBRE,
        ["Retenue à la source 8 %", "778,040"],
        ["Net à payer", "8 947,459"],
      ],
      ttc: "9725.499",
      retenue: null,
    },
  // Le signe change la preuve (2 décembre 2026) : une somme qui tombe juste par une lecture du
  // signe que la pièce ne porte pas n'est pas une preuve.
  "une retenue sans signe que le net AJOUTE n'est pas lue (la lecture « en négatif » ferme, pas le signe)":
    {
      rangees: [
        ...TTC_AVEC_TIMBRE,
        ["Retenue à la source 1,5 %", "145,882"],
        ["Net à payer", "9 871,381"],
      ],
      ttc: "9725.499",
      retenue: null,
    },
  "une retenue imprimée en négatif que le net AJOUTE n'est pas lue (la lecture « sans signe » ferme, pas le signe)":
    {
      rangees: [
        ...TTC_AVEC_TIMBRE,
        ["Retenue à la source 1,5 %", "-145,882"],
        ["Net à payer", "9 871,381"],
      ],
      ttc: "9725.499",
      retenue: null,
    },
  // Ni le timbre ni la retenue n'expliquent ce net : la pièce se contredit, elle est signalée et
  // rien n'en est affirmé sans une personne ou un modèle (revue du moteur, 25 décembre 2026).
  "une retenue que le net ne ferme pas n'est pas lue, et la pièce se contredit": {
    rangees: [
      ...TTC_AVEC_TIMBRE,
      ["Retenue à la source 1,5 %", "145,882"],
      ["Net à payer", "9 500,000"],
    ],
    ttc: null,
    retenue: null,
  },
};

describe("la retenue imprimée se lit", { skip: !MOTEUR || !BASE }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;

  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    const { rows } = await pool.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN'
        and effective_from <= $1::date order by effective_from desc limit 1`,
      [JOUR],
    );
    const c = await pool.connect();
    try {
      contexte = await lireLeContexteDuSudoku(
        c,
        rows[0]!.id,
        GRILLE_DE_LA_LECTURE_CITEE,
        "TND",
        JOUR,
      );
    } finally {
      c.release();
    }
  });
  after(async () => {
    await pool.end();
  });

  async function lire(tokens: PageToken[]) {
    const sudoku = creerLeSudoku(
      {
        async rpc<T>(_d: string, methode: string): Promise<T> {
          if (methode === "contexteSudoku")
            return {
              ...contexte,
              mode: "observe",
              relectureDesCellules: true,
              zonesParIa: 0,
            } satisfies ContexteDuSudokuBranche as T;
          return undefined as T;
        },
        async contenu(): Promise<never> {
          throw new Error("hors base");
        },
      },
      {
        pieceId: "p",
        dossierId: "d",
        packId: "k",
        recueLe: JOUR,
        dates: REGLES_DE_LECTURE_D_ESSAI.dates,
        devise,
        dossier: { matricule: MF_DOSSIER, raisonSociale: "ALGORIA FACTORY" },
        tiers: [
          { code: "F001", identifiantFiscal: MF_FOURNISSEUR, raisonSociale: "SOCIETE ALPHA SARL" },
        ],
      },
    );
    const releve = await runVisionRead({
      envoi: porteDEnvoi("texte_et_image"),
      dataUrl: "data:,",
      tokens,
      releveur: "paddle",
      taxCodes: [],
      sudokuDAbord: (plan) => sudoku.sansIa(plan),
      designation: {
        chaine: async () => [],
        appeler: async () => {
          throw new Error("aucun modèle ne doit être appelé");
        },
      },
    });
    const lu = await sudoku.lire({ ...releve, lecteur: "paddle" });
    const construite = buildExtractFromTokenPlan({
      tokens,
      selection: lu.selection,
      ...devisesDEssai(3),
      matriculeDossier: MF_DOSSIER,
      lecteur: "paddle",
    });
    return {
      totaux: construite.extract["totals"] as {
        ttc: string | null;
        base_ht: string | null;
        withholding?: string;
      },
      drapeaux: construite.flags,
    };
  }

  for (const forme of ["mots", "boites"] as const)
    for (const [nom, cas] of Object.entries(CAS)) {
      it(`${nom} (${forme})`, async () => {
        const { totaux, drapeaux } = await lire(piece(cas.rangees, forme));
        assert.equal(
          totaux.ttc,
          cas.ttc,
          "le total au rôle ttc : le net quand une retenue est lue",
        );
        assert.equal(totaux.withholding ?? null, cas.retenue, "la retenue, citée sur son jeton");
        // L'équation se ferme avec le sens que la grille donne à la retenue : une retenue
        // imprimée sans signe se retranche, imprimée en négatif elle s'additionne. Une pièce
        // lue juste ne porte aucun drapeau d'arithmétique (rejeu du 1er décembre : 10 factures
        // sur 12 en portaient un, « base_ht + vat + other_charges + withholding donne 38728.830,
        // la pièce porte 37584.136 »).
        assert.deepEqual(
          drapeaux.filter((f) => f.code === "ARITHMETIQUE_INCOHERENTE").map((f) => f.detail),
          [],
          "aucune incohérence arithmétique sur une pièce qui se ferme",
        );
      });
    }
});
