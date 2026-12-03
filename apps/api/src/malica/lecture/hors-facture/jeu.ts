/**
 * Les plans de jetons des pièces hors facture, pour les épreuves.
 *
 * Chaque fichier est le plan (mots et boîtes, sans pixel) d'une pièce FICTIVE du jeu mensuel 2026
 * (dossier NORVALINE SOLUTIONS SARL), relevé par la couche de texte du PDF. Les numéros de compte
 * et le RIB imprimés sont masqués : aucune fixture ne porte d'identifiant bancaire.
 */
import { readFileSync } from "node:fs";

import pg from "pg";

import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { lireLeContexteDuSudoku, resoudreLaPiece, jetonsDuSudoku } from "../sudoku.ts";
import type { ContexteDuSudoku } from "../sudoku.ts";
import type { PageToken } from "../token-plan.ts";

export type NomDePlan =
  | "quittance-retenue"
  | "quittance-nette"
  | "quittance-avoir"
  | "releve-debits"
  | "releve-credits"
  | "pv-ago";

/** Le dossier du jeu fictif : la société et son matricule (fictif). */
export const DOSSIER_FICTIF = {
  raisonSociale: "NORVALINE SOLUTIONS SARL",
  matricule: "9417263D/A/M/000",
} as const;

interface PlanGarde {
  readonly lecteur: string;
  readonly tokens: readonly (readonly [string, number, number, number, number])[];
}

export function chargerLePlan(nom: NomDePlan): PageToken[] {
  const g = JSON.parse(
    readFileSync(new URL(`./${nom}.json`, import.meta.url), "utf8"),
  ) as PlanGarde;
  return g.tokens.map(([text, x0, y0, x1, y1], ordinal) => ({
    page: 1,
    ordinal,
    text,
    x0,
    y0,
    x1,
    y1,
  }));
}

/** La grille d'un type, au jour d'une pièce de 2026, telle que la base la porte. */
export async function contexteDeLaGrille(
  pool: pg.Pool,
  grille: string,
  jour = "2026-06-30",
): Promise<{ contexte: ContexteDuSudoku; packId: string }> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from ref_packs_v where jurisdiction = 'TN'
      and effective_from <= $1::date order by effective_from desc limit 1`,
    [jour],
  );
  const packId = rows[0]!.id;
  const c = await pool.connect();
  try {
    return {
      contexte: await lireLeContexteDuSudoku(c, packId, grille, deviseDEssai(3).code, jour),
      packId,
    };
  } finally {
    c.release();
  }
}

/** Le moteur sur un plan, texte exact d'un PDF, le dossier fictif connu. */
export function lireAvecLaGrille(plan: readonly PageToken[], contexte: ContexteDuSudoku) {
  const devise = deviseDEssai(3);
  return resoudreLaPiece(
    jetonsDuSudoku(plan, devise, contexte, false),
    contexte,
    undefined,
    {
      dossier: {
        matricule: DOSSIER_FICTIF.matricule,
        raison_sociale: DOSSIER_FICTIF.raisonSociale,
      },
      tiers: [],
      formes_juridiques: contexte.formesJuridiques,
      devise: deviseDEssai(3).code,
    },
    [],
    true,
    false,
  );
}
