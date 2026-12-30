import type { RejetMotif } from "@malica/socle/ports/repositories";

/** Un motif choisi, et ce que la personne y ajoute. */
export interface MotifChoisi {
  motifId: string;
  note: string;
}

export const demandeUneNote = (motifs: readonly RejetMotif[], choix: MotifChoisi) =>
  !!motifs.find((m) => m.id === choix.motifId)?.requiresNote;
/** Un motif est choisi, avec sa note quand il la demande. */
export const motifComplet = (motifs: readonly RejetMotif[], choix: MotifChoisi) =>
  choix.motifId !== "" && (!demandeUneNote(motifs, choix) || choix.note.trim() !== "");
