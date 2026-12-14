/** Les intégrations et les clés d'API, onglet des Réglages. */
import { createFileRoute } from "@tanstack/react-router";

import { useCabinet } from "@/components/malica/cabinet-context";
import { IntegrationsEtApi } from "@/components/malica/integrations-panel";
import { EnTeteCabinet } from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";

export const Route = createFileRoute("/_authenticated/cabinet/integrations")({
  component: Integrations,
});

function Integrations() {
  const { t } = useI18n();
  const { org } = useCabinet();
  return (
    <div className="cab-lisible space-y-8">
      <EnTeteCabinet
        surtitre={<>{t("cab.settings.kicker", { cabinet: org.name })}</>}
        titre={<>{t("cab.settings.tab.integrations")}</>}
      />
      <IntegrationsEtApi />
    </div>
  );
}
