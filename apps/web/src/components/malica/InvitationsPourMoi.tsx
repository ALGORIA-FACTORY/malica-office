/**
 * Les invitations qui attendent la personne connectée — et sa réponse.
 *
 * ============================================================== POURQUOI
 *
 * Un cabinet invite une adresse. Quand cette adresse se connecte, elle
 * trouve ici l'invitation, avec le rôle réservé, et rejoint le cabinet d'un
 * geste — ou décline. Le compte est la preuve, une fois son adresse prouvée par ce qu'elle y reçoit
 * (audit du 23 novembre 2026).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { BandeauDeLAdresse } from "@/components/malica/adresse-du-compte";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { ouvrirLaSociete } from "@/lib/active-org";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

const ROLES: Record<string, MessageKey> = {
  expert: "cab.rail.role.expert",
  dirigeant: "cab.rail.role.dirigeant",
  collaborateur: "cab.rail.role.collaborateur",
  assistant: "cab.rail.role.assistant",
  comptable: "pme.membres.role.comptable",
};

const OU = "components/malica/InvitationsPourMoi";
const BOUTON =
  "border border-border px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.12em] disabled:opacity-40";

export function InvitationsPourMoi({
  ouvrir = ouvrirLaSociete,
}: {
  /** Ouvre la société qu'on vient de rejoindre ; dans l'espace société, par le choix de l'en-tête. */
  ouvrir?: (tenantId: string) => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  /** L'invitation dont le refus attend sa confirmation : rien ne part au premier clic. */
  const [aDecliner, setADecliner] = useState<string | null>(null);

  const invitations = useQuery({
    queryKey: ["invitations-pour-moi"],
    queryFn: () => office().collab.invitationsPourMoi(),
  });

  /*
   * Une société qui invite sa comptabilité (7.1) : accepter, c'est activer le
   * mandat avec la comptabilité de l'expert — la première dont il est l'expert.
   * Il ne rejoint pas la société.
   */
  const mesOrgs = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => office().identity.listMyOrganizations(),
  });
  const maComptabilite =
    (mesOrgs.data ?? []).find((o) => o.kind === "cabinet" && o.role === "expert")?.id ?? null;
  const pourLaComptabilite = (i: { kind?: string; role: string }) =>
    i.kind === "pme" && i.role === "expert";

  const repondre = useMutation({
    mutationFn: async (input: {
      id: string;
      cabinet: string;
      accepte: boolean;
      mandat: boolean;
      kind: string | undefined;
    }) => {
      if (input.mandat && input.accepte && maComptabilite) {
        await office().identity.accepterInvitationDeLaSociete({
          jeton: null,
          invitationId: input.id,
          cabinetTenantId: maComptabilite,
        });
        return null;
      }
      const r = await office().collab.repondreAInvitation(input.id, input.accepte);
      return r.rejoint && input.kind === "pme" ? r.tenantId : null;
    },
    onSuccess: async (societeRejointe, input) => {
      setErreur(null);
      setMessage(
        input.accepte
          ? t("portal.invitations.rejoint", { cabinet: input.cabinet })
          : t("portal.invitations.decline"),
      );
      // Les organisations de la personne viennent de changer : tout se relit.
      await qc.invalidateQueries();
      if (societeRejointe) ouvrir(societeRejointe);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("portal.invitations.erreur"))),
  });

  const liste = invitations.data ?? [];
  // Une adresse encore déclarée ne voit aucune invitation : la ligne de l'adresse prend cette place.
  if (liste.length === 0 && !message && !erreur)
    return (
      <>
        <LectureEnEchec lectures={[invitations]} ou={OU} surface="societe" />
        <BandeauDeLAdresse />
      </>
    );

  const dateLisible = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "2-digit",
      month: "long",
      year: "numeric",
    }).format(new Date(iso));
  const roleLisible = (role: string) => {
    const cle = ROLES[role];
    return cle ? t(cle) : role;
  };

  return (
    <section className="mt-8 border border-s-2 border-border border-s-marigold bg-card p-5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
        {t("portal.invitations.titre")}
      </p>
      <ul className="mt-3 divide-y divide-border">
        {liste.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-[14px]">
                {pourLaComptabilite(i)
                  ? t("invitation.comptabilite", { pme: i.cabinet })
                  : t("portal.invitations.texte", {
                      cabinet: i.cabinet,
                      role: roleLisible(i.role),
                    })}
              </p>
              <p className="num mt-0.5 text-[11px] text-muted-foreground">
                {t("portal.invitations.expire", { date: dateLisible(i.expiresAt) })}
              </p>
              {/* Sans comptabilité, « Rejoindre » est grisé : on dit pourquoi, et
                  on propose d'en créer une — l'écran d'accueil rend ensuite à l'invitation. */}
              {pourLaComptabilite(i) && mesOrgs.isSuccess && !maComptabilite ? (
                <p className="mt-2 max-w-[56ch] text-[12.5px] text-muted-foreground">
                  {t("portal.invitations.creer.pourquoi")}{" "}
                  <Link
                    to="/onboarding"
                    search={{ nature: "cabinet" }}
                    className="font-semibold text-foreground underline underline-offset-4"
                  >
                    {t("portal.invitations.creer")}
                  </Link>
                </p>
              ) : null}
            </div>
            {aDecliner === i.id ? (
              <div
                role="group"
                aria-labelledby={`decliner-${i.id}`}
                className="flex w-full flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 max-w-[56ch]">
                  <p id={`decliner-${i.id}`} className="text-[13px] font-semibold">
                    {t("portal.invitations.decliner.question", { cabinet: i.cabinet })}
                  </p>
                  <p className="mt-1 text-[12.5px] text-muted-foreground">
                    {t("portal.invitations.decliner.effet", { cabinet: i.cabinet })}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    autoFocus
                    onClick={() => setADecliner(null)}
                    className={BOUTON}
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={repondre.isPending}
                    onClick={() =>
                      repondre.mutate(
                        {
                          id: i.id,
                          cabinet: i.cabinet,
                          accepte: false,
                          mandat: false,
                          kind: i.kind,
                        },
                        { onSettled: () => setADecliner(null) },
                      )
                    }
                    className={`${BOUTON} text-signal-stop`}
                  >
                    {t("portal.invitations.decliner")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={repondre.isPending || (pourLaComptabilite(i) && !maComptabilite)}
                  onClick={() =>
                    repondre.mutate({
                      id: i.id,
                      cabinet: i.cabinet,
                      accepte: true,
                      mandat: pourLaComptabilite(i),
                      kind: i.kind,
                    })
                  }
                  className="border border-foreground bg-foreground px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-background disabled:opacity-40"
                >
                  {t("portal.invitations.rejoindre")}
                </button>
                <button
                  type="button"
                  disabled={repondre.isPending}
                  onClick={() => setADecliner(i.id)}
                  className={BOUTON}
                >
                  {t("portal.invitations.decliner")}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {/* Sans ses comptabilités, « Rejoindre » reste grisé : on dit pourquoi, et on les relit. */}
      <LectureEnEchec
        lectures={liste.some(pourLaComptabilite) ? [invitations, mesOrgs] : [invitations]}
        ou={OU}
        surface="societe"
      />
      {message ? <p className="mt-2 text-[12.5px] text-signal-ok">{message}</p> : null}
      {erreur ? (
        <p role="alert" className="mt-2 text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </section>
  );
}
