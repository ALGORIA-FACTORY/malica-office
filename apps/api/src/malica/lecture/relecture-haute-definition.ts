/**
 * La zone que le moteur demande de relire en grand (`demande_relecture_fhd` de `@malica/sudoku`).
 *
 * Une remise globale imprimée sans total brut ne se prouve pas : le moteur s'abstient et désigne la
 * zone. Personne ne lisait cette demande. Désormais elle s'inscrit au parcours de la pièce, et, si
 * `lecture.relecture_haute_definition` vaut 1, le second lecteur local relit cette zone à la cote de
 * relecture (`lecture.cote_de_relecture`). Rien ne sort du serveur, aucun modèle n'est appelé. La
 * relecture n'est gardée que si elle prouve les lignes sans rien perdre : le calcul tranche.
 *
 * Module pur : ni base, ni réseau.
 */
import type { SortieDuSudoku } from "@malica/sudoku";

import type { PageToken } from "./token-plan.ts";

export type DemandeHauteDefinition = NonNullable<
  NonNullable<SortieDuSudoku["ombre"]>["demande_relecture_fhd"]
>;

/** Ce que la demande est devenue, tel que le parcours de la pièce l'inscrit. */
export interface SuiteDeLaDemande {
  readonly motif: DemandeHauteDefinition["motif"];
  /** Les jetons que la zone couvre. */
  readonly jetons: number;
  /** `non_relue` : éteinte, ou aucun second lecteur ; `sans_gain` : relue, rien de mieux prouvé. */
  readonly suite: "non_relue" | "sans_gain" | "retenue";
}

/**
 * Les jetons à relire : ceux de la zone et ceux de la rangée juste au-dessus, où s'imprime le total
 * brut qui manque. Au plus `max`, les plus proches de la zone d'abord ; tous sur sa page.
 */
export function jetonsDeLaZone(
  tokens: readonly PageToken[],
  demande: DemandeHauteDefinition,
  max: number,
): number[] {
  const page = demande.zone[0]?.page;
  const zone = tokens.flatMap((t, i) =>
    t.page === page && demande.zone.some((r) => r.page === t.page && r.ordinal === t.ordinal)
      ? [i]
      : [],
  );
  if (zone.length === 0) return [];
  const haut = Math.min(...zone.map((i) => tokens[i]!.y0));
  const centre = (t: PageToken) => (t.y0 + t.y1) / 2;
  const dessus = tokens
    .map((t, i) => ({ t, i }))
    .filter(({ t, i }) => t.page === page && !zone.includes(i) && centre(t) < haut)
    .sort((a, b) => centre(b.t) - centre(a.t));
  const voisine = dessus[0]?.t;
  const rangee = voisine
    ? dessus.filter(({ t }) => centre(t) >= voisine.y0 && centre(t) <= voisine.y1).map((x) => x.i)
    : [];
  return [...zone, ...rangee].slice(0, Math.max(0, max));
}
