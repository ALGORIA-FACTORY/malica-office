/**
 * Toutes les pièces d'un lot, chacune avec UN état, chacune à un toucher (étape 8 de « Ajouter
 * des pièces », maquette du 25 décembre 2026). L'état vient de `etatAuBilan` ; toucher une ligne
 * mène là où cet état se règle, et c'est l'écran qui le décide.
 */
import type { PieceLue } from "@malica/socle/ports/repositories";

import { useNomDeLaPiece } from "@/hooks/use-nom-de-la-piece";
import { useI18n } from "@/i18n";
import { MOT_AU_BILAN, type EtatAuBilan } from "@/lib/bilan-du-lot";
import { montant } from "@/lib/lisible";

export function ListeDuBilan({
  lignes,
  devise,
  onOuvrir,
}: {
  lignes: ReadonlyArray<{ piece: PieceLue; etat: EtatAuBilan }>;
  /** La devise du dossier, quand la pièce n'en dit pas. */
  devise: string;
  onOuvrir: (piece: PieceLue, etat: EtatAuBilan) => void;
}) {
  const { t, locale } = useI18n();
  const nomDeLaPiece = useNomDeLaPiece();
  return (
    <div className="c-lignes" role="group" aria-label={t("pme.bilan.liste")}>
      {lignes.map(({ piece: p, etat }) => {
        const { mot, ton } = MOT_AU_BILAN[etat];
        return (
          <button type="button" key={p.id} data-etat={etat} onClick={() => onOuvrir(p, etat)}>
            <span className="nom">
              <b>{nomDeLaPiece(p)}</b>
              <small className={ton || undefined}>{t(mot)}</small>
            </span>
            {p.total !== null ? (
              <span className="mt">
                {montant(p.total, locale)} {p.devise ?? devise}
              </span>
            ) : null}
            <span className="va" aria-hidden>
              <svg viewBox="0 0 24 24" className="g">
                <path d="M9.5 5.5L16 12l-6.5 6.5" />
              </svg>
            </span>
          </button>
        );
      })}
    </div>
  );
}
