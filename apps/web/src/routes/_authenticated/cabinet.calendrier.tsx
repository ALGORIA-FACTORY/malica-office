/**
 * Le calendrier des échéances, onglet des Réglages : quelles obligations du pack la
 * comptabilité suit, avec quel rappel, ses reports et ses obligations propres.
 */
import { createFileRoute } from "@tanstack/react-router";

import { useCabinet } from "@/components/malica/cabinet-context";
import { CalendrierDuCabinet } from "@/components/malica/calendrier-du-cabinet";
import { EnTeteCabinet } from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";

export const Route = createFileRoute("/_authenticated/cabinet/calendrier")({
  component: Calendrier,
});

function Calendrier() {
  const { t } = useI18n();
  const { org } = useCabinet();
  return (
    <div className="cab-lisible space-y-8">
      <EnTeteCabinet
        surtitre={<>{t("cab.settings.kicker", { cabinet: org.name })}</>}
        titre={<>{t("cab.settings.tab.calendrier")}</>}
      />
      <CalendrierDuCabinet />
    </div>
  );
}
