/**
 * « Demander la suppression » d'une pièce que le cabinet a reçue — en deux temps.
 *
 * Le cabinet conserve ce qu'il reçoit : la demande l'engage à répondre, et la
 * décision s'inscrit au journal quelle qu'elle soit. Un clic ne l'envoie donc
 * pas par mégarde : il pose la question, et seule la confirmation part (recette
 * v29, LEC-15 ; même geste en deux temps que « Supprimer cette pièce »).
 *
 * Deux dessins, une seule logique : la fiche mobile et le dossier ne partagent
 * pas leurs classes, mais partagent ce geste.
 */
import { useState } from "react";

import { useI18n } from "@/i18n";

interface Props {
  /** À qui la demande part, déjà dit comme l'écran le dit (`envoiVers.quiPour`). */
  qui: string;
  enCours: boolean;
  onConfirmer: () => void;
  variante: "mobile" | "dossier";
}

export function DemandeDeSuppression({ qui, enCours, onConfirmer, variante }: Props) {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(false);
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

  const confirmer = () => {
    setOuvert(false);
    onConfirmer();
  };
  const question = t("pme.piece.demanderSuppression.sur", { qui });

  return dossier ? (
    <div className="f-carte f-cab" role="group" aria-label={question}>
      <p className="f-cab-etat">{question}</p>
      <div className="f-dec-gestes deux">
        <button type="button" onClick={() => setOuvert(false)}>
          {t("common.cancel")}
        </button>
        <button type="button" className="sup" disabled={enCours} onClick={confirmer}>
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
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setOuvert(false)}
          className="h-[48px] border border-border text-[14px] font-medium"
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          disabled={enCours}
          onClick={confirmer}
          className="h-[48px] border border-signal-stop text-[14px] font-semibold text-signal-stop disabled:opacity-40"
        >
          {t("pme.piece.demanderSuppression.oui")}
        </button>
      </div>
    </div>
  );
}
