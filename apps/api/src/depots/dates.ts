/**
 * Une date de PostgreSQL, rendue au format ISO `AAAA-MM-JJ`.
 *
 * ============================================================== POURQUOI ICI
 *
 * Cette fonction existait DEUX fois, identique à l'octet près, dans
 * `depots/corpus.ts` et `depots/identite.ts`. Deux copies d'un même geste,
 * c'est une divergence qui attend son heure : on corrige l'une, l'autre garde
 * le défaut, et une date sort différemment selon le dépôt qui l'a lue.
 *
 * ============================================================ POURQUOI PAS `toISOString`
 *
 * `toISOString()` passe par l'UTC : une date de colonne `date` lue à minuit à
 * Tunis (UTC+1) reculerait d'un jour. On lit donc les composantes LOCALES —
 * ce sont celles que le pilote a construites depuis la valeur de la colonne.
 *
 * Une valeur qui n'est pas une `Date` — une chaîne déjà formatée, selon le
 * typage du pilote — est rendue telle quelle. `null` reste `null` : une date
 * absente est une information, pas un défaut à combler.
 */
export function enDate(d: unknown): string | null {
  if (d === null || d === undefined) return null;
  if (!(d instanceof Date)) return String(d);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const JOUR_ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * La date d'une pièce : celle que la personne a DITE (la dernière précision
 * `document_date`), à défaut celle LUE sur le document, sinon rien.
 *
 * Décision du 10 décembre 2026 : une date « à vérifier » se confirme ou se
 * change au crayon, et la date dite l'emporte sur la date lue — à l'écran,
 * dans le jugement, la proposition et la projection des articles (le mois de
 * TVA). La lecture reste intacte (R7) : la précision s'ajoute, rien ne
 * s'efface. Avant, la précision ne complétait qu'une date absente.
 *
 * Une seule règle pour la fiche, le jugement et la proposition — trois copies
 * divergeaient : la fiche ignorait la précision et redemandait la date pour
 * toujours (audit du 25 octobre 2026). La base suit la même règle
 * (`app.date_de_la_piece`).
 */
export function dateDeLaPiece(
  lue: string | null | undefined,
  dite: string | null | undefined,
): string | null {
  if (dite && JOUR_ISO.test(dite)) return dite;
  if (lue && JOUR_ISO.test(lue)) return lue;
  return null;
}
