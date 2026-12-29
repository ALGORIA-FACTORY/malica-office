/** Ce qu'on dit en délettrant : le motif choisi, et la note quand il la demande. */
import type { RejetMotif } from "@malica/socle/ports/repositories";

export interface DelettrageSaisi {
  motifId: string;
  note: string;
}

/** Le motif choisi demande une note qui n'est pas écrite. */
export function noteDuDelettrageManquante(
  motifs: readonly RejetMotif[],
  saisi: DelettrageSaisi | null,
): boolean {
  return !!motifs.find((m) => m.id === saisi?.motifId)?.requiresNote && !saisi?.note.trim();
}
