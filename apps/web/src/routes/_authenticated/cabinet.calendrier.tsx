/**
 * Le calendrier des échéances, onglet des Réglages : quelles obligations du pack la
 * comptabilité suit, avec quel rappel, ses reports et ses obligations propres.
 */
import { createFileRoute } from "@tanstack/react-router";

import { CalendrierDuCabinet } from "@/components/malica/calendrier-du-cabinet";

export const Route = createFileRoute("/_authenticated/cabinet/calendrier")({
  staticData: { titre: "cab.echeances.calendrier" },
  component: Calendrier,
});

function Calendrier() {
  return (
    <div className="cb-page">
      <CalendrierDuCabinet />
    </div>
  );
}
