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
  casesAVerifier = 0,
  jugement = "connu",
  onReessayer,
}: {
  /** La pièce regardée : la confirmation donnée à l'une ne vaut pas pour la suivante. */
  pieceId?: string;
  alerte: AlerteDeLecture | null | undefined;
  /** C'est la dernière pièce du lot : le bouton dit « C'est bon » et non « suivante ». */
  derniere: boolean;
  onBon: () => void;
  /** Passer la pièce SANS la valider : elle ne part pas. */
  onPasser: () => void;
  /** Les cases « À vérifier » que personne n'a encore réglées : « C'est bon » les attend. */
  casesAVerifier?: number;
  /** Le jugement de la pièce : arrivé, en cours, ou en échec. Seul « connu » libère le bouton. */
  jugement?: "connu" | "en_cours" | "echec";
  /** Relire le jugement après un échec. */
  onReessayer?: () => void;
}) {
  const { t } = useI18n();
  const [confirmee, setConfirmee] = useState<{ pour: string | undefined; oui: boolean }>({
    pour: pieceId,
    oui: false,
  });
  const oui = confirmee.pour === pieceId && confirmee.oui;
  const garde = gardeDeVerification(alerte, oui, casesAVerifier, jugement === "connu");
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
      {casesAVerifier > 0 && alerte?.niveau !== "bloque" ? (
        <p className="foot" role="status">
          {t("pme.verif.casesAVerifier", { count: casesAVerifier })}
        </p>
      ) : null}
      {jugement === "en_cours" && alerte?.niveau !== "bloque" ? (
        <p className="foot" role="status">
          {t("pme.verif.jugementEnCours")}
        </p>
      ) : null}
      {jugement === "echec" && alerte?.niveau !== "bloque" ? (
        <p className="foot" role="alert">
          {t("pme.verif.jugementEchec")}
        </p>
      ) : null}
      <button type="button" className="pr" disabled={!garde.offert} onClick={onBon}>
        {t(derniere ? "pme.capture.verif.bon" : "pme.capture.verif.suivante")}
      </button>
      {jugement === "echec" && onReessayer ? (
        <button type="button" className="sc" onClick={onReessayer}>
          {t("common.reessayer")}
        </button>
      ) : null}
      {alerte?.niveau === "bloque" || casesAVerifier > 0 || jugement === "echec" ? (
        <button type="button" className="sc" onClick={onPasser}>
          {t("pme.verif.passer")}
        </button>
      ) : null}
    </>
  );
}
