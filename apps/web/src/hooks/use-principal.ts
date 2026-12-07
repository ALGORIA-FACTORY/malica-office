/**
 * Le propriétaire principal de la licence, et ce que lui seul lit.
 *
 * Partagé par les blocs de l'abonnement (`abonnement-pilote.tsx`) et la page
 * Abonnement des Réglages : une seule règle pour « qui voit les boutons », une
 * seule lecture de l'année.
 */
import { useQuery } from "@tanstack/react-query";

import { usePme } from "@/components/malica/pme-context";
import { office } from "@/verticals/malica-office/composition";

/**
 * Le propriétaire principal. La base le dit (`titulaire`) : le prix ne suffit
 * plus, puisqu'il est nul quand la comptabilité a choisi l'abonnement.
 */
export function useEstPrincipal(): boolean {
  const pme = usePme();
  return pme.forfait.ligne?.titulaire === true;
}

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
