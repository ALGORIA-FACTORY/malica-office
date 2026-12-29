/**
 * Le timbre imprimé sur un avoir, à qualifier (décision du dirigeant, 13 décembre 2026).
 *
 * Le droit de timbre est exigible à l'émission de la facture (CDET art. 117 et 119) : un avoir
 * ne l'extourne jamais par défaut. Quand il en imprime un, la proposition porte la réserve
 * « timbre à qualifier », un avertissement qui ne bloque pas « Valider » : le cabinet dit, d'un
 * bouton, ce qu'est ce timbre.
 * Les choix sont ceux de la base (`ref.qualifications_du_timbre_d_avoir`) ; le geste est un fait
 * daté, à son nom. Puis la proposition se relit. Une qualification qui ne concorde pas avec le net
 * imprimé (réserve « timbre discordant ») laisse les boutons : le cabinet choisit celle qui
 * concorde. Les explications sont dans le i.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Aide } from "@/components/malica/aide";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/timbre-a-qualifier";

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
  const { t, locale } = useI18n();
  const [erreur, setErreur] = useState<string | null>(null);
  const reserve =
    proposition?.ok === true
      ? (proposition.reserves ?? []).find(
          (r) => r.code === "timbre_a_qualifier" || r.code === "timbre_discordant",
        )?.code
      : undefined;
  const aQualifier = reserve !== undefined;
  const choix = useQuery({
    queryKey: ["qualifications-du-timbre", locale],
    queryFn: () => office().office.qualificationsDuTimbre(locale),
    enabled: aQualifier,
    staleTime: Infinity,
  });
  const qualifier = useMutation({
    mutationFn: (code: string) => office().office.qualifierLeTimbre(pieceId, code),
    onMutate: () => setErreur(null),
    onSuccess: onQualifie,
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  if (!aQualifier) return null;

  const titre = t("cab.timbre.titre");
  return (
    <div className="space-y-2.5 border border-signal-warn bg-card px-3.5 py-3">
      <p id="timbre-a-qualifier" className="flex items-center text-[14px] font-semibold">
        {titre}
        <Aide titre={titre} paragraphes={[{ texte: t(`cab.ecriture.reserve.${reserve!}.aide`) }]} />
      </p>
      {reserve === "timbre_discordant" ? (
        <p role="status" className="text-[13px] text-signal-warn">
          {t("cab.ecriture.reserve.timbre_discordant")}
        </p>
      ) : null}
      <LectureEnEchec lectures={[choix]} ou={OU} />
      <div
        className="grid gap-2.5 sm:grid-cols-3"
        role="group"
        aria-labelledby="timbre-a-qualifier"
      >
        {(choix.data ?? []).map(({ code, libelle }) => (
          <button
            key={code}
            type="button"
            disabled={qualifier.isPending}
            onClick={() => qualifier.mutate(code)}
            className="min-h-[48px] border border-foreground px-3 text-start text-[13.5px] font-semibold hover:bg-foreground hover:text-background disabled:opacity-50"
          >
            {libelle}
          </button>
        ))}
      </div>
      {erreur ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}
