/**
 * Une saisie non enregistrée ne se quitte pas en silence.
 *
 * Tant que `saisie` est vrai, le routeur retient tout départ (flèche, menu, bouton retour) et le
 * bandeau demande ; fermer l'onglet passe par la question du navigateur. Un départ voulu par
 * l'écran lui-même (après une suppression, une création) porte `ignoreBlocker`.
 */
import { useBlocker } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { ConfirmationDuGeste } from "@/components/malica/confirmation-du-geste";
import { useI18n } from "@/i18n";

export function SaisieNonEnregistree({ saisie }: { saisie: boolean }) {
  const { t } = useI18n();
  const place = useRef<HTMLDivElement>(null);
  const depart = useBlocker({
    shouldBlockFn: () => saisie,
    enableBeforeUnload: () => saisie,
    withResolver: true,
  });
  const retenu = depart.status === "blocked";
  // La question vient au regard et au lecteur d'écran : le menu peut être loin du bandeau.
  useEffect(() => {
    if (retenu) place.current?.focus();
  }, [retenu]);
  if (!retenu) return null;
  return (
    <div ref={place} tabIndex={-1} role="alert" className="focus:outline-none">
      <ConfirmationDuGeste
        titre={t("cab.hono.quitter.titre")}
        confirmer={t("cab.hono.quitter.titre")}
        renoncer={t("cab.hono.quitter.rester")}
        onConfirmer={depart.proceed}
        onRenoncer={depart.reset}
      >
        <p>{t("cab.hono.quitter.lede")}</p>
      </ConfirmationDuGeste>
    </div>
  );
}
