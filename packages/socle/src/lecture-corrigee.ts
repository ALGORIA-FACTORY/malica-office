/**
 * Ce qu'une personne a corrigé d'une pièce typée, posé sur ce que le lecteur a inscrit.
 *
 * Une correction est une précision (R7) : `capture.precisions`, une entrée nouvelle dont le champ
 * s'écrit `lu.<code>` pour l'en-tête et `lu.<code>[<rang>]` pour une ligne ; la lecture elle-même
 * (`capture.champs_lus`) ne change jamais. La dernière parole vaut ; « ∅ » dit une case vidée.
 *
 * Module pur : aucune base, aucun réseau, aucun code de champ (R4).
 */

/** La valeur qu'inscrit la base quand une personne vide une case (`app.valeur_de_champ_corrigee`). */
export const CASE_VIDEE = "∅";

const FORME = /^lu\.([a-z0-9_]+)(?:\[(\d{1,4})\])?$/u;

export interface CorrectionDeChamp {
  readonly champ: string;
  readonly rang: number | null;
  /** Nulle : la personne a vidé la case. */
  readonly valeur: string | null;
}

/** Une précision inscrite, si elle corrige un champ de la grille ; nulle sinon (`totals.ttc`…). */
export function correctionDeLaPrecision(champ: string, valeur: string): CorrectionDeChamp | null {
  const m = FORME.exec(champ);
  if (!m) return null;
  return {
    champ: m[1]!,
    rang: m[2] === undefined ? null : Number(m[2]),
    valeur: valeur === CASE_VIDEE ? null : valeur,
  };
}

/** Un champ après correction : `corrige` dit que sa valeur est la parole d'une personne. */
export type ChampCorrige<T> = T & { readonly corrige: boolean };

interface ChampMinimal {
  readonly champ: string;
  readonly rang: number | null;
  readonly valeur: string | null;
  readonly statut: string | null;
}

/**
 * Pose les corrections sur la lecture. Une valeur corrigée est « conforme » : la personne l'a dite,
 * le moteur la prouvera (ou non) en rejugeant. Une ligne dont toutes les cases sont vides est une
 * ligne retirée : elle disparaît.
 */
export function appliquerLesCorrections<T extends ChampMinimal>(
  lus: readonly T[],
  corrections: readonly CorrectionDeChamp[],
  creer: (c: CorrectionDeChamp) => T,
): ChampCorrige<T>[] {
  const cle = (champ: string, rang: number | null) => `${champ}|${rang ?? ""}`;
  const dites = new Map(corrections.map((c) => [cle(c.champ, c.rang), c]));
  const rendus: ChampCorrige<T>[] = [];
  const faites = new Set<string>();
  for (const l of lus) {
    const k = cle(l.champ, l.rang);
    const c = dites.get(k);
    if (!c) {
      rendus.push({ ...l, corrige: false });
      continue;
    }
    // Un champ lu deux fois (deux instances) n'est corrigé qu'une fois.
    if (faites.has(k)) continue;
    faites.add(k);
    rendus.push({ ...creer(c), corrige: true });
  }
  for (const [k, c] of dites) if (!faites.has(k)) rendus.push({ ...creer(c), corrige: true });

  const vivantes = new Set(rendus.filter((x) => x.valeur !== null).map((x) => x.rang));
  return rendus.filter((x) => x.rang === null || vivantes.has(x.rang));
}
