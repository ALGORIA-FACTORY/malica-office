/**
 * Le bouton retour d'Android : d'abord ce qui est ouvert par-dessus, puis
 * l'historique, puis — depuis un accueil — quitter. Sans cet auditeur, la
 * coque reculait à travers les superpositions et sortait de la pièce.
 */
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { coque } from "@/capabilities/coque";
import { fermerLaDerniereSuperposition } from "@/lib/superpositions";

/** Les accueils, et les écrans ouverts sans session : derrière eux, il n'y a que la porte. */
const OU_L_ON_QUITTE = new Set([
  "/",
  "/pme",
  "/office",
  "/cabinet",
  "/tour",
  "/auth",
  "/reinitialiser",
  "/invitation",
  "/confirmer-adresse",
]);

/** L'accueil de l'espace où l'on est : un écran ouvert par un lien n'a rien derrière lui. */
const accueilDe = (chemin: string) =>
  /^\/cabinet\//.test(chemin) ? "/cabinet" : /^\/tour\//.test(chemin) ? "/tour" : "/pme";

export function useBoutonRetour(): void {
  const router = useRouter();
  useEffect(
    () =>
      coque().app.surBoutonRetour(() => {
        if (fermerLaDerniereSuperposition()) return;
        const { pathname, search } = router.state.location;
        // Déconnecté, l'écran derrière la connexion y renverrait aussitôt : on
        // quitte. Avec une `suite`, c'est l'invitation qui l'a ouverte : on y revient.
        const devantLaPorte = pathname === "/auth" && !("suite" in search);
        if (!devantLaPorte && router.history.canGoBack()) router.history.back();
        else if (OU_L_ON_QUITTE.has(pathname)) coque().app.quitter();
        else void router.navigate({ to: accueilDe(pathname), replace: true });
      }),
    [router],
  );
}
