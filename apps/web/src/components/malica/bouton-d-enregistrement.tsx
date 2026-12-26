/**
 * Le bouton qui enregistre, et qui dit lui-même que c'est fait.
 *
 * Recette du 7 décembre 2026 : « Enregistré. » écrit sous le bouton n'est pas une
 * réponse digne de l'écran. La réponse est le bouton : il se resserre en une pastille,
 * une coche s'y trace, puis il reprend sa forme, éteint tant que rien n'a changé.
 *
 * - Rien à enregistrer (`inchange`) : le bouton est éteint. Un geste sans effet ne
 *   s'offre pas.
 * - En cours : un anneau tourne à la place du libellé ; le bouton garde sa taille. Avec
 *   `libelleEnCours` (« Enregistrement… », « Envoi… »), l'anneau est suivi de ce mot : la PME le
 *   voit partir, en Azure (8 décembre 2026).
 * - Fait : la pastille et la coche. Leur durée est celle de l'animation CSS (la fin
 *   de la coche rend la main), aucune minuterie ici. Les lecteurs d'écran entendent
 *   `fait` par une région vivante ; « mouvement réduit » garde la coche sans le geste.
 *
 * Le geste vit dans `styles-bouton-d-enregistrement.css`, importée ici : la PME et la
 * comptabilité s'en servent, chacune avec la peau de ses boutons (`classe`).
 */
import { useEffect, useState } from "react";

import { useI18n } from "@/i18n";

import "@/styles-bouton-d-enregistrement.css";

export function BoutonDEnregistrement({
  libelle,
  nomComplet,
  fait,
  enCours,
  faitLe,
  inchange = false,
  incomplet = false,
  classe = "btn",
  onClick,
  auRepos,
  libelleEnCours,
}: {
  /** Le libellé au repos (« Enregistrer »). */
  libelle: string;
  /** Le libellé est court (« Classer ») : ce qu'un lecteur d'écran en lit, en entier. */
  nomComplet?: string | undefined;
  /** Ce que la région vivante annonce une fois l'écriture faite. */
  fait: string;
  enCours: boolean;
  /**
   * L'instant de la dernière écriture réussie (`mutation.submittedAt` quand
   * `mutation.isSuccess`), 0 sinon : chaque nouvelle valeur rejoue la coche.
   */
  faitLe: number;
  inchange?: boolean;
  /** La saisie ne peut pas partir (un champ manque, une borne est dépassée) : éteint aussi. */
  incomplet?: boolean;
  /** La peau du bouton sur sa surface : `.btn` côté PME, les classes du cabinet ailleurs. */
  classe?: string;
  /** Hors d'un formulaire, le geste qui enregistre ; sans lui, le bouton soumet son formulaire. */
  onClick?: () => void;
  /** La coche a fini : l'écran peut se refermer (une édition qui reprend sa lecture). */
  auRepos?: () => void;
  /** Le mot qui suit l'anneau pendant l'envoi ; sans lui, l'anneau seul. */
  libelleEnCours?: string;
}) {
  const { t } = useI18n();
  const [montre, setMontre] = useState(0);
  useEffect(() => {
    if (faitLe > 0) setMontre(faitLe);
  }, [faitLe]);
  const etat = enCours ? "cours" : montre > 0 ? "fait" : "repos";

  return (
    <>
      <button
        type={onClick ? "button" : "submit"}
        onClick={onClick}
        className={`${classe} bouton-enregistrer`}
        data-etat={etat}
        disabled={enCours || etat === "fait" || inchange || incomplet}
        aria-label={etat === "repos" ? nomComplet : undefined}
        aria-busy={enCours || undefined}
      >
        <span className="libelle">{libelle}</span>
        {etat === "cours" ? (
          libelleEnCours ? (
            <span className="cours">
              <span className="anneau" aria-hidden="true" />
              {libelleEnCours}
            </span>
          ) : (
            <span className="anneau" aria-hidden="true" />
          )
        ) : null}
        {etat === "fait" ? (
          <svg
            className="coche"
            viewBox="0 0 24 24"
            aria-hidden="true"
            onAnimationEnd={(e) => {
              if (e.animationName !== "bouton-enregistrer-tient") return;
              setMontre(0);
              auRepos?.();
            }}
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        ) : null}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {etat === "fait" ? fait : etat === "cours" ? (libelleEnCours ?? t("common.loading")) : ""}
      </span>
    </>
  );
}
