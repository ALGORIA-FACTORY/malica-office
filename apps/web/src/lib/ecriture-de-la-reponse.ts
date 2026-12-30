/**
 * Ce qui se montre d'une réponse pendant qu'elle s'écrit : un début qui ne casse aucune forme.
 *
 * On ne s'arrête ni au milieu d'un mot, ni dans un gras, ni dans un tableau : la personne verrait
 * passer des astérisques et des barres avant que la forme se referme.
 */
const LIGNE_DE_TABLEAU = /^\s*\|/;

const finDeLigne = (texte: string, depuis: number) => {
  const fin = texte.indexOf("\n", depuis);
  return fin < 0 ? texte.length : fin;
};

/** La première place à partir de `place` où le texte peut s'arrêter proprement. */
export function arretLisible(texte: string, place: number): number {
  if (place >= texte.length) return texte.length;
  const debut = texte.lastIndexOf("\n", place - 1) + 1;
  let fin = finDeLigne(texte, place);
  if (LIGNE_DE_TABLEAU.test(texte.slice(debut, fin))) {
    while (
      fin < texte.length &&
      LIGNE_DE_TABLEAU.test(texte.slice(fin + 1, finDeLigne(texte, fin + 1)))
    )
      fin = finDeLigne(texte, fin + 1);
    return fin;
  }
  const mot = /\s/.exec(texte.slice(place, fin));
  const arret = mot ? place + mot.index : fin;
  const ouvert = (texte.slice(debut, arret).split("**").length - 1) % 2 === 1;
  if (!ouvert) return arret;
  const fermeture = texte.indexOf("**", arret);
  return fermeture < 0 || fermeture > fin ? fin : fermeture + 2;
}

/** La réponse sans sa mise en forme : ce qui se copie dans un courriel, ce qui se lit à voix haute. */
export const texteSansMiseEnForme = (texte: string): string =>
  texte
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*\n/gm, "")
    .replace(/^\s*\|\s*(.*?)\s*\|\s*$/gm, (_l, cellules: string) =>
      cellules.split(/\s*\|\s*/).join("\t"),
    );
