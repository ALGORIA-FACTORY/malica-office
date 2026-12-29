import { useCallback, useEffect, useState } from "react";

import { coque, estNatif } from "@/capabilities/coque";

/**
 * Le verrouillage de Malica Office par l'empreinte, le visage ou le code du
 * téléphone — dans l'application Android seulement.
 *
 * ==================================================== POURQUOI SUR L'APPAREIL
 *
 * Comme l'apparence, c'est une préférence de l'appareil qu'on tient en main,
 * pas du dossier : un dirigeant peut verrouiller son téléphone et laisser
 * ouvert l'ordinateur du bureau. Rien ne part en base.
 *
 * ==================================================== JAMAIS UN BLOCAGE
 *
 * Le verrou protège un téléphone posé sur une table ; il ne doit jamais
 * enfermer son propriétaire. Si le téléphone ne sait plus vérifier (empreinte
 * effacée, code retiré), l'écran s'ouvre et le réglage s'éteint.
 */

const CLE = "malica.verrou";

/**
 * Deux minutes en arrière-plan avant de redemander : le temps de répondre à un
 * appel ou de prendre une photo dans une autre application sans se ré-identifier.
 * Une préférence d'écran, au même titre que l'apparence — pas un paramètre métier.
 */
export const ABSENCE_AVANT_LE_VERROU_MS = 2 * 60 * 1000;

function verrouActive(): boolean {
  if (!estNatif()) return false;
  try {
    return window.localStorage.getItem(CLE) === "oui";
  } catch {
    return false;
  }
}

function rangerLeVerrou(actif: boolean): void {
  try {
    if (actif) window.localStorage.setItem(CLE, "oui");
    else window.localStorage.removeItem(CLE);
  } catch {
    // Stockage refusé : le verrou reste éteint, rien n'est bloqué.
  }
}

/** Faut-il redemander, au retour au premier plan ? */
export function faudraitIlVerrouiller(
  actif: boolean,
  partiLe: number | null,
  maintenant: number,
): boolean {
  if (!actif || partiLe === null) return false;
  return maintenant - partiLe >= ABSENCE_AVANT_LE_VERROU_MS;
}

/** Le réglage, pour la ligne des Réglages : disponible, actif, et le geste. */
export function useReglageDuVerrou() {
  const [disponible, setDisponible] = useState(false);
  const [actif, setActif] = useState(verrouActive);

  useEffect(() => {
    let vivant = true;
    void coque()
      .verrou.disponible()
      .then((oui) => {
        if (vivant) setDisponible(oui);
      });
    return () => {
      vivant = false;
    };
  }, []);

  const choisir = useCallback(async (voulu: boolean, textes: TextesDuVerrou) => {
    // Activer passe par une vérification : on n'active pas un verrou qu'on
    // ne saurait pas ouvrir.
    if (voulu && !(await coque().verrou.verifier(textes))) return;
    rangerLeVerrou(voulu);
    setActif(voulu);
    // L'écran suit tout de suite, sans attendre la prochaine ouverture.
    await coque().verrou.proteger(voulu);
  }, []);

  return { disponible, actif, choisir };
}

export interface TextesDuVerrou {
  titre: string;
  detail: string;
  annuler: string;
}

/**
 * L'état du verrou pour toute l'application : verrouillée à l'ouverture si le
 * réglage est actif, puis au retour après une absence assez longue.
 */
export function useVerrouDeLApp() {
  const [verrouille, setVerrouille] = useState(verrouActive);

  // Verrou actif : l'écran est protégé dès l'ouverture, avant toute pause.
  useEffect(() => {
    if (verrouActive()) void coque().verrou.proteger(true);
  }, []);

  useEffect(() => {
    let partiLe: number | null = null;
    const finPause = coque().app.surPause(() => {
      partiLe = Date.now();
    });
    const finReprise = coque().app.surReprise(() => {
      if (faudraitIlVerrouiller(verrouActive(), partiLe, Date.now())) setVerrouille(true);
      partiLe = null;
    });
    return () => {
      finPause();
      finReprise();
    };
  }, []);

  const deverrouiller = useCallback(async (textes: TextesDuVerrou) => {
    if (!(await coque().verrou.disponible())) {
      // Le téléphone ne sait plus vérifier : on ouvre, et le réglage s'éteint.
      rangerLeVerrou(false);
      await coque().verrou.proteger(false);
      setVerrouille(false);
      return;
    }
    if (await coque().verrou.verifier(textes)) setVerrouille(false);
  }, []);

  return { verrouille, deverrouiller };
}
