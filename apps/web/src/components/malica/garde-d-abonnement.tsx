/**
 * L'abonnement, autour des écrans de la PME (décisions du 25 novembre 2026).
 *
 * L'essai gratuit :
 *   - en cours : une ligne en haut dit les jours qui restent, et « Passer à l'abonnement »
 *     — le titulaire paie quand il veut : c'est ainsi qu'on interrompt l'essai ;
 *   - terminé sans paiement : le dossier est fermé.
 *
 * Ce qui est dû (D7, D12) — aucune facture avant le paiement :
 *   - à payer : une ligne en haut dit le montant et le dernier jour, et « Payer » ;
 *   - non payé dans le délai : le dossier est fermé.
 *
 * Un dossier fermé l'est entièrement : ses données restent, seule la page de paiement reste
 * ouverte, et le paiement le rouvre.
 *
 * Résiliée (re-test B-17 du 4 décembre 2026) : la licence est l'unique vérité, avant l'essai et ce
 * qui est dû. Ni « il vous reste N jours » ni « Passer à l'abonnement » : la fin se date, ce qui reste
 * consultable se dit (les Réglages, dont les factures), et comment repartir. Hors des Réglages, le
 * dossier est fermé : la base n'y accepte aucune écriture (`app.licence_active`). Aucun montant n'est calculé ici : la base chiffre ce que
 * le paiement émettra et le rend (R3).
 *
 * Commerce seulement : chargé en différé sous `COMMERCE`, jamais dans la coque.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { usePme } from "@/components/malica/pme-context";
import { useRelireLAbonnement } from "@/hooks/use-relire-l-abonnement";
import { licenceResiliee } from "@/lib/etat-de-la-licence";
import { demandeEnCours } from "@/lib/paiement";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnLettres, montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "pme.abonnement";

/**
 * Le mot de ce qui est dû : un PREMIER paiement ne se dit pas « à renouveler »
 * (recette du 27 novembre 2026, ONB-01) ; c'est la base qui dit si c'en est un.
 */
function cleDeLEcheance(premiere: boolean, avecSolde: boolean) {
  if (premiere) {
    return avecSolde ? "pme.abonnement.aPayer.premiere.credit" : "pme.abonnement.aPayer.premiere";
  }
  return avecSolde ? "pme.abonnement.aPayer.credit" : "pme.abonnement.aPayer";
}

/** La page de paiement reste ouverte quand le dossier est fermé : c'est elle qui le rouvre. */
const TOUJOURS_OUVERT = "/pme/payer/";
/** Une licence résiliée garde ses Réglages consultables : compte, sociétés, factures. */
const CONSULTABLE_RESILIEE = "/pme/reglages";

const BOUTON =
  "mt-3 min-h-[44px] border border-foreground bg-foreground px-4 text-xs uppercase tracking-wide text-background disabled:opacity-60";

export default function GardeDAbonnement({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const navigate = useNavigate();
  const chemin = useRouterState({ select: (s) => s.location.pathname });
  const essai = useQuery({
    queryKey: ["mon-essai", pme.tenantId],
    queryFn: () => office().facturation.monEssai(pme.tenantId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const du = useQuery({
    queryKey: ["mon-echeance", pme.tenantId],
    queryFn: () => office().facturation.monEcheance(pme.tenantId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const resiliee = licenceResiliee(pme.forfait.ligne?.statut);
  const resiliation = useQuery({
    queryKey: ["ma-resiliation", pme.tenantId],
    queryFn: () => office().facturation.maResiliation(pme.tenantId),
    enabled: resiliee,
    retry: false,
  });
  const offre = pme.forfait.ligne?.offre ?? null;
  const allerPayer = (paiementId: string) =>
    void navigate({ to: "/pme/payer/$paiementId", params: { paiementId } });
  const relire = useRelireLAbonnement();
  const passer = useMutation({
    // Une demande déjà en cours (une offre choisie dans Réglages) s'ouvre telle quelle : en
    // demander une autre la remplacerait sans prévenir (B-18). La liste est relue d'abord.
    mutationFn: async () => {
      const enCours = demandeEnCours(await office().facturation.mesPaiements());
      if (enCours) return { paiement: enCours };
      return office().facturation.changerForfait(offre!, pme.tenantId);
    },
    // Le paiement neuf rend caduques les lectures de l'abonnement, dont la liste que la
    // page de paiement lit (B-01) : elles sont marquées périmées avant d'y aller, et la
    // relecture n'attend pas pour ouvrir la page.
    onSuccess: (r) => {
      void relire();
      if (r.paiement) allerPayer(r.paiement.paiement_id);
    },
  });

  if (chemin.startsWith(TOUJOURS_OUVERT)) return <>{children}</>;

  if (resiliee) {
    if (resiliation.isPending) return null;
    const fin = resiliation.data?.effet_le ?? null;
    const dansLesReglages = chemin.startsWith(CONSULTABLE_RESILIEE);
    const avis = (
      <section
        aria-labelledby="abonnement-resilie"
        data-abonnement-resilie
        className={`border border-[var(--etat-warn)] bg-card ${dansLesReglages ? "mb-4 px-4 py-3" : "p-6"}`}
      >
        <h1 id="abonnement-resilie" className="text-lg font-semibold">
          {t("pme.abonnement.resiliee.titre")}
        </h1>
        <p className="mt-2 text-sm text-text-2">
          {fin
            ? t("pme.abonnement.resiliee.corps", { date: dateEnLettres(fin, locale) })
            : t("pme.abonnement.resiliee.corps.sansDate")}
        </p>
        <p className="mt-2 text-sm text-text-2">{t("pme.abonnement.resiliee.repartir")}</p>
        {dansLesReglages ? null : (
          <button
            type="button"
            className={BOUTON}
            onClick={() => void navigate({ to: "/pme/reglages", search: { page: "abonnement" } })}
          >
            {t("pme.abonnement.resiliee.voir")}
          </button>
        )}
      </section>
    );
    return dansLesReglages ? (
      <>
        {avis}
        {children}
      </>
    ) : (
      avis
    );
  }

  const e = essai.data && essai.data.etat !== "converti" ? essai.data : null;
  const d = du.data ?? null;
  if (!e && !d) return <>{children}</>;

  const titulaire = (e ?? d)!.titulaire;
  const nonTitulaire = <p className="mt-2 text-sm text-text-2">{t("pme.abonnement.principal")}</p>;
  const erreur = passer.isError ? (
    <p role="alert" className="mt-2 text-sm text-[var(--etat-stop)]">
      {texteDeLErreur(passer.error, OU, t("common.error"))}
    </p>
  ) : null;
  // Ce qui est dû passe avant l'essai : c'est le paiement qui rouvre ou garde le dossier.
  const bouton = !titulaire ? (
    nonTitulaire
  ) : d ? (
    <button type="button" className={BOUTON} onClick={() => allerPayer(d.paiement_id)}>
      {t("pme.abonnement.payer")}
    </button>
  ) : (
    <button
      type="button"
      className={BOUTON}
      disabled={passer.isPending || offre === null}
      onClick={() => passer.mutate()}
    >
      {passer.isPending ? t("common.loading") : t("pme.essai.passer")}
    </button>
  );

  const ferme = d?.etat === "ferme" || e?.etat === "termine";
  if (ferme) {
    const titre = d?.etat === "ferme" ? "pme.abonnement.ferme.titre" : "pme.essai.termine.titre";
    const corps = d?.etat === "ferme" ? "pme.abonnement.ferme.corps" : "pme.essai.termine.corps";
    const date = d?.etat === "ferme" ? d.dernier_jour : e!.dernier_jour;
    return (
      <section
        aria-labelledby="abonnement-ferme"
        className="border border-[var(--etat-stop)] bg-card p-6"
      >
        <h1 id="abonnement-ferme" className="text-lg font-semibold">
          {t(titre)}
        </h1>
        <p className="mt-2 text-sm text-text-2">
          {t(corps, {
            date: dateEnLettres(date, locale),
            montant: d ? montantEtDevise(montant(d.montant_ttc, locale), d.devise) : "",
          })}
        </p>
        {bouton}
        {erreur}
      </section>
    );
  }

  // Le solde déjà reçu se déduit, et se dit (comme le « solde appliqué » d'Anthropic).
  const credit =
    d && Number(d.credit_deduit) > 0
      ? montantEtDevise(montant(d.credit_deduit, locale), d.devise)
      : null;
  const ligne = d
    ? t(cleDeLEcheance(d.premiere, credit !== null), {
        montant: montantEtDevise(montant(d.montant_ttc, locale), d.devise),
        date: dateEnLettres(d.dernier_jour, locale),
        credit: credit ?? "",
      })
    : t(e!.jours_restants <= 1 ? "pme.essai.enCours.dernier" : "pme.essai.enCours", {
        jours: e!.jours_restants,
        date: dateEnLettres(e!.dernier_jour, locale),
      });
  return (
    <>
      <div
        role="status"
        className={`mb-4 border bg-card px-4 py-3 ${d ? "border-[var(--etat-warn)]" : "border-[var(--etat-info)]"}`}
      >
        <p className="text-sm">{ligne}</p>
        {bouton}
        {erreur}
      </div>
      {children}
    </>
  );
}
