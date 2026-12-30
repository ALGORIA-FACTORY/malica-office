/**
 * L'avis de la coque Android : une feuille qui dit ce qui n'a pas pu se faire,
 * et un seul bouton, « Fermer ».
 *
 * Pour un lien réservé au web, le message est neutre par règle : ni prix, ni
 * offre, ni adresse, ni bouton vers le navigateur. La coque ne vend rien, et
 * Google Play interdit d'y mener vers un autre moyen de payer.
 */
import { useCallback, useRef } from "react";

import { FeuilleDuBas } from "@/components/malica/feuille-du-bas";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { donnerLAvis, useAvisDeLaCoque } from "@/lib/avis-de-la-coque";

export function AvisDeLaCoque() {
  const { t } = useI18n();
  const avis = useAvisDeLaCoque();
  const feuille = useRef<HTMLDivElement | null>(null);
  const fermer = useCallback(() => donnerLAvis(null), []);
  useSuperposition(avis !== null, fermer, feuille);
  if (!avis) return null;

  const [titre, ...lignes] =
    avis.genre === "lien_du_web"
      ? [t("coque.lien.titre"), t("coque.lien.navigateur"), t("coque.lien.copier")]
      : [t("coque.partage.illisible", { count: avis.nombre }), t("coque.partage.refaire")];
  return (
    <FeuilleDuBas
      titre={titre!}
      onFermer={fermer}
      feuilleRef={feuille}
      disposition="flex flex-col gap-4"
      croix={false}
    >
      {lignes.map((ligne) => (
        <p key={ligne} className="text-[14px] leading-[1.5]">
          {ligne}
        </p>
      ))}
      <button
        type="button"
        onClick={fermer}
        className="mb-4 min-h-[44px] w-full bg-foreground px-4 text-[14px] font-semibold text-background"
      >
        {t("common.fermer")}
      </button>
    </FeuilleDuBas>
  );
}
