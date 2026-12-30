/**
 * Ouvrir la page de paiement de la société au prix d'aujourd'hui.
 *
 * Une demande posée un autre jour a pu changer de dates ou de montant : la base dit d'abord quel
 * paiement montrer (`public.paiement_a_jour`). Le même, et la page s'ouvre ; un autre, et l'adresse le
 * suit. Un lien encore ouvert chez le prestataire et un paiement réglé ne bougent pas.
 *
 * Chargé par la seule route `/pme/payer/$paiementId`, en différé et sous `COMMERCE`.
 */
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { PayerEnLigneSociete } from "@/components/malica/payer-en-ligne";
import { useRelireLAbonnement } from "@/hooks/use-relire-l-abonnement";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

const route = getRouteApi("/_authenticated/pme/payer/$paiementId");

export function PayerAuPrixDuJour() {
  const { t } = useI18n();
  const { paiementId } = route.useParams();
  const navigate = useNavigate();
  const relire = useRelireLAbonnement();
  const aJour = useQuery({
    queryKey: ["paiement-a-jour", paiementId],
    queryFn: () => office().facturation.paiementAJour(paiementId),
    retry: false,
    // Chaque ouverture de la page redemande le prix du jour ; la page ouverte, elle, ne bouge plus.
    gcTime: 0,
    staleTime: Infinity,
  });
  const autre = aJour.data && aJour.data.paiement_id !== paiementId ? aJour.data.paiement_id : null;

  useEffect(() => {
    if (!autre) return;
    void relire();
    void navigate({
      to: "/pme/payer/$paiementId",
      params: { paiementId: autre },
      search: true,
      replace: true,
    });
  }, [autre, navigate, relire]);

  if (aJour.isPending || autre) {
    return (
      <p role="status" className="p-6 text-sm text-text-2">
        {t("common.loading")}
      </p>
    );
  }
  // Un refus (pas le payeur, paiement inconnu) : la page le dit avec ses propres mots.
  return <PayerEnLigneSociete />;
}
