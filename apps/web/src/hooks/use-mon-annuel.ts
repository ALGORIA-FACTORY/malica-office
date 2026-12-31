/** L'année de la licence : ce que le propriétaire principal seul lit (web et PWA). */
import { useQuery } from "@tanstack/react-query";

import { usePme } from "@/components/malica/pme-context";
import { useEstPrincipal } from "@/hooks/use-principal";
import { office } from "@/verticals/malica-office/composition";

/**
 * L'année de la licence, lue une fois : la carte « À l'année » et le choix « Au mois · À
 * l'année » des Réglages la partagent. Le principal seul la lit.
 */
export function useMonAnnuel() {
  const pme = usePme();
  const principal = useEstPrincipal();
  return useQuery({
    queryKey: ["mon-annuel", pme.tenantId],
    queryFn: () => office().facturation.monAnnuel(pme.tenantId),
    enabled: principal,
  });
}
