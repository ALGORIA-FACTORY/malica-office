/**
 * Les invitations d'équipe qui attendent une réponse, sur la page Équipe : l'adresse, le rôle
 * réservé, le jour de l'envoi, et le geste qui les annule. Une adresse mal tapée se rattrape ici.
 *
 * Réservé au responsable, comme l'invitation elle-même : la page ne monte la liste que pour lui,
 * et la base refait le contrôle (`dossier_revoquer_invitation`). Rien n'attend : rien ne se montre.
 */
import type { Invitation } from "@malica/socle/ports/repositories";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { roleDuCabinet } from "@/lib/role-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/invitations-de-l-equipe";

export function InvitationsDeLEquipe({
  jour,
  onAnnulee,
}: {
  jour: (iso: string) => string;
  onAnnulee: (message: string) => void;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);
  const cle = ["cab-invitations", org.id];
  const invitations = useQuery({
    queryKey: cle,
    queryFn: () => office().collab.invitations(org.id),
  });

  const annuler = useGesteUnique({
    mutationFn: (i: Invitation) => office().identity.revoquerInvitation(i.id),
    onSuccess: (_r, i) => onAnnulee(t("cab.equipe.attente.annulee", { email: i.email })),
    // Annulée ou déjà acceptée : la liste se relit dans les deux cas.
    onSettled: async () => {
      setAConfirmer(null);
      await qc.invalidateQueries({ queryKey: cle });
    },
  });

  const attendent = invitations.data ?? [];
  if (attendent.length === 0 && !annuler.error && !invitations.isError) return null;

  return (
    <section className="cb-carte cb-affectations" aria-labelledby="invitations-en-attente">
      <h2 id="invitations-en-attente">{t("cab.equipe.attente.titre")}</h2>
      <LectureEnEchec lectures={[invitations]} ou={OU} />
      {annuler.error ? (
        <p role="alert" className="cb-note" data-ton="ko">
          {texteDeLErreur(annuler.error, OU, t("common.error"))}
        </p>
      ) : null}
      <ul>
        {attendent.map((i) => (
          <li key={i.id}>
            <span className="num-cb text-[var(--cb-t2)]">{jour(i.createdAt)}</span>
            <span className="min-w-0">
              {/* L'adresse entière, même sur un téléphone : une faute de frappe se voit ici. */}
              <span className="block font-medium [overflow-wrap:anywhere]">
                <bdi>{i.email}</bdi>
              </span>
              <span className="block truncate text-[var(--cb-t2)]">{roleDuCabinet(i.role, t)}</span>
            </span>
            <span className="truncate text-[var(--cb-t2)]">
              {t("cab.equipe.attente.jusquau", { jour: jour(i.expiresAt) })}
            </span>
            {aConfirmer === i.id ? (
              <span className="col-span-full flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className="cb-bouton"
                  data-petit
                  disabled={annuler.isPending}
                  onClick={() => annuler.mutate(i)}
                >
                  <span className="text-[var(--cb-ko)]">{t("cab.equipe.attente.confirmer")}</span>
                </button>
                <button
                  type="button"
                  className="cb-bouton"
                  data-petit
                  onClick={() => setAConfirmer(null)}
                >
                  {t("cab.equipe.attente.garder")}
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="cb-bouton"
                data-petit
                aria-label={t("cab.equipe.attente.annuler.nom", { email: i.email })}
                onClick={() => setAConfirmer(i.id)}
              >
                {t("cab.equipe.attente.annuler")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
