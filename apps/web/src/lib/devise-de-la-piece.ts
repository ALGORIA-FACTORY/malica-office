import type { PropositionDePiece } from "@malica/socle/ports/repositories";

/** La pièce attend qu'une personne dise sa devise (`DeviseDeLaPiece`). */
export const deviseAConfirmer = (p: PropositionDePiece | undefined): boolean =>
  p?.devise !== undefined && p.devise.code === null;
