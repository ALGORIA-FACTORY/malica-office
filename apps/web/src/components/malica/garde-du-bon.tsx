/**
 * Le bouton « C'est bon » de « Vérifier la lecture », et ce qui le garde.
 *
 * Audit du 1er décembre 2026 (OCR-34) : le bouton n'avait aucune condition, et une valeur que
 * personne n'avait regardée partait chez le cabinet. L'alerte vient du Socle (`alerteDeLecture`),
 * la garde de `gardeDeVerification` ; ce composant les montre. Une alerte se dit par un mot
 * (`role="alert"`), jamais par la seule couleur ; la confirmation vaut pour UNE pièce.
 */
import { useState } from "react";

import type { AlerteDeLecture } from "@malica/socle/alerte-de-lecture";

import { CLE_DE_L_ALERTE, gardeDeVerification } from "@/lib/garde-de-verification";
import { useI18n } from "@/i18n";

export function GardeDuBon({
  pieceId,
  alerte,
  derniere,
  onBon,
  onPasser,
}: {
  /** La pièce regardée : la confirmation donnée à l'une ne vaut pas pour la suivante. */
  pieceId?: string;
  alerte: AlerteDeLecture | null | undefined;
  /** C'est la dernière pièce du lot : le bouton dit « C'est bon » et non « suivante ». */
  derniere: boolean;
  onBon: () => void;
  /** Passer la pièce SANS la valider : elle ne part pas. */
  onPasser: () => void;
}) {
  const { t } = useI18n();
  const [confirmee, setConfirmee] = useState<{ pour: string | undefined; oui: boolean }>({
    pour: pieceId,
    oui: false,
  });
  const oui = confirmee.pour === pieceId && confirmee.oui;
  const garde = gardeDeVerification(alerte, oui);
  return (
    <>
      {alerte ? (
        <div className="note" role="alert" data-niveau={alerte.niveau}>
          <span>{t(CLE_DE_L_ALERTE[alerte.code])}</span>
        </div>
      ) : null}
      {garde.aConfirmer ? (
        <label className="confirme-la-piece">
          <input
            type="checkbox"
            checked={oui}
            onChange={(e) => setConfirmee({ pour: pieceId, oui: e.target.checked })}
          />
          <span>{t("pme.verif.confirme")}</span>
        </label>
      ) : null}
      <button type="button" className="pr" disabled={!garde.offert} onClick={onBon}>
        {t(derniere ? "pme.capture.verif.bon" : "pme.capture.verif.suivante")}
      </button>
      {alerte?.niveau === "bloque" ? (
        <button type="button" className="sc" onClick={onPasser}>
          {t("pme.verif.passer")}
        </button>
      ) : null}
    </>
  );
}
