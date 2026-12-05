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
 * création, ou déjà sous mandat, l'étape 2 est passée.
 *
 * Puis « Malica Office sur votre téléphone » (maquette H, 4 décembre 2026) : le web, Google Play,
 * l'App Store, et « Continuer sur ce navigateur ». L'installation ne se propose qu'une fois le
 * compte prêt ; dans l'application installée (la coque), l'étape n'a pas lieu d'être.
 */
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";

import { estInstallee, estNatif } from "@/capabilities/coque";
import { useInstallerLApplication } from "@/capabilities/installation-pwa";
import { HorsDeLArchive } from "@/components/malica/bandeau-societe-archivee";
import { EtapesDuDepart } from "@/components/malica/etapes-du-depart";
import { usePme } from "@/components/malica/pme-context";
import { useInvitationDeMaComptabilite } from "@/hooks/use-invitation-de-ma-comptabilite";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useI18n } from "@/i18n";
import { lireLOffreDuSite, oublierLOffreDuSite } from "@/lib/offre-du-site";
import { lazy, Suspense, useState } from "react";

type Etape = "forfait" | "comptabilite" | "telephone";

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
    etape: s["etape"] === "comptabilite" || s["etape"] === "telephone" ? s["etape"] : "forfait",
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
  // Après la comptabilité : le téléphone sur le web, les pièces dans l'application installée.
  const apresLaComptabilite = estNatif()
    ? ({ to: "/pme/capturer" } as const)
    : ({ to: "/pme/suite", search: { etape: "telephone" } } as const);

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
                      ? apresLaComptabilite
                      : { to: "/pme/suite", search: { etape: "comptabilite" } },
                  );
                }}
              >
                {t("pme.suite.continuer")}
              </button>
            </div>
          </>
        ) : etape === "comptabilite" ? (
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
            <button type="button" className="rw" onClick={() => void navigate(apresLaComptabilite)}>
              <span className="bd">
                <b>{t("pme.suite.compta.sans")}</b>
                <span>{t("pme.suite.compta.sans.aide")}</span>
              </span>
            </button>
          </>
        ) : (
          <SurVotreTelephone onContinuer={() => void navigate({ to: "/pme/capturer" })} />
        )}
      </div>
    </div>
  );
}

/**
 * Les trois portes de Malica Office, comme sur le site : le web (l'application installable),
 * Google Play et l'App Store. Les deux magasins se disent « Bientôt » tant que leur fiche
 * publique n'est pas ouverte : aucun lien n'est écrit en dur, aucun lien de test n'est montré.
 */
function SurVotreTelephone({ onContinuer }: { onContinuer: () => void }) {
  const { t } = useI18n();
  const installer = useInstallerLApplication();
  const installee = estInstallee();
  const web = (
    <>
      <IconeWeb />
      <span>
        <small>{t("pme.suite.telephone.web.petit")}</small>
        <b>{t("pme.suite.telephone.web")}</b>
      </span>
      {installee ? <em data-etat="fait">{t("pme.suite.telephone.web.installee")}</em> : null}
    </>
  );
  return (
    <>
      <div className="sec">
        <h2>{t("pme.suite.telephone")}</h2>
        <span>{t("pme.suite.telephone.sous")}</span>
      </div>
      <div className="apps">
        {installer && !installee ? (
          <button type="button" className="app" data-app="web" onClick={installer}>
            {web}
          </button>
        ) : (
          <div className="app" data-app="web">
            {web}
          </div>
        )}
        <div className="app" data-app="android" aria-disabled="true">
          <svg viewBox="0 0 24 26" aria-hidden>
            <path
              d="M1.5 1.2L13.4 13 1.5 24.8c-.4-.3-.6-.8-.6-1.4V2.6c0-.6.2-1.1.6-1.4z"
              fill="#00D7FE"
            />
            <path d="M17.4 9L13.4 13l4 4 4.5-2.6c1.3-.7 1.3-2.2 0-2.9z" fill="#FFCE00" />
            <path d="M13.4 13L1.5 24.8c.4.4 1.1.5 1.9.1L17.4 17z" fill="#FF3A44" />
            <path d="M13.4 13L17.4 9 3.4 1.1c-.8-.4-1.5-.3-1.9.1z" fill="#00F076" />
          </svg>
          <span>
            <small>{t("pme.suite.telephone.android.petit")}</small>
            <b>Google Play</b>
          </span>
          <em>{t("pme.suite.telephone.bientot")}</em>
        </div>
        <div className="app" data-app="ios" aria-disabled="true">
          <svg viewBox="0 0 17 20" aria-hidden>
            <path
              fill="currentColor"
              d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9C3.6 4.8 2 5.8 1 7.4c-1.9 3.3-.5 8.2 1.4 10.9.9 1.3 2 2.8 3.4 2.7 1.4-.1 1.9-.9 3.5-.9s2.1.9 3.5.9c1.5 0 2.4-1.3 3.3-2.7 1-1.5 1.5-3 1.5-3.1-.1 0-2.9-1.1-3-4.6zM11.5 3c.7-.9 1.2-2.1 1.1-3.3-1 0-2.3.7-3 1.6-.7.8-1.3 2-1.1 3.2 1.1.1 2.3-.6 3-1.5z"
            />
          </svg>
          <span>
            <small>{t("pme.suite.telephone.ios.petit")}</small>
            <b>App Store</b>
          </span>
          <em>{t("pme.suite.telephone.bientot")}</em>
        </div>
      </div>
      {installee || installer ? null : <p className="aide">{t("pme.suite.telephone.web.aide")}</p>}
      <div className="go">
        <button type="button" className="pr" onClick={onContinuer}>
          {t("pme.suite.telephone.continuer")}
        </button>
      </div>
    </>
  );
}

function IconeWeb() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="g">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </svg>
  );
}
