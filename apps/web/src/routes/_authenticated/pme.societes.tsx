/**
 * L'ancienne adresse de « Mes sociétés » (planche 13).
 *
 * L'écran a été retiré le 6 décembre 2026 : « Toutes les sociétés » montre l'accueil
 * habituel, consolidé sur toutes les sociétés. Un lien gardé, un favori ou une notification
 * qui mène encore ici ouvre cet accueil : la vue passe sur « Toutes », puis l'adresse devient
 * `/pme`, sans entrée de plus dans l'historique.
 */
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { usePme } from "@/components/malica/pme-context";

export const Route = createFileRoute("/_authenticated/pme/societes")({
  component: VersToutesLesSocietes,
});

function VersToutesLesSocietes() {
  const { afficherSociete } = usePme();
  useEffect(() => afficherSociete(null), [afficherSociete]);
  return <Navigate to="/pme" replace />;
}
