import type { ReactNode } from "react";
import { useI18n } from "@/i18n";

/**
 * La pièce à côté de sa lecture, au bureau. Sans `document` — le téléphone —, la
 * lecture seule, sans enveloppe : le dessin du téléphone ne change pas d'un nœud.
 * Partagée par l'écran de la facture et les écrans par type.
 */
export function CoteACote({ document, children }: { document: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  if (document === null) return <>{children}</>;
  return (
    <div className="pb-cote">
      <section className="pb-doc" aria-label={t("pme.piece.bureau.laPiece")}>
        {document}
      </section>
      <section className="pb-lec" aria-label={t("pme.piece.bureau.lecture")}>
        {children}
      </section>
    </div>
  );
}
