import type { MessageKey } from "@/i18n";

/**
 * Les deux seuls types que la lecture rend aujourd'hui. Le référentiel en porte
 * douze, et `referentiel.typesDeDocument` les nomme ; `PieceLue.kind`, lui, n'en
 * porte que deux. On n'affiche donc que ce qu'on reçoit — et par une clé, jamais
 * par le code de la base.
 */
export const CLE_DU_TYPE: Record<"facture_achat" | "facture_vente", MessageKey> = {
  facture_achat: "pme.capture.type.achat",
  facture_vente: "pme.capture.type.vente",
};
