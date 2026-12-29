/**
 * Le bandeau qui demande avant un geste sans retour, dans la page, sous la barre du haut : ce que
 * le geste fait, le bouton qui le fait, le bouton qui le laisse. Un seul dessin pour l'avoir,
 * l'émission, la suppression d'un brouillon, la fin d'un mandat et une saisie qu'on quitte.
 */
import type { ReactNode } from "react";

import { useI18n } from "@/i18n";

export function ConfirmationDuGeste({
  titre,
  confirmer,
  renoncer,
  enCours = false,
  onConfirmer,
  onRenoncer,
  children,
}: {
  titre: string;
  confirmer: string;
  /** « Annuler » d'office. */
  renoncer?: string | undefined;
  enCours?: boolean;
  onConfirmer: () => void;
  onRenoncer: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      role="group"
      aria-label={titre}
      className="border-b border-border border-s-2 border-s-signal-stop bg-signal-soft p-4"
    >
      <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-signal-stop">
        {titre}
      </p>
      <div className="mt-2 max-w-[64ch] space-y-2 text-[13px] leading-[1.6] text-text-2">
        {children}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={enCours}
          onClick={onConfirmer}
          className="border border-signal-stop bg-signal-stop px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-background disabled:opacity-40"
        >
          {confirmer}
        </button>
        <button
          type="button"
          onClick={onRenoncer}
          className="border border-border bg-card px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] hover:bg-accent disabled:opacity-40"
        >
          {renoncer ?? t("common.cancel")}
        </button>
      </div>
    </div>
  );
}
