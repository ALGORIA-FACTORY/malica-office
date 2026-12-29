/**
 * Le timbre imprimé sur un avoir, à qualifier (décision du dirigeant, 13 décembre 2026).
 *
 * Le droit de timbre est exigible à l'émission de la facture (CDET art. 117 et 119) : un avoir
 * ne l'extourne jamais par défaut. Quand il en imprime un, la proposition porte la réserve
 * « timbre à qualifier » : le cabinet dit, d'un bouton, ce qu'est ce timbre
 * (`ref.qualifications_du_timbre_d_avoir`). Une qualification qui ne concorde pas avec le net
 * imprimé (réserve « timbre discordant ») laisse les boutons : le cabinet choisit celle qui
 * concorde.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";

import { QuestionDeLaPiece } from "@/components/malica/question-de-la-piece";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

export function TimbreAQualifier({
  pieceId,
  proposition,
  onQualifie,
}: {
  pieceId: string;
  proposition: PropositionDePiece | undefined;
  /** La qualification est posée : l'écran relit la proposition. */
  onQualifie: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const reserve =
    proposition?.ok === true
      ? (proposition.reserves ?? []).find(
          (r) => r.code === "timbre_a_qualifier" || r.code === "timbre_discordant",
        )?.code
      : undefined;
  if (reserve === undefined) return null;
  return (
    <QuestionDeLaPiece
      id="timbre-a-qualifier"
      titre={t("cab.timbre.titre")}
      aide={t(`cab.ecriture.reserve.${reserve}.aide`)}
      alerte={reserve === "timbre_discordant" ? t("cab.ecriture.reserve.timbre_discordant") : null}
      lireLesChoix={(locale) => office().office.qualificationsDuTimbre(locale)}
      repondre={(code) => office().office.qualifierLeTimbre(pieceId, code)}
      onRepondu={onQualifie}
      ou="components/malica/timbre-a-qualifier"
    />
  );
}
