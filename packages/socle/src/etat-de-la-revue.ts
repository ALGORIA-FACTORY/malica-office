/**
 * Où en est la revue d'une pièce qui n'est pas une facture (maquette des chemises, approuvée le
 * 24 décembre 2026). La file disait « Non lue » d'un relevé prouvé : elle jugeait tout avec les
 * règles d'une facture (un total, un sens). Ici, une pièce dit ce que son type attend.
 *
 * Module pur : le type vient de `ref.document_types`, les faits du relevé viennent de la base.
 */

export type EtatDeLaRevue =
  | "a_completer" // le relevé ne se ferme pas encore
  | "a_rapprocher" // il se ferme, ses lignes ne sont pas à la banque
  | "rapprochement_en_cours" // ses lignes y sont, il en reste d'ouvertes
  | "a_classer"; // rien à proposer : une écriture libre, ou le classement

export interface FaitsDeLaRevue {
  /** `ref.document_types.issue` ; `null` : le type n'est pas dit. */
  issue: string | null;
  /** Le type a un sens d'achat ou de vente (avoir, bon) : il se revoit comme une facture. */
  suitUnSens: boolean;
  /** `null` : la pièce n'est pas un relevé. */
  releve: { ferme: boolean; lignes: number; ouvertes: number } | null;
}

/** Les issues d'un type qui se revoit par sa chemise, sans écriture proposée. */
const SANS_PROPOSITION: ReadonlySet<string> = new Set(["libre", "jamais"]);

/** Le type se revoit-il par sa chemise, et non comme une facture ? */
export function seRevoitParSaChemise(issue: string | null, suitUnSens: boolean): boolean {
  return issue !== null && issue !== "proposee" && !suitUnSens;
}

/** L'état que la file montre ; `null` : la pièce suit les règles d'une facture. */
export function etatDeLaRevue(f: FaitsDeLaRevue): EtatDeLaRevue | null {
  if (f.releve) {
    if (f.releve.lignes > 0) return f.releve.ouvertes > 0 ? "rapprochement_en_cours" : "a_classer";
    return f.releve.ferme ? "a_rapprocher" : "a_completer";
  }
  return f.issue !== null && SANS_PROPOSITION.has(f.issue) && !f.suitUnSens ? "a_classer" : null;
}
