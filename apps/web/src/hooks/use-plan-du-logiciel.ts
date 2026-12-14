/**
 * Le plan du logiciel d'une portée (un dossier, ou tous les clients), lu au jour du poste :
 * l'écran « Plan et codes » et celui des lots le partagent.
 */
import type { PlanDuLogiciel } from "@malica/socle/ports/repositories";
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

/** Le jour du poste, en AAAA-MM-JJ : la date d'effet proposée. */
export function aujourdHui(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** La clé de la requête du plan d'une portée : une par portée. */
const clePlanDuLogiciel = (cabinetId: string, clientId: string | null) =>
  ["cab-plan-du-logiciel", cabinetId, clientId] as const;

/** Le plan d'une portée au jour du poste. */
export function usePlanDuLogiciel(cabinetId: string, clientId: string | null) {
  return useQuery({
    queryKey: clePlanDuLogiciel(cabinetId, clientId),
    queryFn: () => office().exports.planDuLogiciel(cabinetId, clientId, aujourdHui()),
  });
}

/** Les codes qui attendent un choix de l'équipe. */
export const codesAChoisir = (p: PlanDuLogiciel | undefined) =>
  (p?.codes ?? []).filter((c) => c.traduit === null);
