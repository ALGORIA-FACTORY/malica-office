/**
 * Le nom d'une pièce dans une liste : son émetteur lu, sinon le nom de son type, sinon « Émetteur
 * non lu ». Jamais « Pièce non lue » au-dessus d'une étiquette « Lue » (24 décembre 2026, le
 * dirigeant) : l'émetteur manquant n'est pas un état de la lecture. Une seule règle pour tous les
 * écrans de la société (le dossier, la fin de lecture, « À lire », les pièces du cabinet).
 */
import { useCallback } from "react";

import { useDossiers } from "@/hooks/use-dossiers";
import { useI18n } from "@/i18n";

export function useNomDeLaPiece(): (p: {
  readonly emetteur: string | null;
  readonly typeDeDocument?: string | null;
}) => string {
  const { t } = useI18n();
  const { types } = useDossiers();
  return useCallback(
    (p) =>
      p.emetteur ??
      types.find((x) => x.code === p.typeDeDocument)?.libelle ??
      t("pme.capture.pieceNonLue"),
    [t, types],
  );
}
