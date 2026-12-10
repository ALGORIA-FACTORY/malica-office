/**
 * La visionneuse plein écran de la pièce : ce que la vignette ouvre, sur l'écran de la facture comme
 * sur l'écran de chaque famille (un seul composant : le même geste partout, recette du 9 décembre
 * 2026). Le retour est le bouton rond du produit ; une zone citée s'y éclaire, et son nom se lit en
 * haut — le NOM du champ, jamais son chemin machine (dette D42).
 */
import { DocumentView } from "@/components/malica/document-view";
import { useI18n } from "@/i18n";
import { libelleDuChamp } from "@/lib/champ-lisible";
import type { Citation } from "@malica/socle/ports/repositories";

export function VisionneuseDeLaPiece({
  contenu,
  zone,
  label,
  fermer,
}: {
  contenu: ArrayBuffer | null | undefined;
  zone: Citation | null;
  label: string;
  fermer: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="pt-safe fixed inset-0 z-40 flex w-full flex-col bg-background">
      <div className="top border-b border-border">
        <button type="button" className="bk" aria-label={t("pme.piece.retour")} onClick={fermer}>
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        {zone ? (
          <span className="ms-auto text-[11px] uppercase tracking-wide text-muted-foreground">
            {libelleDuChamp(zone.field, t)}
          </span>
        ) : null}
      </div>
      <div className="flex-1 overflow-y-auto p-[22px]">
        {contenu ? (
          <DocumentView contenu={contenu} highlight={zone} label={label} />
        ) : (
          <p className="border border-border bg-card p-4 text-xs text-muted-foreground">
            {t("pme.doc.error")}
          </p>
        )}
      </div>
    </div>
  );
}
