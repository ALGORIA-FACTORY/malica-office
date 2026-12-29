/**
 * Ce que Malica Office offre à la société, avec ses dates : une phrase sous l'offre, dans
 * Réglages › Mon abonnement. Rien à dire, rien d'affiché.
 */
import { libelleDOffre, useCatalogueDesOffres } from "@/hooks/use-offres";
import { useI18n } from "@/i18n";
import { dateEnLettres } from "@/lib/lisible";
import type { MonForfait } from "@malica/socle/ports/repositories";

export function CeQuiEstOffert({ forfait }: { forfait: Pick<MonForfait, "offre" | "offert"> }) {
  const { t, locale } = useI18n();
  const catalogue = useCatalogueDesOffres().data;
  const offert = forfait.offert;
  // Sans offre nommée, c'est la sienne qui est offerte.
  const offre = offert?.offre ?? forfait.offre;
  if (!offert || !offre) return null;
  return (
    <p className="mn">
      {t(offert.commence ? "pme.reglages.abo.offertJusquau" : "pme.reglages.abo.offertDuAu", {
        offre: libelleDOffre(catalogue, offre),
        du: dateEnLettres(offert.du, locale),
        au: dateEnLettres(offert.au, locale),
      })}
    </p>
  );
}
