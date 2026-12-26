/**
 * Le français rangé à côté des clés d'un jugement (`@malica/socle/phrase`).
 *
 * Le jugement garde les deux : la clé et ses valeurs, que l'écran dit dans la langue de la
 * personne, et la phrase française, que lisent les archives, les journaux et la mesure. Elle se
 * compose ici, depuis le même dictionnaire : jamais deux textes à tenir d'accord.
 */
import { texte } from "@malica/socle/conseil";
import type { MessageKey } from "@malica/socle/messages-fr";
import { direLesPhrases, type Dit, type Phrase, type ValeurDite } from "@malica/socle/phrase";

export const phrase = (cle: MessageKey, valeurs?: Record<string, ValeurDite>): Phrase =>
  valeurs ? { cle, valeurs } : { cle };

export const enFrancais = (dites: readonly Dit[]): string =>
  direLesPhrases(dites, {
    langue: "fr",
    dire: (cle, valeurs) => texte("fr", cle, valeurs),
    champ: (chemin) => chemin,
  });

/** Les parties d'une même raison (« … ; … »), et leur français. */
export function raisonDite(parties: readonly Dit[]): { raison: string; dites: readonly Dit[] } {
  return { raison: parties.map((x) => enFrancais([x])).join(" ; "), dites: parties };
}
