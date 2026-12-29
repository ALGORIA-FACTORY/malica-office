import type { z } from "zod";

/** Un refus métier, rendu comme tel au client (22023), jamais comme une panne. */
export function refusMetier(message: string): Error {
  return Object.assign(new Error(message), { code: "22023" });
}

/**
 * Ce que l'appelant a envoyé, lu par son schéma : hors forme, c'est un refus de saisie, jamais une
 * panne. Une donnée du serveur se lit, elle, par `schema.parse` : hors forme, elle est une panne.
 */
export function lireLaSaisie<T>(schema: z.ZodType<T>, valeur: unknown): T {
  const lu = schema.safeParse(valeur);
  if (!lu.success) throw refusMetier("refus.saisie.mal_formee");
  return lu.data;
}
