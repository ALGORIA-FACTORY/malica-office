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

/** La règle d'un tableau (`|---|--:|`), sous son en-tête : elle ne porte aucun mot. */
export const estUneRegleDeTableau = (ligne: string): boolean =>
  ligne.includes("|") && ligne.includes("-") && /^[|:\s-]+$/.test(ligne);

/** La réponse sans sa mise en forme : ce qui se copie dans un courriel, ce qui se lit à voix haute. */
export const texteSansMiseEnForme = (texte: string): string =>
  texte
    .split("\n")
    .filter((ligne) => !estUneRegleDeTableau(ligne))
    .map((ligne) =>
      LIGNE_DE_TABLEAU.test(ligne)
        ? ligne
            .split("|")
            .slice(1, -1)
            .map((cellule) => cellule.trim())
            .join("\t")
        : ligne.replace(/^#{1,6}\s+/, ""),
    )
    .join("\n")
    .replace(/\*\*([^*]+)\*\*/g, "$1");

/**
 * « 8 215 dinars » et « 15 % » restent d'un seul tenant : leurs blancs deviennent insécables. En
 * arabe, un blanc ordinaire laisserait l'écran retourner le nombre (« 215 8 »).
 */
export const sansCoupure = (texte: string): string =>
  texte.replace(/(?<=\d) (?=\d{3}(?!\d)|%)/g, "\u00a0");
