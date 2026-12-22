/**
 * Les liens d'app (Android App Links) : un lien https vers l'app web, ouvert
 * sur un téléphone où l'app est installée, arrive dans la coque au lieu du
 * navigateur. La coque le remet ici, et la page va à l'écran qu'il désigne.
 *
 * Seuls les écrans de l'app sont pris. La connexion Google, le paiement et
 * l'API restent au navigateur : le manifeste Android
 * (`android/app/src/main/AndroidManifest.xml`) ne les déclare pas, et une
 * épreuve (`__tests__/liens-de-l-app.test.ts`) exige que sa liste soit
 * celle-ci, à l'identique.
 */
export const CHEMINS_DES_LIENS_D_APP = [
  "/pme",
  "/cabinet",
  "/office",
  "/mon-espace",
  "/onboarding",
  "/invitation",
  "/confirmer-adresse",
  "/reinitialiser",
] as const;

/**
 * Le chemin de l'écran à ouvrir pour un lien reçu, ou `null` s'il n'est pas
 * pour l'app : autre origine que celle de l'API embarquée, autre schéma, ou
 * chemin hors de la liste. Jamais une adresse absolue : la page ne quitte
 * pas son origine sur la foi d'un lien venu de l'extérieur.
 */
export function cheminDuLienDApp(lien: string, origineDeLApi: string): string | null {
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
  const pris = CHEMINS_DES_LIENS_D_APP.some(
    (prefixe) => chemin === prefixe || chemin.startsWith(`${prefixe}/`),
  );
  if (!pris) return null;
  return `${chemin}${recu.search}${recu.hash}`;
}
