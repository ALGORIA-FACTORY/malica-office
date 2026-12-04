/**
 * Un geste qui ne part qu'une fois (recette E-01, puis N-02 le 4 décembre 2026).
 *
 * `isPending` d'une mutation ne grise un bouton qu'au rendu suivant : un double
 * clic partait avant, et envoyait deux requêtes. Le verrou se pose ici dans le
 * geste même ; il se lève sur un refus (`relacher`), pour que la personne
 * puisse corriger et recommencer.
 */
import { useCallback, useRef, useState } from "react";

export function useGesteUnique(): {
  /** Vrai dès le premier clic, jusqu'à `relacher`. */
  enCours: boolean;
  /** Lance le geste s'il n'est pas déjà parti. */
  lancer: (geste: () => void) => void;
  relacher: () => void;
} {
  const parti = useRef(false);
  const [enCours, setEnCours] = useState(false);
  const lancer = useCallback((geste: () => void) => {
    if (parti.current) return;
    parti.current = true;
    setEnCours(true);
    geste();
  }, []);
  const relacher = useCallback(() => {
    parti.current = false;
    setEnCours(false);
  }, []);
  return { enCours, lancer, relacher };
}
