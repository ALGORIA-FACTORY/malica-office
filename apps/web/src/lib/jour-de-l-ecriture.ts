import { jourOuInstant } from "@/lib/lisible";

/**
 * Une date d'écriture, dans la langue de la personne — jamais un horodatage brut. Une date se
 * lit telle quelle, un instant à l'heure du lecteur, comme l'heure qu'on lui montre à côté.
 */
export function jourDeLEcriture(iso: string, locale: string): string {
  if (Number.isNaN(Date.parse(iso))) return iso;
  return jourOuInstant(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric" });
}
