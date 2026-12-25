/**
 * Promoting shadow passes: one rule for the bench and for production.
 *
 * A shadow pass (`lecture.ombre_<pass>`) replays a piece and puts its output in `ombre`, never
 * in the active decision. Promoting it lets that output stand for the active one. The bench
 * measures a promotion with `--ombre-promue <pass,...>` (`banc-sans-ia.ts`); production
 * promotes the passes switched on by `lecture.promue_<pass>` (`sudoku.ts`). Both call
 * `promouvoirLOmbre`, so what the bench measured is exactly what production runs.
 *
 * The rule:
 *  - the promoted passes that prove the piece must all say the same thing (same fields, same
 *    values, same statuses): that output stands for the active one; two proved outputs that
 *    differ are a doubt, and the active output stays;
 *  - the active output is proved too, with another value for a field both prove: two proofs of
 *    one piece contradict each other, and it comes out ambiguous, nothing asserted;
 *  - none proves: a proved or flagged (`signalee`) active output stays; otherwise the first
 *    promoted pass that replayed, in the given order, stands for it;
 *  - none replayed: the active output stays.
 *
 * Pure module: no database, no network.
 */
import type { EntreeDuSudoku, SortieDuSudoku } from "@malica/sudoku";

/** The shadow passes whose output is a whole engine output (`SortieDuSudoku`). */
const PASSES_D_OMBRE = [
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
      if (!prouvees.every((x) => dit(x) === dit(premiere))) return s;
      return s.issue === "prouvee" && seContredisent(s, premiere) ? ambigue(s) : premiere;
    }
    return s.issue === "prouvee" || s.issue === "signalee" ? s : (rejouees[0] ?? s);
  };
}

/** Do two proved outputs give a different value to a field both prove? */
function seContredisent(a: SortieDuSudoku, b: SortieDuSudoku): boolean {
  const valeurs = (s: SortieDuSudoku, champ: string): string | null => {
    const c = s.champs[champ];
    if (c?.statut !== "prouve") return null;
    return JSON.stringify([c.valeur, (c.instances ?? []).map((i) => [i.taux, i.valeur])]);
  };
  return Object.keys(a.champs).some((champ) => {
    const [va, vb] = [valeurs(a, champ), valeurs(b, champ)];
    return va !== null && vb !== null && va !== vb;
  });
}

/** Two contradictory proofs: the piece is ambiguous, its values stay cited, none is asserted. */
function ambigue(s: SortieDuSudoku): SortieDuSudoku {
  return {
    ...enDesaccord(s, 2),
    raison: "deux passes prouvent la pièce avec des valeurs différentes",
    abstention: { genre: "ambigu" },
  };
}

/** The fields of a piece that is not proved after all: cited, `signale`. */
export function sansChampProuve(champs: SortieDuSudoku["champs"]): SortieDuSudoku["champs"] {
  return Object.fromEntries(
    Object.entries(champs).map(([k, c]) => [
      k,
      c.statut === "prouve" ? { ...c, statut: "signale" as const } : c,
    ]),
  );
}

/** Deux lectures prouvées qui ne disent pas les mêmes montants : plus aucun n'est prouvé. */
export function enDesaccord(s: SortieDuSudoku, solutions: number): SortieDuSudoku {
  return {
    ...s,
    issue: "ambigue",
    solutions,
    champs: sansChampProuve(s.champs),
    ...(s.lignes ? { lignes: lignesSansPreuve(s.lignes) } : {}),
  };
}

/** Des lignes prouvées par un total qui ne l'est plus : elles restent lues, à vérifier. */
export const lignesSansPreuve = (l: NonNullable<SortieDuSudoku["lignes"]>) =>
  l.statut === "prouve" ? { ...l, statut: "signale" as const } : l;
