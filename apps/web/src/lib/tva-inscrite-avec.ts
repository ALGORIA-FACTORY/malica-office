/**
 * La TVA « mariée » à une sortie du relevé : la ligne de TVA que la banque a imprimée à côté
 * d'une commission, et qui s'inscrit AVEC elle quand la nature choisie le prévoit.
 *
 * Deux écrans en ont besoin — la ligne du relevé qu'on inscrit (`ecriture-d-une-ligne.tsx`) et le
 * rapprochement qui la retire de la liste des lignes restantes (`cabinet.rapprochement.tsx`). La
 * règle vivait dans le fichier du composant, ce qui empêchait le rechargement à chaud de React
 * (une seule alerte du lint, refactor du 25 décembre 2026) : elle vit ici, sans dépendance à
 * l'écran. Rien n'est calculé : la nature dit si sa composition contient la ligne mariée.
 */
import type { EcritureDeLigne, NatureDEcriture } from "@malica/socle/ports/repositories";

/** La TVA mariée à la ligne, quand la nature choisie l'inscrit avec elle ; `null` sinon. */
export function tvaInscriteAvec(
  { mariee }: EcritureDeLigne,
  nature: NatureDEcriture | null,
): EcritureDeLigne["mariee"] {
  return mariee && nature?.lignes.some((l) => l.ligneId === mariee.ligneId) ? mariee : null;
}
