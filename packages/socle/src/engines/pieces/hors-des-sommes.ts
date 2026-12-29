/**
 * Les pièces qui portent un montant sans être une facture de plus.
 *
 * Pur (R1). La même règle pour toute somme de factures lues : par fournisseur, par client, par
 * mois. Une pièce qui en accompagne une autre (le reçu d'une facture) redit son montant ; un avoir
 * réduit une facture, il ne s'ajoute pas ; un double est déjà compté. Écartées, elles se disent.
 */
export interface MarquesDUnePiece {
  /** La pièce en accompagne une autre. */
  accompagne?: boolean;
  avoir?: boolean;
  /** La même pièce est déjà au dossier. */
  doublon?: boolean;
}

export interface HorsDesSommes {
  accompagnantes: number;
  avoirs: number;
  doublons: number;
}

/** Sous quel compte la pièce s'écarte, une seule fois ; `null` : elle entre dans les sommes. */
export function horsDesSommes(p: MarquesDUnePiece): keyof HorsDesSommes | null {
  if (p.accompagne) return "accompagnantes";
  if (p.avoir) return "avoirs";
  return p.doublon ? "doublons" : null;
}
