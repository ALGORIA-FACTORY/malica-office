/**
 * Le calendrier des échéances, onglet des Réglages : quelles obligations du pack la
 * comptabilité suit, avec quel rappel, ses reports et ses obligations propres.
 */
import { createFileRoute } from "@tanstack/react-router";

import { EnteteDesReglages } from "@/components/malica/entete-des-reglages";
import { CalendrierDuCabinet } from "@/components/malica/calendrier-du-cabinet";

export const Route = createFileRoute("/_authenticated/cabinet/calendrier")({
  component: Calendrier,
});

function Calendrier() {
  return (
    <div className="cb-page">
      <EnteteDesReglages />
      <CalendrierDuCabinet />
    </div>
  );
}
