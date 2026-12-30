/**
 * Les liens d'app (Android App Links) : un lien https vers un écran de Malica,
 * touché dans un e-mail ou un message, ouvre la coque à cet écran au lieu du
 * navigateur. Le chemin est déjà filtré par la coque (`liens-de-l-app.ts`) :
 * jamais une autre origine.
 *
 * Une page qui n'existe que sur le web (paiement, abonnement) se dit par un
 * avis, et rien d'autre : l'application ne navigue pas et n'ouvre pas le
 * navigateur, qui la rappellerait elle-même pour ce domaine.
 *
 * On navigue, on ne recharge jamais : recharger relance l'écoute des liens, et
 * le lien qui a ouvert l'application se rejouait sans fin.
 */
import { useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { surAvisTouche } from "@/capabilities/avis-du-telephone";
import { coque } from "@/capabilities/coque";
import { donnerLAvis } from "@/lib/avis-de-la-coque";

export function useLienDApp(): void {
  const router = useRouter();
  useEffect(
    () =>
      coque().entrees.surLien((recu) => {
        if (recu.genre === "web") donnerLAvis({ genre: "lien_du_web" });
        else if (recu.chemin !== router.history.location.href) router.history.push(recu.chemin);
      }),
    [router],
  );
  // Un avis touché ouvre son écran, comme un lien.
  useEffect(
    () =>
      surAvisTouche((chemin) => {
        if (chemin !== router.history.location.href) router.history.push(chemin);
      }),
    [router],
  );
}

/**
 * La clé d'un écran qui lit un secret dans l'ancre à son ouverture (mot de
 * passe, invitation, adresse) : elle change quand un AUTRE secret arrive alors
 * que l'écran est déjà là, et l'écran se rouvre à neuf avec lui.
 *
 * Le même lien touché deux fois ne rouvre rien : un secret déjà consommé
 * afficherait « lien expiré » à qui vient de réussir.
 */
export function useCleDuSecret(): number {
  const ancre = useLocation({ select: (l) => l.hash });
  const lue = useRef<string | null>(null);
  const [cle, setCle] = useState(0);
  useEffect(() => {
    if (lue.current === null) {
      lue.current = ancre;
      return;
    }
    // L'écran efface l'ancre dès qu'il l'a lue : ce n'est pas un nouveau lien.
    if (!ancre) return;
    if (ancre === lue.current) {
      window.history.replaceState(null, "", window.location.pathname);
      return;
    }
    lue.current = ancre;
    setCle((n) => n + 1);
  }, [ancre]);
  return cle;
}
