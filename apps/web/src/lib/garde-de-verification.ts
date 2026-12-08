/**
 * La garde du bouton « C'est bon » de l'écran « Vérifier la lecture ».
 *
 * Audit du 1er décembre 2026 (OCR-34) : le bouton n'avait aucune condition, et un total non lu
 * ou invraisemblable partait chez le cabinet. La règle de ce qui doit se dire est celle du Socle
 * (`alerteDeLecture`, déterministe) ; ce module n'y ajoute que ce que la personne a fait.
 *
 * - `bloque` : il n'y a rien à confirmer — le bouton ne s'offre pas. La personne corrige.
 * - `confirmer` : une valeur existe mais rien ne la prouve — le bouton ne s'offre qu'après un
 *   geste explicite (« J'ai vérifié cette pièce »).
 */
import type { AlerteDeLecture, CodeAlerteDeLecture } from "@malica/socle/alerte-de-lecture";
import type { MessageKey } from "@malica/socle/messages";

export const CLE_DE_L_ALERTE: Record<CodeAlerteDeLecture, MessageKey> = {
  type_non_reconnu: "pme.verif.alerte.type_non_reconnu",
  non_lue: "pme.verif.alerte.non_lue",
  total_absent: "pme.verif.alerte.total_absent",
  total_en_ecart: "pme.verif.alerte.total_en_ecart",
  total_non_verifie: "pme.verif.alerte.total_non_verifie",
  avoir: "pme.verif.alerte.avoir",
  autre_societe: "pme.verif.alerte.autre_societe",
};

/** La pastille courte d'une alerte, dans la file du cabinet. */
export const CLE_DE_LA_PASTILLE: Record<CodeAlerteDeLecture, MessageKey> = {
  type_non_reconnu: "cab.file.alerte.type_non_reconnu",
  non_lue: "cab.file.alerte.non_lue",
  total_absent: "cab.file.alerte.total_absent",
  total_en_ecart: "cab.file.alerte.total_en_ecart",
  total_non_verifie: "cab.file.alerte.total_non_verifie",
  avoir: "cab.file.alerte.avoir",
  autre_societe: "cab.file.alerte.autre_societe",
};

/** Toutes les clés que la garde dit — pour l'épreuve de traduction. */
export const CLES_DE_LA_GARDE: readonly MessageKey[] = [
  ...Object.values(CLE_DE_L_ALERTE),
  ...Object.values(CLE_DE_LA_PASTILLE),
  "pme.verif.confirme",
  "pme.verif.passer",
  "pme.capture.fin.aRevoir",
];

export interface GardeDeVerification {
  /** « C'est bon » est offert. */
  offert: boolean;
  /** La personne doit confirmer d'un geste avant qu'il le soit. */
  aConfirmer: boolean;
}

export function gardeDeVerification(
  alerte: AlerteDeLecture | null | undefined,
  confirmee: boolean,
): GardeDeVerification {
  if (!alerte) return { offert: true, aConfirmer: false };
  if (alerte.niveau === "bloque") return { offert: false, aConfirmer: false };
  return { offert: confirmee, aConfirmer: true };
}
