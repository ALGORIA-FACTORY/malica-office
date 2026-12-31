/**
 * Les lectures de la tour que plusieurs écrans partagent : une requête, une
 * clé. La liste des cabinets, la fiche d'un cabinet et la liste des PME lisent
 * la même photographie (`tour.clients`) — trois écrans, un aller-retour.
 */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

export const CLE_CLIENTS = ["tour-clients"] as const;
/** Les sociétés archivées : la liste des PME ne les montre plus, c'est d'ici qu'on les réactive. */
export const CLE_ARCHIVEES = ["tour-societes-archivees"] as const;
/** Chaque licence vue de la tour : relue après un geste de « à traiter » comme de la carte des licences. */
export const CLE_LICENCES = ["tour-licences"] as const;

export const CLE_GRILLE = ["tour-grille"] as const;

export function useClientsDeLaTour() {
  return useQuery({ queryKey: CLE_CLIENTS, queryFn: () => office().tour.clients() });
}

export function useSocietesArchivees() {
  return useQuery({ queryKey: CLE_ARCHIVEES, queryFn: () => office().tour.societesArchivees() });
}

/** Une date « AAAA-MM-JJ » de la base, dans la langue du lecteur ; « — » sans date. */
export function dateCourte(iso: string | null, locale: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(langueDesNombres(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
}
