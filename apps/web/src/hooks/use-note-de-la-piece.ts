/**
 * La note courte d'une pièce : son texte, si elle se change encore, sa borne (le réglage de la
 * Tour), et le geste qui l'écrit par sa porte (`capture.ecrireLaNote` → `piece_note_ecrire`).
 * La base fige, borne et journalise ; aucun modèle ne la lit.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

const cleDeLaNote = (pieceId: string) => ["note-de-la-piece", pieceId] as const;
/** Ce que la personne a tapé et pas encore enregistré : le geste du circuit l'enregistre d'abord. */
const cleDuBrouillon = (pieceId: string) => ["note-de-la-piece", pieceId, "brouillon"] as const;

/**
 * Avant un geste du circuit (transmettre, classer, garder, mettre au privé) : une note tapée et
 * pas encore enregistrée part d'abord, sinon elle serait perdue — ou refusée, la transmission
 * la figeant. Attendue par `onMutate` : le geste ne part qu'après elle.
 */
export function useNoteAvantLeGeste(pieceId: string) {
  const qc = useQueryClient();
  return async () => {
    const brouillon = qc.getQueryData<string | null>(cleDuBrouillon(pieceId)) ?? null;
    if (brouillon === null) return;
    const enregistree =
      qc.getQueryData<{ texte: string | null }>(cleDeLaNote(pieceId))?.texte ?? "";
    if (brouillon.trim() !== enregistree) {
      await office().capture.ecrireLaNote(pieceId, brouillon);
    }
    qc.setQueryData(cleDuBrouillon(pieceId), null);
    await qc.invalidateQueries({ queryKey: cleDeLaNote(pieceId), exact: true });
  };
}

export function useNoteDeLaPiece(pieceId: string) {
  const qc = useQueryClient();
  const note = useQuery({
    queryKey: cleDeLaNote(pieceId),
    queryFn: () => office().capture.noteDeLaPiece(pieceId),
  });
  const ecrire = useMutation({
    mutationFn: (texte: string) => office().capture.ecrireLaNote(pieceId, texte),
    onSuccess: () => qc.invalidateQueries({ queryKey: cleDeLaNote(pieceId) }),
  });
  const retenirLeBrouillon = (texte: string | null) =>
    qc.setQueryData(cleDuBrouillon(pieceId), texte);
  return { note, ecrire, retenirLeBrouillon };
}
