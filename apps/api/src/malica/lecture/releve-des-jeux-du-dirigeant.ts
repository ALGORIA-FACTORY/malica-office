/**
 * Le relevé des jeux du dirigeant : ce que les épreuves du moteur (`packages/sudoku/tests`)
 * reçoivent de la base, écrit une fois pour qu'elles se jouent sans base.
 *
 * - `grille_facture_en_base.json` : la grille « facture » et le pack, projetés sur ce que les
 *   épreuves lisent, au jour fixé dans le fichier (R11 : aucun relevé ne dépend de l'horloge).
 * - `jeux_dirigeant_*.json` : les dates des jetons, lues par le chemin de production
 *   (`datesDuPlan`, puis `datesHorsPiece`) avec les règles de lecture de ce même jour.
 *
 * `outils/relever-les-jeux-du-dirigeant.mjs` écrit le relevé ; le test « la fixture suit la
 * base » (`sudoku.test.ts`) le rejoue en base et refuse tout écart. Aucune valeur n'est
 * écrite ici : tout vient du contexte du sudoku (R4).
 */
import { datesDuPlan, datesHorsPiece } from "./experts.ts";
import type { ContexteDuSudoku } from "./sudoku.ts";

/** Jeton compact : [page, ordinal, texte, x0, y0, x1, y1, [[v, forte]…], date, date_fin?]. */
export type JetonCompact = [
  number,
  number,
  string,
  number,
  number,
  number,
  number,
  unknown,
  string | null,
  (number | null)?,
];

export interface PieceDuJeu {
  readonly id: string;
  readonly jetons: JetonCompact[];
  readonly [autre: string]: unknown;
}

/** La grille et le pack tels que l'adaptateur les donne au moteur (`lireLeContexteDuSudoku`). */
export function grilleDuReleve(
  jour: string,
  contexte: Pick<ContexteDuSudoku, "grille" | "pack">,
): unknown {
  const { grille, pack } = contexte;
  return {
    jour,
    grille: {
      code: grille.code,
      // Les champs tels que l'adaptateur les donne au moteur : rôle, parcelle, valeurs du
      // domaine… en font partie, et une preuve qui les lit ne ferme pas sans eux.
      champs: [...grille.champs].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)),
      preuves: grille.preuves.map((p) => ({
        code: p.code,
        expression: p.expression,
        statut: p.statut,
        variante: p.variante,
        partielle: p.partielle === true,
      })),
      titres: grille.titres ?? [],
    },
    // Le pack entier : les taux nuls, les seuils de confiance, les contrôles du matricule…
    // décident aussi ce qui ferme.
    pack,
  };
}

/**
 * Les jetons d'une pièce, leurs dates relues comme la production les donne au moteur : le
 * 9e élément est la date, le 10e l'ordinal du dernier jeton d'une date en morceaux.
 */
export function jetonsDuReleve(
  jetons: readonly JetonCompact[],
  contexte: Pick<ContexteDuSudoku, "regles" | "datesHorsPiece">,
): JetonCompact[] {
  const plan = jetons.map(([page, ordinal, text, x0, y0, x1, y1]) => ({
    page,
    ordinal,
    text,
    x0,
    y0,
    x1,
    y1,
  }));
  const lues = datesDuPlan(plan, contexte.regles);
  const horsPiece = datesHorsPiece(plan, lues, contexte.datesHorsPiece ?? []);
  return jetons.map((j, i) => {
    const d = horsPiece.has(i) ? { date: null } : lues[i]!;
    return [j[0], j[1], j[2], j[3], j[4], j[5], j[6], j[7], d.date, d.date_fin ?? null];
  });
}

/** Le jeu entier, chaque pièce gardant ce qui n'est pas ses jetons. */
export function jeuDuReleve(
  pieces: readonly PieceDuJeu[],
  contexte: Pick<ContexteDuSudoku, "regles" | "datesHorsPiece">,
): PieceDuJeu[] {
  return pieces.map((p) => ({ ...p, jetons: jetonsDuReleve(p.jetons, contexte) }));
}
