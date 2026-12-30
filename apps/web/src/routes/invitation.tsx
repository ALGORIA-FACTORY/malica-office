/**
 * La page d'invitation — ce que le contact ouvre depuis son lien pour rejoindre une société.
 *
 * Route `/invitation`, rendue sur l'appareil. Le jeton arrive dans le fragment de l'adresse,
 * qu'aucun serveur ne voit ; il est rangé en mémoire d'onglet puis effacé de la barre
 * d'adresse, pour ne rester ni dans l'historique ni dans un lien copié. Sans session : créer
 * l'accès ou se connecter, puis revenir ici. Avec session : le dossier rejoint, l'adresse
 * invitée, et un seul bouton.
 *
 * Une session sur une autre adresse que l'invitation est signalée. Un lien introuvable ou
 * périmé le dit dans le titre comme dans le corps. Accepté, le contact entre dans `/pme`.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CadreConnexion } from "@/components/malica/cadre-connexion";
import { BandeauDeLAdresse } from "@/components/malica/adresse-du-compte";
import { CLE_DE_L_ADRESSE } from "@/hooks/use-adresse-du-compte";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useCleDuSecret } from "@/hooks/use-lien-d-app";
import { useI18n } from "@/i18n";
import { ouvrirLaSociete } from "@/lib/active-org";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/invitation")({
  staticData: { titre: "invitation.kicker" },
  ssr: false,
  // Rendue sur l'appareil : le serveur n'en peint que l'attente, et le routeur
  // la retenait 500 ms de plus après l'hydratation (son minimum anti-
  // clignotement), avant même de demander la session. Voir `_authenticated/route.tsx`.
  pendingMinMs: 0,
  head: () => ({
    meta: [
      // Le jeton ne part jamais dans un Referer, même si la page charge une ressource.
      { name: "referrer", content: "no-referrer" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: InvitationDuLien,
});

/**
 * Ce que le lien porte : le jeton de l'invitation, puis, dans un courriel, une signature que lui seul
 * a. Elle prouve l'adresse invitée. Un lien copié à la main ne porte que le jeton.
 */
const LIEN = /^([0-9a-f]{64})(\.[A-Za-z0-9_-]{43})?$/;

/** Le lien, le temps d'une session d'onglet : il survit à la création d'accès. */
const CLE = "malica.invitation.jeton";

/**
 * Le lien arrive dans le FRAGMENT (`/invitation#…`) : aucun serveur ne l'a vu.
 * On le range en mémoire de session et on l'efface de la barre d'adresse, pour
 * qu'il ne reste ni dans l'historique ni dans un lien copié par mégarde.
 */
function recupererLeLien(): string | null {
  const brut = window.location.hash.replace(/^#/, "");
  if (LIEN.test(brut)) {
    try {
      sessionStorage.setItem(CLE, brut);
    } catch {
      // Stockage refusé (navigation privée stricte) : le lien vit dans la page.
    }
    window.history.replaceState(null, "", window.location.pathname);
    return brut;
  }
  try {
    return sessionStorage.getItem(CLE);
  } catch {
    return null;
  }
}

/** Un autre lien d'invitation reçu pendant que la page est ouverte la rouvre à neuf. */
function InvitationDuLien() {
  const cle = useCleDuSecret();
  return <Invitation key={cle} ouverture={cle} />;
}

/**
 * La page que le contact ouvre depuis son lien.
 *
 * Sans session : ce qu'il faut faire, et les deux chemins — créer l'accès ou se
 * connecter —, qui reviennent ici. Avec session : ce qu'on rejoint, pour qui,
 * et un seul bouton. Accepté, le contact arrive dans son espace — vide, avec
 * un seul geste proposé : photographier sa première facture.
 */
function Invitation({ ouverture }: { ouverture: number }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  // L'acceptation change les organisations de la personne : ce qu'elle a lu avant (la liste des clients
  // vide d'avant le mandat) est à relire, sauf la lecture de cette invitation, qui n'est plus valable
  // une fois acceptée et ne doit pas se redire en passant (ONB-11).
  const aRelire = () =>
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "invitation-lue" });
  // undefined : pas encore lu. La lecture efface le fragment de l'adresse — un
  // effet de bord qui n'a pas sa place dans le rendu : le routeur réagit à
  // l'historique, et se mettrait à jour en plein rendu de cette page.
  const [lien, setLien] = useState<string | null | undefined>(undefined);
  useEffect(() => setLien(recupererLeLien()), []);
  const jeton = lien ? LIEN.exec(lien)![1]! : lien;

  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  /*
   * L'invitation reçue par courriel prouve l'adresse : personne ne lit un second e-mail. Un refus
   * (lien copié, autre adresse) ne se dit pas ici : la page dit ce qu'il reste à faire.
   */
  const preuve = useQuery({
    queryKey: ["invitation-prouve", ouverture, compte.data?.id],
    queryFn: async () => {
      await office()
        .auth.confirmerAdresse(lien!)
        .catch(() => undefined);
      await qc.invalidateQueries({ queryKey: CLE_DE_L_ADRESSE });
      return true;
    },
    enabled: Boolean(lien && lien !== jeton && compte.data),
    staleTime: Infinity,
    retry: false,
  });
  const lue = useQuery({
    queryKey: ["invitation-lue", ouverture],
    queryFn: () => office().identity.lireInvitationParLien(jeton!),
    enabled: Boolean(jeton && compte.data) && (lien === jeton || preuve.isSuccess),
    retry: false,
  });

  const accepter = useMutation({
    mutationFn: () => office().identity.accepterInvitationParLien(jeton!),
    onSuccess: ({ tenantId }) => {
      try {
        sessionStorage.removeItem(CLE);
      } catch {
        /* rien à ranger */
      }
      aRelire();
      ouvrirLaSociete(tenantId);
      void navigate({ to: "/pme", replace: true });
    },
  });

  /*
   * La société invite sa comptabilité (7.1) : l'expert ne rejoint pas la
   * société, il choisit SA comptabilité, et le mandat devient actif. Sans
   * comptabilité, il la crée d'abord ; le jeton l'attend dans la session.
   */
  const pourLaComptabilite = Boolean(lue.data?.pourLaComptabilite);
  const mesOrgs = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => office().identity.listMyOrganizations(),
    enabled: pourLaComptabilite,
  });
  const mesComptabilites = (mesOrgs.data ?? []).filter(
    (o) => o.kind === "cabinet" && o.role === "expert",
  );
  const [comptabilite, setComptabilite] = useState<string | null>(null);
  const choisie = comptabilite ?? mesComptabilites[0]?.id ?? null;
  const accepterLeMandat = useMutation({
    mutationFn: () =>
      office().identity.accepterInvitationDeLaSociete({
        jeton: jeton!,
        invitationId: null,
        cabinetTenantId: choisie!,
      }),
    onSuccess: ({ cabinetTenantId }) => {
      try {
        sessionStorage.removeItem(CLE);
      } catch {
        /* rien à ranger */
      }
      aRelire();
      void navigate({
        to: "/cabinet/clients",
        search: { societe: cabinetTenantId },
        replace: true,
      });
    },
  });

  const deconnecter = useMutation({
    mutationFn: () => office().auth.deconnexion(),
    onSuccess: () => void compte.refetch(),
  });

  // Un jeton absent n'a rien à montrer ici.
  useEffect(() => {
    if (jeton === null && !compte.isLoading && compte.data)
      void navigate({ to: "/office", replace: true });
  }, [jeton, compte.isLoading, compte.data, navigate]);

  const inv = lue.data;
  const adresseDifferente =
    inv && compte.data && inv.email.toLowerCase() !== compte.data.email?.toLowerCase();

  // Un lien qui n'ouvre rien ne s'annonce pas « Votre espace est prêt »
  // (ANO-037) : le titre dit ce que le corps dit. Une lecture en panne n'est
  // pas un lien mort : elle se dit et se relance.
  const introuvable = jeton === null || Boolean(compte.data && lue.isSuccess && !inv);
  const enPanne = [compte, lue].some((q) => q.isError && !q.data);
  const lienMort = introuvable || Boolean(inv && !inv.valable);

  let corps: React.ReactNode;
  if (jeton === undefined) {
    corps = <p className="cx-sub">{t("common.loading")}</p>;
  } else if (introuvable) {
    corps = <p className="cx-sub">{t("invitation.introuvable")}</p>;
  } else if (enPanne) {
    corps = <LectureEnEchec lectures={[compte, lue]} ou="invitation" surface="societe" />;
  } else if (compte.isLoading || (compte.data && lue.isPending)) {
    corps = <p className="cx-sub">{t("common.loading")}</p>;
  } else if (!compte.data) {
    corps = (
      <>
        <p className="cx-sub">{t("invitation.anonyme")}</p>
        <div className="cx-stack">
          <Link to="/auth" search={{ suite: "/invitation", mode: "signup" }} className="cx-submit">
            {t("invitation.creer")}
          </Link>
          <Link to="/auth" search={{ suite: "/invitation" }} className="cx-secondary">
            {t("invitation.connecter")}
          </Link>
        </div>
      </>
    );
  } else if (inv && !inv.valable) {
    corps = <p className="cx-sub">{t("invitation.plusValable")}</p>;
  } else if (inv) {
    corps = (
      <>
        <p className="cx-sub">
          {inv.pourLaComptabilite
            ? t("invitation.comptabilite", { pme: inv.pme })
            : inv.pourUneEquipe
              ? t("invitation.equipe", { par: inv.cabinet ?? inv.pme, pme: inv.pme })
              : t("invitation.dossier", { cabinet: inv.cabinet ?? "—", pme: inv.pme })}
        </p>
        <p className="cx-sub">{t("invitation.adresse", { email: inv.email })}</p>
        {adresseDifferente ? (
          <>
            <p role="alert" className="cx-alert">
              {t("invitation.mauvaiseAdresse", { email: inv.email })}
            </p>
            <button type="button" onClick={() => deconnecter.mutate()} className="cx-secondary">
              {t("invitation.connecter")}
            </button>
          </>
        ) : pourLaComptabilite ? (
          <>
            {mesComptabilites.length > 0 ? (
              <label className="cx-sub">
                {t("invitation.comptabilite.choisir")}{" "}
                <select value={choisie ?? ""} onChange={(e) => setComptabilite(e.target.value)}>
                  {mesComptabilites.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : mesOrgs.isSuccess ? (
              <>
                <p className="cx-sub">{t("invitation.comptabilite.aucune")}</p>
                <Link
                  to="/onboarding"
                  search={{ nature: "cabinet", suite: "/invitation" }}
                  className="cx-submit"
                >
                  {t("invitation.comptabilite.creer")}
                </Link>
              </>
            ) : mesOrgs.isPending ? (
              <p className="cx-sub">{t("common.loading")}</p>
            ) : null}
            <LectureEnEchec lectures={[mesOrgs]} ou="invitation : mandat" surface="societe" />
            {accepterLeMandat.isError ? (
              <p role="alert" className="cx-msg cx-err">
                {texteDeLErreur(accepterLeMandat.error, "invitation : mandat", t("common.error"))}
              </p>
            ) : null}
            {choisie ? (
              <button
                type="button"
                onClick={() => accepterLeMandat.mutate()}
                disabled={accepterLeMandat.isPending}
                aria-busy={accepterLeMandat.isPending}
                className="cx-submit"
              >
                <span className="cx-fill" aria-hidden="true" />
                <span className="cx-label">{t("invitation.comptabilite.accepter")}</span>
              </button>
            ) : null}
          </>
        ) : (
          <>
            {accepter.isError ? (
              <p role="alert" className="cx-msg cx-err">
                {texteDeLErreur(accepter.error, "invitation : accepter", t("common.error"))}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => accepter.mutate()}
              disabled={accepter.isPending}
              aria-busy={accepter.isPending}
              className="cx-submit"
            >
              <span className="cx-fill" aria-hidden="true" />
              <span className="cx-label">{t("invitation.rejoindre")}</span>
            </button>
          </>
        )}
      </>
    );
  }

  return (
    <CadreConnexion>
      <div className="cx-form">
        <div className="cx-head">
          <p className="cx-kicker">{t("invitation.kicker")}</p>
          {/* « Prêt » ne se dit que d'une invitation qu'on a pu lire. */}
          <h1 className="cx-title">
            {t(
              lienMort
                ? "invitation.titreLienMort"
                : enPanne
                  ? "invitation.titrePanne"
                  : "invitation.titre",
            )}
          </h1>
        </div>
        {corps}
        {/* L'invitation attend l'adresse prouvée (audit du 23 novembre 2026). */}
        {compte.data && !lienMort && !adresseDifferente ? <BandeauDeLAdresse toujours /> : null}
      </div>
    </CadreConnexion>
  );
}
