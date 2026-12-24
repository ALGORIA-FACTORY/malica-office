/**
 * Deux gestes vers le client, comme la maquette : retourner la pièce (un motif bloquant) ou demander
 * un complément (un motif d'avertissement). Le référentiel des motifs dit la gravité ; sans motif
 * bloquant, le retour les garde tous.
 */
import type { RejetMotif } from "@malica/socle/ports/repositories";

export function motifsParGeste(motifs: readonly RejetMotif[]): {
  retour: readonly RejetMotif[];
  complement: readonly RejetMotif[];
} {
  const complement = motifs.filter((m) => m.severity === "avertissement");
  const bloquants = motifs.filter((m) => m.severity !== "avertissement");
  return { retour: bloquants.length > 0 ? bloquants : motifs, complement };
}
