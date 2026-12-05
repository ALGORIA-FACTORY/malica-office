/**
 * L'invitation à installer l'application depuis le navigateur (PWA, ANO-033).
 *
 * Chrome et Edge annoncent qu'ils peuvent installer l'application par l'évènement
 * `beforeinstallprompt`, une fois, souvent dès le chargement : il est donc écouté au démarrage
 * (`__root.tsx`, avec le service worker) et gardé ici jusqu'au geste de la personne. Safari et
 * Firefox n'en émettent pas : l'écran dit alors le chemin du menu du navigateur.
 *
 * L'invitation ne s'utilise qu'une fois : après le choix, le navigateur n'en redonne pas.
 */
import { useSyncExternalStore } from "react";

type InvitationAInstaller = Event & { prompt: () => Promise<void> };

let invitation: InvitationAInstaller | null = null;
const abonnes = new Set<() => void>();
const prevenir = () => abonnes.forEach((a) => a());

/** Écoute l'annonce du navigateur ; rend de quoi cesser d'écouter. */
export function ecouterLInvitationAInstaller(): () => void {
  const annoncee = (e: Event) => {
    // Le navigateur ne montre pas sa propre barre : l'écran propose l'installation au bon moment.
    e.preventDefault();
    invitation = e as InvitationAInstaller;
    prevenir();
  };
  const installee = () => {
    invitation = null;
    prevenir();
  };
  globalThis.addEventListener("beforeinstallprompt", annoncee);
  globalThis.addEventListener("appinstalled", installee);
  return () => {
    globalThis.removeEventListener("beforeinstallprompt", annoncee);
    globalThis.removeEventListener("appinstalled", installee);
  };
}

/** De quoi installer maintenant, ou `null` quand le navigateur ne l'a pas proposé. */
export function useInstallerLApplication(): (() => void) | null {
  const presente = useSyncExternalStore(
    (abonne) => {
      abonnes.add(abonne);
      return () => abonnes.delete(abonne);
    },
    () => invitation,
    () => null,
  );
  if (!presente) return null;
  return () => {
    void presente.prompt();
    invitation = null;
    prevenir();
  };
}
