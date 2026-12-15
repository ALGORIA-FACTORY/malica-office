/**
 * Une liste de réglages, comme la maquette « Réglages » : une carte, et sur chaque ligne un
 * intitulé, sa précision, un état en pastille et un geste. Le geste ouvre le réglage dans une
 * fenêtre latérale, jamais en place.
 */
import type { ReactNode } from "react";

import { EtatDuLivre, type TonDuLivre } from "@/components/malica/page-de-livre";

export interface LigneDeReglage {
  cle: string;
  titre: ReactNode;
  precision?: ReactNode | undefined;
  /** L'état ; sans ton, la pastille est neutre. */
  etat?: { texte: ReactNode; ton?: TonDuLivre | undefined } | undefined;
  /** `nom` : le nom du bouton pour un lecteur d'écran, quand plusieurs gestes disent le même mot. */
  geste?: { texte: string; nom?: string; onClick: () => void; disabled?: boolean } | undefined;
}

export function ListeDeReglages({
  legende,
  lignes,
}: {
  legende: string;
  lignes: readonly LigneDeReglage[];
}) {
  return (
    <ul className="cb-reglages" aria-label={legende}>
      {lignes.map((l) => (
        <li key={l.cle} className="cb-reglage">
          <span className="cb-reglage-texte">
            <span className="cb-reglage-titre">{l.titre}</span>
            {l.precision ? <span className="cb-reglage-precision">{l.precision}</span> : null}
          </span>
          {l.etat ? (
            l.etat.ton ? (
              <EtatDuLivre ton={l.etat.ton}>{l.etat.texte}</EtatDuLivre>
            ) : (
              <span className="cb-livre-etat">{l.etat.texte}</span>
            )
          ) : null}
          {l.geste ? (
            <button
              type="button"
              className="cb-bouton"
              data-petit=""
              disabled={l.geste.disabled}
              aria-label={l.geste.nom}
              onClick={l.geste.onClick}
            >
              {l.geste.texte}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
