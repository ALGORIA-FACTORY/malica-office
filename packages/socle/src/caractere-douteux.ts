/**
 * Un nombre dont un caractère collé se lit peut-être comme un chiffre : « Z3 » pour « 23 ».
 *
 * Un motif qui cherche des chiffres dans un texte saute la lettre et rend le reste : un nombre
 * bien formé, plausible, amputé. Une OCR rend certains chiffres par une lettre
 * (`ref.glyphes_confondus`) : une telle lettre, SEULE contre le nombre, le rend douteux. Au bout
 * d'un mot (« le2 », « Échéance:20 », « DEL2 »), elle fait partie du mot et ne dit rien.
 *
 * On ne répare pas : « O5 » peut être « 05 », et la suite du texte ne le prouve pas.
 */
export function chiffreDouteuxColle(
  texte: string,
  debut: number,
  fin: number,
  glyphes: readonly string[],
): { avant: boolean; apres: boolean } {
  const imite = (c: string | undefined, voisin: string | undefined): boolean =>
    c !== undefined &&
    glyphes.includes(c.toUpperCase()) &&
    (voisin === undefined || !/\p{L}/u.test(voisin) || glyphes.includes(voisin.toUpperCase()));
  return {
    avant: imite(texte[debut - 1], texte[debut - 2]),
    apres: imite(texte[fin], texte[fin + 1]),
  };
}
