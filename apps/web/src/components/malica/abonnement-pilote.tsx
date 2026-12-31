/**
 * L'abonnement piloté depuis l'application (décisions du 19 octobre 2026).
 *
 * Quatre blocs pour l'écran des réglages : le nom de la personne, le choix de
 * l'offre, les recharges, et les propriétaires. Aucun ne décide rien (R3) :
 * la grille, les empêchements, les plafonds et les refus viennent de la base,
 * l'écran les montre et transmet le geste. Les prix sont des chaînes `numeric`
 * et restent des chaînes : on n'en calcule aucun ici (R4).
 *
 * Le propriétaire principal se reconnaît à ce que la base lui rend : le prix
 * de sa licence. Un propriétaire ou un utilisateur le reçoit vide — il voit
 * alors la règle, pas les boutons.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { ApercuDeFacture, EnvoyerALaLecture } from "@/components/malica/facture-vers-la-lecture";
import { LectureEnEchec, type LectureSuivie } from "@/components/malica/lecture-en-echec";
import { usePme } from "@/components/malica/pme-context";
import { usePrix } from "@/hooks/use-decimales";
import { useForfait } from "@/hooks/use-forfait";
import { useRelireLAbonnement } from "@/hooks/use-relire-l-abonnement";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useMonAnnuel } from "@/hooks/use-mon-annuel";
import { useEstPrincipal } from "@/hooks/use-principal";
import { useTelechargerLaFacture } from "@/hooks/use-telecharger-la-facture";
import { useRetourDuPrestataire } from "@/hooks/use-paiement-en-ligne";
import {
  libelleDOffre,
  offreQuiPermetDeRecharger,
  useCatalogueDesOffres,
} from "@/hooks/use-offres";
import { useI18n, type MessageKey } from "@/i18n";
import {
  dateEnLettres,
  isoleEnLtr,
  jourOuInstant,
  montant,
  montantASaisir,
  montantEtDevise,
  quantite,
} from "@/lib/lisible";
import {
  compterLesFactures,
  estAPayer,
  rangerLesFactures,
  type FiltreDeLecture,
  type FiltreDePaiement,
} from "@/lib/mes-factures";
import { ETAT_DE_FACTURE, libelleDuPaiement } from "@/lib/paiement";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { texteDeLErreur, vientDeNous } from "@/lib/erreur-lisible";
import { offreServie } from "@/lib/forfait";
import { cn } from "@/lib/utils";
import { lireUnRefus } from "@malica/socle/refus-a-dire";
import { office } from "@/verticals/malica-office/composition";
import type { EtatDeFacture, OffreDeLaGrille } from "@malica/socle/ports/repositories";

const OU = "components/malica/abonnement-pilote";

/** Ce que la page n'a pas pu lire se dit et se relit : jamais « aucun », « désactivé » ni « rien à régler ». */
const NonLu = ({ lectures }: { lectures: readonly LectureSuivie[] }) => (
  <LectureEnEchec lectures={lectures} ou={OU} surface="societe" />
);

/** L'abonnement est-il lu ? Avant, personne ne peut dire qui en est le propriétaire principal. */
const useAbonnementLu = () => {
  const { ligne, enCours, illisible } = usePme().forfait;
  return ligne !== null || !(enCours || illisible);
};

/** Les empêchements que la base nomme, et leur phrase. Un code inconnu se tait. */
const EMPECHEMENTS: Record<string, MessageKey> = {
  deja_courant: "pme.reglages.offres.empechement.deja_courant",
  commande_speciale: "pme.reglages.offres.empechement.commande_speciale",
  sieges_occupes: "pme.reglages.offres.empechement.sieges_occupes",
  organisations: "pme.reglages.offres.empechement.organisations",
  offre_inconnue: "pme.reglages.offres.empechement.offre_inconnue",
  pas_de_licence: "pme.reglages.offres.empechement.pas_de_licence",
  engagement_annuel: "pme.reglages.offres.empechement.engagement_annuel",
  choisi_par_la_comptabilite: "pme.reglages.offres.empechement.choisi_par_la_comptabilite",
};

/** Ce qui ferme l'année, nommé par la base, et sa phrase. */
const FERMETURES: Record<string, MessageKey> = {
  annuel_ferme: "pme.reglages.annuel.ferme.annuel_ferme",
  offre_sans_prix: "pme.reglages.annuel.ferme.offre_sans_prix",
  paye_par_un_cabinet: "pme.reglages.annuel.ferme.paye_par_un_cabinet",
  licence_inactive: "pme.reglages.annuel.ferme.licence_inactive",
  deja_engage: "pme.reglages.annuel.ferme.deja_engage",
  paiement_indisponible: "pme.reglages.annuel.ferme.paiement_indisponible",
};

/**
 * Un refus de la base dit par la phrase de cet écran, qui nomme l'empêchement ;
 * sinon le texte d'erreur commun, qui dit la clé du refus dans la langue de la
 * personne. Le motif suit la clé (`refus.forfait.empeche?motif=organisations`).
 */
function refus(e: unknown, t: (k: MessageKey) => string): string {
  if (vientDeNous(e)) {
    const { cle, valeurs } = lireUnRefus(e.message);
    const motif = valeurs["motif"] ?? "";
    if (cle === "refus.forfait.empeche" && EMPECHEMENTS[motif]) return t(EMPECHEMENTS[motif]);
    if (cle === "refus.annuel.ferme" && FERMETURES[motif]) return t(FERMETURES[motif]);
    if (cle === "refus.recharge.offre_sans_recharge") return t("pme.reglages.recharges.verrou");
  }
  return texteDeLErreur(e, OU, t("common.error"));
}

/* ------------------------------------------------- la comptabilité qui paie */

/**
 * L'abonnement que la comptabilité propose ou couvre (ANO-011, 21 octobre
 * 2026 ; règles du 20 octobre). La comptabilité propose ; le dirigeant accepte
 * ou refuse. Accepter arrête l'abonnement que la société payait elle-même, le
 * jour même : c'est la comptabilité qui est facturée, au prix public. Rien ne
 * s'affiche quand il n'y a rien à dire.
 */
export function AbonnementDeLaComptabilite({
  tenantId,
  propositionsSeules = false,
}: {
  tenantId: string;
  /** La page Abonnement dit déjà qui paie, dans sa carte : elle ne montre que ce qui attend une réponse. */
  propositionsSeules?: boolean;
}) {
  const { t, locale } = useI18n();
  const catalogue = useCatalogueDesOffres().data;
  const invalider = useRelireLAbonnement();
  const [retour, setRetour] = useState<string | null>(null);
  const propositions = useQuery({
    queryKey: ["abonnements-pour-moi", tenantId],
    queryFn: () => office().facturation.abonnementsPourMoi(tenantId),
  });
  // Une réponse, un appel : un double clic n'en envoie pas une seconde, dont le refus
  // (« plus en attente ») écrasait le message de succès (re-test B-19).
  const repondre = useGesteUnique({
    mutationFn: (v: { accesId: string; accepte: boolean }) =>
      office().facturation.repondreAbonnement(v.accesId, v.accepte),
    onSuccess: async (_r, v) => {
      setRetour(t(v.accepte ? "pme.abo.cabinet.accepte" : "pme.abo.cabinet.refuse"));
      // Tout ce que la page Abonnement lit change avec qui paie (recette 1.3).
      await invalider();
    },
    onError: (e: unknown) => setRetour(texteDeLErreur(e, OU, t("common.error"))),
  });
  // La comptabilité qui paie propose une offre plus légère : rien ne change
  // sans l'accord du dirigeant (décision du 8 novembre 2026).
  const descente = useQuery({
    queryKey: ["descente-pour-moi", tenantId],
    queryFn: () => office().facturation.descentePourMoi(tenantId),
  });
  const trancher = useGesteUnique({
    mutationFn: (v: { id: string; accepte: boolean }) =>
      office().facturation.repondreDescente(v.id, v.accepte),
    onSuccess: async (_r, v) => {
      // Recette du 27 novembre 2026 (UX-24) : le bandeau dit LAQUELLE des deux réponses est partie.
      setRetour(t(v.accepte ? "pme.descente.accepte" : "pme.descente.refuse"));
      await invalider();
    },
    onError: (e: unknown) => setRetour(texteDeLErreur(e, OU, t("common.error"))),
  });
  const d = descente.data ?? null;
  const lignes = (propositions.data ?? []).filter(
    (a) => a.statut === "propose" || (a.statut === "actif" && !propositionsSeules),
  );
  const nonLu = <NonLu lectures={[propositions, descente]} />;
  if (lignes.length === 0 && !d && !retour) return nonLu;
  return (
    // `.org` porte la typographie des propositions (`.mn`) et leurs boutons (`.acts`).
    <div className="org mt-3">
      {nonLu}
      {d ? (
        <div>
          <p className="mn">
            {t("pme.descente.titre", { offre: libelleDOffre(catalogue, d.offre_code) })}
          </p>
          <p className="mn">{t("pme.descente.lede")}</p>
          <div className="acts">
            <button
              type="button"
              disabled={trancher.isPending}
              onClick={() => trancher.mutate({ id: d.descente_id, accepte: true })}
            >
              {t("pme.descente.accepter")}
            </button>
            <button
              type="button"
              className="cut"
              disabled={trancher.isPending}
              onClick={() => trancher.mutate({ id: d.descente_id, accepte: false })}
            >
              {t("pme.descente.refuser")}
            </button>
          </div>
        </div>
      ) : null}
      {lignes.map((a) =>
        a.statut === "actif" ? (
          <p key={a.acces_id} className="mn">
            {t("pme.abo.cabinet.couvert", {
              cabinet: a.cabinet_nom,
              offre: libelleDOffre(catalogue, a.offre_code),
              date: dateEnLettres(a.effet_du, locale),
            })}
          </p>
        ) : (
          <div key={a.acces_id}>
            <p className="mn">
              {t("pme.abo.cabinet.propose", {
                cabinet: a.cabinet_nom,
                offre: libelleDOffre(catalogue, a.offre_code),
              })}
            </p>
            <p className="mn">{t("pme.abo.cabinet.effet")}</p>
            <div className="acts">
              <button
                type="button"
                disabled={repondre.isPending}
                onClick={() => repondre.mutate({ accesId: a.acces_id, accepte: true })}
              >
                {t("pme.abo.cabinet.accepter")}
              </button>
              <button
                type="button"
                className="cut"
                disabled={repondre.isPending}
                onClick={() => repondre.mutate({ accesId: a.acces_id, accepte: false })}
              >
                {t("pme.abo.cabinet.refuser")}
              </button>
            </div>
          </div>
        ),
      )}
      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------- l'offre */

/**
 * Le choix des offres. `offreDuSite` est l'offre cliquée sur le site par un compte qui existe
 * déjà (maquette validée le 23 décembre 2026) : sa tuile porte « Choisie sur le site » et elle
 * est armée d'avance, devis et « Confirmer » visibles ; rien ne s'engage sans ce second geste.
 * Sans elle, aucune offre n'est armée d'avance (décision du 11 décembre 2026). `onChoisie` dit
 * qu'un changement a abouti, pour que l'arrivée oublie la suggestion du site.
 */
export function ChangerDOffre({
  onChoisie,
  offreDuSite = null,
}: { onChoisie?: (code: string) => void; offreDuSite?: string | null } = {}) {
  const navigate = useNavigate();
  const catalogue = useCatalogueDesOffres().data;
  const { t, locale } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const abonnementLu = useAbonnementLu();
  const servie = offreServie(pme.forfait.ligne);
  const offres = useQuery({
    queryKey: ["mes-offres", pme.tenantId],
    queryFn: () => office().facturation.mesOffres(pme.tenantId),
    enabled: principal,
    retry: false,
  });
  const [armee, setArmee] = useState<string | null>(null);
  // L'offre du site s'arme une fois, quand la grille de la base est lue, et seulement si elle s'y
  // prend ; ensuite la personne arme ce qu'elle veut.
  const offreDuSiteArmee = useRef(false);
  const tuiles = useRef<HTMLDivElement>(null);
  // Le retour se dit SOUS la carte du geste, pas au pied de la liste où personne ne le voit
  // (recette Flouci du 24 novembre 2026, point 2) ; un refus se dit comme un refus.
  const [retour, setRetour] = useState<{ offre: string; texte: string; refus: boolean } | null>(
    null,
  );
  // Une descente pendant une période payée attend l'échéance (CGV, art. 8).
  const descente = useQuery({
    queryKey: ["ma-descente", pme.tenantId],
    queryFn: () => office().facturation.maDescente(pme.tenantId),
    enabled: principal,
    retry: false,
  });
  const annuler = useMutation({
    mutationFn: () => office().facturation.annulerDescente(pme.tenantId),
    onSuccess: async () => {
      await descente.refetch();
      await invalider();
    },
  });
  // Le devis se lit au premier geste, avant que le second n'engage : la base le calcule
  // avec la formule de la préparation du paiement, l'écran ne calcule rien (R3).
  const devis = useQuery({
    queryKey: ["devis-de-montee", pme.tenantId, armee],
    queryFn: () => office().facturation.monteeDevis(armee!, pme.tenantId),
    enabled: principal && armee !== null,
    retry: false,
  });
  // L'offre donnée se garde seulement si la base la reprend à la fin du cadeau, sans rien demander d'ici là.
  const suite = useQuery({
    queryKey: ["devis-de-montee", pme.tenantId, servie],
    queryFn: () => office().facturation.monteeDevis(servie!, pme.tenantId),
    enabled: principal && servie !== null && servie !== pme.forfait.ligne?.offre,
    retry: false,
  });
  useEffect(() => {
    if (offreDuSiteArmee.current || !offreDuSite || !offres.data) return;
    // Déjà donnée, elle ne s'arme que si elle se garde sans rien payer aujourd'hui.
    if (offreDuSite === servie && suite.isLoading) return;
    offreDuSiteArmee.current = true;
    if (
      offres.data.some((o) => o.code === offreDuSite && !o.courant && !o.empechement) &&
      (offreDuSite !== servie || suite.data?.continue_le)
    ) {
      setArmee(offreDuSite);
      // Le haut de la page dit l'offre en cours : on descend jusqu'au choix, devis compris.
      requestAnimationFrame(() =>
        tuiles.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }),
      );
    }
  }, [offreDuSite, offres.data, servie, suite.isLoading, suite.data]);

  const changer = useGesteUnique({
    mutationFn: (code: string) => office().facturation.changerForfait(code, pme.tenantId),
    onSuccess: async (r, code) => {
      onChoisie?.(code);
      setArmee(null);
      // Payer d'abord (22 novembre 2026) : une montée que la société paie elle-même ne
      // s'ouvre qu'au paiement reçu ; le bloc « À régler » apparaît juste dessous.
      const offre = libelleDOffre(catalogue, code);
      // Payer d'abord : la montée mène droit à la page de paiement (22 novembre 2026),
      // au lieu de laisser chercher « Payer » plus bas.
      if (!r.change && r.paiement) {
        // La page de paiement relit sa liste en arrivant : on n'attend pas les relectures.
        void invalider();
        void navigate({
          to: "/pme/payer/$paiementId",
          params: { paiementId: r.paiement.paiement_id },
        });
        return;
      }
      // Garder l'offre donnée : la carte du haut le dit, avec sa date.
      const garde = r.descente && "le" in r.descente && code === servie;
      const texte =
        r.descente && "le" in r.descente
          ? t("pme.reglages.offres.descenteProgrammee", {
              offre,
              date: dateEnLettres(r.descente.le, locale),
            })
          : r.descente
            ? t("pme.reglages.offres.descenteAnnulee", { offre })
            : !r.change && r.paiement
              ? t("pme.reglages.offres.payerPourOuvrir", { offre })
              : r.paiement
                ? t("pme.reglages.offres.aRegler", { offre })
                : t("pme.reglages.offres.fait", { offre });
      setRetour(garde ? null : { offre: code, texte, refus: false });
      await descente.refetch();
      await invalider();
    },
    onError: (e: unknown, code) => {
      setArmee(null);
      setRetour({ offre: code, texte: refus(e, t), refus: true });
    },
  });

  if (!principal) {
    if (!abonnementLu) return null;
    return (
      <div className="card">
        <p className="t-body">{t("pme.reglages.offres.principalSeul")}</p>
      </div>
    );
  }

  const entier = (n: number) => quantite(String(n), locale);
  // La comptabilité a choisi l'abonnement : les prix montrés sont le seul
  // complément que la société paierait elle-même (décision du 8 novembre 2026).
  const comptabilite = pme.forfait.ligne?.pris_en_charge_par ?? null;
  // Le prix est dans l'en-tête de la carte : la ligne dit ce qu'il comprend.
  const ligne = (o: OffreDeLaGrille) =>
    [
      t("pme.reglages.offres.lectures", { n: entier(o.lectures_par_organisation) }),
      o.sieges_inclus > 0
        ? t("pme.reglages.offres.places", { count: o.sieges_inclus })
        : t("pme.reglages.offres.seul"),
      t("pme.reglages.offres.societes", { count: o.organisations_incluses }),
    ].join(" · ");

  /*
   * LES OFFRES EN TUILES (maquette du 6 décembre 2026) : toutes, l'offre en cours comprise
   * (« Votre offre »), celles que la base empêche estompées, sans phrase — la raison reste
   * au survol et pour le lecteur d'écran. Toucher une tuile l'arme : ce qu'elle comprend, le
   * devis et « Confirmer » se lisent sous la grille ; la seconde touche engage.
   */
  const visibles = (offres.data ?? []).filter(
    // Sous l'offre que la comptabilité a choisie, rien ne se propose (8 novembre 2026).
    (o) => o.courant || o.empechement !== "choisi_par_la_comptabilite",
  );
  const choisie = visibles.find((o) => o.code === armee) ?? null;
  const nonLu = <NonLu lectures={[offres, descente]} />;
  if (offres.isError && !offres.data && !descente.data) return nonLu;
  // La base dit seule si l'offre du site existe et se prend (R4) : sinon, aucune étiquette.
  const duSite =
    visibles.find((o) => o.code === offreDuSite && !o.courant && !o.empechement)?.code ?? null;

  // Donnée en entier, une offre plus haute se garde après le cadeau, tant que ce n'est pas déjà choisi.
  const aGarder =
    visibles.find((o) => o.code === servie && !o.courant && !o.empechement) &&
    suite.data?.continue_le &&
    descente.data?.offre !== servie &&
    !descente.isPending
      ? servie
      : null;

  return (
    <div className="rg-choix">
      {nonLu}
      <LectureEnEchec lectures={[devis]} ou={OU} surface="societe" surPlace />
      {descente.data ? (
        <div className="card" data-descente-programmee role="status">
          <p className="t-body">
            {t(
              descente.data.offre === servie
                ? "pme.reglages.offres.suite"
                : "pme.reglages.offres.descenteEnAttente",
              {
                offre: libelleDOffre(catalogue, descente.data.offre),
                date: dateEnLettres(descente.data.le, locale),
              },
            )}
          </p>
          <button
            type="button"
            className="btn btn-sec mt-3"
            disabled={annuler.isPending}
            onClick={() => annuler.mutate()}
          >
            {t("pme.reglages.offres.descenteAnnuler")}
          </button>
          {annuler.isError ? (
            <p className="refus" role="alert">
              {refus(annuler.error, t)}
            </p>
          ) : null}
        </div>
      ) : null}
      {comptabilite ? (
        <p className="t-body">{t("pme.reglages.offres.complement", { comptabilite })}</p>
      ) : null}
      <div
        ref={tuiles}
        className="tuiles-offres"
        role="group"
        aria-label={t("pme.reglages.offres")}
      >
        {visibles.map((o) => {
          const bloque = o.empechement ? EMPECHEMENTS[o.empechement] : undefined;
          const sert = servie ? o.code === servie : o.courant;
          const ferme = (sert && o.code !== aGarder) || o.courant || Boolean(o.empechement);
          return (
            <button
              key={o.code}
              type="button"
              className="tuile-offre"
              data-offre={o.code}
              data-courant={sert}
              aria-pressed={armee === o.code}
              aria-disabled={ferme || undefined}
              aria-description={
                o.courant || (sert && o.code !== aGarder)
                  ? undefined
                  : t(
                      o.code === aGarder
                        ? "pme.reglages.offres.garder"
                        : "pme.reglages.offres.passer",
                      { offre: o.libelle },
                    )
              }
              title={!o.courant && bloque ? t(bloque) : undefined}
              disabled={changer.isPending}
              onClick={() => {
                if (ferme) return;
                setArmee(armee === o.code ? null : o.code);
                setRetour(null);
              }}
            >
              <b>{o.libelle}</b>
              {o.prix_mensuel_ht !== null ? (
                <span className="px">
                  {comptabilite ? "+ " : null}
                  {aLEchelle(o.prix_mensuel_ht)}
                  <small>{t("pme.reglages.abo.parMois", { devise: pme.currency })}</small>
                </span>
              ) : null}
              {sert ? <em>{t("pme.reglages.abo.kicker")}</em> : null}
              {o.code === duSite ? <em data-du-site>{t("arrivee.offre.site")}</em> : null}
            </button>
          );
        })}
      </div>
      {aGarder && !choisie ? (
        <button type="button" className="btn btn-sec" onClick={() => setArmee(aGarder)}>
          {t("pme.reglages.offres.garder", { offre: libelleDOffre(catalogue, aGarder) })}
        </button>
      ) : null}
      {choisie ? (
        <div className="offre arme" data-offre={choisie.code} aria-live="polite">
          <p>{ligne(choisie)}</p>
          {/* Le TTC vient de la base, par la fiscalité de la facture (R4). */}
          {choisie.prix_ttc !== null ? (
            <p>
              {t("pme.reglages.offres.ttc", {
                prix: aLEchelle(choisie.prix_ttc),
                devise: pme.currency,
              })}
            </p>
          ) : null}
          {devis.data?.continue_le ? (
            <p className="t-body" data-devis-de-montee>
              {t("pme.reglages.offres.devis.suite", {
                le: dateEnLettres(devis.data.continue_le, locale),
              })}
            </p>
          ) : devis.data?.rien_a_regler && devis.data.prix_plein_ttc != null ? (
            <p className="t-body" data-devis-de-montee>
              {t("pme.reglages.offres.devis.rien", {
                offre: choisie.libelle,
                au: dateEnLettres(devis.data.au, locale),
                plein: aLEchelle(devis.data.prix_plein_ttc),
                devise: pme.currency,
              })}
            </p>
          ) : devis.data?.a_regler_ttc != null && devis.data.prix_plein_ttc != null ? (
            <p className="t-body" data-devis-de-montee>
              {devis.data.du && devis.data.au
                ? t("pme.reglages.offres.devis.periode", {
                    ttc: aLEchelle(devis.data.a_regler_ttc),
                    du: dateEnLettres(devis.data.du, locale),
                    au: dateEnLettres(devis.data.au, locale),
                    plein: aLEchelle(devis.data.prix_plein_ttc),
                    devise: devis.data.devise ?? pme.currency,
                  })
                : devis.data.jours_restants != null
                  ? t(
                      (devis.data.timbre ?? 0) > 0
                        ? "pme.reglages.offres.devis.timbre"
                        : "pme.reglages.offres.devis",
                      {
                        ttc: aLEchelle(devis.data.a_regler_ttc),
                        count: devis.data.jours_restants,
                        total: String(devis.data.jours_du_mois),
                        plein: aLEchelle(devis.data.prix_plein_ttc),
                        devise: devis.data.devise ?? pme.currency,
                      },
                    )
                  : null}
            </p>
          ) : null}
          <button
            type="button"
            className="btn"
            disabled={changer.isPending}
            onClick={() => changer.mutate(choisie.code)}
          >
            {t(
              choisie.code === aGarder
                ? "pme.reglages.offres.garder"
                : "pme.reglages.offres.confirmer",
              { offre: choisie.libelle },
            )}
          </button>
        </div>
      ) : null}
      {/* Le retour se dit sous la grille, là où le geste vient d'avoir lieu ; un refus comme un refus. */}
      {retour ? (
        <p
          className={retour.refus ? "refus" : "t-body"}
          role={retour.refus ? "alert" : "status"}
          data-retour-de-l-offre
        >
          {retour.texte}
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------- l'offre de l'arrivée */

/**
 * « Votre offre », troisième étape de l'arrivée (maquette C, 6 décembre 2026) : l'offre en cours
 * (l'essai, s'il court) et les autres, une seule choisie, un seul bouton.
 *
 * L'offre en cours mène à l'étape suivante (« Commencer l'essai gratuit »). Une autre offre se
 * paie d'un geste : le bouton dit ce que la base fera régler (le devis de la montée, sinon le
 * TTC de la grille), puis ouvre la page de paiement. L'offre cliquée sur le site est choisie
 * d'avance, si la base la permet ; rien n'est souscrit sans le geste de la personne.
 *
 * Commerce seulement : la coque Android n'importe pas ce module (`pme.suite.tsx`).
 */
export function OffreDeLArrivee({
  offreSuggeree,
  onSuite,
  onChoisie,
}: {
  offreSuggeree: string | null;
  /** L'offre en cours est gardée : l'arrivée passe à l'étape suivante. */
  onSuite: () => void;
  /** Un changement a abouti : l'arrivée oublie la suggestion du site. */
  onChoisie: () => void;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const pme = usePme();
  const aLEchelle = usePrix();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const abonnementLu = useAbonnementLu();
  const offres = useQuery({
    queryKey: ["mes-offres", pme.tenantId],
    queryFn: () => office().facturation.mesOffres(pme.tenantId),
    enabled: principal,
    retry: false,
  });
  const essai = useQuery({
    queryKey: ["mon-essai", pme.tenantId],
    queryFn: () => office().facturation.monEssai(pme.tenantId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const moyens = useQuery({
    queryKey: ["moyens-de-paiement", locale],
    queryFn: () => office().facturation.moyensDePaiementEnLigne(locale),
    retry: false,
  });
  const enEssai = essai.data?.etat === "en_cours" ? essai.data : null;
  // Sous l'offre que la comptabilité a choisie, rien ne se propose (8 novembre 2026).
  const grille = (offres.data ?? []).filter((o) => o.empechement !== "choisi_par_la_comptabilite");
  const courante = grille.find((o) => o.courant) ?? null;
  const suggeree = grille.find((o) => o.code === offreSuggeree && !o.courant && !o.empechement);
  const [choix, setChoix] = useState<string | null>(null);
  // Rien n'est choisi d'avance, pas même l'offre cliquée sur le site (11 décembre 2026) : elle est
  // seulement signalée ; sans geste, la personne garde son offre (l'essai).
  const choisie = choix ?? courante?.code ?? null;
  const offre = grille.find((o) => o.code === choisie) ?? null;
  const garder = offre === null || offre.courant;
  // Ce que la base fera régler : le devis de la montée (au prorata), sinon le TTC de la grille.
  const devis = useQuery({
    queryKey: ["devis-de-montee", pme.tenantId, garder ? null : choisie],
    queryFn: () => office().facturation.monteeDevis(choisie!, pme.tenantId),
    enabled: principal && !garder,
    retry: false,
  });
  const [erreur, setErreur] = useState<string | null>(null);
  const changer = useGesteUnique({
    mutationFn: (code: string) => office().facturation.changerForfait(code, pme.tenantId),
    onSuccess: async (r) => {
      onChoisie();
      if (!r.change && r.paiement) {
        void invalider();
        void navigate({
          to: "/pme/payer/$paiementId",
          params: { paiementId: r.paiement.paiement_id },
        });
        return;
      }
      await invalider();
      onSuite();
    },
    onError: (e: unknown) => setErreur(refus(e, t)),
  });

  if (!principal) {
    return (
      <>
        {abonnementLu ? <p className="arv-msg">{t("pme.reglages.offres.principalSeul")}</p> : null}
        <span className="arv-espace" />
        <button type="button" className="arv-bouton" onClick={onSuite}>
          {t("arrivee.continuer")}
        </button>
      </>
    );
  }

  const ligne = (o: OffreDeLaGrille) =>
    [
      o.courant && enEssai ? t("arrivee.offre.essai", { jours: String(enEssai.jours) }) : null,
      !o.courant && o.code === suggeree?.code ? t("arrivee.offre.site") : null,
      o.sieges_inclus > 0
        ? t("arrivee.offre.collaborateurs", { count: o.sieges_inclus + 1 })
        : null,
      o.organisations_incluses > 1
        ? t("arrivee.offre.entreprises", { count: o.organisations_incluses })
        : null,
      t("arrivee.offre.pieces", { n: quantite(String(o.lectures_incluses), locale) }),
    ]
      .filter(Boolean)
      .join(" · ");
  const prix = (o: OffreDeLaGrille) =>
    o.courant && enEssai
      ? `${aLEchelle(0)}\n${t("arrivee.offre.aujourdhui")}`
      : o.prix_ttc !== null
        ? `${aLEchelle(o.prix_ttc)}\n${t("arrivee.offre.parMois")}`
        : "";
  // Un devis non lu n'annonce aucune somme : la page de paiement la dira.
  const aRegler = devis.isError ? null : (devis.data?.a_regler_ttc ?? offre?.prix_ttc ?? null);
  const prestataire = moyens.data?.prestataire?.libelle ?? null;

  return (
    <>
      <div className="arv-bulle">
        <span className="arv-bulle-m" aria-hidden>
          M
        </span>
        <p>{enEssai ? t("arrivee.offre.bulle.essai") : t("arrivee.offre.bulle")}</p>
      </div>
      <div className="arv-offres" role="radiogroup" aria-label={t("arrivee.offre.titre")}>
        {grille.map((o) => (
          <button
            key={o.code}
            type="button"
            role="radio"
            className="arv-offre"
            data-offre={o.code}
            aria-checked={o.code === choisie}
            disabled={Boolean(o.empechement) && !o.courant}
            onClick={() => {
              setChoix(o.code);
              setErreur(null);
            }}
          >
            <span className="arv-offre-point" aria-hidden />
            <span className="arv-offre-nom">
              <b>{o.libelle}</b>
              <span>
                {o.empechement && !o.courant && EMPECHEMENTS[o.empechement]
                  ? t(EMPECHEMENTS[o.empechement]!)
                  : ligne(o)}
              </span>
            </span>
            <span className="arv-offre-prix">{prix(o)}</span>
          </button>
        ))}
      </div>
      <NonLu lectures={[offres, essai, devis]} />
      {erreur ? (
        <p className="arv-msg" data-ton="erreur" role="alert">
          {erreur}
        </p>
      ) : null}
      <span className="arv-espace" />
      {garder ? (
        <button type="button" className="arv-bouton" onClick={onSuite}>
          {enEssai ? t("arrivee.offre.commencer") : t("arrivee.continuer")}
        </button>
      ) : (
        <button
          type="button"
          className="arv-bouton"
          disabled={changer.isPending || devis.isPending}
          onClick={() => changer.mutate(choisie!)}
        >
          {devis.isPending
            ? t("common.loading")
            : devis.data?.rien_a_regler || aRegler === null
              ? t("arrivee.continuer")
              : t("arrivee.payer.bouton", {
                  montant: aLEchelle(aRegler),
                  devise: devis.data?.devise ?? pme.currency,
                })}
        </button>
      )}
      {garder && enEssai ? (
        <p className="arv-note">
          {t("arrivee.offre.note.essai", { jours: String(enEssai.jours) })}
        </p>
      ) : !garder && prestataire ? (
        <p className="arv-note">{t("arrivee.offre.note.payer", { prestataire })}</p>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------ la résiliation */

/**
 * Résilier, depuis l'abonnement (recette B-04 du 3 décembre 2026 ; CGV, art. 8). Le propriétaire
 * principal seul ; un geste discret, confirmé, ses conséquences dites en une phrase. La base décide
 * de la date (fin de ce qui est payé, ou le jour même) : l'écran la dit, rien n'est calculé ici.
 * Une résiliation programmée se dit avec sa date et s'annule. Aucune règle neuve.
 */
export function Resilier() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const active = pme.forfait.ligne?.statut !== "resiliee";
  const [armee, setArmee] = useState(false);
  const [retour, setRetour] = useState<{ texte: string; refus: boolean } | null>(null);
  const programmee = useQuery({
    queryKey: ["ma-resiliation", pme.tenantId],
    queryFn: () => office().facturation.maResiliation(pme.tenantId),
    enabled: principal && active,
    retry: false,
  });
  const resilier = useGesteUnique({
    mutationFn: () => office().facturation.resilierAbonnement(pme.tenantId),
    onSuccess: async (r) => {
      setArmee(false);
      setRetour(
        r.immediate
          ? {
              texte: t("pme.reglages.resilier.faite", { date: dateEnLettres(r.effet_le, locale) }),
              refus: false,
            }
          : null,
      );
      await invalider();
    },
    onError: (e: unknown) => {
      setArmee(false);
      setRetour({ texte: refus(e, t), refus: true });
    },
  });
  const annuler = useMutation({
    mutationFn: () => office().facturation.annulerResiliation(pme.tenantId),
    onSuccess: async () => {
      setRetour({ texte: t("pme.reglages.resilier.annulee"), refus: false });
      await invalider();
    },
    onError: (e: unknown) => setRetour({ texte: refus(e, t), refus: true }),
  });

  if (!principal || !active || programmee.isPending) return null;
  // Une résiliation déjà appliquée se dit dans la garde (B-17) : ici, seule la programmée.
  const effet = programmee.data && !programmee.data.appliquee ? programmee.data.effet_le : null;
  const nonLu = <NonLu lectures={[programmee]} />;
  // Non lue, elle est peut-être déjà prévue : on ne propose pas de résilier.
  if (programmee.data === undefined) return nonLu;

  return (
    // Au repos, un simple texte sous la page (maquette du 6 décembre 2026) ; armé, sa carte.
    <div className={effet || armee || retour ? "card" : "rg-resilier"} data-resiliation>
      {nonLu}
      {effet ? (
        <>
          <p className="t-body" role="status">
            {t("pme.reglages.resilier.programmee", { date: dateEnLettres(effet, locale) })}
          </p>
          <button
            type="button"
            className="btn btn-sec"
            disabled={annuler.isPending}
            onClick={() => annuler.mutate()}
          >
            {t("pme.reglages.resilier.annuler")}
          </button>
        </>
      ) : armee ? (
        <div role="group" aria-labelledby="resilier-q">
          <b id="resilier-q">{t("pme.reglages.resilier.q")}</b>
          <p className="t-body">{t("pme.reglages.resilier.consequence")}</p>
          {/*
           * Le geste sûr est le bouton plein ; celui qui détruit porte le style de la charte
           * (`btn-sup` : neutre, vermillon au survol), jamais l'Evergreen du succès.
           */}
          <button type="button" className="btn" onClick={() => setArmee(false)}>
            {t("pme.reglages.resilier.garder")}
          </button>
          <button
            type="button"
            className="btn btn-sec btn-sup"
            disabled={resilier.isPending}
            onClick={() => resilier.mutate()}
          >
            {resilier.isPending ? t("common.loading") : t("pme.reglages.resilier.confirmer")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="rg-discret"
          onClick={() => {
            setArmee(true);
            setRetour(null);
          }}
        >
          {t("pme.reglages.resilier")}
        </button>
      )}
      {retour ? (
        <p className={retour.refus ? "refus" : "t-body"} role={retour.refus ? "alert" : "status"}>
          {retour.texte}
        </p>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- l'année */

/**
 * Payer à l'année (19 octobre 2026) : douze mois, dont des mois offerts que
 * la tour règle. L'engagement commence le premier du mois suivant ; le mois
 * en cours reste facturé au mois. Tout chiffre vient de `mon_annuel` — prix,
 * mois offerts, TTC, dates. L'écran n'en calcule aucun (R3, R4).
 *
 * Deux touches : la première arme, la seconde engage. Rien ne se paie à la souscription :
 * l'année se paie à son début, avec le renouvellement, et sa facture naît du paiement (D7).
 */
export function PayerALAnnee() {
  const catalogue = useCatalogueDesOffres().data;
  const { t, locale } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const [armee, setArmee] = useState(false);
  const [retour, setRetour] = useState<string | null>(null);
  const annuel = useMonAnnuel();
  const souscrire = useMutation({
    mutationFn: () => office().facturation.souscrireAnnuel(pme.tenantId),
    onSuccess: async (r) => {
      setArmee(false);
      setRetour(t("pme.reglages.annuel.fait", { du: dateEnLettres(r.du, locale) }));
      await invalider();
    },
    onError: (e: unknown) => {
      setArmee(false);
      setRetour(refus(e, t));
    },
  });

  if (!principal || !annuel.data) return null;
  const a = annuel.data;

  if (a.en_cours) {
    return (
      <div className="card abo">
        <div className="nm">
          <b>{t("pme.reglages.annuel.enCours")}</b>
          <span className="px">
            {montantEtDevise(aLEchelle(a.en_cours.montant_ht), pme.currency)}
          </span>
        </div>
        <p className="t-body">
          {t("pme.reglages.annuel.enCours.sous", {
            offre: libelleDOffre(catalogue, a.en_cours.offre),
            du: dateEnLettres(a.en_cours.du, locale),
            au: dateEnLettres(a.en_cours.au, locale),
            offerts: a.en_cours.mois_offerts,
          })}
        </p>
        {/* Le même TTC que la proposition et que « À régler » : la base le rend (1.8). */}
        {a.en_cours.ttc !== null ? (
          <p className="t-body">
            {t("pme.reglages.annuel.ttc", { ttc: aLEchelle(a.en_cours.ttc), devise: pme.currency })}
          </p>
        ) : null}
        <FinDeLAnnee />
      </div>
    );
  }

  const p = a.proposition;
  if (!p) return null;
  const ferme = a.ferme ? FERMETURES[a.ferme] : undefined;

  return (
    <div className={cn("offre annee", armee && "arme")} data-annuel>
      <span className="pill">
        <i aria-hidden />
        {t("pme.reglages.annuel.offerts", { count: p.mois_offerts })}
      </span>
      <div className="hd">
        <b>{t("pme.reglages.annuel.titreCourt")}</b>
        <span className="px">
          {aLEchelle(p.montant_ht)}
          <small>{t("pme.reglages.annuel.parAn", { devise: pme.currency })}</small>
        </span>
      </div>
      <p>
        {t("pme.reglages.annuel.detail", {
          offre: libelleDOffre(catalogue, p.offre),
          prix: aLEchelle(p.prix_mensuel_ht),
          payes: 12 - p.mois_offerts,
          offerts: p.mois_offerts,
          devise: pme.currency,
        })}
      </p>
      {p.ttc !== null ? (
        <p>{t("pme.reglages.annuel.ttc", { ttc: aLEchelle(p.ttc), devise: pme.currency })}</p>
      ) : null}
      <p>
        {t("pme.reglages.annuel.dates", {
          du: dateEnLettres(p.du, locale),
          au: dateEnLettres(p.au, locale),
        })}
      </p>
      {a.ferme ? (
        <p>{ferme ? t(ferme) : null}</p>
      ) : (
        <button
          type="button"
          className={cn("btn", !armee && "btn-sec")}
          disabled={souscrire.isPending}
          onClick={() => (armee ? souscrire.mutate() : (setArmee(true), setRetour(null)))}
        >
          {armee
            ? t("pme.reglages.annuel.confirmer", {
                montant: aLEchelle(p.montant_ht),
                devise: pme.currency,
              })
            : t("pme.reglages.annuel.passer")}
        </button>
      )}
      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </div>
  );
}

/**
 * La fin de l'année payée, dès le préavis réglé en base : le mois suit, à tel prix, ou l'année repart.
 * « Repartir pour un an » enregistre un choix ; rien ne se débite avant le terme.
 */
function FinDeLAnnee() {
  const catalogue = useCatalogueDesOffres().data;
  const { t, locale } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  const invalider = useRelireLAbonnement();
  const terme = useQuery({
    queryKey: ["mon-terme-annuel", pme.tenantId],
    queryFn: () => office().facturation.monTermeAnnuel(pme.tenantId),
  });
  const choisir = useGesteUnique({
    mutationFn: (oui: boolean) => office().facturation.repartirPourUnAn(oui, pme.tenantId),
    onSuccess: () => void invalider(),
  });
  const d = terme.data;
  if (!d) return <NonLu lectures={[terme]} />;
  if (!(d.annoncer || d.choisi)) return null;
  const cle = d.choisi ? "choisi" : d.ouvert ? "choix" : "mois";
  return (
    <div className="mt-4" role="group" aria-labelledby="fin-de-l-annee" data-fin-de-l-annee={cle}>
      <b id="fin-de-l-annee">{t("pme.reglages.annuel.terme.titre")}</b>
      <p className="t-body" aria-live="polite">
        {t(`pme.reglages.annuel.terme.${cle}`, {
          offre: libelleDOffre(catalogue, d.offre),
          fin: dateEnLettres(d.fin, locale),
          mensuel: aLEchelle(d.mensuel),
          annuel: aLEchelle(d.annuel),
          devise: d.devise,
        })}
      </p>
      {cle === "mois" ? null : (
        <button
          type="button"
          className={cn("btn mt-2", d.choisi && "btn-sec")}
          disabled={choisir.isPending}
          onClick={() => choisir.mutate(!d.choisi)}
        >
          {choisir.isPending
            ? t("common.loading")
            : t(`pme.reglages.annuel.terme.${d.choisi ? "revenir" : "repartir"}`)}
        </button>
      )}
      {choisir.isError ? (
        <p role="alert" className="mt-2 text-sm text-[var(--etat-stop)]">
          {refus(choisir.error, t)}
        </p>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------- les recharges */

/** Les paliers en tuiles : on en touche une, un seul bouton achète (maquette du 1er novembre 2026). */
function TuilesDePaliers({
  titre,
  unite,
  tuiles,
  choisie,
  choisir,
}: {
  titre: string;
  unite: string;
  tuiles: { cle: string; nombre: number; prix_ht: string }[];
  choisie: string | null;
  choisir: (cle: string) => void;
}) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  return (
    <div className="paliers mt-3" role="group" aria-label={titre}>
      {tuiles.map((p) => (
        <button
          key={p.cle}
          type="button"
          data-palier={p.cle}
          aria-pressed={choisie === p.cle}
          onClick={() => choisir(p.cle)}
        >
          <b>{quantite(String(p.nombre), locale)}</b>
          <span>{unite}</span>
          <em>
            {t("pme.reglages.recharges.prix", {
              prix: aLEchelle(p.prix_ht),
              devise: pme.currency,
            })}
          </em>
        </button>
      ))}
    </div>
  );
}

/** Une recharge achetée : ce qu'il en reste ; pas encore payée, elle se retire. */
function LigneDeReserve({
  id,
  reste,
  aPayer,
  laquelle,
  note = null,
  occupe,
  retirer,
}: {
  id: string;
  reste: string;
  aPayer: string | null;
  laquelle: string;
  note?: string | null;
  occupe: boolean;
  retirer: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="reserve" data-recharge={id}>
      <span className="bd">
        <u>{t("pme.reglages.recharges.miennes")}</u>
        <b>{reste}</b>
      </span>
      {aPayer ? (
        <>
          <span data-a-payer>{aPayer}</span>
          <button
            type="button"
            className="btn btn-sec"
            aria-label={laquelle}
            disabled={occupe}
            onClick={retirer}
          >
            {t("pme.reglages.recharges.retirer")}
          </button>
        </>
      ) : note ? (
        <span>{note}</span>
      ) : null}
    </div>
  );
}

export function MesRecharges() {
  const catalogue = useCatalogueDesOffres().data;
  const { t, locale } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const paliers = useQuery({
    queryKey: ["paliers-de-recharge"],
    queryFn: () => office().facturation.paliersDeRecharge(),
    enabled: principal,
  });
  const miennes = useQuery({
    queryKey: ["mes-recharges", pme.tenantId],
    queryFn: () => office().facturation.mesRecharges(pme.tenantId),
    enabled: principal,
    retry: false,
  });
  const auto = useQuery({
    queryKey: ["recharge-automatique", pme.tenantId],
    queryFn: () => office().facturation.maRechargeAutomatique(pme.tenantId),
    enabled: principal,
    retry: false,
  });
  const [retour, setRetour] = useState<string | null>(null);
  /** Le palier touché ; aucun : le plus grand. */
  const [palier, setPalier] = useState<string | null>(null);
  const [palierAuto, setPalierAuto] = useState("");
  const [plafond, setPlafond] = useState("");

  useEffect(() => {
    if (auto.data?.active) {
      setPalierAuto(auto.data.recharge_code ?? "");
      setPlafond(montantASaisir(auto.data.plafond_mois_ht ?? "", locale));
    }
  }, [auto.data, locale]);

  const acheter = useMutation({
    mutationFn: (code: string) => office().facturation.acheterRecharge(code, pme.tenantId),
    onSuccess: async (r) => {
      setRetour(
        r.paiement ? t("pme.reglages.recharges.aRegler") : t("pme.reglages.recharges.achetee"),
      );
      await invalider();
    },
    onError: (e: unknown) => setRetour(refus(e, t)),
  });

  // Une recharge réservée et jamais payée se retire ; payée entre-temps, elle reste et se dit.
  const retirer = useMutation({
    mutationFn: (rechargeId: string) => office().facturation.retirerRecharge(rechargeId),
    onSuccess: async (r) => {
      setRetour(
        r.retiree ? t("pme.reglages.recharges.retiree") : t("pme.reglages.recharges.achetee"),
      );
      await invalider();
    },
    onError: (e: unknown) => setRetour(refus(e, t)),
  });

  const regler = useMutation({
    mutationFn: (active: boolean) =>
      office().facturation.reglerRechargeAutomatique(
        active,
        active ? palierAuto : null,
        // Une saisie qui ne se lit pas part telle quelle : c'est le serveur
        // qui la refuse, et son refus dit quoi corriger.
        active ? (saisieDecimale(plafond) ?? plafond) : null,
        pme.tenantId,
      ),
    onSuccess: async () => {
      setRetour(null);
      await invalider();
    },
    onError: (e: unknown) => setRetour(refus(e, t)),
  });

  if (!principal) return null;

  const offre = offreServie(pme.forfait.ligne);
  const liste = [...(paliers.data ?? [])].sort((a, b) => a.rang - b.rang);
  const libelleDu = (code: string | null) =>
    liste.find((p) => p.code === code)
      ? t("pme.reglages.recharges.palier", { n: liste.find((p) => p.code === code)!.lectures })
      : (code ?? "");
  const champ = "h-[46px] min-w-0 flex-1 border border-line-strong bg-transparent px-3 text-[14px]";

  // Les recharges achetées, utilisables ou non : une recharge payée ne
  // disparaît jamais de l'écran (recette du 11 novembre, 1.5).
  const reserve = !miennes.data ? (
    miennes.isPending ? (
      <p className="t-body">{t("common.loading")}</p>
    ) : null
  ) : miennes.data.length === 0 ? (
    <p className="t-body">{t("pme.reglages.recharges.aucune")}</p>
  ) : (
    miennes.data.map((r) => (
      <LigneDeReserve
        key={r.recharge_id}
        id={r.recharge_id}
        reste={
          r.expire_le === null
            ? t("pme.reglages.recharges.reste.sansDateLimite", {
                restantes: r.restantes,
                lectures: r.lectures,
              })
            : t("pme.reglages.recharges.reste", {
                restantes: r.restantes,
                lectures: r.lectures,
                date: dateEnLettres(r.expire_le, locale),
              })
        }
        aPayer={r.payee ? null : t("pme.reglages.recharges.aPayer")}
        laquelle={t("pme.reglages.recharges.retirer.laquelle", { n: r.lectures })}
        note={
          r.gelee
            ? t("pme.reglages.recharges.gelee")
            : r.expiree
              ? t("pme.reglages.recharges.expiree")
              : null
        }
        occupe={retirer.isPending}
        retirer={() => retirer.mutate(r.recharge_id)}
      />
    ))
  );

  const dit = retour ? (
    <p className="t-body" aria-live="polite">
      {retour}
    </p>
  ) : null;

  // Une offre sans recharge (`ref.offres.recharges_permises`) : la carte reste
  // visible, verrouillée, et nomme l'offre qui les ouvre. Les recharges déjà
  // achetées restent dessous, « en sommeil » (la base le dit : `gelee`).
  if (catalogue && offre && catalogue.find((o) => o.code === offre)?.recharges_permises === false) {
    return (
      <>
        <div className="inv off" data-verrou={offreQuiPermetDeRecharger(catalogue, offre)?.libelle}>
          <span className="bd">
            <b>{t("pme.reglages.recharges")}</b>
            <span>{t("pme.reglages.recharges.verrou")}</span>
          </span>
        </div>
        <NonLu lectures={[miennes]} />
        {(miennes.data ?? []).length > 0 ? reserve : null}
        {dit}
      </>
    );
  }

  /*
   * La réserve d'abord, puis les paliers en tuiles — on en touche une, un seul
   * bouton achète (maquette du 1er novembre 2026). Aucun prix par lecture :
   * l'écran ne calcule pas de prix (R3, R4).
   */
  const choisi = liste.find((p) => p.code === palier) ?? liste[liste.length - 1] ?? null;
  const lectures = [miennes, paliers, auto];
  const nonLu = <NonLu lectures={lectures} />;
  if (lectures.every((l) => l.isError && !l.data)) return nonLu;
  return (
    <>
      {nonLu}
      {reserve}

      <TuilesDePaliers
        titre={t("pme.reglages.recharges")}
        unite={t("pme.reglages.recharges.lectures")}
        tuiles={liste.map((p) => ({ cle: p.code, nombre: p.lectures, prix_ht: p.prix_ht }))}
        choisie={choisi?.code ?? null}
        choisir={setPalier}
      />
      {choisi ? (
        <button
          type="button"
          className="btn mt-3"
          disabled={acheter.isPending}
          onClick={() => acheter.mutate(choisi.code)}
        >
          {t("pme.reglages.recharges.acheterPalier", {
            n: choisi.lectures,
            prix: aLEchelle(choisi.prix_ht),
            devise: pme.currency,
          })}
        </button>
      ) : null}

      {auto.data || auto.isPending ? (
        <div className="card mt-3">
          <b>{t("pme.reglages.recharges.auto")}</b>
          <p className="t-body">{t("pme.reglages.recharges.auto.sous")}</p>
          {auto.data ? (
            <>
              <p className="t-body">
                {auto.data.active
                  ? t("pme.reglages.recharges.auto.active", {
                      palier: libelleDu(auto.data.recharge_code),
                      plafond: aLEchelle(auto.data.plafond_mois_ht),
                      devise: pme.currency,
                    })
                  : t("pme.reglages.recharges.auto.inactive")}
              </p>
              {/* S21 : « active » qui ne peut pas s'acheter se dit, avec sa cause : les lectures s'épuisent. */}
              {auto.data.active && auto.data.inoperante ? (
                <p className="t-body warn" role="alert" data-auto-inoperante>
                  {t("pme.reglages.recharges.auto.inoperante", {
                    cause: t(auto.data.inoperante as MessageKey),
                  })}
                </p>
              ) : null}
              {/* Payer d'avance (25 novembre 2026) : sans débit automatique (D4), elle ne se règle pas ;
            une recharge déjà active peut toujours s'arrêter. */}
              {!auto.data.disponible ? (
                <p className="t-body" data-auto-indisponible>
                  {t("pme.reglages.recharges.auto.indisponible")}
                </p>
              ) : null}
              <div className="rg-auto mt-2">
                {auto.data.disponible ? (
                  <>
                    <select
                      value={palierAuto}
                      onChange={(e) => setPalierAuto(e.target.value)}
                      aria-label={t("pme.reglages.recharges.auto.palier")}
                      className={champ}
                    >
                      <option value="">{t("pme.reglages.recharges.auto.palier")}</option>
                      {liste.map((p) => (
                        <option key={p.code} value={p.code}>
                          {t("pme.reglages.recharges.palier", { n: p.lectures })} —{" "}
                          {t("pme.reglages.recharges.prix", {
                            prix: aLEchelle(p.prix_ht),
                            devise: pme.currency,
                          })}
                        </option>
                      ))}
                    </select>
                    <label className="grid gap-1 t-body">
                      <span>{t("pme.reglages.recharges.auto.plafond")}</span>
                      <input
                        inputMode="decimal"
                        value={plafond}
                        onChange={(e) => setPlafond(e.target.value)}
                        className={champ}
                      />
                    </label>
                    <button
                      type="button"
                      className="btn"
                      style={{ width: "auto" }}
                      disabled={regler.isPending || palierAuto === "" || plafond.trim() === ""}
                      onClick={() => regler.mutate(true)}
                    >
                      {t("pme.reglages.recharges.auto.activer")}
                    </button>
                    {palierAuto === "" || plafond.trim() === "" ? (
                      <p className="t-body" data-besoin-plafond>
                        {t("pme.reglages.recharges.auto.besoinPlafond")}
                      </p>
                    ) : null}
                  </>
                ) : null}
                {auto.data.active ? (
                  <button
                    type="button"
                    className="btn"
                    style={{ width: "auto" }}
                    disabled={regler.isPending}
                    onClick={() => regler.mutate(false)}
                  >
                    {t("pme.reglages.recharges.auto.arreter")}
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <p className="t-body">{t("common.loading")}</p>
          )}
        </div>
      ) : null}
      {dit}
    </>
  );
}

/**
 * Les recharges de questions à Malica (31 décembre 2026) : les mêmes tuiles et le même paiement que les
 * lectures. La partie ne se montre qu'aux offres à qui la tour en vend, ou à qui il en reste.
 */
export function MesRechargesDeQuestions({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const lots = useQuery({
    queryKey: ["lots-de-questions", pme.tenantId],
    queryFn: () => office().facturation.lotsDeQuestions(pme.tenantId),
    enabled: principal,
  });
  const [retour, setRetour] = useState<string | null>(null);
  /** Le lot touché ; aucun : le deuxième, comme sur la maquette. */
  const [lot, setLot] = useState<string | null>(null);
  const suite = (texte: string) => ({
    onSuccess: async () => {
      setRetour(texte);
      await invalider();
    },
    onError: (e: unknown) => setRetour(refus(e, t)),
  });
  const acheter = useGesteUnique({
    mutationFn: (n: number) => office().facturation.acheterLotDeQuestions(n, pme.tenantId),
    ...suite(t("pme.reglages.recharges.aRegler")),
  });
  const retirer = useGesteUnique({
    mutationFn: (id: string) => office().facturation.retirerRecharge(id),
    ...suite(t("pme.reglages.recharges.retiree")),
  });

  const { lots: enVente, miens } = lots.data ?? { lots: [], miens: [] };
  if (enVente.length === 0 && miens.length === 0) return <NonLu lectures={[lots]} />;
  const choisi = enVente.find((l) => String(l.questions) === lot) ?? enVente[1] ?? enVente[0];
  return (
    <div className="rg-partie" data-recharges-de-questions>
      {children}
      {miens.length === 0 ? (
        <p className="t-body">{t("pme.reglages.recharges.aucune")}</p>
      ) : (
        miens.map((r) => (
          <LigneDeReserve
            key={r.recharge_id}
            id={r.recharge_id}
            reste={t("pme.reglages.recharges.reste.sansDateLimite", {
              restantes: r.restantes,
              lectures: r.questions,
            })}
            aPayer={r.payee ? null : t("pme.reglages.questions.aPayer")}
            laquelle={t("pme.reglages.questions.retirer", { count: r.questions })}
            occupe={retirer.isPending}
            retirer={() => retirer.mutate(r.recharge_id)}
          />
        ))
      )}
      {choisi ? (
        <>
          <TuilesDePaliers
            titre={t("pme.reglages.questions")}
            unite={t("pme.reglages.questions.unite")}
            tuiles={enVente.map((l) => ({
              cle: String(l.questions),
              nombre: l.questions,
              prix_ht: l.prix_ht,
            }))}
            choisie={String(choisi.questions)}
            choisir={setLot}
          />
          <button
            type="button"
            className="btn mt-3"
            disabled={acheter.isPending}
            onClick={() => acheter.mutate(choisi.questions)}
          >
            {t("pme.reglages.questions.acheter", {
              count: choisi.questions,
              prix: aLEchelle(choisi.prix_ht),
              devise: pme.currency,
            })}
          </button>
        </>
      ) : null}
      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------- les propriétaires */

/**
 * « Transmettre le rôle de propriétaire principal » — toujours là pour le
 * propriétaire principal (demande du 6 décembre 2026), le bouton d'abord.
 *
 * Ouvert, il propose les autres propriétaires de la société ouverte, avec la
 * confirmation en deux temps. S'il n'y en a aucun, il le dit en une phrase et
 * renvoie à l'invitation unique de l'écran (`onInviter`), le rôle
 * « Propriétaire » déjà choisi : on ne transmet qu'à un propriétaire. Sans
 * `onInviter` (offre sans places), la phrase seule : la carte verrouillée,
 * plus haut, nomme l'offre qui ouvre les places.
 */
export function MesProprietaires({ onInviter }: { onInviter?: (() => void) | undefined }) {
  const { t } = useI18n();
  const pme = usePme();
  const principal = useEstPrincipal();
  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  const sieges = useQuery({
    queryKey: ["forfait-sieges", pme.tenantId],
    queryFn: () => office().facturation.sieges(pme.tenantId),
    enabled: principal,
    retry: false,
  });
  const [ouvert, setOuvert] = useState(false);
  const [retour, setRetour] = useState<string | null>(null);

  // Après une transmission, la personne n'est plus principale : le verdict reste dit.
  if (!principal) {
    return retour ? (
      <p className="t-body" aria-live="polite">
        {retour}
      </p>
    ) : null;
  }

  const moi = compte.data?.id ?? null;
  const lus = compte.data !== undefined && sieges.data !== undefined;
  const autres = (sieges.data ?? []).filter(
    (s) => s.role === "dirigeant" && s.tenant_id === pme.tenantId && s.user_id !== moi,
  );

  return (
    <>
      <div className="card" data-transmettre>
        {/* Ouvert, le panneau a son geste principal (« Transmettre à … ») : le bouton qui l'a
            ouvert devient « Annuler », en contour. */}
        <button
          type="button"
          className={ouvert ? "btn btn-sec" : "btn"}
          aria-expanded={ouvert}
          onClick={() => (setOuvert(!ouvert), setRetour(null))}
        >
          {t(ouvert ? "common.cancel" : "pme.reglages.proprietaires.transmettre")}
        </button>
        {ouvert ? <NonLu lectures={[compte, sieges]} /> : null}
        {ouvert ? (
          sieges.isPending || compte.isPending ? (
            <p className="t-body">{t("common.loading")}</p>
          ) : !lus ? null : autres.length > 0 ? (
            <>
              {autres.map((s) => (
                <TransmettreLeRole
                  key={s.user_id}
                  tenantId={pme.tenantId}
                  userId={s.user_id}
                  nom={s.nom ?? s.email ?? s.user_id}
                  onRetour={(r) => (setRetour(r), r && setOuvert(false))}
                />
              ))}
              <p className="t-body mt-2">{t("pme.reglages.proprietaires.transmettre.sous")}</p>
            </>
          ) : (
            <>
              {onInviter ? (
                <button type="button" className="btn mt-2" onClick={onInviter}>
                  {t("pme.reglages.proprietaires.inviter")}
                </button>
              ) : null}
              <p className="t-body mt-2">{t("pme.reglages.proprietaires.dabord")}</p>
            </>
          )
        ) : null}
      </div>
      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </>
  );
}

/**
 * Le geste de la transmission, en deux temps : « Transmettre à {nom} », puis
 * « Confirmer : {nom} devient propriétaire principal ». Le seul endroit qui
 * appelle `transmettreLicence` : le bloc « Transmettre le rôle » et la fiche
 * d'un propriétaire, dans « Utilisateurs », le portent tous deux. La base
 * décide (`licence_transmettre`) : le titulaire seul, vers un propriétaire
 * d'une société de la licence. Le verdict remonte (`onRetour`) : il se dit
 * encore quand ce bouton a disparu avec le rôle transmis.
 */
export function TransmettreLeRole({
  tenantId,
  userId,
  nom,
  libelle,
  onRetour,
}: {
  tenantId: string;
  userId: string;
  nom: string;
  /** Le premier temps, quand l'écran nomme déjà la personne (sa fiche). */
  libelle?: string | undefined;
  /** Le verdict à dire, ou `null` quand le geste s'arme. */
  onRetour: (texte: string | null) => void;
}) {
  const { t } = useI18n();
  const invalider = useRelireLAbonnement();
  const [armee, setArmee] = useState(false);
  const transmettre = useMutation({
    mutationFn: () => office().facturation.transmettreLicence(tenantId, userId),
    onSuccess: async () => {
      setArmee(false);
      onRetour(t("pme.reglages.proprietaires.transmis", { nom }));
      await invalider();
    },
    onError: (e: unknown) => {
      setArmee(false);
      onRetour(refus(e, t));
    },
  });
  return (
    <button
      type="button"
      className="btn mt-2"
      disabled={transmettre.isPending}
      onClick={() => (armee ? transmettre.mutate() : (setArmee(true), onRetour(null)))}
    >
      {armee
        ? t("pme.reglages.proprietaires.transmettre.confirmer", { nom })
        : (libelle ?? t("pme.reglages.proprietaires.transmettre.a", { nom }))}
    </button>
  );
}

/* ------------------------------------------------------------- à régler */

/**
 * Ce qui reste à payer — une montée, un renouvellement dû, des recharges — et UN geste par
 * licence qui paie tout (décision du CEO du 6 décembre 2026).
 *
 * Un bloc par licence du propriétaire principal, titré par ses sociétés : une licence ne se paie
 * jamais avec une autre (une facture par licence). Le total du bouton est celui que la base
 * chiffre (`reglementsAPayer`) : plusieurs opérations font UN règlement, une facture, un seul
 * timbre — l'écran n'additionne rien. Les opérations restent listées, sans bouton chacune ; le
 * bouton prépare le règlement (`payerLaLicence`) et mène à la page de paiement.
 *
 * Au retour de la page du prestataire, l'adresse porte `?paiement=<id>` : on demande alors à
 * l'API de demander au PRESTATAIRE où en est le paiement. En staging, `&simulateur=1` montre les
 * deux boutons du simulateur à la place d'une vraie page de carte.
 */
export function ARegler() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const reglements = useQuery({
    queryKey: ["reglements-a-payer"],
    queryFn: () => office().facturation.reglementsAPayer(),
    enabled: principal,
    retry: false,
  });
  const paiements = useQuery({
    queryKey: ["mes-paiements"],
    queryFn: () => office().facturation.mesPaiements(),
    enabled: principal,
    retry: false,
  });
  const { revenu, simulateur, simuler, retour } = useRetourDuPrestataire(principal, OU, invalider);
  const [erreur, setErreur] = useState<string | null>(null);
  const payer = useMutation({
    mutationFn: (licenceId: string) => office().facturation.payerLaLicence(licenceId),
    onSuccess: (p) => {
      setErreur(null);
      void navigate({ to: "/pme/payer/$paiementId", params: { paiementId: p.paiement_id } });
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  if (!principal) return null;
  const blocs = reglements.data ?? [];
  const nonLu = <NonLu lectures={blocs.length > 0 ? [reglements, paiements] : [reglements]} />;
  if (blocs.length === 0 && !retour) return nonLu;
  // Tout est réglé : le verdict du prestataire seul, sans « 0 opération en attente » (recette du
  // 11 novembre 2026, 3.5).
  if (blocs.length === 0) {
    return (
      <>
        {nonLu}
        <p className="t-body" aria-live="polite" data-a-regler>
          {retour}
        </p>
      </>
    );
  }
  const parId = new Map((paiements.data ?? []).map((p) => [p.paiement_id, p]));

  return (
    <div className="grid gap-3" data-a-regler>
      {nonLu}
      {blocs.map((b) => {
        const lignes = b.membres.flatMap((id) => parId.get(id) ?? []);
        return (
          <div key={b.licence_id} className="regler" data-licence={b.licence_id}>
            <div className="hd">
              <i aria-hidden>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <rect x="3.5" y="6" width="17" height="12.5" rx="2.5" />
                  <path d="M3.5 10h17M7.5 15h3" strokeLinecap="round" />
                </svg>
              </i>
              <span className="bd">
                <b>
                  {b.societes?.length
                    ? new Intl.ListFormat(locale, { type: "conjunction" }).format(b.societes)
                    : t("pme.reglages.paiement.titre")}
                </b>
                <span>{t("pme.reglages.paiement.combien", { count: b.membres.length })}</span>
              </span>
              <span className="tot">
                {montant(b.montant_ttc, locale)}
                <small>{t("pme.reglages.paiement.ttc", { devise: b.devise })}</small>
              </span>
            </div>
            {lignes.map((p) => (
              <div key={p.paiement_id} className="ln" data-paiement={p.paiement_id}>
                <b>{libelleDuPaiement(p, t, locale)}</b>
                <span className="mt">
                  {montantEtDevise(montant(p.montant_ttc, locale), p.devise)}
                </span>
                {p.etat === "non_abouti" ? (
                  <p className="warn" data-non-abouti>
                    {t("pme.reglages.paiement.nonAbouti")}
                  </p>
                ) : null}
                {/* Le verdict qu'on vient de recevoir se dit une fois, sous la carte. */}
                {p.etat === "refuse" && !(retour && revenu === p.paiement_id) ? (
                  <p className="refus">{t("pme.reglages.paiement.refuse")}</p>
                ) : null}
              </div>
            ))}
            {/* Ce bloc n'existe que sur le web et la PWA (`COMMERCE`). */}
            <button
              type="button"
              className="btn"
              data-payer-la-licence
              disabled={payer.isPending}
              aria-busy={payer.isPending || undefined}
              onClick={() => payer.mutate(b.licence_id)}
            >
              {t("arrivee.payer.bouton", {
                montant: montant(b.montant_ttc, locale),
                devise: b.devise,
              })}
            </button>
          </div>
        );
      })}
      {simulateur && revenu ? (
        <div className="acts" data-simulateur>
          <span className="t-body">{t("pme.reglages.paiement.simulateur")}</span>
          <button
            type="button"
            className="btn"
            disabled={simuler.isPending}
            onClick={() => simuler.mutate({ id: revenu, decision: "paye" })}
          >
            {t("pme.reglages.paiement.simuler.payer")}
          </button>
          <button
            type="button"
            className="btn btn-sec"
            disabled={simuler.isPending}
            onClick={() => simuler.mutate({ id: revenu, decision: "refuse" })}
          >
            {t("pme.reglages.paiement.simuler.refuser")}
          </button>
        </div>
      ) : null}
      {erreur ? (
        <p className="t-body" role="alert">
          {erreur}
        </p>
      ) : null}
      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Vos factures — et le paiement en ligne de ce qui reste dû (23 octobre 2026).
 *
 * Décisions de Wissem : on paie le RESTE DÛ, en entier ; le paiement s'inscrit
 * sur la facture dès que le prestataire le confirme ; une licence suspendue
 * pour impayé reprend d'elle-même quand plus aucune facture n'est en retard.
 * L'écran ne calcule rien : l'état et le reste dû viennent de
 * `facturation.encours_v`, le montant du paiement de la base. « Payer » mène à
 * la page de choix du moyen, comme tout paiement en ligne.
 *
 * Web et PWA seulement : ce bloc est rendu sous `COMMERCE`.
 *
 * Chaque facture se télécharge en PDF (23 novembre 2026) : la même mise en page que la tour,
 * depuis la même lecture, sous la RLS du titulaire (`useTelechargerLaFacture`).
 *
 * Chaque facture montre sa première page et s'envoie à la lecture de la société facturée, où
 * elle est une charge (6 décembre 2026, `facture-vers-la-lecture.tsx`) : une facture, une pièce,
 * qui paraît ensuite dans la bibliothèque comme toute pièce.
 *
 * Rangées (le CEO, 6 décembre 2026) : la plus récente devant, par année (avec son total TTC)
 * puis par mois ; deux rangées de pilules filtrent le paiement et la lecture (`lib/mes-factures`).
 * Un avoir a sa carte, négative, qui dit la facture qu'il corrige ; le total de l'année est net.
 * Chaque carte : la miniature, l'offre ou l'objet, la pastille d'état, le montant TTC, le
 * numéro, puis « Lecture » et « PDF » — et « Payer » tant qu'il reste dû.
 */
export function MesFactures() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const pme = usePme();
  const principal = useEstPrincipal();
  const catalogue = useCatalogueDesOffres().data;
  const [erreur, setErreur] = useState<string | null>(null);
  const [paiement, setPaiement] = useState<FiltreDePaiement>("toutes");
  const [lecture, setLecture] = useState<FiltreDeLecture | null>(null);
  const { telecharger, erreur: erreurDuPdf } = useTelechargerLaFacture();
  const factures = useQuery({
    queryKey: ["mes-factures"],
    queryFn: () => office().facturation.mesFactures(),
    enabled: principal,
    retry: false,
  });
  const solde = useQuery({
    queryKey: ["mon-solde"],
    queryFn: () => office().facturation.monSolde(),
    enabled: principal,
    retry: false,
  });
  const payer = useMutation({
    mutationFn: (factureId: string) => office().facturation.payerFacture(factureId),
    onSuccess: async (p) => {
      // La page de choix lit `mes-paiements` : le paiement neuf doit y être
      // avant d'y arriver, sinon elle dirait « rien à régler ».
      await qc.invalidateQueries({ queryKey: ["mes-paiements"] });
      await navigate({ to: "/pme/payer/$paiementId", params: { paiementId: p.paiement_id } });
    },
    onError: (e: unknown) => setErreur(refus(e, t)),
  });

  if (!principal) return pme.forfait.illisible ? <AbonnementNonLu tenantId={pme.tenantId} /> : null;
  if (!factures.data) {
    return factures.isPending ? (
      <p className="t-body">{t("common.loading")}</p>
    ) : (
      <NonLu lectures={[factures]} />
    );
  }

  const toutes = factures.data;
  const compte = compterLesFactures(toutes, paiement, lecture);
  const annees = rangerLesFactures(toutes, paiement, lecture);
  const entier = new Intl.NumberFormat(langueDesNombres(locale));
  const nomDuMois = new Intl.DateTimeFormat(langueDesNombres(locale), {
    month: "long",
    timeZone: "UTC",
  });
  const puce = (actif: boolean, libelle: string, n: number, choisir: () => void) => (
    <button type="button" aria-pressed={actif} onClick={choisir}>
      {libelle} <i>{entier.format(n)}</i>
    </button>
  );

  return (
    <div data-mes-factures>
      <div className="sec">
        <h2>{t("pme.reglages.factures.titre")}</h2>
      </div>
      <NonLu lectures={[factures, solde]} />
      {/* Vide, le bloc reste : il dit où la première facture arrivera (B-10). */}
      {toutes.length === 0 ? <p className="t-body">{t("pme.reglages.factures.vide")}</p> : null}
      {solde.data ? (
        <p className="mt" data-solde-createur role="status">
          {t("pme.reglages.factures.solde", {
            montant: montant(solde.data.solde, locale),
            devise: solde.data.devise ?? "",
          })}
          {solde.data.avoirs.length > 0
            ? ` ${t("pme.reglages.factures.solde.avoirs", {
                numeros: solde.data.avoirs.map(isoleEnLtr).join(", "),
              })}`
            : ""}
        </p>
      ) : null}
      {toutes.length > 0 ? (
        <>
          <div
            className="puces"
            role="group"
            aria-label={t("pme.reglages.factures.filtre.paiement")}
            data-filtre-paiement
          >
            {puce(
              paiement === "toutes",
              t("pme.reglages.factures.filtre.toutes"),
              compte.toutes,
              () => setPaiement("toutes"),
            )}
            {puce(
              paiement === "a_payer",
              t("pme.reglages.factures.filtre.aPayer"),
              compte.a_payer,
              () => setPaiement("a_payer"),
            )}
            {puce(
              paiement === "payees",
              t("pme.reglages.factures.filtre.payees"),
              compte.payees,
              () => setPaiement("payees"),
            )}
          </div>
          <div
            className="puces"
            role="group"
            aria-label={t("pme.reglages.factures.filtre.lecture")}
            data-filtre-lecture
          >
            {/* Une pilule de lecture se retouche pour se défaire : la rangée n'a pas de « toutes ». */}
            {puce(
              lecture === "non_lues",
              t("pme.reglages.factures.filtre.nonLues"),
              compte.non_lues,
              () => setLecture(lecture === "non_lues" ? null : "non_lues"),
            )}
            {puce(
              lecture === "envoyees",
              t("pme.reglages.factures.filtre.envoyees"),
              compte.envoyees,
              () => setLecture(lecture === "envoyees" ? null : "envoyees"),
            )}
          </div>
          {annees.length === 0 ? (
            <p className="t-body">{t("pme.reglages.factures.filtre.aucune")}</p>
          ) : null}
        </>
      ) : null}
      {annees.map((a) => (
        <section key={a.annee} className="fac-annee" data-annee={a.annee}>
          <h3>
            <span>{a.annee}</span>
            <span className="mt">
              {t("pme.reglages.factures.annee.total", {
                total: a.totaux
                  .map((x) => isoleEnLtr(montantEtDevise(montant(x.total, locale), x.devise)))
                  .join(" · "),
              })}
            </span>
          </h3>
          {a.mois.map((m) => (
            <div key={m.mois} className="fac-mois" data-mois={m.mois}>
              <h4>{nomDuMois.format(new Date(`${m.mois}-01T00:00:00Z`))}</h4>
              <div className="fac-cartes">
                {m.factures.map((f) => {
                  const due = estAPayer(f);
                  return (
                    <div
                      key={f.facture_id}
                      className="fac"
                      data-facture={f.facture_id}
                      data-etat={f.etat}
                    >
                      <ApercuDeFacture factureId={f.facture_id} />
                      <span className="bd">
                        {/* L'offre, sinon la première ligne de la facture ; sans l'une ni
                            l'autre, le numéro dessous suffit — il ne se répète pas. */}
                        {f.offre_code || f.objet ? (
                          <b>{f.offre_code ? libelleDOffre(catalogue, f.offre_code) : f.objet}</b>
                        ) : null}
                        <span
                          className="pastille"
                          data-ton={f.etat ? TON_DE_L_ETAT[f.etat] : "neutre"}
                        >
                          {t(f.etat ? ETAT_DE_FACTURE[f.etat] : "pme.reglages.factures.etat.avoir")}
                        </span>
                        <span className="mt gros" dir="ltr">
                          {montantEtDevise(montant(f.montant_ttc, locale), f.devise)}
                        </span>
                        <span className="no">{f.numero}</span>
                        {f.origine_numero && f.origine_le ? (
                          <span data-corrige>
                            {t("pme.reglages.factures.corrige", {
                              numero: isoleEnLtr(f.origine_numero),
                              date: jourOuInstant(f.origine_le, locale, {
                                day: "2-digit",
                                month: "2-digit",
                                year: "numeric",
                              }),
                              motif: f.motif ?? "",
                            })}
                          </span>
                        ) : null}
                        {f.avoirs.length > 0 ? (
                          <span data-corrigee-par>
                            {t("pme.reglages.factures.corrigee_par", {
                              numeros: f.avoirs.map(isoleEnLtr).join(", "),
                            })}
                          </span>
                        ) : null}
                      </span>
                      <span className="acts">
                        {due ? (
                          <button
                            type="button"
                            className="btn"
                            aria-label={t("pme.reglages.factures.reste", {
                              montant: montant(f.reste_du, locale),
                              devise: f.devise,
                            })}
                            disabled={payer.isPending}
                            onClick={() => payer.mutate(f.facture_id)}
                          >
                            {t("pme.reglages.paiement.payer")}
                          </button>
                        ) : null}
                        <EnvoyerALaLecture facture={f} />
                        <button
                          type="button"
                          className="btn btn-sec"
                          aria-label={t("pme.reglages.factures.telecharger", { numero: f.numero })}
                          title={t("pme.reglages.factures.telecharger", { numero: f.numero })}
                          disabled={telecharger.isPending}
                          onClick={() => telecharger.mutate({ factureId: f.facture_id })}
                        >
                          {t("pme.reglages.factures.pdf")}
                        </button>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      ))}
      {erreur || erreurDuPdf ? (
        <p className="refus" role="alert">
          {erreur ?? erreurDuPdf}
        </p>
      ) : null}
      {telecharger.data ? (
        <p className="mt" aria-live="polite">
          {t("pme.reglages.factures.enregistree", { chemin: telecharger.data })}
        </p>
      ) : null}
    </div>
  );
}

/** L'abonnement lui-même ne se lit pas : la page le dit, au lieu de rester vide. */
function AbonnementNonLu({ tenantId }: { tenantId: string }) {
  return <NonLu lectures={[useForfait(tenantId)]} />;
}

/** La teinte de la pastille d'état : un seul sens par couleur (succès, alerte, erreur). */
const TON_DE_L_ETAT: Record<EtatDeFacture, "succes" | "alerte" | "erreur" | "neutre"> = {
  payee: "succes",
  a_echoir: "alerte",
  partielle: "alerte",
  en_retard: "erreur",
  annulee: "neutre",
  irrecouvrable: "neutre",
};
