/**
 * « Accorder » le rappel ou la suppression qu'une société demande sur sa pièce.
 *
 * Une pièce sans écriture se rend d'un clic. Quand elle a une écriture au journal, la base la
 * contre-passe avec l'accord (`piece_repondre`) : la fenêtre le dit d'abord. Un règlement, lui, ne
 * se contre-passe pas ainsi : inscrit pendant qu'une suppression attend, il fait refuser l'accord,
 * et la fenêtre de la suppression le dit. Sous un rappel en attente, aucun règlement ne s'inscrit.
 */
import type { DemandeSurPiece, QueueItem } from "@malica/socle/ports/repositories";
import { useState } from "react";

import { ConfirmerUnGeste } from "@/components/malica/confirmer-un-geste";
import { useI18n } from "@/i18n";

export function AccorderUneDemande({
  objet,
  piece,
  enCours,
  className,
  onAccorder,
}: {
  objet: DemandeSurPiece;
  /** La pièce telle que la file la rend : `ecritureId` est son écriture vivante au journal. */
  piece: Pick<QueueItem, "ecritureId" | "clientName"> | null;
  enCours: boolean;
  className: string;
  onAccorder: () => void;
}) {
  const { t } = useI18n();
  const [aConfirmer, setAConfirmer] = useState(false);
  const rappel = objet === "rappel";
  return (
    <>
      <button
        type="button"
        className={className}
        data-plein=""
        disabled={enCours}
        onClick={() => (piece?.ecritureId ? setAConfirmer(true) : onAccorder())}
      >
        {t("cab.demande.accorder")}
      </button>
      {aConfirmer ? (
        <ConfirmerUnGeste
          titre={t(
            rappel ? "cab.demande.effet.rappel.titre" : "cab.demande.effet.suppression.titre",
          )}
          effet={t(rappel ? "cab.demande.effet.rappel" : "cab.demande.effet.suppression", {
            client: piece?.clientName ?? "",
          })}
          confirmer={t("cab.demande.accorder")}
          retire={!rappel}
          onConfirmer={onAccorder}
          onFermer={() => setAConfirmer(false)}
        />
      ) : null}
    </>
  );
}
