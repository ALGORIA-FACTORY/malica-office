/**
 * Les demandes de mandat que des sociétés adressent à CETTE comptabilité.
 *
 * ============================================================== POURQUOI
 *
 * Une société invite sa comptabilité par e-mail (7.1) : c'est une ligne
 * d'invitation, pas un engagement. La liste des clients ne lit que les
 * engagements, et seul le portail (/office) montrait l'invitation — une
 * comptabilité qui venait de se créer arrivait sur un écran vide, sans voir la
 * demande qui l'attendait (recette du 13 novembre 2026, A2).
 *
 * La carte vit donc dans les Clients et au tableau de bord. Accepter active le
 * mandat AVEC cette comptabilité (`accepterInvitationDeLaSociete`) ; refuser
 * expire l'invitation. La base refait le contrôle : seul l'expert de la
 * comptabilité accepte, et l'écran le dit plutôt que de proposer un bouton qui
 * échouerait.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n } from "@/i18n";
import { initialesDe } from "@/lib/initiales";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

export function DemandesDeMandat({ cabinetId }: { cabinetId: string }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const acces = useMonAcces(cabinetId);
  const expert = acces.data?.role === "expert";

  // La même clé que le portail : accepter ici met aussi le portail à jour.
  const invitations = useQuery({
    queryKey: ["invitations-pour-moi"],
    queryFn: () => office().collab.invitationsPourMoi(),
  });
  const demandes = (invitations.data ?? []).filter((i) => i.kind === "pme" && i.role === "expert");

  const repondre = useMutation({
    mutationFn: async (input: { id: string; pme: string; accepte: boolean }) => {
      if (input.accepte) {
        await office().identity.accepterInvitationDeLaSociete({
          jeton: null,
          invitationId: input.id,
          cabinetTenantId: cabinetId,
        });
        return;
      }
      await office().collab.repondreAInvitation(input.id, false);
    },
    onSuccess: async (_r, input) => {
      setErreur(null);
      setMessage(
        input.accepte ? t("cab.demandes.accepte", { pme: input.pme }) : t("cab.demandes.refusee"),
      );
      // Un mandat vient de naître, ou une demande de tomber : tout se relit.
      await qc.invalidateQueries();
    },
    onError: (e: unknown) =>
      setErreur(texteDeLErreur(e, "components/malica/DemandesDeMandat", t("cab.demandes.erreur"))),
  });

  if (demandes.length === 0 && !message && !erreur) return null;

  return (
    <section aria-labelledby="demandes-de-mandat" className="cb-demandes">
      <h2 id="demandes-de-mandat" className="sr-only">
        {t("cab.demandes.titre")}
      </h2>
      <div className="cb-demandes-compte" data-ton="az">
        <b className="num">{demandes.length}</b>
        <span>{t("cab.demandes.compte", { count: demandes.length })}</span>
      </div>
      {demandes.map((d) => (
        <div key={d.id} className="cb-demande">
          <span className="cb-ini" aria-hidden>
            {initialesDe(d.cabinet)}
          </span>
          <span className="cb-demande-nom">
            <b>{d.cabinet}</b>
            <span>{t("cab.demandes.invitation")}</span>
          </span>
          <button
            type="button"
            className="cb-bouton"
            data-petit
            data-refus
            disabled={repondre.isPending}
            onClick={() => repondre.mutate({ id: d.id, pme: d.cabinet, accepte: false })}
          >
            {t("cab.demandes.refuser")}
          </button>
          <button
            type="button"
            className="cb-bouton"
            data-petit
            data-plein
            disabled={repondre.isPending || !expert}
            onClick={() => repondre.mutate({ id: d.id, pme: d.cabinet, accepte: true })}
          >
            {t("cab.demandes.accepter")}
          </button>
        </div>
      ))}
      {demandes.length > 0 && acces.isSuccess && !expert ? (
        <p className="cb-note cb-demandes-pied">{t("cab.demandes.reserve")}</p>
      ) : null}
      {message ? (
        <p role="status" className="cb-note cb-demandes-pied" data-ton="ok">
          {message}
        </p>
      ) : null}
      {erreur ? (
        <p role="alert" className="cb-note cb-demandes-pied" data-ton="ko">
          {erreur}
        </p>
      ) : null}
    </section>
  );
}
