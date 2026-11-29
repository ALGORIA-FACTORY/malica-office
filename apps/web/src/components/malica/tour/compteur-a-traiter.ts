/**
 * Le compteur « À traiter » du menu de la tour : le nombre de lignes qui attendent une personne.
 * Lu dans la base (`plateforme.a_traiter_resume`), relu chaque minute ; `null` tant qu'il n'est pas lu
 * ou si la lecture est refusée (jamais un zéro inventé).
 */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

export const CLE_DU_COMPTEUR = ["tour-a-traiter-resume"] as const;

export function useCompteurATraiter(): number | null {
  const r = useQuery({
    queryKey: CLE_DU_COMPTEUR,
    queryFn: () => office().tour.aTraiterResume(),
    refetchInterval: 60_000,
    retry: false,
  });
  return r.data ? Number(r.data.n) : null;
}
