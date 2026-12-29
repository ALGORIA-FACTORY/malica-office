/**
 * « Joindre le justificatif » d'un règlement inscrit : photo, image ou PDF.
 *
 * Une seule feuille pour deux écrans : la fiche de la pièce (`CommentCEstPaye`, qui sait aussi
 * remplacer) et l'étape « Règlement » de l'import (`ReglementDuLot`). Le règlement est DÉJÀ
 * inscrit quand elle s'ouvre : la fermer n'annule rien.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import type { Visibility } from "@malica/socle/ports/repositories";

import { BoutonsPourJoindre } from "@/components/malica/boutons-pour-joindre";
import { FeuilleDuBas } from "@/components/malica/feuille-du-bas";
import { usePme, type CaptureKind } from "@/components/malica/pme-context";
import { effacerUnDepotAvorte } from "@/hooks/use-gestes-du-circuit";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { deposerUnePreuve } from "@/lib/preuve-de-paiement";
import { texteDuRefusDeFichier } from "@/lib/refus-de-fichier";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/feuille-du-justificatif";

export function FeuilleDuJustificatif({
  pieceId,
  vis,
  paiementId,
  ancien,
  onFermer,
  onJoint,
}: {
  /** La facture réglée : la preuve naît rattachée à elle, et suit sa visibilité. */
  pieceId: string;
  vis: Visibility;
  paiementId: string;
  /** Le justificatif que le nouveau remplace, s'il y en a un. */
  ancien: string | null;
  /** « Plus tard », « Annuler », ou le bouton retour. */
  onFermer: () => void;
  /** Le document est joint, ou il attend le réseau dans l'appareil. */
  onJoint: (etat: "deposee" | "en_attente") => void;
}) {
  const { t } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const [erreur, setErreur] = useState<string | null>(null);
  const feuille = useRef<HTMLDivElement | null>(null);
  useSuperposition(true, onFermer, feuille);

  /**
   * Le paiement est en ajout seul : il ne se réécrit pas. Le rattachement est
   * donc une écriture nouvelle, et la dernière vaut — reprendre une photo
   * floue n'est pas l'exception.
   *
   * Remplacer SUPPRIME l'ancien document tant qu'il n'est pas parti. Transmis
   * au cabinet, il ne se détruit plus (`refus.accompagne.transmise`) : le
   * nouveau s'ajoute, et c'est lui qui prouve le règlement.
   */
  const joindre = useMutation({
    mutationFn: async (moyen: CaptureKind) => {
      const ancienASupprimer = vis === "personnel" ? ancien : null;
      const preuve = await deposerUnePreuve({
        moyen,
        tenantId: pme.tenantId,
        entityId: pme.entityId,
        vis,
        sourcePieceId: pieceId,
        depotExige: ancien !== null,
      });
      if (preuve.etat !== "deposee") return preuve.etat;
      try {
        if (ancienASupprimer !== null)
          await office().capture.remplacerJustificatif(ancienASupprimer, preuve.pieceId);
        else await office().capture.rattacherJustificatif(paiementId, preuve.pieceId);
      } catch (e) {
        // Un document refusé ne reste pas orphelin derrière lui.
        await effacerUnDepotAvorte(preuve.pieceId).catch(() => undefined);
        throw e;
      }
      return preuve.etat;
    },
    onSuccess: async (etat) => {
      setErreur(null);
      // Le sélecteur refermé sans rien choisir : la feuille reste, le choix aussi.
      if (etat === "annulee") return;
      onJoint(etat);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["paiements", pieceId] }),
        qc.invalidateQueries({ queryKey: ["joints", pieceId] }),
      ]);
    },
    onError: (e: unknown) => setErreur(texteDuRefusDeFichier(e, OU, t)),
  });

  return (
    <FeuilleDuBas
      titre={t(ancien ? "pme.paiement.preuve.remplacerTitre" : "pme.paiement.preuve.joindre")}
      onFermer={onFermer}
      feuilleRef={feuille}
      disposition="flex flex-col gap-4 overflow-y-auto"
      croix={false}
    >
      <BoutonsPourJoindre
        unSeul
        occupe={joindre.isPending}
        onChoisir={(moyen) => {
          setErreur(null);
          joindre.mutate(moyen);
        }}
      />
      {joindre.isPending ? (
        <p role="status" className="text-center text-[13px] text-text-2">
          {t("common.loading")}
        </p>
      ) : null}
      {erreur ? (
        <p role="alert" className="text-[13px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
      <button
        type="button"
        onClick={onFermer}
        className="mb-3 min-h-[44px] shrink-0 text-[14px] font-medium text-text-2"
      >
        {t(ancien ? "common.cancel" : "pme.paiement.preuve.plusTard")}
      </button>
    </FeuilleDuBas>
  );
}
