/**
 * L'arrivée en cours, gardée le temps de l'onglet (6 décembre 2026).
 *
 * Le paiement d'une offre choisie à l'arrivée quitte Malica (la page du prestataire) et y
 * revient sur la page de paiement. Cette page sert aussi aux paiements faits plus tard, depuis
 * les Réglages. Pour savoir où mène « Continuer » — l'étape suivante de l'arrivée, ou
 * l'abonnement —, l'étape « Votre offre » marque l'arrivée en cours dans le stockage de
 * l'onglet (sessionStorage) ; « Ouvrir mon espace », la dernière étape, l'oublie.
 *
 * Le stockage peut être refusé (navigation privée, coque) : la page de paiement mène alors à
 * l'abonnement, sans barre d'étapes — jamais d'erreur.
 */
const CLE = "malica.arrivee-en-cours";

export function marquerLArriveeEnCours(): void {
  try {
    window.sessionStorage.setItem(CLE, "1");
  } catch {
    // Stockage refusé : la page de paiement mènera à l'abonnement.
  }
}

export function lArriveeEstEnCours(): boolean {
  try {
    return window.sessionStorage.getItem(CLE) === "1";
  } catch {
    return false;
  }
}

export function oublierLArriveeEnCours(): void {
  try {
    window.sessionStorage.removeItem(CLE);
  } catch {
    // Rien à oublier si rien n'a pu être gardé.
  }
}
