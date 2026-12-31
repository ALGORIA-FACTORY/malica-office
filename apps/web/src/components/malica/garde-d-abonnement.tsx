/**
 * L'abonnement, autour des écrans de la PME (décisions du 25 novembre 2026).
 *
 * L'essai gratuit (maquettes G1 à G3 du 4 décembre 2026) :
 *   - en cours : une pilule en haut dit les jours qui restent et « Choisir une offre »
 *     (le choix des offres des Réglages, le seul) ; elle passe en Amber pendant le préavis
 *     que la base dit (`mon_essai.preavis`, le seuil de l'avis « fin proche ») ;
 *   - terminé sans paiement : le dossier est fermé ; l'écran garde l'offre de l'essai en un
 *     geste (« Passer à l'abonnement ») et propose les autres, aucune armée d'avance
 *     (décision du 11 décembre 2026).
 *
 * Ce qui est dû (D7, D12) — aucune facture avant le paiement :
 *   - à payer : une ligne en haut dit le dernier jour, et « Payer » (le montant est sur la page de paiement) ;
 *   - non payé dans le délai : le dossier est fermé.
 *
 * Un dossier fermé l'est entièrement : ses données restent, seule la page de paiement reste
 * ouverte, et le paiement le rouvre.
 *
 * En pause (26 décembre 2026) : au terme d'un package offert, ce qui dépasse l'offre du client, une
 * société ou une place, se ferme sans rien effacer ni facturer, et reprend quand l'offre le comprend.
 * Une société ou une place ajoutée au-delà de ce qui est payé attend de même : elle s'ouvre au paiement,
 * et le reste du dossier ne bouge pas.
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

import { ChangerDOffre } from "@/components/malica/abonnement-pilote";
import { usePme } from "@/components/malica/pme-context";
import { useRelireLAbonnement } from "@/hooks/use-relire-l-abonnement";
import { licenceResiliee } from "@/lib/etat-de-la-licence";
import { demandeEnCours } from "@/lib/paiement";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { oublierLOffreDuSite } from "@/lib/offre-du-site";
import { dateEnLettres, montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "pme.abonnement";

/** La page de paiement reste ouverte quand le dossier est fermé : c'est elle qui le rouvre. */
const TOUJOURS_OUVERT = "/pme/payer/";
/** Une licence résiliée garde ses Réglages consultables : compte, sociétés, factures. */
const CONSULTABLE_RESILIEE = "/pme/reglages";

/** Le bouton principal du dessin (`.btn`, styles-pme.css), posé sous le texte de l'avis. */
const BOUTON = "btn mt-4";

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
  const pause = useQuery({
    queryKey: ["ma-pause", pme.tenantId],
    queryFn: () => office().facturation.maPause(pme.tenantId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const offre = pme.forfait.ligne?.offre ?? null;
  const allerPayer = (paiementId: string) =>
    void navigate({ to: "/pme/payer/$paiementId", params: { paiementId } });
  const relire = useRelireLAbonnement();
  const passer = useMutation({
    // Une demande déjà en cours (une offre choisie dans Réglages) s'ouvre telle quelle : en
    // demander une autre la remplacerait sans prévenir (B-18). La liste est relue d'abord.
    // Pendant l'essai, sans demande en cours, le bouton mène au choix des offres des Réglages
    // (le seul) ; à la fin de l'essai, il paie l'offre de l'essai.
    mutationFn: async (versLeChoix: boolean) => {
      const enCours = demandeEnCours(await office().facturation.mesPaiements());
      if (enCours) return { paiement: enCours };
      if (versLeChoix) return { paiement: null };
      return office().facturation.changerForfait(offre!, pme.tenantId);
    },
    // Le paiement neuf rend caduques les lectures de l'abonnement, dont la liste que la
    // page de paiement lit (B-01) : elles sont marquées périmées avant d'y aller, et la
    // relecture n'attend pas pour ouvrir la page.
    onSuccess: (r) => {
      if (!r.paiement) {
        void navigate({ to: "/pme/reglages", search: { page: "abonnement" } });
        return;
      }
      void relire();
      allerPayer(r.paiement.paiement_id);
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
        className={dansLesReglages ? "avis-abonnement mb-4" : "avis-abonnement"}
        data-ton="am"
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
  if (pause.data && d?.etat !== "ferme" && e?.etat !== "termine") {
    if (chemin.startsWith(CONSULTABLE_RESILIEE)) return <>{children}</>;
    return (
      <section
        aria-labelledby="abonnement-en-pause"
        data-en-pause={pause.data}
        className="avis-abonnement"
        data-ton="am"
      >
        <h1 id="abonnement-en-pause" className="text-lg font-semibold">
          {t(`pme.abonnement.pause.${pause.data}`)}
        </h1>
        <p className="mt-2 text-sm text-text-2">{t(`pme.abonnement.pause.${pause.data}.corps`)}</p>
        {pause.data === "societe" || pause.data === "societe_a_payer" ? (
          <button
            type="button"
            className={BOUTON}
            onClick={() => void navigate({ to: "/pme/reglages", search: { page: "abonnement" } })}
          >
            {t(`pme.abonnement.pause.${pause.data === "societe" ? "offres" : "payer"}`)}
          </button>
        ) : null}
      </section>
    );
  }
  if (!e && !d) return <>{children}</>;

  const titulaire = (e ?? d)!.titulaire;
  const nonTitulaire = (
    <p className="mb-4 mt-2 text-sm text-text-2">{t("pme.abonnement.principal")}</p>
  );
  const erreur = passer.isError ? (
    <p role="alert" className="mb-4 mt-2 text-sm text-[var(--etat-stop)]">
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
      onClick={() => passer.mutate(false)}
    >
      {passer.isPending ? t("common.loading") : t("pme.essai.passer")}
    </button>
  );

  const ferme = d?.etat === "ferme" || e?.etat === "termine";
  if (ferme) {
    const titre = d?.etat === "ferme" ? "pme.abonnement.ferme.titre" : "pme.essai.termine.titre";
    const corps = d?.etat === "ferme" ? "pme.abonnement.ferme.corps" : "pme.essai.termine.corps";
    const date = d?.etat === "ferme" ? d.dernier_jour : e!.dernier_jour;
    const retour = (d?.etat === "ferme" ? d : e)?.retour;
    return (
      <section aria-labelledby="abonnement-ferme" className="avis-abonnement" data-ton="ve">
        <h1 id="abonnement-ferme" className="text-lg font-semibold">
          {t(titre)}
        </h1>
        <p className="mt-2 text-sm text-text-2">
          {t(corps, {
            date: dateEnLettres(date, locale),
            montant: d ? montantEtDevise(montant(d.montant_ttc, locale), d.devise) : "",
          })}
        </p>
        {retour?.offerts ? (
          <p className="mt-2 text-sm text-text-2">
            {t("pme.abonnement.retour.offerts", {
              du: dateEnLettres(retour.offerts.du, locale),
              au: dateEnLettres(retour.offerts.au, locale),
            })}
          </p>
        ) : null}
        {retour ? (
          <p className="mt-2 text-sm text-text-2">
            {t("pme.abonnement.retour.periode", {
              du: dateEnLettres(retour.du, locale),
              au: dateEnLettres(retour.au, locale),
            })}
          </p>
        ) : null}
        {bouton}
        {erreur}
        {d?.etat !== "ferme" && titulaire ? (
          <div className="mt-6" data-fin-d-essai-offres>
            <h2 className="text-sm font-semibold">{t("pme.essai.termine.autres")}</h2>
            <div className="mt-3">
              <ChangerDOffre onChoisie={oublierLOffreDuSite} />
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  if (!d) {
    // La pilule de l'essai (G1) ; Amber pendant le préavis que la base dit (G2), le même jour
    // que l'avis « fin proche » : l'écran ne porte aucun nombre de jours.
    const cle =
      e!.jours_restants <= 1
        ? "pme.essai.bandeau.dernier"
        : e!.preavis
          ? "pme.essai.bandeau.alerte"
          : "pme.essai.bandeau";
    return (
      <>
        <div role="status" className="essai" data-essai-alerte={e!.preavis ? "" : undefined}>
          <p>{t(cle, { count: e!.jours_restants })}</p>
          {titulaire ? (
            <button type="button" disabled={passer.isPending} onClick={() => passer.mutate(true)}>
              {passer.isPending ? t("common.loading") : t("pme.essai.choisir")}
            </button>
          ) : null}
        </div>
        {titulaire ? null : nonTitulaire}
        {erreur}
        {children}
      </>
    );
  }

  // Comme les bandeaux de facturation de Google, d'Anthropic ou d'OpenAI : l'échéance et un
  // bouton. Le montant, le solde déduit et la facture se lisent sur la page de paiement.
  const ligne = t("pme.abonnement.aPayer", { date: dateEnLettres(d.dernier_jour, locale) });
  return (
    <>
      {/* L'avis de ce qui est dû a la forme de la pilule de l'essai, en Amber : une échéance. */}
      <div role="status" className="essai" data-essai-alerte="" data-a-payer="">
        <p>{ligne}</p>
        {titulaire ? (
          <button type="button" onClick={() => allerPayer(d.paiement_id)}>
            {t("pme.abonnement.payer")}
          </button>
        ) : null}
      </div>
      {titulaire ? null : nonTitulaire}
      {erreur}
      {children}
    </>
  );
}
