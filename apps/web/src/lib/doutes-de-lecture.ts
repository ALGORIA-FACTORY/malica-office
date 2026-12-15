import { seRegleAuCrayon } from "@/lib/garde-de-verification";

/** L'ancre de la liste des doutes : « À vérifier · n » y conduit. */
export const LISTE_DES_DOUTES = "doutes-de-lecture";

/** Les doutes encore ouverts : un champ que le jugement dit « à vérifier », réglable, pas réglé. */
export function doutesOuverts(
  champsAVerifier: readonly string[],
  corriges: ReadonlySet<string>,
): string[] {
  return champsAVerifier.filter((c) => seRegleAuCrayon(c) && !corriges.has(c));
}
