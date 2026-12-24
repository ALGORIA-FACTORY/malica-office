import type { PropositionDePiece } from "@malica/socle/ports/repositories";

/** Les taux que la proposition offre au choix : EXO et EXPORT, quand rien d'imprimé ne les sépare. */
export function tauxOfferts(proposition: PropositionDePiece | undefined): readonly string[] {
  return proposition?.ok === false ? (proposition.tauxAChoisir ?? []) : [];
}

/**
 * Où se pose le code choisi : sur chaque article lu, ou sur la facture entière
 * (`totals.tax_code`) quand la lecture n'a relevé aucun article.
 */
export function champsDuCode(articlesLus: number): string[] {
  return articlesLus > 0
    ? Array.from({ length: articlesLus }, (_, i) => `articles[${i}].tax_code`)
    : ["totals.tax_code"];
}
