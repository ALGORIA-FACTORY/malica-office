/**
 * Le haut de la première page, ligne imprimée par ligne imprimée.
 *
 * Le titre d'une pièce s'y cherche (`ref.titres_de_piece`), et le refus le cite. Tout le haut
 * de la page citait la raison sociale, l'adresse et le client pour dire « BON DE LIVRAISON »
 * (25 décembre 2026) : chaque ligne finit donc par un saut, et la citation s'arrête à la sienne.
 *
 * Module pur : aucune base, aucun mot écrit ici.
 */
interface JetonDuHaut {
  readonly text: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/**
 * Le texte des jetons, un blanc entre deux mots d'une ligne, un saut entre deux lignes. Deux
 * jetons sont sur la même ligne quand leurs centres sont à moins d'une demi-hauteur ; un blanc
 * plus large que `ecart` hauteurs (réglage du pack, `lecture.ecart_des_blocs_du_titre`) la
 * coupe : la raison sociale à gauche n'est pas le titre à droite. `null` : aucun jeton.
 */
export function texteDuHaut(
  jetons: readonly JetonDuHaut[],
  ecart: number = Number.POSITIVE_INFINITY,
): string | null {
  const lignes: { y: number; h: number; jetons: JetonDuHaut[] }[] = [];
  for (const t of [...jetons].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
    const y = (t.y0 + t.y1) / 2;
    const h = t.y1 - t.y0;
    const ligne = lignes.find((l) => Math.abs(l.y - y) <= Math.min(l.h, h) / 2);
    if (ligne) ligne.jetons.push(t);
    else lignes.push({ y, h, jetons: [t] });
  }
  const textes = lignes.map((l) =>
    l.jetons
      .sort((a, b) => a.x0 - b.x0)
      .reduce((texte, t, i, tous) => {
        const avant = tous[i - 1];
        if (!avant) return t.text;
        const coupe = t.x0 - avant.x1 > ecart * Math.min(l.h, t.y1 - t.y0);
        return `${texte}${coupe ? "\n" : " "}${t.text}`;
      }, ""),
  );
  return textes.join("\n") || null;
}

/** Les lignes imprimées de `texte` que couvre l'intervalle trouvé, réunies par un blanc. */
export function lignesCitees(texte: string, debut: number, longueur: number): string {
  const fin = texte.indexOf("\n", debut + longueur);
  return texte
    .slice(texte.lastIndexOf("\n", debut) + 1, fin < 0 ? undefined : fin)
    .replace(/\s+/gu, " ")
    .trim();
}
