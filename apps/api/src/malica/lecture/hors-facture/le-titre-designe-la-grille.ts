/**
 * Le titre imprimé en tête d'une pièce désigne la grille de son type.
 *
 * Les titres viennent de la base (`ref.formes_des_valeurs`, domaine `grille_du_titre`), jamais
 * d'ici : le cabinet en ajoute sans déploiement. Déterministe : un titre est une ligne de la
 * PREMIÈRE page qui COMMENCE par une forme connue (« Règlement par quittance » dans le corps
 * d'une facture n'est pas un titre). Zéro ou deux grilles désignées : rien n'est désigné, la
 * pièce se lit comme avant, par la grille « facture » — le moteur ne devine pas un type.
 */
import { comparable } from "@malica/socle/mot-comparable";

import type { PageToken } from "../token-plan.ts";

export interface TitreDeGrille {
  readonly grille: string;
  readonly forme: string;
}

/** Les mots d'une écriture : sans accent ni casse, apostrophes et traits d'union comme espaces. */
function mots(s: string): string[] {
  return comparable(s)
    .replace(/[’'`´-]/g, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((m) => m !== "");
}

/** Les lignes de la page 1 : des mots dont les centres verticaux sont à une demi-hauteur. */
function lignesDeLaPage(plan: readonly PageToken[]): string[][] {
  const lignes: { y: number; h: number; mots: PageToken[] }[] = [];
  for (const t of [...plan.filter((p) => p.page === 1)].sort((a, b) => a.y0 - b.y0)) {
    const y = (t.y0 + t.y1) / 2;
    const h = t.y1 - t.y0;
    const ligne = lignes.find((l) => Math.abs(l.y - y) <= Math.min(l.h, h) / 2);
    if (ligne) ligne.mots.push(t);
    else lignes.push({ y, h, mots: [t] });
  }
  return lignes.map((l) => l.mots.sort((a, b) => a.x0 - b.x0).flatMap((t) => mots(t.text)));
}

/** La grille que le titre de la pièce désigne ; nulle si aucun titre, ou si deux grilles. */
export function grilleDuTitre(
  plan: readonly PageToken[],
  titres: readonly TitreDeGrille[],
): string | null {
  const formes = titres.map((t) => ({ grille: t.grille, mots: mots(t.forme) }));
  const designees = new Set<string>();
  for (const ligne of lignesDeLaPage(plan))
    for (const f of formes)
      if (f.mots.length > 0 && f.mots.every((m, i) => ligne[i] === m)) designees.add(f.grille);
  return designees.size === 1 ? [...designees][0]! : null;
}
