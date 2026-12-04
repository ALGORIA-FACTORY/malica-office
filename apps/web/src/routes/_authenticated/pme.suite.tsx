/**
 * La suite de l'arrivée : le forfait, puis la comptabilité (recette du 14 novembre 2026, C1).
 *
 * « C'est exact — commencer » annonçait « choisir votre forfait, puis inviter votre
 * comptabilité — ou pas », puis ouvrait directement « Ajouter des pièces ». Cet écran tient
 * la promesse, en deux temps : le forfait se choisit dans les Réglages (sa page existe déjà),
 * puis la comptabilité s'invite au même endroit, ou se passe d'un geste.
 *
 * Il ne crée ni ne change rien lui-même : il mène aux écrans qui écrivent. Le retour ramène à
 * l'accueil ; l'arrivée est déjà marquée vue par « C'est exact ».
 *
 * La comptabilité ne se redemande pas (le dirigeant, 23 novembre 2026) : invitée à la
 * création, ou déjà sous mandat, l'étape 2 est passée et l'on va droit aux pièces.
 */
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";

import { HorsDeLArchive } from "@/components/malica/bandeau-societe-archivee";
import { EtapesDuDepart } from "@/components/malica/etapes-du-depart";
import { usePme } from "@/components/malica/pme-context";
import { useInvitationDeMaComptabilite } from "@/hooks/use-invitation-de-ma-comptabilite";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useI18n } from "@/i18n";
import { lireLOffreDuSite, oublierLOffreDuSite } from "@/lib/offre-du-site";
import { lazy, Suspense, useState } from "react";

type Etape = "forfait" | "comptabilite";

/**
 * Le choix d'offre, commerce seulement : la coque Android ne vend rien. `__COMMERCE__` est écrit
 * directement (et non la constante importée) pour que l'import différé disparaisse du paquet
 * de la coque avant le découpage en morceaux — vérifié en CI par `outils/coque-sans-commerce.mjs`.
 */
const ChangerDOffre = __COMMERCE__
  ? lazy(() =>
      import("@/components/malica/abonnement-pilote").then((m) => ({ default: m.ChangerDOffre })),
    )
  : null;

export const Route = createFileRoute("/_authenticated/pme/suite")({
  // L'étape vit dans l'adresse : la flèche des Réglages y ramène à la même étape.
  validateSearch: (s: Record<string, unknown>): { etape: Etape } => ({
    etape: s["etape"] === "comptabilite" ? "comptabilite" : "forfait",
  }),
  // Une société archivée ne se voit pas offrir l'arrivée (re-test F-21).
  component: () => (
    <HorsDeLArchive>
      <Suite />
    </HorsDeLArchive>
  ),
});

function Suite() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { etape } = useSearch({ from: "/_authenticated/pme/suite" });
  const { tenantId } = usePme();
  const cabinet = useMonCabinet(tenantId);
  const invitation = useInvitationDeMaComptabilite(tenantId);
  const dejaInvitee = Boolean(cabinet.data) || invitation.data?.statut === "en_attente";
  // L'offre cliquée sur le site, lue une fois : sa carte s'ouvre armée, prête à payer.
  const [offreDuSite] = useState(() => lireLOffreDuSite());

  return (
    <div
      data-ecran="suite"
      data-famille="papiers"
      className="-mx-4 -my-5 flex min-h-0 flex-1 flex-col"
    >
      <div className="top">
        <button
          type="button"
          className="bk"
          aria-label={t("pme.regler.retour")}
          onClick={() => void navigate({ to: "/pme" })}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{t("pme.suite.barre")}</span>
        <EtapesDuDepart courante={etape} />
      </div>

      <div className="pad bp-suite">
        <div className="dit">{t("pme.suite.titre")}</div>

        {etape === "forfait" ? (
          <>
            <div className="sec">
              <h2>{t("pme.suite.etape1")}</h2>
              <span>{t("pme.suite.etape1.sous")}</span>
            </div>
            {/*
             * Les offres se choisissent ICI, sans détour par les Réglages : c'est le même
             * composant que Réglages › Abonnement (aucun doublon d'écran), qui mène droit au
             * paiement. « Continuer » garde l'offre en cours (l'essai, s'il y en a un).
             * La coque Android, qui ne vend rien, garde « Continuer » seul.
             */}
            {ChangerDOffre ? (
              <Suspense fallback={null}>
                <ChangerDOffre offreSuggeree={offreDuSite} onChoisie={oublierLOffreDuSite} />
              </Suspense>
            ) : null}
            <div className="go">
              <button
                type="button"
                className="pr"
                onClick={() => {
                  oublierLOffreDuSite();
                  void navigate(
                    dejaInvitee
                      ? { to: "/pme/capturer" }
                      : { to: "/pme/suite", search: { etape: "comptabilite" } },
                  );
                }}
              >
                {t("pme.suite.continuer")}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="sec">
              <h2>{t("pme.suite.etape2")}</h2>
              <span>{t("pme.suite.etape2.sous")}</span>
            </div>
            <Link
              to="/pme/reglages"
              search={{ page: "societes", depuis: "comptabilite" }}
              className="rw"
            >
              <span className="bd">
                <b>{t("pme.suite.compta.inviter")}</b>
                <span>{t("pme.suite.compta.inviter.aide")}</span>
              </span>
            </Link>
            <button
              type="button"
              className="rw"
              onClick={() => void navigate({ to: "/pme/capturer" })}
            >
              <span className="bd">
                <b>{t("pme.suite.compta.sans")}</b>
                <span>{t("pme.suite.compta.sans.aide")}</span>
              </span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
