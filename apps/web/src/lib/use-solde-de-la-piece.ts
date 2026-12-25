/**
 * Ce qui reste dû d'une pièce, compté par la base (`app.solde_de_la_piece`) : la fiche et la feuille
 * des règlements lisent la même réponse. La clé suit celle des règlements : inscrire, corriger ou
 * annuler la relit.
 */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

export function useSoldeDeLaPiece(pieceId: string) {
  return useQuery({
    queryKey: ["paiements", pieceId, "solde"],
    queryFn: () => office().capture.soldeDUnePiece(pieceId),
  });
}
