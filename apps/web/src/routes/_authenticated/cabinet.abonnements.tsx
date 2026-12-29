/**
 * Abonnements — l'abonnement de chaque société cliente et ses gestes (lot 9 de la refonte).
 *
 * Route fine : elle charge à la demande `AbonnementsDesClients`, un module du web seulement.
 * Vendre n'entre pas dans l'application Android (`COMMERCE` faux) : l'adresse y mène aux
 * clients, et le composant n'entre même pas dans le paquet.
 */
import { createFileRoute, lazyRouteComponent, redirect } from "@tanstack/react-router";

import { COMMERCE } from "@/capabilities/coque";

export const Route = createFileRoute("/_authenticated/cabinet/abonnements")({
  staticData: { titre: "cab.nav.abonnements" },
  beforeLoad: () => {
    if (!COMMERCE) throw redirect({ to: "/cabinet/clients" });
  },
  component: __COMMERCE__
    ? lazyRouteComponent(
        () => import("@/components/malica/clients/abonnements-des-clients"),
        "AbonnementsDesClients",
      )
    : () => null,
});
