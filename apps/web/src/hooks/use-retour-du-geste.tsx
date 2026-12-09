/**
 * Le retour d'un geste : l'écran montre ce qui vient de changer, là où ça a changé.
 *
 * ================================================================= POURQUOI
 *
 * Recette du 8 décembre 2026, écran d'une pièce : corriger la TVA, le nom de l'émetteur, le type,
 * donner la date, garder la pièce chez soi, inscrire un règlement — chaque geste fermait sa feuille
 * et rendait l'écran tel quel. Rien ne disait que c'était fait, ni où regarder.
 *
 * Un seul mécanisme, pour tous ces gestes : on ramène la ligne touchée sous les yeux, un halo de
 * 600 ms s'y pose — vert quand le moteur dit que c'est juste, ambre quand il reste à revoir —, et
 * une région vivante dit la même chose aux lecteurs d'écran. Sous « mouvement réduit », la ligne
 * revient sans glisser et le halo ne s'allume pas ; la phrase reste.
 *
 * ================================================================= COMMENT
 *
 * La ligne porte `data-retour-cle="<clé>"` ; le geste réussi appelle `signaler(clé, phrase, ton)`.
 * Sans ton donné, c'est la ligne relue qui le dit : son mot (`MotDuChamp`) est vert ou ambre.
 * La ligne peut ne pas exister encore (une feuille qui se ferme, une donnée qui se relit) : le
 * signal attend qu'elle soit rendue. Le halo est un attribut (`data-retour`) que la feuille de style
 * dessine (`styles-pme.css`) ; React ne le possède pas, il ne l'efface donc jamais en chemin.
 */
import { useCallback, useEffect, useRef, useState } from "react";

/** Vert : c'est juste. Ambre : c'est fait, mais le moteur dit que c'est à revoir. */
export type TonDuRetour = "ok" | "attente";

/** La durée du halo (maquette du 8 décembre 2026). */
const DUREE_DU_HALO_MS = 600;

const mouvementReduit = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useRetourDuGeste() {
  const enAttente = useRef<{
    cle: string;
    ton: TonDuRetour | "selon-la-ligne";
    phrase: string;
  } | null>(null);
  const minuteries = useRef<number[]>([]);
  const [annonce, setAnnonce] = useState("");
  // Un signal rend l'écran une fois de plus : la ligne déjà là est trouvée tout de suite.
  const [, setTic] = useState(0);

  const signaler = useCallback(
    (cle: string, phrase: string, ton: TonDuRetour | "selon-la-ligne" = "selon-la-ligne") => {
      enAttente.current = { cle, ton, phrase };
      // Vider d'abord : la même phrase redite deux fois est encore annoncée.
      setAnnonce("");
      setTic((n) => n + 1);
    },
    [],
  );

  // À chaque rendu : la ligne attendue est-elle là ? (pas de dépendances, à dessein)
  useEffect(() => {
    const attendu = enAttente.current;
    if (!attendu || typeof document === "undefined") return;
    const ligne = document.querySelector<HTMLElement>(
      `[data-retour-cle="${CSS.escape(attendu.cle)}"]`,
    );
    if (!ligne) return;
    enAttente.current = null;
    /*
     * « Selon la ligne » : la ligne, relue, dit ce que le moteur a jugé (`MotDuChamp`,
     * `data-ton`). L'ambre « à revoir » donne un halo ambre, et l'annonce redit le mot.
     */
    const mot = ligne.querySelector<HTMLElement>(".mot-champ");
    const ton =
      attendu.ton !== "selon-la-ligne"
        ? attendu.ton
        : mot?.dataset["ton"] === "am"
          ? "attente"
          : "ok";
    const etat =
      attendu.ton === "selon-la-ligne" && mot
        ? (mot.querySelector(".mot")?.textContent ?? "").replace(/[✎✓!]\s*/gu, "").trim()
        : "";
    minuteries.current.push(
      window.setTimeout(() => setAnnonce([attendu.phrase, etat].filter(Boolean).join(" · ")), 0),
    );
    const reduit = mouvementReduit();
    ligne.scrollIntoView?.({ block: "center", behavior: reduit ? "auto" : "smooth" });
    if (reduit) return;
    ligne.dataset["retour"] = ton;
    minuteries.current.push(
      window.setTimeout(() => {
        delete ligne.dataset["retour"];
      }, DUREE_DU_HALO_MS),
    );
  });

  useEffect(
    () => () => {
      minuteries.current.forEach((m) => window.clearTimeout(m));
    },
    [],
  );

  const region = (
    <p className="sr-only" role="status" aria-live="polite">
      {annonce}
    </p>
  );

  return { signaler, region };
}
