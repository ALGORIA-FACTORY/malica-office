/**
 * LES PAGES NON LUES D'UNE LECTURE, telles que la base les garde.
 *
 * La lecture sait combien de pages elle n'a pas lues (`VisionRead.pagesNonLues`) ; ce compte
 * mourait avec elle. Il se garde dans les drapeaux de l'extraction, seul endroit que le jugement
 * (`analyse.ts`), l'écran du cabinet et la relecture sous un autre type lisent déjà. Écrit et relu
 * ici, et nulle part ailleurs.
 *
 * `capture.pages_lues` n'est pas cette place : elle garde l'homographie des pages LUES.
 */
import type { ReadFlag } from "@malica/socle/ports/malica";

const CODE = "lecture_tronquee" as const satisfies ReadFlag["code"];

export const drapeauDesPagesNonLues = (nombre: number): ReadFlag => ({
  field: "pages",
  code: CODE,
  detail: String(nombre),
});

/** Le nombre de pages que cette lecture n'a pas lues ; `0` quand rien ne le dit. */
export function pagesNonLuesDe(
  flags: ReadonlyArray<{ code?: unknown; detail?: unknown }> | null | undefined,
): number {
  const drapeau = (flags ?? []).find((f) => f.code === CODE);
  if (!drapeau) return 0;
  const nombre = Number(drapeau.detail);
  // Un drapeau sans compte lisible dit quand même qu'il en manque.
  return Number.isInteger(nombre) && nombre > 0 ? nombre : 1;
}
