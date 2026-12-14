/**
 * Marquer des copies imprimées pour classer comme « classées sur papier » : la base refuse le
 * tout si une seule n'est pas imprimée pour classer (`public.papier_inscrire`). La bibliothèque
 * se relit ensuite.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { CLE_DE_LA_BIBLIOTHEQUE } from "@/hooks/use-impression";
import { office } from "@/verticals/malica-office/composition";

export function useMarquerClassees(cabinetId: string, apres?: (n: number) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (pieces: string[]) =>
      office().supervision.marquerClasseesSurPapier(cabinetId, pieces),
    onSuccess: ({ n }) => {
      void client.invalidateQueries({ queryKey: [CLE_DE_LA_BIBLIOTHEQUE] });
      apres?.(n);
    },
  });
}
