/**
 * Les charges que la personne a nommées elle-même : l'écran des charges et l'assistant les
 * rangent par la même fonction, pour ne jamais donner deux noms à la même dépense.
 */

import type { PieceArticle } from "../../ports/repositories.ts";

interface Famille {
  code: string;
  label: string;
  isFallback: boolean;
  ordinal: number;
}

/** Une nature en mots n'est pas un code du pack : son préfixe la tient à part. */
const PREFIXE = "libre:";

/**
 * Une charge que la personne a nommée elle-même (« Gardiennage ») se lit sous ses mots, pas sous
 * « Non classée ». Le référentiel ne porte pas cette famille : elle n'existe que dans l'écran, au
 * rang de celle de repli, et la comptabilité lui donnera son compte.
 *
 * Au Socle depuis le 27 décembre 2026 : « Vos charges » et « Parler à Malica » les nomment pareil.
 */
export function avecLesNaturesLibres<F extends Famille>(
  articles: readonly PieceArticle[],
  familles: readonly F[],
): { articles: PieceArticle[]; familles: F[] } {
  const repli = familles.find((f) => f.isFallback);
  if (!repli) return { articles: [...articles], familles: [...familles] };
  const libres = new Map<string, F>();
  const rendus = articles.map((a) => {
    if (!a.natureLibre || a.familleCode !== repli.code) return a;
    const code = PREFIXE + a.natureLibre.toLocaleLowerCase();
    if (!libres.has(code))
      libres.set(code, { ...repli, code, label: a.natureLibre, isFallback: false });
    return { ...a, familleCode: code };
  });
  return { articles: rendus, familles: [...familles, ...libres.values()] };
}
