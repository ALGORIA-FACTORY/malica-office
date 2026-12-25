/**
 * Le document d'une AUTRE pièce, lu à l'ouverture et montré en entier — le justificatif d'un
 * règlement, depuis la facture qu'il prouve. `ApercuDePiece` n'en montre que la première page ;
 * ici, un PDF de la banque se feuillette (`DocumentView`).
 */
import { useQuery } from "@tanstack/react-query";

import { DocumentView } from "@/components/malica/document-view";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { passagere, REPRISES } from "@/lib/rafraichir-l-apercu";
import { office } from "@/verticals/malica-office/composition";

export function DocumentDUnePiece({ pieceId, label }: { pieceId: string; label: string }) {
  const { t } = useI18n();
  const contenu = useQuery({
    // La clé de tout aperçu : la file qui vient de déposer les octets la relance.
    queryKey: ["apercu", "document", pieceId],
    queryFn: async () => (await office().capture.apercu(pieceId))?.arrayBuffer() ?? null,
    // Un contenu absent n'est pas une réponse à garder : l'envoi peut être en cours.
    staleTime: (q) => (q.state.data ? Infinity : 0),
    retry: (n, erreur) => passagere(erreur) && n < REPRISES,
  });
  if (contenu.isPending)
    return (
      <p role="status" className="pb-4 text-[14px] text-text-2">
        {t("common.loading")}
      </p>
    );
  if (!contenu.data)
    return (
      <p role="alert" className="pb-4 text-[14px] text-signal-warn">
        {contenu.error
          ? texteDeLErreur(
              contenu.error,
              "components/malica/document-d-une-piece",
              t("pme.doc.error"),
            )
          : t("pme.doc.error")}
      </p>
    );
  return <DocumentView contenu={contenu.data} highlight={null} label={label} />;
}
