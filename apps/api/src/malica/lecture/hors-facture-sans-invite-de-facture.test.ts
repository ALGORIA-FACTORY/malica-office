/**
 * Une pièce hors facture ne part pas à l'invite de désignation de FACTURE (16 décembre 2026).
 *
 * Un relevé bancaire, un procès-verbal d'AGO : la grille de leur titre les lit, le moteur seul.
 * Avant, `sansIa` rendait `null` pour eux, et la chaîne de facture (Claude, puis DeepSeek)
 * partait quand même. Ici : zéro appel de modèle, aucune ligne de désignation au journal, et
 * la facture garde sa chaîne. Pièces FICTIVES, aucun réseau.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { ClientEnFile } from "../../client-en-file.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { deviseDEssai } from "../../scan/devise-d-essai.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import type { MaillonDeDesignation } from "./designation.ts";
import { entreesDuJournal } from "./read-flow.ts";
import { creerLeSudoku, lireLeContexteDuSudoku, type ContexteDuSudokuBranche } from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";
import { runVisionRead } from "./vision.ts";

const FETCH_D_ORIGINE = globalThis.fetch;
before(() => {
  globalThis.fetch = (() => {
    throw new Error("appel réseau interdit dans cette épreuve");
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = FETCH_D_ORIGINE;
});

const CHAINE: MaillonDeDesignation[] = [
  {
    rang: 1,
    fournisseur: "anthropic",
    modele: "claude-haiku-5-5",
    role: "chat",
    periode: "mois",
    plafond: 500,
    depense: 0,
    epuise: false,
  },
  {
    rang: 2,
    fournisseur: "deepseek",
    modele: "deepseek-chat",
    role: "chat",
    periode: "mois",
    plafond: 500,
    depense: 0,
    epuise: false,
  },
];

/** Une phrase posée sur une rangée, un jeton par mot. */
const rangee = (debut: number, y: number, phrase: string): PageToken[] => {
  let x = 0.1;
  return phrase.split(" ").map((text, i) => {
    // Les mots se suivent à un blanc près : une rangée imprimée, pas des cellules éparses.
    const x0 = x;
    x += text.length * 0.008 + 0.004;
    return {
      page: 1,
      ordinal: debut + i,
      text,
      x0,
      y0: y,
      x1: x0 + text.length * 0.008,
      y1: y + 0.015,
    };
  });
};

const RELEVE: PageToken[] = [
  ...rangee(1, 0.05, "BANQUE FICTIVE DE TUNISIE"),
  ...rangee(10, 0.1, "Relevé de compte"),
  ...rangee(20, 0.15, "Période du 01/11/2026 au 30/11/2026"),
  ...rangee(40, 0.25, "05/11/2026 VIREMENT RECU 1 250,000"),
  ...rangee(60, 0.3, "Solde au 30/11/2026 4 812,500"),
];

const PV: PageToken[] = [
  ...rangee(1, 0.05, "SOCIETE ESSAI SARL"),
  ...rangee(10, 0.1, "Procès-verbal de l'assemblée générale ordinaire"),
  ...rangee(30, 0.15, "du 20 juin 2026"),
  ...rangee(40, 0.25, "L'assemblée approuve les comptes de l'exercice 2025"),
];

const FACTURE_NON_PROUVEE: PageToken[] = [
  ...rangee(1, 0.05, "SOCIETE ALPHA SARL"),
  ...rangee(10, 0.1, "FACTURE N° 2026-117"),
  ...rangee(20, 0.4, "Total TTC 1 190,000"),
];

const BASE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-12-16";

describe("une pièce hors facture ne part pas à l'invite de facture", { skip: !BASE }, () => {
  let pool: pg.Pool;
  let packId: string;

  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    const { rows } = await pool.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN'
        and effective_from <= $1::date order by effective_from desc limit 1`,
      [JOUR],
    );
    packId = rows[0]!.id;
  });
  after(async () => {
    await pool.end();
  });

  const sudokuDe = () =>
    creerLeSudoku(
      {
        async rpc<T>(_d: string, methode: string, args: unknown[]): Promise<T> {
          if (methode !== "contexteSudoku") return undefined as T;
          const c = await pool.connect();
          try {
            const contexte = await lireLeContexteDuSudoku(c, packId, String(args[2]), "TND", JOUR);
            return {
              ...contexte,
              mode: "observe",
              relectureDesCellules: false,
              zonesParIa: 0,
            } satisfies ContexteDuSudokuBranche as T;
          } finally {
            c.release();
          }
        },
        async contenu(): Promise<never> {
          throw new Error("hors base");
        },
      },
      {
        pieceId: "p",
        dossierId: "d",
        packId,
        recueLe: JOUR,
        dates: REGLES_DE_LECTURE_D_ESSAI.dates,
        devise: deviseDEssai(3),
        dossier: { matricule: null, raisonSociale: "SOCIETE ESSAI SARL" },
        tiers: [],
      },
    );

  const lire = async (tokens: PageToken[]) => {
    const sudoku = sudokuDe();
    let appels = 0;
    const lu = await runVisionRead({
      envoi: porteDEnvoi("texte_et_image"),
      dataUrl: "data:,",
      tokens,
      releveur: "pdf-text",
      taxCodes: [],
      sudokuDAbord: (plan) => sudoku.sansIa(plan),
      grilleHorsFacture: (plan) => sudoku.grilleHorsFacture(plan),
      designation: {
        chaine: async () => CHAINE,
        appeler: async () => {
          appels += 1;
          return { answer: "{}", tokensIn: 10, tokensOut: 2, latencyMs: 1 };
        },
      },
    });
    return { lu, appels, grille: await sudoku.grilleHorsFacture(tokens) };
  };

  for (const [nom, tokens, grille] of [
    ["un relevé bancaire", RELEVE, "releve_bancaire"],
    ["un procès-verbal d'AGO", PV, "pv_ago"],
  ] as const) {
    it(`${nom} : zéro appel de modèle, aucune désignation au journal`, async () => {
      const { lu, appels, grille: lue } = await lire([...tokens]);
      assert.equal(lue, grille, "la grille de son titre");
      assert.equal(appels, 0, "aucun appel à Claude ni à DeepSeek");
      assert.equal(lu.sansModele, "arret.hors_facture");
      assert.deepEqual(
        entreesDuJournal(lu).map((e) => [e.agent, e.status]),
        [["malica.lecture.releve", "ok"]],
        "seul le relevé se journalise",
      );
    });
  }

  it("une facture non prouvée garde sa chaîne, comme avant", async () => {
    const { lu, appels, grille } = await lire(FACTURE_NON_PROUVEE);
    assert.equal(grille, null);
    assert.equal(appels, 1);
    assert.equal(lu.sansModele, undefined);
  });
});
