/**
 * Ce que la lecture a trouvé d'une pièce, en entier : l'en-tête ligne à ligne (`LuDeLaPiece`), puis,
 * pour une pièce typée (relevé, procès-verbal), le détail relu — soldes, lignes, résolutions, voix
 * (`VueDeLaLecture`). Une facture n'a pas de détail à ajouter : le second bloc ne se montre pas.
 */
import { type PieceAVerifier, LuDeLaPiece } from "@/components/malica/lu-de-la-piece";
import { VueDeLaLecture } from "@/components/malica/vue-de-la-lecture";

export function DetailDeLaPiece({
  pieceId,
  piece,
  devise,
  jour,
  libelleDuType,
  onCorriger,
  aVerifier,
}: {
  pieceId: string;
  piece: PieceAVerifier;
  devise: string;
  jour: (iso: string | null) => string | null;
  libelleDuType?: string | null | undefined;
  onCorriger: (champ: string) => void;
  aVerifier?: ReadonlySet<string> | undefined;
}) {
  return (
    <>
      <LuDeLaPiece
        piece={piece}
        devise={devise}
        jour={jour}
        libelleDuType={libelleDuType}
        onCorriger={onCorriger}
        aVerifier={aVerifier}
      />
      {piece.typeLu ? (
        <VueDeLaLecture pieceId={pieceId} devise={piece.devise ?? devise} jour={jour} />
      ) : null}
    </>
  );
}
