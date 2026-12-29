/**
 * L'abonnement, à une adresse qui lui est propre : celle des courriels.
 *
 * Route fine, sans écran : sur le web, elle mène à la page des réglages qui le
 * montre. L'adresse n'est pas dans les liens que l'application Android prend
 * (`capabilities/liens-de-l-app.ts`), parce que la coque ne vend rien : un
 * chemin entier se laisse au navigateur, une requête (`?page=`) non. Ouverte
 * malgré tout dans la coque, elle ramène aux réglages.
 */
import { createFileRoute, redirect } from "@tanstack/react-router";

import { COMMERCE } from "@/capabilities/coque";

export const Route = createFileRoute("/_authenticated/pme/abonnement")({
  beforeLoad: () => {
    if (!COMMERCE) throw redirect({ to: "/pme/reglages" });
    throw redirect({ to: "/pme/reglages", search: { page: "abonnement" }, replace: true });
  },
});
