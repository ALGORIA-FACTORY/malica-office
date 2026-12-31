/**
 * La fusion des classes CSS — l'assistant que tous les écrans appellent pour habiller.
 *
 * `cn` accepte des classes conditionnelles et garde, quand deux classes Tailwind se
 * contredisent, la dernière : un composant peut ainsi proposer un style par défaut
 * que l'écran qui l'emploie redéfinit, sans que les deux s'additionnent.
 */
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { FocusEvent } from "react";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Passer à un autre onglet ou à une autre application n'est pas quitter le champ : le navigateur
 * annonce une sortie, mais le champ reste l'élément actif et la personne y revient.
 */
export function resteDansLeChamp(e: FocusEvent<HTMLElement>) {
  return document.activeElement === e.currentTarget;
}

/**
 * La molette fait défiler la page, elle ne change pas un nombre : Chrome l'applique au champ
 * numérique où se trouve le curseur. Le champ rend donc la main au défilement.
 */
export const laMoletteDefile = (e: { currentTarget: HTMLElement }) => e.currentTarget.blur();
