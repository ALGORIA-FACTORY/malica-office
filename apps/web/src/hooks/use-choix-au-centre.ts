/**
 * Une bande de choix qui défile de côté (les mois d'un exercice, les onglets du téléphone) montre
 * toujours le choix en cours : il se place au milieu de la bande, sans bouger la page.
 *
 * `choix` est ce qui change quand un autre élément s'allume.
 */
import { useEffect, useRef, type RefObject } from "react";

const ALLUME = "[aria-pressed=true], [aria-current=page]";

export function useChoixAuCentre<T extends HTMLElement>(choix: string): RefObject<T | null> {
  const bande = useRef<T>(null);
  useEffect(() => {
    const rangee = bande.current;
    if (!rangee) return;
    const centrer = () => {
      const allume = rangee.querySelector(ALLUME);
      if (!allume) return;
      const [b, m] = [rangee, allume].map((e) => e.getBoundingClientRect());
      rangee.scrollLeft += m!.left + m!.width / 2 - (b!.left + b!.width / 2);
    };
    centrer();
    if (typeof ResizeObserver === "undefined") return;
    // Un compteur ou une police qui arrive après coup élargit la bande : le choix y revient.
    const suivi = new ResizeObserver(centrer);
    for (const e of [rangee, ...rangee.children]) suivi.observe(e);
    return () => suivi.disconnect();
  }, [choix]);
  return bande;
}
