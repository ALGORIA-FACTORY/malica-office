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
  lue_en_partie: "pme.verif.alerte.lue_en_partie",
  valeur_a_verifier: "pme.verif.alerte.valeur_a_verifier",
  total_absent: "pme.verif.alerte.total_absent",
  total_en_ecart: "pme.verif.alerte.total_en_ecart",
  calcul_incomplet: "pme.verif.alerte.calcul_incomplet",
  total_non_verifie: "pme.verif.alerte.total_non_verifie",
  non_controlee: "pme.verif.alerte.non_controlee",
  avoir: "pme.verif.alerte.avoir",
  autre_societe: "pme.verif.alerte.autre_societe",
};

/** La pastille courte d'une alerte, dans la file du cabinet. */
export const CLE_DE_LA_PASTILLE: Record<CodeAlerteDeLecture, MessageKey> = {
  type_non_reconnu: "cab.file.alerte.type_non_reconnu",
  non_lue: "cab.file.alerte.non_lue",
  lue_en_partie: "cab.file.alerte.lue_en_partie",
  valeur_a_verifier: "cab.file.alerte.valeur_a_verifier",
  total_absent: "cab.file.alerte.total_absent",
  total_en_ecart: "cab.file.alerte.total_en_ecart",
  calcul_incomplet: "cab.file.alerte.calcul_incomplet",
  total_non_verifie: "cab.file.alerte.total_non_verifie",
  non_controlee: "cab.file.alerte.non_controlee",
  avoir: "cab.file.alerte.avoir",
  autre_societe: "cab.file.alerte.autre_societe",
};

/** Toutes les clés que la garde dit — pour l'épreuve de traduction. */
export const CLES_DE_LA_GARDE: readonly MessageKey[] = [
  ...Object.values(CLE_DE_L_ALERTE),
  ...Object.values(CLE_DE_LA_PASTILLE),
  "pme.verif.confirme",
  "pme.verif.passer",
  "pme.verif.casesAVerifier",
  "pme.verif.jugementEnCours",
  "pme.verif.jugementEchec",
];

/**
 * Les cases que la personne peut régler elle-même, au crayon ou à la feuille du nom : l'émetteur,
 * la date, les montants du pied, les droits et les lignes. Une autre case que le jugement dirait
 * « à vérifier » (un numéro, un matricule) se montre, mais n'attend pas un geste que l'écran
 * n'offre pas : « C'est bon » ne l'attend pas (revue du 10 décembre 2026).
 */
const REGLABLE_AU_CRAYON =
  /^(issuer|document_date|totals\.(base_ht|vat|ttc|withholding)|other_charges\[\d+\]\.amount|lines\[\d+\]\.(base_ht|vat_amount)|articles\[\d+\]\.(designation|quantity|unit_price_ht|total_ht|tax_code))$/;

/** Le geste qui règle une case, nommé : « Vérifier la date ». Une autre case se règle sur la fiche. */
const VERIFIER_LE_CHAMP: Readonly<Record<string, MessageKey>> = {
  issuer: "pme.verif.champ.emetteur",
  document_date: "pme.verif.champ.date",
  "totals.base_ht": "pme.verif.champ.base",
  "totals.vat": "pme.verif.champ.tva",
  "totals.ttc": "pme.verif.champ.total",
  "totals.withholding": "pme.verif.champ.retenue",
};

export const cleDuChampAVerifier = (champ: string): MessageKey =>
  VERIFIER_LE_CHAMP[champ] ?? "pme.verif.champ.autre";

export function seRegleAuCrayon(champ: string): boolean {
  return REGLABLE_AU_CRAYON.test(champ);
}

export interface GardeDeVerification {
  /** « C'est bon » est offert. */
  offert: boolean;
  /** La personne doit confirmer d'un geste avant qu'il le soit. */
  aConfirmer: boolean;
}

/**
 * `casesAVerifier` (9 décembre 2026, « un geste ») : les cases que le jugement dit « à vérifier »
 * et que personne n'a encore réglées. Tant qu'il en reste, « C'est bon » attend : la personne
 * touche la case, et son crayon dit « C'est juste » ou enregistre la correction.
 */
export function gardeDeVerification(
  alerte: AlerteDeLecture | null | undefined,
  confirmee: boolean,
  casesAVerifier = 0,
  /**
   * Le jugement de la pièce est-il arrivé ? Tant qu'il charge, ou s'il a échoué, on ne sait pas
   * ce qui reste à vérifier : « C'est bon » attend (revue du 10 décembre 2026).
   */
  jugementConnu = true,
): GardeDeVerification {
  if (alerte?.niveau === "bloque") return { offert: false, aConfirmer: false };
  if (!jugementConnu || casesAVerifier > 0) return { offert: false, aConfirmer: false };
  if (!alerte) return { offert: true, aConfirmer: false };
  return { offert: confirmee, aConfirmer: true };
}
