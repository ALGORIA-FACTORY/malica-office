/**
 * Retirer de l'équipe un collaborateur qui part, dans Réglages · Équipe et accès (recette
 * famille F, F-11). Avant, l'équipe n'était qu'une liste de noms : le compte restait membre
 * pour toujours. Un geste par personne, confirmé une fois ; l'expert ne figure pas dans la
 * liste (il ne se retire pas par ce geste). La base tranche (`cabinet_membre_retirer`).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { roleDuCabinetLisible } from "@/lib/role-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { CabinetMember } from "@malica/socle/ports/repositories";

const OU = "components/malica/retirer-de-l-equipe";
const BOUTON =
  "cab-cible border border-border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground disabled:opacity-50";

export function RetirerDeLEquipe({ membres }: { membres: readonly CabinetMember[] }) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const retirables = membres.filter((m) => m.role !== "expert");

  // Un geste, un appel : un double clic n'en envoie pas un second (re-test F-17).
  const retirer = useGesteUnique({
    mutationFn: (m: CabinetMember) => office().collab.retirerCollaborateur(org.id, m.userId),
    onSuccess: async (_r, m) => {
      setErreur(null);
      setAConfirmer(null);
      setMessage(t("cab.equipe.retire", { nom: m.nom ?? m.email }));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["cab-members", org.id] }),
        qc.invalidateQueries({ queryKey: ["cab-clients", org.id] }),
      ]);
    },
    onError: (e: unknown) => {
      setMessage(null);
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  // Le dernier retiré, la liste se vide : la confirmation reste dite (re-test F-17).
  if (retirables.length === 0 && message === null) return null;
  return (
    <section aria-labelledby="retirer-de-l-equipe" className="space-y-2">
      <h3 id="retirer-de-l-equipe" className="text-[12px] font-semibold text-foreground">
        {t("cab.equipe.retirer.titre")}
      </h3>
      <p className="text-[12px] text-text-2">{t("cab.equipe.retirer.aide")}</p>
      {retirables.length === 0 ? null : (
        <ul className="divide-y divide-border border border-border">
          {retirables.map((m) => (
            <li
              key={m.userId}
              data-membre={m.userId}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <span className="min-w-0 text-[13px]">
                <span className="font-medium">{m.nom ?? m.email}</span>
                <span className="text-text-2"> · {roleDuCabinetLisible(m.role, t)}</span>
              </span>
              {aConfirmer === m.userId ? (
                <span className="flex gap-2">
                  <button
                    type="button"
                    className={`${BOUTON} border-signal-stop text-signal-stop`}
                    disabled={retirer.isPending}
                    onClick={() => {
                      if (!retirer.isPending) retirer.mutate(m);
                    }}
                  >
                    {t("cab.equipe.retirer.confirmer")}
                  </button>
                  <button type="button" className={BOUTON} onClick={() => setAConfirmer(null)}>
                    {t("common.cancel")}
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className={BOUTON}
                  onClick={() => {
                    setMessage(null);
                    setErreur(null);
                    setAConfirmer(m.userId);
                  }}
                >
                  {t("cab.equipe.retirer")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {message ? (
        <p role="status" className="text-[12px] text-signal-ok">
          {message}
        </p>
      ) : null}
      {erreur ? (
        <p role="alert" className="text-[12px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </section>
  );
}
