/**
 * À quoi sert le véhicule d'un achat (Code de la TVA, art. 10-1).
 *
 * La TVA d'une voiture de tourisme ne se déduit pas, celle d'un utilitaire se déduit. Le mot lu sur
 * la facture ne le dit pas : la proposition garde la TVA au coût, et la comptabilité répond d'un
 * bouton (`ref.usages_du_vehicule`).
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";

import { QuestionDeLaPiece } from "@/components/malica/question-de-la-piece";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

export function VehiculeADire({
  pieceId,
  proposition,
  onDit,
}: {
  pieceId: string;
  proposition: PropositionDePiece | undefined;
  /** L'usage est dit : l'écran relit la proposition. */
  onDit: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  if (
    proposition?.ok !== true ||
    !(proposition.reserves ?? []).some((r) => r.code === "vehicule_a_dire")
  )
    return null;
  return (
    <QuestionDeLaPiece
      id="vehicule-a-dire"
      titre={t("cab.vehicule.titre")}
      aide={t("cab.ecriture.reserve.vehicule_a_dire.aide")}
      lireLesChoix={(locale) => office().office.usagesDuVehicule(locale)}
      repondre={(code) => office().office.direLUsageDuVehicule(pieceId, code)}
      onRepondu={onDit}
      ou="components/malica/vehicule-a-dire"
    />
  );
}
