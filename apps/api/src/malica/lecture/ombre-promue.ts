/**
 * Promoting shadow passes: one rule for the bench and for production.
 *
 * A shadow pass (`lecture.ombre_<pass>`) replays a piece and puts its output in `ombre`, never
 * in the active decision. Promoting it lets that output stand for the active one. The bench
 * measures a promotion with `--ombre-promue <pass,...>` (`banc-sans-ia.ts`); production
 * promotes the passes switched on by `lecture.promue_<pass>` (`sudoku.ts`). Both call
 * `promouvoirLOmbre`, so what the bench measured is exactly what production runs.
 *
 * The rule, unchanged since Lot 8:
 *  - the promoted passes that prove the piece must all say the same thing (same fields, same
 *    values, same statuses): that output stands for the active one; two proved outputs that
 *    differ are a doubt, and the active output stays;
 *  - none proves: the first promoted pass that replayed, in the given order, stands for it;
 *  - none replayed: the active output stays.
 *
 * Pure module: no database, no network.
 */
import type { EntreeDuSudoku, SortieDuSudoku } from "@malica/sudoku";

/** The shadow passes whose output is a whole engine output (`SortieDuSudoku`). */
export const PASSES_D_OMBRE = [
  "lexique_des_lignes",
  "decoupe_multiple",
  "rangees_candidates",
  "taux_implicites",
  "reconciliation_globale",
  "sudoku_complexe",
] as const;

export type PasseDOmbre = (typeof PASSES_D_OMBRE)[number];

/**
 * The passes production may promote (`lecture.promue_<pass>`), in lot order (Lots 4 to 7), the
 * order of the Lot 8 closing bench. The line lexicon went active by its own forms (migration
 * 20261231669400); multiple cutting was never measured with the four others.
 */
export const PASSES_PROMOUVABLES = [
  "rangees_candidates",
  "taux_implicites",
  "reconciliation_globale",
  "sudoku_complexe",
] as const satisfies readonly PasseDOmbre[];

/**
 * Wrap the engine so that every call returns the promoted passes' output when the engine gave
 * one, the active output otherwise. A promoted pass must be switched on (`lecture.ombre_<pass>`)
 * to replay at all. An unknown pass, or a pass named twice, is refused, never ignored.
 */
export function promouvoirLOmbre(
  passe: string,
  moteur: (entree: EntreeDuSudoku) => SortieDuSudoku,
): (entree: EntreeDuSudoku) => SortieDuSudoku {
  const passes = passe.split(",").map((p) => p.trim());
  for (const p of passes)
    if (!(PASSES_D_OMBRE as readonly string[]).includes(p))
      throw new Error(`--ombre-promue inconnue : ${p} (${PASSES_D_OMBRE.join(", ")})`);
  if (new Set(passes).size !== passes.length)
    throw new Error(`--ombre-promue : une passe nommée deux fois (${passe})`);
  return (entree) => {
    const s = moteur(entree);
    const o = s.ombre;
    if (!o) return s;
    const rejouees = passes
      .map((p) => {
        const q = p as PasseDOmbre;
        return q === "decoupe_multiple" ? o.decoupe_multiple?.sortie : o[q];
      })
      .filter((x): x is SortieDuSudoku => x !== undefined);
    const prouvees = rejouees.filter((x) => x.issue === "prouvee");
    const premiere = prouvees[0];
    if (premiere) {
      const dit = (x: SortieDuSudoku) => JSON.stringify(x.champs);
      return prouvees.every((x) => dit(x) === dit(premiere)) ? premiere : s;
    }
    return rejouees[0] ?? s;
  };
}
