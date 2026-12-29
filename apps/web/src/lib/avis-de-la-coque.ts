/**
 * Ce que la coque Android doit dire à la personne, d'où que l'entrée arrive :
 * un lien vers une page qui n'est que sur le web, des fichiers partagés
 * qu'elle n'a pas pu lire. Un seul avis à la fois, le dernier ; la racine
 * l'affiche (`components/malica/avis-de-la-coque.tsx`).
 */
import { useSyncExternalStore } from "react";

export type AvisDeLaCoque =
  { genre: "lien_du_web" } | { genre: "partage_illisible"; nombre: number };

let avis: AvisDeLaCoque | null = null;
const abonnes = new Set<() => void>();

export function donnerLAvis(suivant: AvisDeLaCoque | null): void {
  avis = suivant;
  for (const abonne of abonnes) abonne();
}

function sAbonner(abonne: () => void): () => void {
  abonnes.add(abonne);
  return () => {
    abonnes.delete(abonne);
  };
}

const lire = () => avis;

export function useAvisDeLaCoque(): AvisDeLaCoque | null {
  return useSyncExternalStore(sAbonner, lire, lire);
}
