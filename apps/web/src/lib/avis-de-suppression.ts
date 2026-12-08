/**
 * L'avis « Pièce supprimée », porté de la fiche à la bibliothèque (8 décembre 2026).
 *
 * Une pièce supprimée disparaissait sans un mot : la fiche se fermait, la bibliothèque
 * s'ouvrait, et rien ne disait que l'effacement avait eu lieu. La fiche dépose ici ce qu'elle
 * vient d'effacer ; la bibliothèque le lit une fois en arrivant et le dit sur une ligne d'état
 * qui s'efface seule. Rien à annuler : la suppression est définitive.
 *
 * En mémoire seulement : un rechargement l'oublie, c'est voulu — l'avis répond à un geste, il
 * ne se rejoue pas.
 */
export interface AvisDeSuppression {
  /** Ce qui distingue deux suppressions de suite. */
  id: number;
  /** L'émetteur lu, s'il l'a été. */
  nom: string | null;
  /** La date de la pièce (`AAAA-MM-JJ`), si elle est connue. */
  date: string | null;
}

let enAttente: AvisDeSuppression | null = null;
let suivant = 1;

export function annoncerLaSuppression(piece: { nom: string | null; date: string | null }): void {
  enAttente = { id: suivant++, ...piece };
}

/** L'avis qui attend d'être dit, sans le consommer (le rendu peut être rejoué). */
export function avisEnAttente(): AvisDeSuppression | null {
  return enAttente;
}

/** L'avis a été dit : il ne se redira pas. */
export function oublierLAvis(id: number): void {
  if (enAttente?.id === id) enAttente = null;
}
