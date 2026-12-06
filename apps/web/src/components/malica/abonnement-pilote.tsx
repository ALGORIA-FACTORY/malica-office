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
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { ApercuDeFacture, EnvoyerALaLecture } from "@/components/malica/facture-vers-la-lecture";
import { usePme } from "@/components/malica/pme-context";
import { usePrix } from "@/hooks/use-decimales";
import { useRelireLAbonnement } from "@/hooks/use-relire-l-abonnement";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useTelechargerLaFacture } from "@/hooks/use-telecharger-la-facture";
import { useRetourDuPrestataire } from "@/hooks/use-paiement-en-ligne";
import {
  libelleDOffre,
  offreQuiPermetDeRecharger,
  useCatalogueDesOffres,
} from "@/hooks/use-offres";
import { useI18n, type MessageKey } from "@/i18n";
import { dateEnLettres, montant, montantEtDevise, quantite } from "@/lib/lisible";
import { ETAT_DE_FACTURE, libelleDuPaiement, paiementOuvert } from "@/lib/paiement";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { sommeDecimale } from "@malica/socle/somme-decimale";
import { texteDeLErreur, vientDeNous } from "@/lib/erreur-lisible";
import { cn } from "@/lib/utils";
import { lireUnRefus } from "@malica/socle/refus-a-dire";
import { office } from "@/verticals/malica-office/composition";
import type { OffreDeLaGrille } from "@malica/socle/ports/repositories";

const OU = "components/malica/abonnement-pilote";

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

/**
 * Le propriétaire principal. La base le dit (`titulaire`) : le prix ne suffit
 * plus, puisqu'il est nul quand la comptabilité a choisi l'abonnement.
 */
function useEstPrincipal(): boolean {
  const pme = usePme();
  return pme.forfait.ligne?.titulaire === true;
}

/* ------------------------------------------------------------------ le nom */

export function MonNom() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
  });
  const [prenom, setPrenom] = useState("");
  const [nom, setNom] = useState("");
  const [retour, setRetour] = useState<string | null>(null);
  const [edition, setEdition] = useState(false);

  useEffect(() => {
    if (profil.data && !edition) {
      setPrenom(profil.data.prenom ?? "");
      setNom(profil.data.nom ?? "");
    }
  }, [profil.data, edition]);

  const ecrire = useMutation({
    mutationFn: () => office().identity.ecrireMonProfil(prenom, nom),
    onSuccess: async (enregistre) => {
      setRetour(t("pme.reglages.profil.enregistre"));
      qc.setQueryData(["mon-profil"], enregistre);
      setEdition(false);
      await qc.invalidateQueries({ queryKey: ["compte"] });
    },
    onError: (e: unknown) => setRetour(refus(e, t)),
  });

  const champ = "h-[46px] min-w-0 flex-1 border border-line-strong bg-transparent px-3 text-[14px]";
  /*
   * Posé DANS la carte du compte, pas à côté : le nom et l'adresse sont la
   * même personne, et deux cartes pour elle se lisaient comme deux comptes.
   */
  return (
    <div className="mt-3">
      {/* L'explication (« votre prénom vous salue… ») est dans le ⓘ de « Compte ». */}
      {profil.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : profil.isError ? (
        <p role="alert">{refus(profil.error, t)}</p>
      ) : !edition ? (
        // Le nom se lit dans la tête du profil, juste au-dessus : ici, le geste.
        <button
          type="button"
          className="btn btn-sec"
          onClick={() => {
            setRetour(null);
            setEdition(true);
          }}
        >
          {t("pme.reglages.profil.editer")}
        </button>
      ) : (
        <div className="grid gap-2">
          <input
            disabled={ecrire.isPending}
            value={prenom}
            onChange={(e) => setPrenom(e.target.value)}
            placeholder={t("pme.reglages.profil.prenom")}
            aria-label={t("pme.reglages.profil.prenom")}
            autoComplete="given-name"
            className={champ}
          />
          <input
            disabled={ecrire.isPending}
            value={nom}
            onChange={(e) => setNom(e.target.value)}
            placeholder={t("pme.reglages.profil.nom")}
            aria-label={t("pme.reglages.profil.nom")}
            autoComplete="family-name"
            className={champ}
          />
          <button
            type="button"
            className="btn"
            style={{ width: "auto" }}
            disabled={ecrire.isPending}
            onClick={() => ecrire.mutate()}
          >
            {t("pme.reglages.profil.enregistrer")}
          </button>
          <button
            type="button"
            className="btn sec"
            style={{ width: "auto" }}
            disabled={ecrire.isPending}
            onClick={() => {
              setEdition(false);
              setRetour(null);
            }}
          >
            {t("common.cancel")}
          </button>
        </div>
      )}
      {retour ? (
        <p className="t-body" role={ecrire.isError ? "alert" : "status"} aria-live="polite">
          {retour}
        </p>
      ) : null}
    </div>
  );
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
  if (lignes.length === 0 && !d && !retour) return null;
  return (
    // `.org` porte la typographie des propositions (`.mn`) et leurs boutons (`.acts`).
    <div className="org mt-3">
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
 * `offreSuggeree` : l'offre cliquée sur le site, à l'étape « Votre forfait » de l'arrivée. Sa
 * carte s'ouvre ARMÉE — devis affiché, bouton « Confirmer » — sans rien souscrire : le second
 * geste reste celui de la personne. Une offre absente de la grille, courante ou empêchée ne
 * s'arme pas (la base en décide, l'écran ne la devine pas). `onChoisie` dit qu'un changement
 * a abouti, pour que l'arrivée oublie la suggestion.
 */
export function ChangerDOffre({
  offreSuggeree = null,
  onChoisie,
}: { offreSuggeree?: string | null; onChoisie?: (code: string) => void } = {}) {
  const navigate = useNavigate();
  const catalogue = useCatalogueDesOffres().data;
  const { t, locale } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const offres = useQuery({
    queryKey: ["mes-offres", pme.tenantId],
    queryFn: () => office().facturation.mesOffres(pme.tenantId),
    enabled: principal,
    retry: false,
  });
  const [armee, setArmee] = useState<string | null>(null);
  // La suggestion ne s'applique qu'une fois, à la première grille lue : un geste de la
  // personne (désarmer, armer une autre offre) n'est jamais repris par elle.
  const suggestionAppliquee = useRef(false);
  useEffect(() => {
    if (suggestionAppliquee.current || !offreSuggeree || !offres.data) return;
    suggestionAppliquee.current = true;
    const o = offres.data.find((x) => x.code === offreSuggeree);
    if (o && !o.courant && !o.empechement) setArmee(o.code);
  }, [offreSuggeree, offres.data]);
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
      setRetour({ offre: code, texte, refus: false });
      await descente.refetch();
      await invalider();
    },
    onError: (e: unknown, code) => {
      setArmee(null);
      setRetour({ offre: code, texte: refus(e, t), refus: true });
    },
  });

  if (!principal) {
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

  return (
    <div className="grid gap-2">
      {descente.data ? (
        <div className="card" data-descente-programmee role="status">
          <p className="t-body">
            {t("pme.reglages.offres.descenteEnAttente", {
              offre: libelleDOffre(catalogue, descente.data.offre),
              date: dateEnLettres(descente.data.le, locale),
            })}
          </p>
          <button
            type="button"
            className="btn btn-sec"
            disabled={annuler.isPending}
            onClick={() => annuler.mutate()}
          >
            {t("pme.reglages.offres.descenteAnnuler")}
          </button>
        </div>
      ) : null}
      {comptabilite ? (
        <p className="t-body">{t("pme.reglages.offres.complement", { comptabilite })}</p>
      ) : null}
      {/*
       * L'offre en cours ne se répète pas ici : la carte « L'abonnement »,
       * juste au-dessus, la porte déjà avec son prix. La relister faisait deux
       * fois la même carte sur le même écran (relevé le 19 octobre).
       */}
      {(offres.data ?? [])
        // Sous l'offre que la comptabilité a choisie, rien ne se propose : ces
        // offres ne s'affichent pas (décision du 8 novembre 2026), plutôt qu'une
        // phrase qui dirait pourquoi on ne peut pas les prendre.
        .filter((o) => !o.courant && o.empechement !== "choisi_par_la_comptabilite")
        .map((o) => {
          const bloque = o.empechement ? EMPECHEMENTS[o.empechement] : undefined;
          return (
            <div
              key={o.code}
              className={cn("offre", armee === o.code && "arme")}
              data-offre={o.code}
              data-courant={o.courant}
            >
              <div className="hd">
                <b>{o.libelle}</b>
                {o.prix_mensuel_ht !== null ? (
                  <span className="px">
                    {comptabilite ? "+ " : null}
                    {aLEchelle(o.prix_mensuel_ht)}
                    <small>{t("pme.reglages.abo.parMois", { devise: pme.currency })}</small>
                  </span>
                ) : null}
              </div>
              <p>{ligne(o)}</p>
              {/* Le TTC vient de la base, par la fiscalité de la facture (R4). */}
              {o.prix_ttc !== null ? (
                <p>
                  {t("pme.reglages.offres.ttc", {
                    prix: aLEchelle(o.prix_ttc),
                    devise: pme.currency,
                  })}
                </p>
              ) : null}
              {armee === o.code &&
              devis.data?.rien_a_regler &&
              devis.data.prix_plein_ttc != null ? (
                <p className="t-body" data-devis-de-montee aria-live="polite">
                  {t("pme.reglages.offres.devis.rien", {
                    offre: o.libelle,
                    au: dateEnLettres(devis.data.au, locale),
                    plein: aLEchelle(devis.data.prix_plein_ttc),
                    devise: pme.currency,
                  })}
                </p>
              ) : armee === o.code &&
                devis.data?.a_regler_ttc != null &&
                devis.data.prix_plein_ttc != null ? (
                <p className="t-body" data-devis-de-montee aria-live="polite">
                  {devis.data.du && devis.data.au
                    ? t("pme.reglages.offres.devis.periode", {
                        ttc: aLEchelle(devis.data.a_regler_ttc),
                        du: dateEnLettres(devis.data.du, locale),
                        au: dateEnLettres(devis.data.au, locale),
                        plein: aLEchelle(devis.data.prix_plein_ttc),
                        devise: devis.data.devise ?? pme.currency,
                      })
                    : t(
                        (devis.data.timbre ?? 0) > 0
                          ? "pme.reglages.offres.devis.timbre"
                          : "pme.reglages.offres.devis",
                        {
                          ttc: aLEchelle(devis.data.a_regler_ttc),
                          jours: String(devis.data.jours_restants),
                          total: String(devis.data.jours_du_mois),
                          plein: aLEchelle(devis.data.prix_plein_ttc),
                          devise: devis.data.devise ?? pme.currency,
                        },
                      )}
                </p>
              ) : null}
              {o.empechement ? (
                <p>{bloque ? t(bloque) : null}</p>
              ) : (
                <button
                  type="button"
                  className={cn("btn", armee !== o.code && "btn-sec")}
                  disabled={changer.isPending}
                  onClick={() =>
                    armee === o.code ? changer.mutate(o.code) : (setArmee(o.code), setRetour(null))
                  }
                >
                  {armee === o.code
                    ? t("pme.reglages.offres.confirmer", { offre: o.libelle })
                    : t("pme.reglages.offres.passer", { offre: o.libelle })}
                </button>
              )}
              {retour?.offre === o.code ? (
                <p
                  className={retour.refus ? "warn" : "t-body"}
                  role={retour.refus ? "alert" : "status"}
                  data-retour-de-l-offre
                >
                  {retour.texte}
                </p>
              ) : null}
            </div>
          );
        })}
      {offres.error ? <p className="warn">{refus(offres.error, t)}</p> : null}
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
  const choisie = choix ?? suggeree?.code ?? courante?.code ?? null;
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
        <p className="arv-msg">{t("pme.reglages.offres.principalSeul")}</p>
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
  const aRegler = devis.data?.a_regler_ttc ?? offre?.prix_ttc ?? null;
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
      {offres.error ? (
        <p className="arv-msg" data-ton="erreur" role="alert">
          {refus(offres.error, t)}
        </p>
      ) : null}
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

  return (
    <div className="card" data-resiliation>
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
          className="btn btn-sec"
          onClick={() => {
            setArmee(true);
            setRetour(null);
          }}
        >
          {t("pme.reglages.resilier")}
        </button>
      )}
      {retour ? (
        <p className={retour.refus ? "warn" : "t-body"} role={retour.refus ? "alert" : "status"}>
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
  const annuel = useQuery({
    queryKey: ["mon-annuel", pme.tenantId],
    queryFn: () => office().facturation.monAnnuel(pme.tenantId),
    enabled: principal,
  });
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
          prix: p.prix_mensuel_ht,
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

/* ----------------------------------------------------------- les recharges */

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
    queryKey: ["mes-recharges"],
    queryFn: () => office().facturation.mesRecharges(),
    enabled: principal,
    retry: false,
  });
  const auto = useQuery({
    queryKey: ["recharge-automatique"],
    queryFn: () => office().facturation.maRechargeAutomatique(),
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
      setPlafond(auto.data.plafond_mois_ht ?? "");
    }
  }, [auto.data]);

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

  const offre = pme.forfait.ligne?.offre ?? null;
  const liste = [...(paliers.data ?? [])].sort((a, b) => a.rang - b.rang);
  const libelleDu = (code: string | null) =>
    liste.find((p) => p.code === code)
      ? t("pme.reglages.recharges.palier", { n: liste.find((p) => p.code === code)!.lectures })
      : (code ?? "");
  const champ = "h-[46px] min-w-0 flex-1 border border-line-strong bg-transparent px-3 text-[14px]";

  // Les recharges achetées, utilisables ou non : une recharge payée ne
  // disparaît jamais de l'écran (recette du 11 novembre, 1.5).
  const reserve =
    (miennes.data ?? []).length === 0 ? (
      <p className="t-body">{t("pme.reglages.recharges.aucune")}</p>
    ) : (
      (miennes.data ?? []).map((r) => (
        <div key={r.recharge_id} className="reserve" data-recharge={r.recharge_id}>
          <span className="bd">
            <u>{t("pme.reglages.recharges.miennes")}</u>
            <b>
              {r.expire_le === null
                ? t("pme.reglages.recharges.reste.sansDateLimite", {
                    restantes: r.restantes,
                    lectures: r.lectures,
                  })
                : t("pme.reglages.recharges.reste", {
                    restantes: r.restantes,
                    lectures: r.lectures,
                    date: dateEnLettres(r.expire_le, locale),
                  })}
            </b>
          </span>
          {!r.payee ? (
            <span data-a-payer>{t("pme.reglages.recharges.aPayer")}</span>
          ) : r.gelee || r.expiree ? (
            <span>
              {r.gelee ? t("pme.reglages.recharges.gelee") : t("pme.reglages.recharges.expiree")}
            </span>
          ) : null}
        </div>
      ))
    );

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
        {(miennes.data ?? []).length > 0 ? reserve : null}
      </>
    );
  }

  /*
   * La réserve d'abord, puis les paliers en tuiles — on en touche une, un seul
   * bouton achète (maquette du 1er novembre 2026). Aucun prix par lecture :
   * l'écran ne calcule pas de prix (R3, R4).
   */
  const choisi = liste.find((p) => p.code === palier) ?? liste[liste.length - 1] ?? null;
  return (
    <>
      {reserve}

      <div className="paliers mt-3" role="group" aria-label={t("pme.reglages.recharges")}>
        {liste.map((p) => (
          <button
            key={p.code}
            type="button"
            data-palier={p.code}
            aria-pressed={choisi?.code === p.code}
            onClick={() => setPalier(p.code)}
          >
            <b>{quantite(String(p.lectures), locale)}</b>
            <span>{t("pme.reglages.recharges.lectures")}</span>
            <em>
              {t("pme.reglages.recharges.prix", {
                prix: aLEchelle(p.prix_ht),
                devise: pme.currency,
              })}
            </em>
          </button>
        ))}
      </div>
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

      <div className="card mt-3">
        <b>{t("pme.reglages.recharges.auto")}</b>
        <p className="t-body">{t("pme.reglages.recharges.auto.sous")}</p>
        <p className="t-body">
          {auto.data?.active
            ? t("pme.reglages.recharges.auto.active", {
                palier: libelleDu(auto.data.recharge_code),
                plafond: auto.data.plafond_mois_ht ?? "",
                devise: pme.currency,
              })
            : t("pme.reglages.recharges.auto.inactive")}
        </p>
        {/* S21 : « active » qui ne peut pas s'acheter se dit, avec sa cause : les lectures s'épuisent. */}
        {auto.data?.active && auto.data.inoperante ? (
          <p className="t-body warn" role="alert" data-auto-inoperante>
            {t("pme.reglages.recharges.auto.inoperante", {
              cause: t(auto.data.inoperante as MessageKey),
            })}
          </p>
        ) : null}
        {/* Payer d'avance (25 novembre 2026) : sans débit automatique (D4), elle ne se règle pas ;
            une recharge déjà active peut toujours s'arrêter. */}
        {!auto.data?.disponible ? (
          <p className="t-body" data-auto-indisponible>
            {t("pme.reglages.recharges.auto.indisponible")}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          {auto.data?.disponible ? (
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
          {auto.data?.active ? (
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
      </div>
      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </>
  );
}

/* --------------------------------------------------------- les propriétaires */

export function MesProprietaires() {
  const { t } = useI18n();
  const pme = usePme();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  const sieges = useQuery({
    queryKey: ["forfait-sieges", pme.tenantId],
    queryFn: () => office().facturation.sieges(pme.tenantId),
    enabled: principal,
    retry: false,
  });
  const [armee, setArmee] = useState<string | null>(null);
  const [retour, setRetour] = useState<string | null>(null);

  /*
   * L'invitation d'un propriétaire est partie dans « Inviter dans mon
   * dossier » (`inviter-dans-mon-dossier.tsx`), le 19 octobre : l'écran en
   * portait trois. Il ne reste ici que ce qui n'existe nulle part ailleurs —
   * transmettre la licence —, et seulement quand il y a quelqu'un à qui la
   * transmettre.
   */
  const transmettre = useMutation({
    mutationFn: (p: { id: string; nom: string }) =>
      office().facturation.transmettreLicence(pme.tenantId, p.id),
    onSuccess: async (_r, p) => {
      setArmee(null);
      setRetour(t("pme.reglages.proprietaires.transmis", { nom: p.nom }));
      await invalider();
    },
    onError: (e: unknown) => {
      setArmee(null);
      setRetour(refus(e, t));
    },
  });

  if (!principal) return null;

  const moi = compte.data?.id ?? null;
  const autres = (sieges.data ?? []).filter(
    (s) => s.role === "dirigeant" && s.tenant_id === pme.tenantId && s.user_id !== moi,
  );

  if (autres.length === 0 && !retour) return null;

  return (
    <>
      <div className="card">
        <b>{t("pme.reglages.proprietaires.transmettre")}</b>
        <p className="t-body">{t("pme.reglages.proprietaires.transmettre.sous")}</p>
        {autres.map((s) => {
          const nom = s.nom ?? s.user_id;
          return (
            <button
              key={s.user_id}
              type="button"
              className="btn mt-2"
              disabled={transmettre.isPending}
              onClick={() =>
                armee === s.user_id
                  ? transmettre.mutate({ id: s.user_id, nom })
                  : (setArmee(s.user_id), setRetour(null))
              }
            >
              {armee === s.user_id
                ? t("pme.reglages.proprietaires.transmettre.confirmer", { nom })
                : t("pme.reglages.proprietaires.transmettre.a", { nom })}
            </button>
          );
        })}
      </div>
      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------- à régler */

/**
 * Ce qui reste à payer — une montée, une recharge — et le geste qui le paie.
 *
 * Une montée ou une recharge s'ouvrent TOUT DE SUITE ; le paiement suit, ici,
 * sans que la personne ait à le chercher : le bloc se place sous l'offre, et
 * il apparaît dès que la base a préparé le montant.
 *
 * Au retour de la page du prestataire, l'adresse porte `?paiement=<id>` : on
 * demande alors à l'API de demander au PRESTATAIRE où en est le paiement. En
 * staging, `&simulateur=1` montre les deux boutons du simulateur à la place
 * d'une vraie page de carte.
 */
export function ARegler() {
  const { t, locale } = useI18n();
  const invalider = useRelireLAbonnement();
  const principal = useEstPrincipal();
  const paiements = useQuery({
    queryKey: ["mes-paiements"],
    queryFn: () => office().facturation.mesPaiements(),
    enabled: principal,
    retry: false,
  });
  const { revenu, simulateur, verifier, simuler, retour } = useRetourDuPrestataire(
    principal,
    OU,
    invalider,
  );

  if (!principal) return null;
  // Ceux de la société : une facture de cabinet se paie depuis la console du cabinet.
  // Ni payé, ni remplacé par un changement d'offre suivant (20261117110000).
  const ouverts = (paiements.data ?? []).filter(paiementOuvert);
  if (ouverts.length === 0 && !retour) return null;
  // Tout est réglé : le verdict du prestataire seul, sans « 0 opération en
  // attente » (recette du 11 novembre 2026, 3.5).
  if (ouverts.length === 0) {
    return (
      <p className="t-body" aria-live="polite" data-a-regler>
        {retour}
      </p>
    );
  }
  /*
   * UNE carte, un total (maquette du 1er novembre 2026). Le total est la
   * somme décimale du Socle (`sommeDecimale`), et seulement dans une seule
   * devise : deux devises ne s'additionnent pas.
   */
  const devises = [...new Set(ouverts.map((p) => p.devise))];
  const total = devises.length === 1 ? sommeDecimale(ouverts.map((p) => p.montant_ttc)) : null;

  return (
    <div className="regler" data-a-regler>
      <div className="hd">
        <i aria-hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <rect x="3.5" y="6" width="17" height="12.5" rx="2.5" />
            <path d="M3.5 10h17M7.5 15h3" strokeLinecap="round" />
          </svg>
        </i>
        <span className="bd">
          <b>{t("pme.reglages.paiement.titre")}</b>
          <span>{t("pme.reglages.paiement.combien", { count: ouverts.length })}</span>
        </span>
        {total !== null ? (
          <span className="tot">
            {montant(total, locale)}
            <small>{t("pme.reglages.paiement.ttc", { devise: devises[0]! })}</small>
          </span>
        ) : null}
      </div>
      {ouverts.map((p) => (
        <div key={p.paiement_id} className="ln" data-paiement={p.paiement_id}>
          <b>{libelleDuPaiement(p, t, locale)}</b>
          <span className="mt">{montantEtDevise(montant(p.montant_ttc, locale), p.devise)}</span>
          {/* Le verdict qu'on vient de recevoir se dit une fois, sous la carte. */}
          {p.etat === "non_abouti" ? (
            <p className="warn" data-non-abouti>
              {t("pme.reglages.paiement.nonAbouti")}
            </p>
          ) : null}
          {p.etat === "refuse" && !(retour && revenu === p.paiement_id) ? (
            <p className="warn">{t("pme.reglages.paiement.refuse")}</p>
          ) : null}
          {simulateur && revenu === p.paiement_id ? (
            <div className="acts">
              <span className="t-body">{t("pme.reglages.paiement.simulateur")}</span>
              <button
                type="button"
                className="btn"
                disabled={simuler.isPending}
                onClick={() => simuler.mutate({ id: p.paiement_id, decision: "paye" })}
              >
                {t("pme.reglages.paiement.simuler.payer")}
              </button>
              <button
                type="button"
                className="btn btn-sec"
                disabled={simuler.isPending}
                onClick={() => simuler.mutate({ id: p.paiement_id, decision: "refuse" })}
              >
                {t("pme.reglages.paiement.simuler.refuser")}
              </button>
            </div>
          ) : (
            <div className="acts">
              {/* Ce bloc n'existe que sur le web et la PWA (`COMMERCE`). Le moyen
                  se choisit sur sa page : logos et noms viennent des tables. */}
              <Link
                to="/pme/payer/$paiementId"
                params={{ paiementId: p.paiement_id }}
                className="btn"
              >
                {t("pme.reglages.paiement.payer")}
              </Link>
              {p.etat === "lien_cree" ? (
                <button
                  type="button"
                  className="btn btn-sec"
                  disabled={verifier.isPending}
                  onClick={() => verifier.mutate(p.paiement_id)}
                >
                  {t("pme.reglages.paiement.verifier")}
                </button>
              ) : null}
            </div>
          )}
        </div>
      ))}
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
 */
export function MesFactures() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const principal = useEstPrincipal();
  const [erreur, setErreur] = useState<string | null>(null);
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

  if (!principal || !factures.data) return null;

  return (
    <div data-mes-factures>
      <div className="sec">
        <h2>{t("pme.reglages.factures.titre")}</h2>
      </div>
      {/* Vide, le bloc reste : il dit où la première facture arrivera (B-10). */}
      {factures.data.length === 0 ? (
        <p className="t-body">{t("pme.reglages.factures.vide")}</p>
      ) : null}
      {solde.data ? (
        <p className="mt" data-solde-createur role="status">
          {t("pme.reglages.factures.solde", {
            montant: montant(solde.data.solde, locale),
            devise: solde.data.devise ?? "",
          })}
        </p>
      ) : null}
      {factures.data.map((f) => {
        const due = f.etat === "a_echoir" || f.etat === "en_retard" || f.etat === "partielle";
        return (
          <div key={f.facture_id} className="fac" data-facture={f.facture_id}>
            <ApercuDeFacture factureId={f.facture_id} />
            <span className="bd">
              <b>{f.numero}</b>
              <span className={f.etat === "en_retard" ? "warn" : undefined}>
                {f.periode.slice(0, 7)} · {t(ETAT_DE_FACTURE[f.etat])}
                {due
                  ? ` · ${t("pme.reglages.factures.reste", {
                      montant: montant(f.reste_du, locale),
                      devise: f.devise,
                    })}`
                  : ""}
              </span>
            </span>
            {due ? (
              <button
                type="button"
                className="btn"
                disabled={payer.isPending}
                onClick={() => payer.mutate(f.facture_id)}
              >
                {t("pme.reglages.paiement.payer")}
              </button>
            ) : (
              <span className="mt">
                {montantEtDevise(montant(f.montant_ttc, locale), f.devise)}
              </span>
            )}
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
            <EnvoyerALaLecture facture={f} />
          </div>
        );
      })}
      {factures.data.length > 0 ? (
        <p className="t-body" data-lecture-note>
          {t("pme.reglages.factures.lecture.note")}
        </p>
      ) : null}
      {erreur || erreurDuPdf ? (
        <p className="warn" role="alert">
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
