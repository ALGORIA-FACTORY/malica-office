/** Les intégrations et les clés d'API, onglet des Réglages. */
import { createFileRoute } from "@tanstack/react-router";

import { IntegrationsEtApi } from "@/components/malica/integrations-panel";

export const Route = createFileRoute("/_authenticated/cabinet/integrations")({
  component: Integrations,
});

function Integrations() {
  return (
    <div className="cb-page">
      <IntegrationsEtApi />
    </div>
  );
}
