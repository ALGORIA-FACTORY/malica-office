/**
 * L'offre cliquée sur le site, gardée le temps de l'arrivée.
 *
 * Le site envoie `/auth?mode=signup&offre=solo`. Entre la création de l'accès et l'étape
 * « Votre forfait », la personne passe par la création de la société, le choix d'espace et
 * l'arrivée : l'adresse ne survit pas à ces redirections. L'offre est donc gardée dans le
 * stockage de l'onglet (sessionStorage), puis lue à l'étape « Votre forfait », où elle ne fait
 * que PRÉSÉLECTIONNER la carte de l'offre : rien ne se souscrit sans le geste de la personne,
 * et la base dit seule si le code existe et s'il est permis (R4).
 *
 * Le stockage peut être refusé (navigation privée, coque) : on ne garde alors rien, et
 * l'étape s'affiche sans présélection — jamais d'erreur.
 */
const CLE = "malica.offre-du-site";

export function garderLOffreDuSite(offre: string): void {
  try {
    window.sessionStorage.setItem(CLE, offre);
  } catch {
    // Stockage refusé : la présélection est un confort, pas une condition.
  }
}

export function lireLOffreDuSite(): string | null {
  try {
    return window.sessionStorage.getItem(CLE);
  } catch {
    return null;
  }
}

export function oublierLOffreDuSite(): void {
  try {
    window.sessionStorage.removeItem(CLE);
  } catch {
    // Rien à oublier si rien n'a pu être gardé.
  }
}
