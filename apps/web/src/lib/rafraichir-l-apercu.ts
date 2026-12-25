import type { QueryClient } from "@tanstack/react-query";

import { ErreurApi, pieceIntrouvable } from "@/lib/transport/erreurs";

/**
 * Relance l'aperçu d'une pièce dont les octets viennent d'arriver.
 *
 * Une pièce photographiée hors ligne existe avant ses octets : son aperçu
 * (`ApercuDePiece` et `DocumentDUnePiece`, clé `["apercu", taille, pieceId]`) a pu lire « contenu
 * absent ». La file hors ligne l'appelle quand elle les a déposés.
 */
export function rafraichirLApercu(qc: QueryClient, pieceId: string): Promise<void> {
  return qc.invalidateQueries({
    predicate: (q) => q.queryKey[0] === "apercu" && q.queryKey[2] === pieceId,
  });
}

/** Quatre reprises, après 2, 4, 8 puis 16 s : octets pas encore là, ou échec passager. */
export const REPRISES = 4;

/**
 * Ce qui peut changer d'un instant à l'autre : pas d'octets encore (404), une
 * panne (5xx). Une pièce introuvable — effacée, comme celle d'un envoi refusé
 * puis abandonné (recette H-23) — ne reviendra pas : pas de reprise.
 */
export const passagere = (erreur: unknown) =>
  erreur instanceof ErreurApi &&
  !pieceIntrouvable(erreur) &&
  (erreur.statut === 404 || erreur.statut >= 500);
