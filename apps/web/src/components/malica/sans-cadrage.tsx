/**
 * Le cadrage du navigateur n'a pas pu se charger (recette H-27, 4 décembre 2026).
 *
 * Il prend la place de `CameraScanner`, avec les mêmes issues : une phrase qui dit
 * pourquoi, l'appareil photo natif (`onFallback`, le chemin d'« Importer des images »)
 * et « Annuler ». Il est petit et part avec l'écran : c'est justement quand le morceau
 * du cadrage manque qu'il doit être là.
 */
import { ImageUp } from "lucide-react";

import { useI18n } from "@/i18n";

/** Le cadrage n'a pas pu se charger : une phrase, l'appareil photo natif, et « Annuler ». */
export function SansCadrage({
  onCancel,
  onFallback,
}: {
  onCancel: () => void;
  /** L'appareil photo natif : le chemin d'« Importer des images ». */
  onFallback: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 z-50 grid w-full place-items-center bg-[#0A0A0A] p-6 text-center text-[#FAFAFA]">
      <div role="alert" className="border border-[#3A3A3C] bg-[#161618] p-5">
        <p className="text-sm leading-[1.5]">{t("scan.cam.cadrage")}</p>
        <div className="mt-4 flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={onFallback}
            className="inline-flex items-center gap-2 border border-[#FAFAFA] bg-[#FAFAFA] px-4 py-2 text-xs uppercase tracking-wide text-[#0A0A0A]"
          >
            <ImageUp className="h-4 w-4" aria-hidden />
            {t("scan.fallback")}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="text-[14px] font-medium text-[#C7C7CC]"
          >
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
