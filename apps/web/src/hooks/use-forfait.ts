/**
 * Le forfait d'une société, une seule lecture pour qui l'ouvre et pour qui la choisit. La clé PORTE
 * la société (20 octobre 2026) : une personne peut en tenir plusieurs, chacune avec sa licence.
 *
 * `retry: false` : une licence absente n'est pas une panne à réessayer trois fois, et un compteur qui
 * tarde ne retient jamais la capture.
 */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

export const requeteDuForfait = (tenantId: string | undefined) => ({
  queryKey: ["mon-forfait", tenantId] as const,
  queryFn: () => office().facturation.monForfait(tenantId!),
  enabled: !!tenantId,
  retry: false,
  staleTime: 5 * 60 * 1000,
});

export function useForfait(tenantId: string | undefined) {
  return useQuery(requeteDuForfait(tenantId));
}
