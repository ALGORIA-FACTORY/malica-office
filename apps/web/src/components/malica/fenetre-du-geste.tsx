/**
 * La fenêtre d'un geste — une seule pour les gestes de l'espace comptabilité qui demandent une
 * saisie ou une lecture (retourner une pièce, ajouter un sous-compte, ouvrir la fiche d'une
 * ligne, relire un procès-verbal).
 *
 * Comme la maquette : une fenêtre au centre, à 90 px du haut, de 600 px, l'en-tête (titre et
 * croix) séparé du corps par un filet. Elle garde le focus (`useSuperposition` : Échap, piège du
 * focus, retour au bouton) et se ferme d'un toucher sur le voile.
 */
import { X } from "lucide-react";
import { useCallback, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";

export function FenetreDuGeste({
  titre,
  sousTitre,
  lede,
  large = false,
  pleineLecture = false,
  refus,
  onFermer,
  children,
}: {
  titre: string;
  /** Sous le titre, dans l'en-tête : sur quoi porte le geste (« client · chemise »). */
  sousTitre?: ReactNode;
  lede?: ReactNode;
  /** 720 px au lieu de 600 : deux colonnes à comparer (une paire, une fiche). */
  large?: boolean;
  /** 880 px : un document à relire en entier (un procès-verbal). */
  pleineLecture?: boolean;
  /** Ce que la base refuse, dit ici : la fenêtre couvre la page où il se lirait. */
  refus?: string | null;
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
      className="cb-voile"
      onClick={(e) => {
        if (e.target === e.currentTarget) fermer();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={titre}
        className="cb-fen cb-fen-geste"
        data-taille={pleineLecture ? "lecture" : large ? "large" : undefined}
      >
        <div className="cb-fen-tete">
          {sousTitre ? (
            <hgroup>
              <h2>{titre}</h2>
              <p>{sousTitre}</p>
            </hgroup>
          ) : (
            <h2>{titre}</h2>
          )}
          <button
            type="button"
            onClick={fermer}
            aria-label={t("common.fermer")}
            className="cb-fen-x"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {refus ? (
          <p role="alert" className="cb-fen-alerte cb-fen-refus">
            {refus}
          </p>
        ) : null}
        <div className="cb-fen-corps">
          {lede ? <p className="cb-fen-note">{lede}</p> : null}
          {children}
        </div>
      </div>
    </div>,
    // Dans la surface, pour en porter les styles (comme les feuilles de la PME).
    document.querySelector('[data-surface="comptabilite"]') ?? document.body,
  );
}
