/**
 * Ce que devient l'abonnement quand la comptabilité qui le paie s'en va — dit AVANT le geste
 * (recette D du 3 décembre 2026, D-04).
 *
 * Accepter le mandat d'une autre comptabilité ou révoquer la sienne termine l'abonnement qu'elle
 * payait ; la société le garde, à sa charge (décision du 20 octobre 2026, `mandat_revoquer`). Une
 * phrase, au moment du geste : qui paiera, quelle offre. Le payeur vient de `acces_pour_moi`
 * (un accès en cours), l'offre de la licence (`mon_forfait`) : rien n'est déduit à l'écran. Rien
 * ne s'affiche quand la comptabilité ne paie rien.
 */
import { useQuery } from "@tanstack/react-query";

import { libelleDOffre, useCatalogueDesOffres } from "@/hooks/use-offres";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

/** Un abonnement que la comptabilité paie aujourd'hui (celui que la fin du mandat termine). */
const PAYE = new Set(["actif", "suspendu"]);

export function LAbonnementApresLeMandat({
  tenantId,
  className,
}: {
  tenantId: string;
  className?: string;
}) {
  const { t } = useI18n();
  const catalogue = useCatalogueDesOffres().data;
  const acces = useQuery({
    queryKey: ["abonnements-pour-moi", tenantId],
    queryFn: () => office().facturation.abonnementsPourMoi(tenantId),
  });
  const forfait = useQuery({
    queryKey: ["mon-forfait", tenantId],
    queryFn: () => office().facturation.monForfait(tenantId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const paye = (acces.data ?? []).find((a) => PAYE.has(a.statut));
  if (!paye || forfait.isPending) return null;
  const offre = forfait.data?.offre ?? paye.offre_code;
  return (
    <p className={className}>
      {t("pme.mandat.abonnementApres", {
        cabinet: paye.cabinet_nom,
        offre: libelleDOffre(catalogue, offre),
      })}
    </p>
  );
}
