/**
 * Les appels de source d'une réponse de Malica : le numéro posé dans le texte, à l'endroit que le
 * serveur a relevé (`appels`), et l'origine sous laquelle la source se range en bas.
 *
 * Un appel voyage dans le texte sous la forme d'UN caractère de la zone privée d'Unicode : le
 * markdown se découpe ensuite sans le voir, dans un gras comme dans une cellule de tableau.
 *
 * Pur : il ne fait que ranger.
 */
import type { BlocDeReponse, SourceDeLAssistant } from "@malica/socle/ports/assistant";

export interface SourceNumerotee {
  numero: number;
  source: SourceDeLAssistant;
}

export type OrigineDeSource = "corpus" | "internet" | "dossier" | "calcul" | "connaissances";

const PREMIERE_MARQUE = 0xe000;
const DERNIERE_MARQUE = 0xf8ff;
const MARQUES = /([\u{E000}-\u{F8FF}])/u;

const ORIGINES: Partial<Record<SourceDeLAssistant["genre"], OrigineDeSource>> = {
  article: "corpus",
  parametre: "corpus",
  web: "internet",
  calcul: "calcul",
  connaissances: "connaissances",
};

/** D'où vient une source, dans les mots de la personne : tout le reste sort de son dossier. */
export const origineDe = (s: SourceDeLAssistant): OrigineDeSource => ORIGINES[s.genre] ?? "dossier";

/** Les sources dans l'ordre où la réponse les appelle ; celles qui valent pour l'ensemble ensuite. */
export function numeroterLesSources(sources: readonly SourceDeLAssistant[]): SourceNumerotee[] {
  const premier = (s: SourceDeLAssistant) => s.appels?.[0] ?? Number.POSITIVE_INFINITY;
  return [...sources]
    .sort((a, b) => (premier(a) === premier(b) ? 0 : premier(a) - premier(b)))
    .map((source, i) => ({ numero: i + 1, source }));
}

/** Le texte avec ses appels, et les blocs décalés d'autant : leur place compte des caractères. */
export function poserLesAppels(
  texte: string,
  sources: readonly SourceNumerotee[],
  blocs: readonly BlocDeReponse[],
): { texte: string; blocs: BlocDeReponse[] } {
  const appels = sources
    .flatMap(({ numero, source }) => (source.appels ?? []).map((place) => ({ numero, place })))
    .filter(
      ({ numero, place }) => place <= texte.length && numero <= DERNIERE_MARQUE - PREMIERE_MARQUE,
    )
    .sort((a, b) => a.place - b.place || a.numero - b.numero);
  if (appels.length === 0) return { texte, blocs: [...blocs] };
  let marque = "";
  let curseur = 0;
  for (const { numero, place } of appels) {
    marque += texte.slice(curseur, place) + String.fromCharCode(PREMIERE_MARQUE + numero);
    curseur = place;
  }
  return {
    texte: marque + texte.slice(curseur),
    blocs: blocs.map((b) =>
      b.apres === undefined
        ? b
        : { ...b, apres: b.apres + appels.filter((a) => a.place <= b.apres!).length },
    ),
  };
}

/** Un morceau de texte, coupé à ses appels : une chaîne, ou le numéro d'une source. */
export const auxAppels = (texte: string): Array<string | number> =>
  texte
    .split(MARQUES)
    .filter(Boolean)
    .map((m) => (MARQUES.test(m) ? m.charCodeAt(0) - PREMIERE_MARQUE : m));
