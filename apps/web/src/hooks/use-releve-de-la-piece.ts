import type { ReleveDUnePiece } from "@malica/socle/ports/repositories";
import type { VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";
import { useQuery } from "@tanstack/react-query";

import { useI18n } from "@/i18n";
import { estUnReleve } from "@/lib/revue-par-chemise";
import { office } from "@/verticals/malica-office/composition";

/** Le relevé que la pièce porte ; `null` : ce n'en est pas un, ou rien n'est encore lu. */
export function useReleveDeLaPiece(
  tenantId: string,
  pieceId: string,
): { vue: VueDeLaLecture; releve: ReleveDUnePiece } | null {
  const { locale } = useI18n();
  const vue = useQuery({
    queryKey: ["vue-de-la-lecture", pieceId, locale, "revue"],
    queryFn: () => office().capture.vueDeLaLecture(pieceId, locale, { revue: true }),
  });
  const releve = useQuery({
    queryKey: ["releve-lu", pieceId],
    queryFn: () => office().banque.releveLu(tenantId, pieceId),
    enabled: Boolean(vue.data && estUnReleve(vue.data)),
  });
  return vue.data && releve.data ? { vue: vue.data, releve: releve.data } : null;
}
