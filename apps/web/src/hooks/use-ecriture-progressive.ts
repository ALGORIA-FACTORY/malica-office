/**
 * La réponse s'écrit à l'écran, mot après mot, au lieu de tomber par paquets : le serveur envoie des
 * phrases entières (elles sont contrôlées d'abord), l'œil lit un texte qui avance.
 *
 * Le rythme rattrape toujours le texte reçu. Une réponse relue d'un ancien fil, ou lue par une
 * personne qui a demandé moins d'animations, est entière tout de suite.
 */
import { useEffect, useState } from "react";

import { arretLisible } from "@/lib/ecriture-de-la-reponse";

/** Le retard se résorbe d'un douzième par image, et d'au moins deux caractères. */
const PART_PAR_IMAGE = 12;
const PAS_MINIMAL = 2;

const calme = () =>
  typeof window.matchMedia !== "function" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useEcritureProgressive(texte: string, enCours: boolean) {
  const [ecrit, setEcrit] = useState(() => (enCours && !calme() ? 0 : Number.POSITIVE_INFINITY));
  const fini = ecrit >= texte.length;

  useEffect(() => {
    if (fini) return undefined;
    const image = requestAnimationFrame(() =>
      setEcrit((n) =>
        arretLisible(
          texte,
          n + Math.max(PAS_MINIMAL, Math.ceil((texte.length - n) / PART_PAR_IMAGE)),
        ),
      ),
    );
    return () => cancelAnimationFrame(image);
  }, [ecrit, fini, texte]);

  return { visible: fini ? texte : texte.slice(0, ecrit), enEcriture: enCours || !fini };
}
