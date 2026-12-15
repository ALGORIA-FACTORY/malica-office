/**
 * Le journal du jour, côté écran : le jour lu dans l'adresse.
 *
 * Le jour « d'aujourd'hui » n'est PAS calculé ici : il est celui du cabinet,
 * dans son fuseau (un réglage du cabinet, au défaut de sa juridiction), et
 * l'API le rend. L'horloge du poste n'en décide pas (décision du dirigeant,
 * 29 octobre 2026).
 */

/** Un jour lu dans l'adresse : AAAA-MM-JJ, et une vraie date ; sinon rien. */
export function jourLisible(v: unknown): string | undefined {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  // « 2026-13-45 » a la forme d'un jour sans en être un : `new Date` le rend
  // invalide, et `toISOString` lèverait au milieu du rendu (recette du 29/10).
  const jour = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(jour.getTime())) return undefined;
  return jour.toISOString().slice(0, 10) === v ? v : undefined;
}
