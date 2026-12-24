import type { PropositionDePiece } from "@malica/socle/ports/repositories";

/** Les taux que la proposition offre au choix, s'il y a un article où les poser. */
export function tauxOfferts(
  proposition: PropositionDePiece | undefined,
  articlesLus: number,
): readonly string[] {
  return proposition?.ok === false && articlesLus > 0 ? (proposition.tauxAChoisir ?? []) : [];
}
