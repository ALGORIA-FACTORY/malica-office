/**
 * La fenêtre qui confirme un geste de la comptabilité : ce qui va se passer et pour qui, puis
 * « Annuler » et le geste. Rien ne part avant le second clic.
 */
import type { ReactNode } from "react";

import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { useI18n } from "@/i18n";

export function ConfirmerUnGeste({
  titre,
  effet,
  confirmer,
  onConfirmer,
  onFermer,
}: {
  titre: string;
  effet: ReactNode;
  /** Le mot du geste, le même que sur le bouton qui a ouvert la fenêtre. */
  confirmer: string;
  onConfirmer: () => void;
  onFermer: () => void;
}) {
  const { t } = useI18n();
  return (
    <FenetreDuGeste titre={titre} lede={effet} onFermer={onFermer}>
      <div className="cb-saisie-pied">
        <button type="button" className="cb-bouton" onClick={onFermer}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          onClick={() => {
            onFermer();
            onConfirmer();
          }}
        >
          {confirmer}
        </button>
      </div>
    </FenetreDuGeste>
  );
}
