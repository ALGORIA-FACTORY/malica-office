/**
 * Le passage d'un texte plus long que sa place (`TexteQuiDefile`) : il va au bout, s'y arrête,
 * revient. Tout tient sous cinq secondes et ne boucle pas (WCAG 2.2.2). Temps en millisecondes.
 */
export const DEPART_DU_PASSAGE = 600;
const PAR_PIXEL = 14;
const ALLER_MIN = 1200;
const ALLER_MAX = 3000;
const PAUSE = 700;
const RETOUR = 600;

const adouci = (u: number) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) ** 2);

/** Plus il reste à lire, plus l'aller est long, entre deux bornes. */
export const dureeDeLAller = (reste: number): number =>
  Math.min(ALLER_MAX, Math.max(ALLER_MIN, reste * PAR_PIXEL));

/** L'instant où le texte est revenu à son début. */
export const finDuPassage = (aller: number): number => aller + PAUSE + RETOUR;

/** Où en est le passage, de 0 (le début) à 1 (la fin), `t` ms après son départ. */
export function avanceeDuPassage(t: number, aller: number): number {
  if (t <= 0 || t >= finDuPassage(aller)) return 0;
  if (t < aller) return adouci(t / aller);
  if (t < aller + PAUSE) return 1;
  return 1 - adouci((t - aller - PAUSE) / RETOUR);
}
