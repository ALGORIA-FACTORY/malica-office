/**
 * Les échéances d'un portefeuille : dérivées d'abord (idempotent), lues ensuite. Une seule
 * lecture, partagée par l'onglet Échéances, son compteur dans l'en-tête et le panneau Malica,
 * pour que les trois disent le même nombre.
 */
import { useQuery } from "@tanstack/react-query";

import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";
import type { Echeance } from "@malica/socle/ports/repositories";

const JOUR_MS = 86_400_000;

/**
 * Sept jours : un seuil de lecture de l'écran, pas une règle du pack — le rappel
 * réglementaire, lui, se règle par obligation dans les réglages.
 */
const SEUIL_DE_LA_SEMAINE = 7;

/** Le nombre de jours entre deux dates civiles « YYYY-MM-DD », sans fuseau. */
export function joursEntre(depuis: string, jusqua: string): number {
  return Math.round(
    (new Date(`${jusqua.slice(0, 10)}T00:00:00Z`).getTime() -
      new Date(`${depuis.slice(0, 10)}T00:00:00Z`).getTime()) /
      JOUR_MS,
  );
}

/** Ce qui presse : les échéances en retard et celles qui tombent dans la semaine. */
export function echeancesUrgentes<E extends Pick<Echeance, "status" | "dueDate">>(
  rows: readonly E[],
  aujourdhui: string,
): { enRetard: E[]; sousSept: E[] } {
  return {
    enRetard: rows.filter((e) => e.status === "en_retard"),
    sousSept: rows.filter(
      (e) => e.status === "a_venir" && joursEntre(aujourdhui, e.dueDate) <= SEUIL_DE_LA_SEMAINE,
    ),
  };
}

/** La dérivation puis la lecture des échéances des sociétés `ids`. */
export function useEcheancesDuPortefeuille(orgId: string, ids: readonly string[]) {
  const { locale } = useI18n();
  const derivation = useQuery({
    queryKey: ["cab-echeances-derivation", orgId, ids],
    queryFn: () => office().collab.deriverEcheances([...ids]),
    enabled: ids.length > 0,
    staleTime: 60_000,
  });
  const echeances = useQuery({
    queryKey: ["cab-echeances", orgId, ids, locale],
    queryFn: () => office().collab.echeances([...ids], locale),
    enabled: ids.length > 0 && derivation.isFetched,
  });
  return { derivation, echeances };
}
