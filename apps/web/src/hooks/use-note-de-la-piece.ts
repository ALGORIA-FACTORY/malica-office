/**
 * La note courte d'une pièce : son texte, si elle se change encore, sa borne (le réglage de la
 * Tour), et le geste qui l'écrit par sa porte (`capture.ecrireLaNote` → `piece_note_ecrire`).
 * La base fige, borne et journalise ; aucun modèle ne la lit.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

const cleDeLaNote = (pieceId: string) => ["note-de-la-piece", pieceId] as const;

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
  return { note, ecrire };
}
