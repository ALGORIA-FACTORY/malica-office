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
import { roleDuCabinet } from "@/lib/role-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { CabinetMember } from "@malica/socle/ports/repositories";

const OU = "components/malica/retirer-de-l-equipe";
const BOUTON =
  "cab-cible border border-border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] hover:border-foreground disabled:opacity-50";

export function RetirerDeLEquipe({
  membres,
  onRetire,
}: {
  membres: readonly CabinetMember[];
  /** La personne est partie : la page ferme la fenêtre et dit la confirmation. */
  onRetire: (message: string) => void;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const retirables = membres.filter((m) => m.role !== "expert");

  // Un geste, un appel : un double clic n'en envoie pas un second (re-test F-17).
  const retirer = useGesteUnique({
    mutationFn: (m: CabinetMember) => office().collab.retirerCollaborateur(org.id, m.userId),
    onSuccess: async (_r, m) => {
      setErreur(null);
      setAConfirmer(null);
      onRetire(t("cab.equipe.retire", { nom: m.nom ?? m.email }));
      // Ses affectations se sont éteintes avec son adhésion : elles se relisent aussi.
      await Promise.all(
        ["cab-members", "cab-clients", "cab-assignments"].map((cle) =>
          qc.invalidateQueries({ queryKey: [cle, org.id] }),
        ),
      );
    },
    onError: (e: unknown) => {
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  if (retirables.length === 0) return null;
  return (
    <section aria-labelledby="retirer-de-l-equipe" className="space-y-2">
      <h3 id="retirer-de-l-equipe" className="text-[12px] font-semibold text-foreground">
        {t("cab.equipe.retirer.titre")}
      </h3>
      <p className="text-[12px] text-text-2">{t("cab.equipe.retirer.aide")}</p>
      <ul className="divide-y divide-border border border-border">
        {retirables.map((m) => (
          <li
            key={m.userId}
            data-membre={m.userId}
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
          >
            <span className="min-w-0 text-[13px]">
              <span className="font-medium">{m.nom ?? m.email}</span>
              <span className="text-text-2"> · {roleDuCabinet(m.role, t)}</span>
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
      {erreur ? (
        <p role="alert" className="text-[12px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </section>
  );
}
