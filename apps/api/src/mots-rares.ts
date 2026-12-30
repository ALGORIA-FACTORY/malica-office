/**
 * Classer des textes par les mots d'une recherche, les plus rares d'abord : dans « TVA sur
 * immobilisations », le mot que peu de textes portent compte plus que celui qu'ils portent tous.
 * Aucune liste de mots vides : un mot partout ne pèse presque rien.
 */
import { comparable } from "@malica/socle/mot-comparable";

/** Un mot sans sa terminaison : « immobilisation » trouve « immobilisations ». */
const racinesDe = (texte: string): Set<string> =>
  new Set((comparable(texte).match(/[\p{L}\d]{3,}/gu) ?? []).map((mot) => mot.slice(0, 6)));

/** Les éléments qui portent au moins un mot de la recherche, du plus proche au moins proche. */
export function parMotsRares<T>(
  elements: readonly T[],
  texteDe: (element: T) => string,
  recherche: string,
): T[] {
  const lus = elements.map((element) => ({ element, racines: racinesDe(texteDe(element)) }));
  const poids = [...racinesDe(recherche)].map((racine) => ({
    racine,
    valeur: 1 / Math.max(lus.filter((l) => l.racines.has(racine)).length, 1),
  }));
  return lus
    .map(({ element, racines }) => ({
      element,
      note: poids.reduce((n, p) => (racines.has(p.racine) ? n + p.valeur : n), 0),
    }))
    .filter((l) => l.note > 0)
    .sort((a, b) => b.note - a.note)
    .map((l) => l.element);
}
