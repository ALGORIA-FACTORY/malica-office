/**
 * Le régime fiscal d'un dossier, dit dans la langue de la personne.
 *
 * `ref.regimes_fiscaux` porte un libellé en français : affiché tel quel, il
 * restait en français sur les écrans anglais et arabe (recette H, H-02). Chaque
 * régime a sa clé du socle, `fiche.regime.<axe>.<code>` ; un régime que le
 * référentiel ajoute avant sa traduction garde le libellé de la base — jamais
 * son code brut.
 *
 * Pur, sans React : la traduction reçoit `t` en paramètre.
 */
import type { MessageKey } from "@/i18n";

export function libelleDuRegime(
  regime: { axe: string; code: string; libelle: string },
  t: (k: MessageKey) => string,
): string {
  const cle = `fiche.regime.${regime.axe}.${regime.code}` as MessageKey;
  const traduit = t(cle);
  return traduit === cle ? regime.libelle : traduit;
}
