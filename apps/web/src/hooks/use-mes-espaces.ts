/**
 * Les espaces de la personne — sa société, sa comptabilité, la tour — en UNE lecture.
 *
 * L'écran « Vos espaces » (`routes/_authenticated/office.tsx`) en décide, et le retour vers
 * lui, depuis l'espace PME, en décide de la même façon : mêmes clés de requête, donc le même
 * cache et aucune seconde vérité. La tour suit la lecture de la tour elle-même
 * (`tour.suisJePlateforme` → `app.is_platform()`).
 */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

export function useMesEspaces() {
  const organisations = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => office().identity.listMyOrganizations(),
  });
  const plateforme = useQuery({
    queryKey: ["tour-suis-je"],
    queryFn: () => office().tour.suisJePlateforme(),
    retry: false,
  });

  const orgs = organisations.data ?? [];
  const pmeOrgs = orgs.filter((o) => o.kind === "pme");
  const cabinetOrgs = orgs.filter((o) => o.kind === "cabinet");
  const operateur = plateforme.data === true;

  return {
    organisations,
    plateforme,
    pmeOrgs,
    cabinetOrgs,
    operateur,
    /** Une société ET une comptabilité, ou la tour : l'écran des espaces a un sens. */
    plusieurs: pmeOrgs.length > 0 && (cabinetOrgs.length > 0 || operateur),
  };
}
