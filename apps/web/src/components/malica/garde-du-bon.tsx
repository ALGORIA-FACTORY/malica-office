/**
 * Le bouton « C'est bon » de « Vérifier la lecture », et ce qui le garde.
 *
 * Audit du 1er décembre 2026 (OCR-34) : le bouton n'avait aucune condition, et une valeur que
 * personne n'avait regardée partait chez le cabinet. L'alerte vient du Socle (`alerteDeLecture`),
 * la garde de `gardeDeVerification` ; ce composant les montre. Une alerte se dit par un mot
 * (`role="alert"`), jamais par la seule couleur ; la confirmation vaut pour UNE pièce.
 *
 * Quand il manque quelque chose (la date, le total, une case à vérifier), le bouton principal EST
 * ce geste : un « C'est bon » éteint ne disait pas quoi faire (maquette du 25 décembre 2026).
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
  manque = null,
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
  /** Ce qui manque, et le geste qui le donne. */
  manque?: {
    libelle: string;
    onIndiquer: () => void;
    occupe?: boolean;
    /** On peut continuer sans lui (la date) : la pièce reste bonne, et part ainsi. */
    sansLui?: string;
  } | null;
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
      {casesAVerifier > 0 && !manque && alerte?.niveau !== "bloque" ? (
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
      {manque ? (
        <button type="button" className="pr" disabled={manque.occupe} onClick={manque.onIndiquer}>
          {manque.occupe ? t("common.loading") : manque.libelle}
        </button>
      ) : null}
      {!manque || manque.sansLui ? (
        <button
          type="button"
          className={manque ? "sc" : "pr"}
          disabled={!garde.offert}
          onClick={onBon}
        >
          {manque?.sansLui ?? t(derniere ? "pme.capture.verif.bon" : "pme.capture.verif.suivante")}
        </button>
      ) : null}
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
