/**
 * Les champs que « Vérifier la lecture » corrige sans quitter le parcours
 * (`components/malica/correction-sur-place.tsx`). Les autres se corrigent sur la fiche.
 */
import type { MessageKey } from "@malica/socle/messages";
import type { PieceLue } from "@malica/socle/ports/repositories";
import { STATUTS_PRECISABLES } from "@malica/socle/statut-de-la-piece";

export const LA_DATE = "document_date";
export const LE_NOM = "issuer";

/** Les montants du pied, et leur nom à l'écran. */
export const MONTANTS: Readonly<Record<string, MessageKey>> = {
  "totals.base_ht": "pme.extract.base",
  "totals.vat": "pme.extract.vat",
  "totals.ttc": "pme.verifie.total",
};

/**
 * Ce champ de cette pièce se corrige-t-il ici ? La date, toujours. Le nom et les montants, sur
 * une facture ; un total sous retenue est un net, que la fiche explique.
 */
export function seCorrigeSurPlace(
  p: Pick<PieceLue, "status" | "typeLu" | "retenue" | "decimales">,
  champ: string,
): boolean {
  if (!STATUTS_PRECISABLES.has(p.status)) return false;
  if (champ === LA_DATE) return true;
  if (p.typeLu) return false;
  if (champ === LE_NOM) return true;
  // Sans décimales au référentiel, la saisie d'un montant n'a pas de borne.
  return champ in MONTANTS && !p.retenue && p.decimales != null;
}
