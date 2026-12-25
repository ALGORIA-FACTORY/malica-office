import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

/** La réévaluation que la dernière clôture demande à une pièce, ou celle qui est inscrite. */
export function useReevaluation(pieceId: string) {
  return useQuery({
    queryKey: ["reevaluation", pieceId],
    queryFn: () => office().office.reevaluationDeLaPiece(pieceId),
  });
}
