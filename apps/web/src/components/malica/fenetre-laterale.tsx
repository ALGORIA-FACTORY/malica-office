/**
 * La fenêtre de côté — une seule pour les gestes de l'espace comptabilité qui demandent une
 * saisie (retourner une pièce, ajouter un sous-compte, déposer un document).
 *
 * Elle s'ouvre au bord de fin (à droite en français, à gauche en arabe), garde le focus
 * (`useSuperposition` : Échap, piège du focus, retour au bouton), et se ferme d'un toucher
 * sur le voile. Le contenu est celui du geste ; le titre, la croix et le chapeau sont ici.
 */
import { X } from "lucide-react";
import { useCallback, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";

export function FenetreLaterale({
  titre,
  lede,
  large = false,
  pleineLecture = false,
  onFermer,
  children,
}: {
  titre: string;
  lede?: ReactNode;
  /** 560 px au lieu de 480 : un aperçu à montrer à côté de la saisie. */
  large?: boolean;
  /** 880 px : un document à relire en entier (un procès-verbal). */
  pleineLecture?: boolean;
  onFermer: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement | null>(null);
  const fermer = useCallback(() => onFermer(), [onFermer]);
  useSuperposition(true, fermer, ref);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-foreground/35"
      onClick={(e) => {
        if (e.target === e.currentTarget) fermer();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={titre}
        className={`flex h-full w-full ${pleineLecture ? "max-w-[880px]" : large ? "max-w-[560px]" : "max-w-[480px]"} flex-col gap-4 overflow-y-auto bg-background px-6 py-7 text-start sm:px-8`}
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-[22px] font-semibold tracking-[-0.02em]">{titre}</p>
          <button
            type="button"
            onClick={fermer}
            aria-label={t("common.fermer")}
            className="flex h-9 w-9 items-center justify-center border border-border bg-card hover:bg-accent"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {lede ? (
          <p className="text-[13.5px] leading-relaxed text-muted-foreground">{lede}</p>
        ) : null}
        {children}
      </div>
    </div>,
    // Dans la surface, pour en porter les styles (comme les feuilles de la PME).
    document.querySelector('[data-surface="comptabilite"]') ?? document.body,
  );
}
