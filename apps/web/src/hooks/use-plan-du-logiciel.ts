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

/** La clé de la requête du plan d'une portée : une par portée et par jour. */
const clePlanDuLogiciel = (cabinetId: string, clientId: string | null, jour: string) =>
  ["cab-plan-du-logiciel", cabinetId, clientId, jour] as const;

/**
 * Le plan d'une portée à un jour : celui du poste, ou la fin de la période exportée (le
 * logiciel d'un dossier peut avoir changé depuis : la base le lit au même jour).
 */
export function usePlanDuLogiciel(
  cabinetId: string,
  clientId: string | null,
  jour: string = aujourdHui(),
) {
  return useQuery({
    queryKey: clePlanDuLogiciel(cabinetId, clientId, jour),
    queryFn: () => office().exports.planDuLogiciel(cabinetId, clientId, jour),
  });
}

/** Les codes qui attendent un choix de l'équipe. */
export const codesAChoisir = (p: PlanDuLogiciel | undefined) =>
  (p?.codes ?? []).filter((c) => c.traduit === null);
