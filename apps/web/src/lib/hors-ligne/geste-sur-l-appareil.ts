/**
 * Un geste dont les premières étapes se font sur l'appareil.
 *
 * ================================================================ POURQUOI
 *
 * Recette H-26 (4 décembre 2026) : hors ligne, aucune photo n'était rangée.
 * Les gestes de capture de l'écran PME (`choisir`, `capture`) gardaient le
 * mode réseau par défaut de React Query, « online » : sans réseau, la
 * mutation est mise en PAUSE avant sa fonction — donc avant le décodage, la
 * conversion en PDF et le dépôt dans la file (`vidage().deposer`). Écran plein
 * « Je prépare votre pièce… » toute la coupure, file IndexedDB vide, photo
 * perdue à la fermeture de l'onglet ; coupé avant le geste, le sélecteur ne
 * s'ouvrait pas et les boutons se grisaient sans rien dire.
 *
 * Ces gestes ne parlent pas au réseau : la file s'en charge, et elle sait
 * attendre (`lib/hors-ligne/vidage.ts`). Ils doivent donc tourner toujours.
 */
import { onlineManager, type QueryClient, type QueryKey } from "@tanstack/react-query";

/** À étaler dans les options d'une mutation qui range d'abord sur l'appareil. */
export const SUR_L_APPAREIL = { networkMode: "always" } as const;

/** Le réseau est-il là, au sens de React Query (ce qui met ses requêtes en pause) ? */
export const reseauPresent = (): boolean => onlineManager.isOnline();

/**
 * Relire des listes après un geste, sans attendre un réseau absent.
 *
 * Les requêtes sont en `offlineFirst` (`router.tsx`) : hors ligne, leur
 * relecture se met en pause jusqu'au retour du réseau. L'attendre gardait le
 * geste « en cours » — et l'écran plein d'attente — toute la coupure. Hors
 * ligne, la relecture reste programmée et l'on rend la main ; en ligne, on
 * l'attend comme avant.
 */
export async function rafraichir(qc: QueryClient, ...cles: QueryKey[]): Promise<void> {
  const relectures = Promise.all(cles.map((queryKey) => qc.invalidateQueries({ queryKey })));
  if (reseauPresent()) await relectures;
}
