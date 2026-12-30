import type { ClientSummary } from "@malica/socle/ports/repositories";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useI18n } from "@/i18n";
import { deposerUnReleveLu, type CompteDuDepot } from "@/lib/deposer-un-releve-lu";
import { texteDeLErreur } from "@/lib/erreur-lisible";

const OU = "hooks/use-envoi-au-rapprochement";

/** Envoyer les lignes d'un relevé au compte choisi, ou à celui qu'on ouvre d'abord. */
export function useEnvoiAuRapprochement({
  pieceId,
  client,
  onEnvoye,
}: {
  pieceId: string;
  client: ClientSummary | null;
  onEnvoye: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const relire = () =>
    Promise.all(
      [["releve-lu", pieceId], ["banque-comptes"], ["banque-lignes"], ["cab-queue"]].map(
        (queryKey) => qc.invalidateQueries({ queryKey }),
      ),
    );
  const envoi = useMutation({
    mutationFn: (vers: CompteDuDepot) => deposerUnReleveLu(client!.tenantId, pieceId, vers),
    onSuccess: onEnvoye,
    // Un compte ouvert dont l'envoi échoue se relit : la reprise ne l'ouvre pas deux fois.
    onSettled: relire,
  });
  return {
    envoyer: envoi.mutate,
    enCours: envoi.isPending,
    erreur: envoi.error ? texteDeLErreur(envoi.error, OU, t("common.error")) : null,
  };
}
