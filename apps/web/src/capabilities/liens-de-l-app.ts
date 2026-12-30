/**
 * Les liens d'app (Android App Links) : un lien https vers l'app web, ouvert
 * sur un téléphone où l'app est installée, arrive dans la coque au lieu du
 * navigateur. La coque le remet ici, et la page va à l'écran qu'il désigne.
 *
 * Ce fichier est la seule source. Le manifeste Android
 * (`android/app/src/main/AndroidManifest.xml`) déclare les écrans permis, et
 * eux seuls ; `infra/caddy/well-known/assetlinks.json` dit à Android 15 et
 * plus ce qui reste au navigateur. L'épreuve
 * (`__tests__/liens-de-l-app.test.ts`) exige que les deux suivent ces listes,
 * et que chaque écran du dépôt soit dans l'une ou dans l'autre.
 */

/** Les écrans que l'app ouvre : l'adresse exacte, ou l'adresse et ce qui la suit. */
export const CHEMINS_DES_LIENS_D_APP = {
  exact: ["/pme", "/cabinet"],
  prefixe: [
    "/office",
    "/mon-espace",
    "/onboarding",
    "/invitation",
    "/confirmer-adresse",
    "/reinitialiser",
    "/pme/a-lire",
    "/pme/bienvenue",
    "/pme/bouton-plus",
    "/pme/capturer",
    "/pme/charges",
    "/pme/coffre",
    "/pme/comptabilite",
    "/pme/dossier",
    "/pme/echeances",
    "/pme/fiche",
    "/pme/list",
    "/pme/malica",
    "/pme/notifications",
    "/pme/piece",
    "/pme/reglages",
    "/pme/regler",
    "/pme/societe-en-plus",
    "/pme/societes",
    "/pme/suite",
    "/pme/tva",
    "/cabinet/arrivee",
    "/cabinet/bibliotheque",
    "/cabinet/calendrier",
    "/cabinet/clients",
    "/cabinet/conseil",
    "/cabinet/cours",
    "/cabinet/demandes",
    "/cabinet/dossier",
    "/cabinet/echeances",
    "/cabinet/equipe",
    "/cabinet/etat-de-rapprochement",
    "/cabinet/export",
    "/cabinet/facture",
    "/cabinet/honoraires",
    "/cabinet/immobilisations",
    "/cabinet/integrations",
    "/cabinet/journal",
    "/cabinet/lecteurs",
    "/cabinet/mise-en-route",
    "/cabinet/notifications",
    "/cabinet/piece",
    "/cabinet/pieces",
    "/cabinet/pilotage",
    "/cabinet/plan",
    "/cabinet/profil",
    "/cabinet/propositions",
    "/cabinet/pv",
    "/cabinet/rapprochement",
    "/cabinet/reglages",
    "/cabinet/regles",
    "/cabinet/roles",
    "/cabinet/stocks",
    "/cabinet/tiers",
  ],
} as const;

/**
 * Les écrans du web seulement : la coque ne vend rien (`COMMERCE`), ils n'y
 * existent pas. Leur lien va au navigateur sans passer par l'app.
 */
export const CHEMINS_RESERVES_AU_WEB = [
  "/pme/payer",
  "/cabinet/payer",
  "/cabinet/regler",
  "/cabinet/abonnements",
  "/pme/abonnement",
] as const;

/**
 * Les pages des réglages que la coque n'a pas non plus. Le manifeste ne sait
 * pas lire une requête : un ancien courriel qui les porte arrive encore dans
 * l'app avant Android 15, et reçoit le message neutre.
 */
export const PAGES_RESERVEES_AU_WEB = {
  chemin: "/pme/reglages",
  pages: ["abonnement", "factures"],
} as const;

/** Un lien reçu : un écran de l'app, ou une page qui n'existe que sur le web. */
export type LienRecu = { genre: "ecran"; chemin: string } | { genre: "web" };

const sous = (chemin: string, prefixe: string) =>
  chemin === prefixe || chemin.startsWith(`${prefixe}/`);

/**
 * Ce que désigne un lien reçu, ou `null` s'il n'est pas pour l'app : autre
 * origine que celle de l'API embarquée, autre schéma, ou chemin hors des
 * listes. Jamais une adresse absolue : la page ne quitte pas son origine sur
 * la foi d'un lien venu de l'extérieur.
 */
export function cheminDuLienDApp(lien: string, origineDeLApi: string): LienRecu | null {
  let recu: URL;
  let attendue: URL;
  try {
    recu = new URL(lien);
    attendue = new URL(origineDeLApi);
  } catch {
    return null;
  }
  if (recu.protocol !== "https:" || recu.origin !== attendue.origin) return null;
  const chemin = recu.pathname;
  const { chemin: reglages, pages } = PAGES_RESERVEES_AU_WEB;
  // Le web d'abord : ces pages sont sous un écran permis.
  if (
    CHEMINS_RESERVES_AU_WEB.some((c) => sous(chemin, c)) ||
    (sous(chemin, reglages) &&
      recu.searchParams.getAll("page").some((p) => (pages as readonly string[]).includes(p)))
  ) {
    return { genre: "web" };
  }
  const { exact, prefixe } = CHEMINS_DES_LIENS_D_APP;
  const pris =
    exact.some((c) => chemin === c || chemin === `${c}/`) || prefixe.some((c) => sous(chemin, c));
  return pris ? { genre: "ecran", chemin: `${chemin}${recu.search}${recu.hash}` } : null;
}
