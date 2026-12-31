/**
 * Le propriétaire principal de la licence : une seule règle pour « qui voit les boutons ». La coque
 * l'embarque (l'écran de Malica) : rien de commercial ici.
 */
import { usePme } from "@/components/malica/pme-context";

/**
 * Le propriétaire principal. La base le dit (`titulaire`) : le prix ne suffit
 * plus, puisqu'il est nul quand la comptabilité a choisi l'abonnement.
 */
export function useEstPrincipal(): boolean {
  const pme = usePme();
  return pme.forfait.ligne?.titulaire === true;
}
