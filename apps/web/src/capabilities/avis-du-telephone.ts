/**
 * Les avis sur le téléphone, dans l'application Android seulement.
 *
 * Le téléphone demande à la personne une seule fois si Malica peut afficher des
 * avis. On ne pose donc jamais la question à l'ouverture : elle suit un geste
 * (« Activer »), sur un écran qui dit à quoi servent les avis. Un refus se
 * change ensuite dans les réglages du téléphone, qu'on sait ouvrir.
 *
 * L'inscription appartient à la session de cet appareil : le serveur l'oublie
 * quand la session se ferme, ici ou ailleurs.
 */
import { useCallback, useEffect, useState } from "react";

import { estNatif } from "./coque";

/** `coupe` : la personne a refusé les avis au téléphone, lui seul peut les rouvrir. */
export type EtatDesAvis = "indisponible" | "a_activer" | "actif" | "coupe";

interface AvisDuTelephone {
  /** Cette application sait-elle recevoir des avis ? */
  disponible(): Promise<{ disponible: boolean }>;
  /** Les réglages d'avis de Malica, dans le téléphone. */
  ouvrirLesReglages(): Promise<void>;
}

/** Sans réponse des services de Google, on le dit au lieu d'attendre toujours. */
const ATTENTE_DE_L_ADRESSE_MS = 30_000;

const CLE_ACTIF = "malica.avis";
const CLE_PLUS_TARD = "malica.avis.plus-tard";

function lire(cle: string): boolean {
  try {
    return window.localStorage.getItem(cle) === "oui";
  } catch {
    return false;
  }
}

function ranger(cle: string, oui: boolean): void {
  try {
    if (oui) window.localStorage.setItem(cle, "oui");
    else window.localStorage.removeItem(cle);
  } catch {
    // Stockage refusé : le réglage ne se retient pas, rien n'est bloqué.
  }
}

async function greffons() {
  const { registerPlugin } = await import("@capacitor/core");
  const { PushNotifications } = await import("@capacitor/push-notifications");
  return { reglages: registerPlugin<AvisDuTelephone>("AvisDuTelephone"), PushNotifications };
}

async function avisPossibles(): Promise<boolean> {
  if (!estNatif()) return false;
  const { Capacitor } = await import("@capacitor/core");
  // Une application installée plus ancienne que cette page n'a pas ces greffons.
  if (
    !Capacitor.isPluginAvailable("AvisDuTelephone") ||
    !Capacitor.isPluginAvailable("PushNotifications")
  )
    return false;
  return (await (await greffons()).reglages.disponible()).disponible;
}

async function etatDesAvis(): Promise<EtatDesAvis> {
  if (!(await avisPossibles())) return "indisponible";
  const { receive } = await (await greffons()).PushNotifications.checkPermissions();
  if (receive === "denied") return "coupe";
  return receive === "granted" && lire(CLE_ACTIF) ? "actif" : "a_activer";
}

/** L'adresse de cet appareil chez Google, demandée puis reçue par un avis du greffon. */
async function adresseDeLAppareil(): Promise<string> {
  const { PushNotifications } = await greffons();
  return new Promise<string>((ok, ko) => {
    const ecoutes = [
      PushNotifications.addListener("registration", ({ value }) => finir(() => ok(value))),
      PushNotifications.addListener("registrationError", ({ error }) =>
        finir(() => ko(new Error(error))),
      ),
    ];
    const delai = setTimeout(
      () => finir(() => ko(new Error("avis.adresse_absente"))),
      ATTENTE_DE_L_ADRESSE_MS,
    );
    const finir = (suite: () => void) => {
      clearTimeout(delai);
      for (const e of ecoutes) void e.then((ecoute) => ecoute.remove());
      suite();
    };
    void Promise.all(ecoutes)
      .then(() => PushNotifications.register())
      .catch((e: unknown) => finir(() => ko(e instanceof Error ? e : new Error(String(e)))));
  });
}

/** Ce que le serveur retient de cet appareil. */
export interface InscriptionDesAvis {
  inscrire(adresse: string): Promise<void>;
  retirer(adresse: string): Promise<void>;
}

/**
 * Au démarrage, une session ouverte : Google change parfois l'adresse d'un
 * appareil, et la session a pu être rouverte. L'inscription se refait donc,
 * sans rien demander à la personne.
 */
export async function reprendreLesAvis(serveur: InscriptionDesAvis): Promise<void> {
  if ((await etatDesAvis()) === "actif") await serveur.inscrire(await adresseDeLAppareil());
}

/** L'écran que demande un avis touché. Rend de quoi cesser d'écouter. */
export function surAvisTouche(aller: (chemin: string) => void): () => void {
  let fini = false;
  let cesser = () => {};
  void avisPossibles().then(async (possible) => {
    if (!possible || fini) return;
    const { PushNotifications } = await greffons();
    const ecoute = await PushNotifications.addListener(
      "pushNotificationActionPerformed",
      ({ notification }) => {
        const chemin = (notification.data as { chemin?: unknown } | undefined)?.chemin;
        // Un chemin de l'application, jamais une adresse.
        if (typeof chemin === "string" && /^\/[a-z]/.test(chemin)) aller(chemin);
      },
    );
    cesser = () => void ecoute.remove();
    if (fini) cesser();
  });
  return () => {
    fini = true;
    cesser();
  };
}

/** Le réglage des avis de cet appareil, pour les écrans. */
export function useAvisDuTelephone(serveur: InscriptionDesAvis) {
  const [etat, setEtat] = useState<EtatDesAvis>("indisponible");
  const [plusTard, setPlusTard] = useState(() => lire(CLE_PLUS_TARD));

  useEffect(() => {
    let vivant = true;
    const relire = () =>
      void etatDesAvis().then((e) => {
        if (vivant) setEtat(e);
      });
    relire();
    // De retour des réglages du téléphone, la réponse a pu changer.
    document.addEventListener("visibilitychange", relire);
    return () => {
      vivant = false;
      document.removeEventListener("visibilitychange", relire);
    };
  }, []);

  const activer = useCallback(async () => {
    const { PushNotifications } = await greffons();
    const { receive } = await PushNotifications.requestPermissions();
    if (receive === "granted") {
      await serveur.inscrire(await adresseDeLAppareil());
      ranger(CLE_ACTIF, true);
    }
    setEtat(await etatDesAvis());
  }, [serveur]);

  const couper = useCallback(async () => {
    await serveur.retirer(await adresseDeLAppareil());
    ranger(CLE_ACTIF, false);
    // La personne vient de dire non : la carte ne le lui redemande pas.
    ranger(CLE_PLUS_TARD, true);
    setPlusTard(true);
    setEtat(await etatDesAvis());
  }, [serveur]);

  const remettre = useCallback(() => {
    ranger(CLE_PLUS_TARD, true);
    setPlusTard(true);
  }, []);

  const ouvrirLesReglages = useCallback(async () => {
    await (await greffons()).reglages.ouvrirLesReglages();
  }, []);

  return { etat, plusTard, activer, couper, remettre, ouvrirLesReglages };
}
