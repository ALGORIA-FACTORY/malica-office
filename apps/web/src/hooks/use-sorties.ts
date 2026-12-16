import { useQuery } from "@tanstack/react-query";

import { CLE_DES_SORTIES } from "@/hooks/use-impression";
import { office } from "@/verticals/malica-office/composition";

/** Les sorties d'un dossier, du plus récent : lues une fois pour le compte et le journal. */
export function useSorties(cabinetId: string, clientId: string) {
  return useQuery({
    queryKey: [CLE_DES_SORTIES, cabinetId, clientId],
    queryFn: () => office().supervision.sorties(cabinetId, clientId),
  });
}
