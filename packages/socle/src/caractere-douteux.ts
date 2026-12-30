/**
 * Un nombre dont un caractère collé se lit peut-être comme un chiffre : « Z3 » pour « 23 ».
 *
 * Un motif qui cherche des chiffres dans un texte saute la lettre et rend le reste : un nombre
 * bien formé, plausible, amputé. Une OCR rend certains chiffres par une lettre
 * (`ref.glyphes_confondus`) : une suite faite de ces seules lettres, collée au nombre, le rend
 * douteux. Au bout d'un mot (« le2 », « Échéance:20 », « avril2026 »), la lettre fait partie du mot
 * et ne dit rien : le mot se regarde en entier.
 *
 * On ne répare pas : « O5 » peut être « 05 », et la suite du texte ne le prouve pas.
 */
export function chiffreDouteuxColle(
  texte: string,
  debut: number,
  fin: number,
  glyphes: readonly string[],
): { avant: boolean; apres: boolean } {
  const imitent = (depuis: number, pas: 1 | -1): boolean => {
    let i = depuis;
    for (; texte[i] !== undefined; i += pas) {
      const c = texte[i]!;
      if (glyphes.includes(c.toUpperCase())) continue;
      if (/\p{L}/u.test(c)) return false;
      break;
    }
    return i !== depuis;
  };
  return { avant: imitent(debut - 1, -1), apres: imitent(fin, 1) };
}
