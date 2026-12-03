/**
 * La longueur du mot de passe, contrôlée pendant la saisie (recette du 3 décembre 2026, A-02/A-08).
 *
 * Sans contrôle à l'écran, l'erreur la plus courante de l'inscription partait au serveur et revenait
 * avec un message vague. La règle est celle du serveur (`LONGUEUR_MIN_DU_MOT_DE_PASSE`, compte en
 * unités de texte comme la validation de l'API) : l'écran ne peut pas en avoir une autre.
 */
import { LONGUEUR_MIN_DU_MOT_DE_PASSE } from "@malica/socle/ports/auth";

/** Combien de caractères manquent encore ; 0 quand la longueur est atteinte. */
export function caracteresManquants(motDePasse: string): number {
  return Math.max(0, LONGUEUR_MIN_DU_MOT_DE_PASSE - motDePasse.length);
}
