/**
 * Photographier, choisir une image, choisir un PDF — les trois boutons d'une feuille.
 *
 * UN dessin pour toutes les feuilles qui joignent un document : « Rattacher un document »,
 * « Joindre le justificatif » d'un règlement et le remplacement d'un justificatif. Trois
 * choix séparés et non un seul sélecteur : la coque Android n'offre plus la caméra dès que
 * l'entrée accepte aussi des fichiers.
 *
 * Le composant ne prend rien lui-même : il annonce le moyen choisi.
 */
import { Camera, FileText, Image } from "lucide-react";

import { useI18n } from "@/i18n";
import type { CaptureKind } from "@/components/malica/pme-context";

export function BoutonsPourJoindre({
  occupe,
  unSeul = false,
  onChoisir,
}: {
  /** Un geste est en cours : les trois boutons attendent. */
  occupe: boolean;
  /** Un seul document est attendu : « Image », « PDF », et non « Importer des images ». */
  unSeul?: boolean;
  onChoisir: (moyen: CaptureKind) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid shrink-0 gap-2">
      <button
        type="button"
        disabled={occupe}
        onClick={() => onChoisir("photo")}
        className="flex min-h-[56px] items-center justify-center gap-2 rounded-[16px] bg-[var(--acc)] px-4 text-[15px] font-bold text-[var(--on-acc)] disabled:opacity-40"
      >
        <Camera className="h-5 w-5" aria-hidden />
        {t("pme.capture.photo")}
      </button>
      <div className="grid grid-cols-2 gap-2">
        {(["images", "pdf"] as const).map((m) => {
          const Trace = m === "images" ? Image : FileText;
          return (
            <button
              key={m}
              type="button"
              disabled={occupe}
              onClick={() => onChoisir(m)}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-[14px] border border-border bg-card px-3 text-[14px] font-semibold disabled:opacity-40"
            >
              <Trace className="h-[18px] w-[18px]" aria-hidden />
              {t(
                m === "images"
                  ? unSeul
                    ? "pme.joindre.image"
                    : "pme.capture.galerie"
                  : unSeul
                    ? "pme.joindre.pdf"
                    : "pme.doc.importer",
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
