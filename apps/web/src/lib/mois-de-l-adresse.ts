/**
 * Le mois porté par l'adresse (`?mois=AAAA-MM`) : la TVA et l'accueil le lisent par la même
 * garde. Un mois mal formé ou à venir est ignoré.
 *
 * `moisLocal` et non `currentPeriod` (la même chose) : cette garde part avec le premier écran
 * de toutes les pages, et `hooks/use-tva` y emmenait le moteur de TVA, decimal.js et zod.
 */
import { moisLocal } from "@/lib/lisible";

export function moisDeLAdresse(s: Record<string, unknown>): { mois?: string } {
  const mois = s["mois"];
  return typeof mois === "string" &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(mois) &&
    mois <= moisLocal(new Date())
    ? { mois }
    : {};
}
