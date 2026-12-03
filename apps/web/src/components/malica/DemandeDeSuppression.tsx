/**
 * « Demander la suppression » d'une pièce que le cabinet a reçue — en deux temps.
 *
 * Le cabinet conserve ce qu'il reçoit : la demande l'engage à répondre, et la
 * décision s'inscrit au journal quelle qu'elle soit. Un clic ne l'envoie donc
 * pas par mégarde : il pose la question, et seule la confirmation part (recette
 * v29, LEC-15 ; même geste en deux temps que « Supprimer cette pièce »).
 *
 * La demande DIT POURQUOI : le motif se saisit avant l'envoi, la confirmation
 * reste fermée tant qu'il est vide, et il part avec la demande — le cabinet le
 * lit pour répondre. Sa longueur maximale est celle de la base
 * (`useLimiteDuMotif`) ; la base l'exige et le borne aussi, l'écran n'est que
 * le premier à le dire.
 *
 * Deux dessins, une seule logique : la fiche mobile et le dossier ne partagent
 * pas leurs classes, mais partagent ce geste.
 */
import { useState } from "react";

import { useLimiteDuMotif } from "@/hooks/use-limite-du-motif";
import { useI18n } from "@/i18n";

interface Props {
  /** À qui la demande part, déjà dit comme l'écran le dit (`envoiVers.quiPour`). */
  qui: string;
  enCours: boolean;
  /** Le motif saisi, déjà nettoyé : jamais vide. */
  onConfirmer: (motif: string) => void;
  variante: "mobile" | "dossier";
}

export function DemandeDeSuppression({ qui, enCours, onConfirmer, variante }: Props) {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  const [motif, setMotif] = useState("");
  const limiteDuMotif = useLimiteDuMotif();
  const dossier = variante === "dossier";

  if (!ouvert) {
    const libelle = enCours ? t("common.loading") : t("pme.piece.demanderSuppression");
    return dossier ? (
      <button
        type="button"
        className="f-ligne sup"
        disabled={enCours}
        onClick={() => setOuvert(true)}
      >
        <span className="bd">
          <span className="lb-a">{libelle}</span>
        </span>
      </button>
    ) : (
      <button
        type="button"
        disabled={enCours}
        onClick={() => setOuvert(true)}
        className="h-[48px] w-full text-[14px] font-medium text-signal-stop disabled:opacity-50"
      >
        {libelle}
      </button>
    );
  }

  const motifNettoye = motif.trim();
  const confirmer = () => {
    if (motifNettoye === "") return;
    setOuvert(false);
    setMotif("");
    onConfirmer(motifNettoye);
  };
  const annuler = () => {
    setOuvert(false);
    setMotif("");
  };
  const question = t("pme.piece.demanderSuppression.sur", { qui });
  const sansMotif = motifNettoye === "";

  return dossier ? (
    <div className="f-carte f-cab" role="group" aria-label={question}>
      <p className="f-cab-etat">{question}</p>
      <label className="f-dec-note">
        <span>{t("pme.piece.demanderSuppression.motif")}</span>
        <textarea
          rows={2}
          dir="auto"
          value={motif}
          maxLength={limiteDuMotif}
          onChange={(e) => setMotif(e.target.value)}
        />
      </label>
      <div className="f-dec-gestes deux">
        <button type="button" onClick={annuler}>
          {t("common.cancel")}
        </button>
        <button type="button" className="sup" disabled={enCours || sansMotif} onClick={confirmer}>
          {t("pme.piece.demanderSuppression.oui")}
        </button>
      </div>
    </div>
  ) : (
    <div
      className="flex flex-col gap-2 border border-border bg-card p-4"
      role="group"
      aria-label={question}
    >
      <p className="text-[14px]">{question}</p>
      <label className="flex flex-col gap-1 text-[13px]">
        <span>{t("pme.piece.demanderSuppression.motif")}</span>
        <textarea
          rows={3}
          dir="auto"
          value={motif}
          maxLength={limiteDuMotif}
          onChange={(e) => setMotif(e.target.value)}
          className="w-full border border-border bg-background p-2 text-start text-[14px]"
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={annuler}
          className="h-[48px] border border-border text-[14px] font-medium"
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          disabled={enCours || sansMotif}
          onClick={confirmer}
          className="h-[48px] border border-signal-stop text-[14px] font-semibold text-signal-stop disabled:opacity-40"
        >
          {t("pme.piece.demanderSuppression.oui")}
        </button>
      </div>
    </div>
  );
}
