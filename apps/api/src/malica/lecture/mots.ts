/**
 * Découper un fragment de texte en mots, et situer chaque mot sur la page.
 *
 * ================================================================== POURQUOI ICI
 *
 * Aucun lecteur ne rend des mots. La couche texte d'un PDF rend des fragments,
 * Qwen rend des cellules, PaddleOCR rend des lignes. Le plan de jetons, lui,
 * raisonne en MOTS — c'est sa définition, et c'est ce qui permet au modèle de
 * désigner « le jeton 163 » plutôt que de recopier un montant.
 *
 * Ce découpage était écrit DEUX fois, dans deux fichiers, sous le même nom et
 * avec le même commentaire : `pdf-text.ts` et `qwen.ts`. Le 14 octobre 2026,
 * un troisième lecteur arrive, et une troisième copie aurait été une de trop :
 * la première qui aurait corrigé un cas limite aurait laissé les deux autres
 * en arrière.
 *
 * ============================================== CE QUE L'APPROXIMATION PROMET
 *
 * La largeur du fragment est répartie au prorata des caractères. C'est
 * approximatif, c'est assumé, et c'est sans conséquence : à l'intérieur d'un
 * fragment il n'y a pas de grand blanc, et cette largeur ne sert qu'à SITUER
 * le mot dans sa colonne — jamais à produire une valeur. Le texte, lui, est
 * exact.
 *
 * En écriture arabe, le premier mot logique est le plus à droite : la largeur
 * s'alloue depuis la droite, sans quoi une désignation pointerait à l'opposé
 * de ce qu'elle vise.
 */
import type { PageToken } from "@malica/socle/ports/malica";
import { glypheNulRemplace } from "@malica/socle/texte-sans-unicode";

/** Une boîte en coordonnées NORMALISÉES — de 0 à 1 dans la page. */
export interface Boite {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Les écritures qui se lisent de droite à gauche — l'arabe, ici, qui est l'une
 * des trois langues de Malica Office. Plages en échappements : écrites en
 * caractères littéraux, elles embarquent des espaces de largeur nulle.
 */
const RTL =
  /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/;

/** Borne une coordonnée dans la page : rien ne se situe hors de la feuille. */
const borne = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Le « / » d'assiette COLLÉ au nombre qui le suit, en début de mot ou après un « % » :
 * « TVA 7% /22,020 », « 7%/22,020 ». Pilote du 12 décembre 2026 (ticket de pharmacie à deux
 * taux) : « /22,020 » restait un seul mot, aucun montant ne s'y lisait, la base du taux n'était
 * pas citée et la pièce ne pouvait pas se clore. Détaché, le nombre est un mot à lui seul, et sa
 * citation pointe le nombre ; le « / » reste un mot, le texte est inchangé.
 *
 * Seul ce « / »-là se détache : celui d'une date (« 11/12/2026 »), d'un conditionnement
 * (« B/12 ») ou d'un matricule (« 1077315M/A/P/000 ») est entre deux caractères qui ne sont
 * ni un début de mot ni un « % », et reste dans son mot.
 */
const ASSIETTE_COLLEE = /((?<=^|%)\/(?=\p{Nd}))/u;

/**
 * Les mots d'un texte, chacun avec sa position (en caractères) dans le texte : les suites sans
 * blanc, dont le « / » d'assiette collé se détache. La seule définition d'un mot : le découpage
 * ci-dessous, et ce qui se tire caractère par caractère d'une ligne lue (`paddle.ts`), la
 * suivent.
 */
export function motsDuTexte(texte: string): Array<{ debut: number; mot: string }> {
  const sortie: Array<{ debut: number; mot: string }> = [];
  for (const m of texte.matchAll(/\S+/gu)) {
    let debut = m.index ?? 0;
    for (const mot of m[0].split(ASSIETTE_COLLEE)) {
      if (mot.length > 0) sortie.push({ debut, mot });
      debut += mot.length;
    }
  }
  return sortie;
}

export function decouperEnMots(
  fragment: string,
  boite: Boite,
  page: number,
  depuis: number,
): PageToken[] {
  // Un glyphe perdu (U+0000) reste perdu, mais dit autrement : aucun U+0000 n'atteint la base.
  const texte = glypheNulRemplace(fragment).trim();
  if (texte.length === 0) return [];

  const total = texte.length;
  const largeur = boite.x1 - boite.x0;
  const droiteAGauche = RTL.test(texte);
  const sortie: PageToken[] = [];
  let ordinal = depuis;

  for (const { debut, mot } of motsDuTexte(texte)) {
    const part = total > 0 ? largeur / total : largeur;
    const x0 = droiteAGauche ? boite.x1 - part * (debut + mot.length) : boite.x0 + part * debut;

    sortie.push({
      page,
      ordinal,
      text: mot,
      x0: borne(x0),
      y0: borne(boite.y0),
      x1: borne(x0 + part * mot.length),
      y1: borne(boite.y1),
    });
    ordinal += 1;
  }
  return sortie;
}
