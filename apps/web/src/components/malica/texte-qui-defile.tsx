/**
 * Un texte plus long que sa place (maquette approuvée le 26 décembre 2026) : il passe une fois,
 * lentement, puis revient au début. Le doigt le fait glisser ; hors d'un bouton, un toucher le
 * relance. Il vaut mieux qu'une coupe : le nom d'un client se lit en entier, sur une ligne.
 *
 * Le texte entier reste dans la page (un lecteur d'écran le lit). « Mouvement réduit » : rien ne
 * bouge, le texte s'écrit sur plusieurs lignes (`styles-texte-qui-defile.css`). Le passage tient
 * sous cinq secondes et ne boucle pas (WCAG 2.2.2).
 */
import { useCallback, useEffect, useRef } from "react";

import { moinsDeMouvement } from "@/components/malica/mouvement";
import {
  avanceeDuPassage,
  DEPART_DU_PASSAGE,
  dureeDeLAller,
  finDuPassage,
} from "@/lib/passage-du-texte";
import { cn } from "@/lib/utils";

import "@/styles-texte-qui-defile.css";

export function TexteQuiDefile({
  texte,
  className,
  relancer = false,
}: {
  texte: string;
  className?: string;
  /** Un toucher relance le passage : jamais dans un bouton, dont le toucher a déjà un sens. */
  relancer?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const image = useRef(0);

  /** Les bords s'estompent du côté où il reste à lire. */
  const marquer = useCallback(() => {
    const e = ref.current;
    if (!e) return;
    const reste = e.scrollWidth - e.clientWidth;
    const x = Math.abs(e.scrollLeft);
    e.toggleAttribute("data-rtl", getComputedStyle(e).direction === "rtl");
    e.toggleAttribute("data-avant", reste > 1 && x > 1);
    e.toggleAttribute("data-apres", reste > 1 && x < reste - 1);
  }, []);

  const arreter = useCallback(() => cancelAnimationFrame(image.current), []);

  const passer = useCallback(() => {
    const e = ref.current;
    if (!e) return;
    arreter();
    e.scrollLeft = 0;
    marquer();
    const reste = e.scrollWidth - e.clientWidth;
    if (reste <= 1 || moinsDeMouvement()) return;
    // Un nom arabe commence à droite : le défilement est négatif.
    const sens = getComputedStyle(e).direction === "rtl" ? -1 : 1;
    const aller = dureeDeLAller(reste);
    const depart = performance.now() + DEPART_DU_PASSAGE;
    const avancer = (maintenant: number) => {
      const t = maintenant - depart;
      e.scrollLeft = sens * reste * avanceeDuPassage(t, aller);
      if (t < finDuPassage(aller)) image.current = requestAnimationFrame(avancer);
    };
    image.current = requestAnimationFrame(avancer);
  }, [arreter, marquer]);

  // Le passage part quand le texte se voit, une fois par texte ; il se remesure si sa place change.
  useEffect(() => {
    const e = ref.current;
    if (!e) return;
    marquer();
    const taille = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(marquer);
    taille?.observe(e);
    const vue =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entrees) => {
            if (!entrees.some((x) => x.isIntersecting)) return;
            vue?.disconnect();
            passer();
          });
    vue?.observe(e);
    return () => {
      arreter();
      taille?.disconnect();
      vue?.disconnect();
    };
  }, [texte, arreter, marquer, passer]);

  return (
    <span
      ref={ref}
      // Le sens suit le TEXTE : un nom latin commence par sa première lettre, même en arabe.
      dir="auto"
      className={cn("texte-qui-defile", className)}
      onScroll={marquer}
      // La main l'emporte : le passage s'arrête dès qu'on touche le texte.
      onPointerDown={arreter}
      onWheel={arreter}
      onClick={relancer ? passer : undefined}
    >
      {texte}
    </span>
  );
}
