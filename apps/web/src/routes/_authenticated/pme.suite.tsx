/**
 * La suite de l'arrivée : l'offre, la comptabilité, puis le téléphone (maquettes C, F et H,
 * 6 décembre 2026).
 *
 * Trois écrans, dans le cadre de l'arrivée :
 *
 *   — **Votre offre** : garder l'essai gratuit, ou choisir une offre et la payer d'un geste
 *     (`OffreDeLArrivee`). La coque Android, qui ne vend rien, garde « Continuer » seul.
 *   — **Votre comptable** : son e-mail, « Envoyer l'invitation », ou « Plus tard ». L'invitation
 *     part par le même envoi que Réglages › Sociétés. Invitée, ou déjà sous mandat, la
 *     comptabilité ne se redemande pas (le dirigeant, 23 novembre 2026) : l'étape est passée.
 *   — **Sur votre téléphone** : le web, Google Play et l'App Store, puis « Ouvrir mon espace ».
 *     L'installation ne se propose qu'une fois le compte prêt ; dans l'application installée
 *     (la coque), l'étape n'a pas lieu d'être.
 */
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";

import { estInstallee, estNatif } from "@/capabilities/coque";
import { useInstallerLApplication } from "@/capabilities/installation-pwa";
import { AdresseAProuver } from "@/components/malica/adresse-du-compte";
import { useAdresseDuCompte } from "@/hooks/use-adresse-du-compte";
import { HorsDeLArchive } from "@/components/malica/bandeau-societe-archivee";
import { CadreArrivee } from "@/components/malica/cadre-arrivee";
import { LANGUE_PROPOSEE, LangueDeLInvitation } from "@/components/malica/langue-de-l-invitation";
import { usePme } from "@/components/malica/pme-context";
import { useInvitationDeMaComptabilite } from "@/hooks/use-invitation-de-ma-comptabilite";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useI18n } from "@/i18n";
import { marquerLArriveeEnCours, oublierLArriveeEnCours } from "@/lib/arrivee-en-cours";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { lireLOffreDuSite, oublierLOffreDuSite } from "@/lib/offre-du-site";
import { office } from "@/verticals/malica-office/composition";

type Etape = "forfait" | "comptabilite" | "telephone";

/**
 * Le choix d'offre, commerce seulement : la coque Android ne vend rien. `__COMMERCE__` est écrit
 * directement (et non la constante importée) pour que l'import différé disparaisse du paquet
 * de la coque avant le découpage en morceaux — vérifié en CI par `outils/coque-sans-commerce.mjs`.
 */
const OffreDeLArrivee = __COMMERCE__
  ? lazy(() =>
      import("@/components/malica/abonnement-pilote").then((m) => ({
        default: m.OffreDeLArrivee,
      })),
    )
  : null;

export const Route = createFileRoute("/_authenticated/pme/suite")({
  staticData: { titre: "pme.suite.telephone" },
  // L'étape vit dans l'adresse : la flèche y ramène à la même étape.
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
  // L'offre cliquée sur le site, lue une fois : elle est choisie d'avance, prête à payer.
  const [offreDuSite] = useState(() => lireLOffreDuSite());
  // Après la comptabilité : le téléphone sur le web, l'accueil dans l'application installée.
  const apresLaComptabilite = estNatif()
    ? ({ to: "/pme" } as const)
    : ({ to: "/pme/suite", search: { etape: "telephone" } } as const);
  // Le paiement d'une offre quitte Malica et revient sur sa page : elle saura mener à l'étape 4.
  useEffect(() => {
    if (etape === "forfait") marquerLArriveeEnCours();
  }, [etape]);
  const apresLOffre = () => {
    oublierLOffreDuSite();
    void navigate(
      dejaInvitee ? apresLaComptabilite : { to: "/pme/suite", search: { etape: "comptabilite" } },
    );
  };

  if (etape === "comptabilite") {
    const titre = t("arrivee.compta.titre");
    return (
      <CadreArrivee
        titre={titre}
        retour={() => void navigate({ to: "/pme/suite", search: { etape: "forfait" } })}
      >
        <VotreComptable tenantId={tenantId} onSuite={() => void navigate(apresLaComptabilite)} />
      </CadreArrivee>
    );
  }

  if (etape === "telephone") {
    return (
      <CadreArrivee
        titre={t("pme.suite.telephone")}
        retour={() =>
          void navigate(
            dejaInvitee
              ? { to: "/pme/suite", search: { etape: "forfait" } }
              : { to: "/pme/suite", search: { etape: "comptabilite" } },
          )
        }
      >
        <SurVotreTelephone
          onContinuer={() => {
            oublierLArriveeEnCours();
            void navigate({ to: "/pme" });
          }}
        />
      </CadreArrivee>
    );
  }

  const titre = t("arrivee.offre.titre");
  return (
    <CadreArrivee titre={titre} retour={() => void navigate({ to: "/pme" })}>
      <h1 className="arv-titre-pc">{titre}</h1>
      {OffreDeLArrivee ? (
        <Suspense fallback={null}>
          <OffreDeLArrivee
            offreSuggeree={offreDuSite}
            onSuite={apresLOffre}
            onChoisie={oublierLOffreDuSite}
          />
        </Suspense>
      ) : (
        <>
          <span className="arv-espace" />
          <button type="button" className="arv-bouton" onClick={apresLOffre}>
            {t("arrivee.continuer")}
          </button>
        </>
      )}
    </CadreArrivee>
  );
}

/** F — l'e-mail de la comptabilité, et l'invitation part ; ou plus tard. */
function VotreComptable({ tenantId, onSuite }: { tenantId: string; onSuite: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  // L'e-mail part au nom de la personne : son adresse se prouve d'abord, sans quitter l'écran.
  const adresse = useAdresseDuCompte({ attendre: true }).data;
  const [email, setEmail] = useState("");
  const [langue, setLangue] = useState(LANGUE_PROPOSEE);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function inviter(event: React.FormEvent) {
    event.preventDefault();
    setEnvoi(true);
    setErreur(null);
    try {
      await office().identity.inviterMaComptabilite(tenantId, email.trim(), langue);
      await qc.invalidateQueries({ queryKey: ["invitation-de-ma-comptabilite"] });
      onSuite();
    } catch (e) {
      setErreur(texteDeLErreur(e, "routes/_authenticated/pme.suite", t("common.error")));
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <form onSubmit={inviter} className="arv-colonne">
      <h1>{t("arrivee.compta.carte")}</h1>
      <p className="arv-sous">{t("arrivee.compta.carte.sous")}</p>
      <label className="arv-champ">
        {t("arrivee.compta.email")}
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
          inputMode="email"
          aria-invalid={erreur ? true : undefined}
        />
      </label>
      <LangueDeLInvitation langue={langue} onChange={setLangue} classes={{ champ: "arv-champ" }} />
      <AdresseAProuver etat={adresse} variante="arrivee" />
      {erreur ? (
        <p role="alert" className="arv-msg" data-ton="erreur">
          {erreur}
        </p>
      ) : null}
      <span className="arv-espace" />
      <button
        type="submit"
        className="arv-bouton"
        disabled={envoi || email.trim() === "" || adresse?.attendue}
      >
        {envoi ? t("auth.pending") : t("arrivee.compta.envoyer")}
      </button>
      <button type="button" className="arv-bouton" data-genre="second" onClick={onSuite}>
        {t("arrivee.plusTard")}
      </button>
    </form>
  );
}

/**
 * H — les trois portes de Malica Office, comme sur le site : le web (l'application
 * installable), Google Play et l'App Store. Les deux magasins se disent « Bientôt » tant que
 * leur fiche publique n'est pas ouverte : aucun lien n'est écrit en dur, aucun lien de test
 * n'est montré.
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
      <h1>{t("pme.suite.telephone")}</h1>
      <p className="arv-sous">{t("pme.suite.telephone.sous")}</p>
      {installer && !installee ? (
        <button type="button" className="arv-magasin" data-app="web" onClick={installer}>
          {web}
        </button>
      ) : (
        <div className="arv-magasin" data-app="web">
          {web}
        </div>
      )}
      <div className="arv-magasin" data-app="android" aria-disabled="true">
        <svg width="22" height="24" viewBox="0 0 24 26" aria-hidden>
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
      <div className="arv-magasin" data-app="ios" aria-disabled="true">
        <svg width="20" height="24" viewBox="0 0 17 20" aria-hidden>
          <path
            fill="currentColor"
            d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9C3.6 4.8 2 5.8 1 7.4c-1.9 3.3-.5 8.2 1.4 10.9.9 1.3 2 2.8 3.4 2.7 1.4-.1 1.9-.9 3.5-.9s2.1.9 3.5.9c1.5 0 2.4-1.3 3.3-2.7 1-1.5 1.5-3 1.5-3.1-.1 0-2.9-1.1-3-4.6zM11.5 3c.7-.9 1.2-2.1 1.1-3.3-1 0-2.3.7-3 1.6-.7.8-1.3 2-1.1 3.2 1.1.1 2.3-.6 3-1.5z"
          />
        </svg>
        <span>
          <small>{t("pme.suite.telephone.ios.petit")}</small>
          <b>{t("pme.suite.telephone.ios")}</b>
        </span>
        <em>{t("pme.suite.telephone.bientot")}</em>
      </div>
      {installee || installer ? null : (
        <p className="arv-aide">{t("pme.suite.telephone.web.aide")}</p>
      )}
      <span className="arv-espace" />
      <button type="button" className="arv-bouton" onClick={onContinuer}>
        {t("pme.suite.telephone.continuer")}
      </button>
    </>
  );
}

function IconeWeb() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  );
}
