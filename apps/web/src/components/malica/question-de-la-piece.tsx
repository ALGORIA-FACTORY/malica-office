/**
 * Une question que la proposition pose à la comptabilité, et ses réponses en boutons : les choix
 * viennent de la base, la réponse est un fait daté à son nom, puis la proposition se relit. Un
 * avertissement, jamais un blocage de « Valider ». L'explication est dans le i.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Aide } from "@/components/malica/aide";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";

export function QuestionDeLaPiece({
  id,
  titre,
  aide,
  alerte,
  lireLesChoix,
  repondre,
  onRepondu,
  ou,
}: {
  /** Le nom de la question : l'ancre du titre et la clé de ses choix. */
  id: string;
  titre: string;
  aide: string;
  /** Ce que la réponse déjà donnée contredit, s'il y a lieu. */
  alerte?: string | null;
  lireLesChoix: (locale: string) => Promise<ReadonlyArray<{ code: string; libelle: string }>>;
  repondre: (code: string) => Promise<PropositionDePiece>;
  /** La réponse est posée : l'écran relit la proposition. */
  onRepondu: () => Promise<unknown>;
  /** Le composant qui pose la question, pour le journal des erreurs. */
  ou: string;
}) {
  const { t, locale } = useI18n();
  const [erreur, setErreur] = useState<string | null>(null);
  const choix = useQuery({
    queryKey: [id, locale],
    queryFn: () => lireLesChoix(locale),
    staleTime: Infinity,
  });
  const reponse = useMutation({
    mutationFn: repondre,
    onMutate: () => setErreur(null),
    onSuccess: onRepondu,
    onError: (e: unknown) => setErreur(texteDeLErreur(e, ou, t("common.error"))),
  });
  return (
    <div className="space-y-2.5 border border-signal-warn bg-card px-3.5 py-3">
      <p id={id} className="flex items-center text-[14px] font-semibold">
        {titre}
        <Aide titre={titre} paragraphes={[{ texte: aide }]} />
      </p>
      {alerte ? (
        <p role="status" className="text-[13px] text-signal-warn">
          {alerte}
        </p>
      ) : null}
      <LectureEnEchec lectures={[choix]} ou={ou} />
      <div className="grid gap-2.5 sm:grid-cols-3" role="group" aria-labelledby={id}>
        {(choix.data ?? []).map(({ code, libelle }) => (
          <button
            key={code}
            type="button"
            disabled={reponse.isPending}
            onClick={() => reponse.mutate(code)}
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
