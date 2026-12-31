import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { coque, COMMERCE, estNatif, versionClient } from "@/capabilities/coque";
import { lireLOffreDuSite, oublierLOffreDuSite } from "@/lib/offre-du-site";
import { useReglageDuVerrou } from "@/capabilities/verrou-de-l-app";
import { ReglageDesAvis } from "@/components/malica/avis-sur-ce-telephone";
import {
  ARegler,
  MesFactures,
  ChangerDOffre,
  MesProprietaires,
  TransmettreLeRole,
  MesRecharges,
  MesRechargesDeQuestions,
  PayerALAnnee,
  Resilier,
} from "@/components/malica/abonnement-pilote";
import { useApparence, type Apparence } from "@/components/malica/apparence";
import { LectureEnEchec, RassemblerLesEchecs } from "@/components/malica/lecture-en-echec";
import { MonNom } from "@/components/malica/mon-nom";
import { TelephoneDeLaSociete } from "@/components/malica/telephone-de-la-societe";
import { Aide, type ParagrapheDAide } from "@/components/malica/aide";
import { AbonnementDeLaComptabilite } from "@/components/malica/abonnement-pilote";
import { CeQuiEstOffert } from "@/components/malica/ce-qui-est-offert";
import { ComptableInterne } from "@/components/malica/comptable-interne";
import { IconeDuPlus } from "@/components/malica/icone-du-plus";
import { InviterMaComptabilite } from "@/components/malica/inviter-ma-comptabilite";
import { LAbonnementApresLeMandat } from "@/components/malica/l-abonnement-apres-le-mandat";
import {
  InviterDansMonDossier,
  type InvitationPilotable,
} from "@/components/malica/inviter-dans-mon-dossier";
import { usePme } from "@/components/malica/pme-context";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { LienMonEspaceParti } from "@/components/malica/mon-espace-parti";
import { MaPhoto } from "@/components/malica/ma-photo";
import { requeteDuForfait, useForfait } from "@/hooks/use-forfait";
import { usePhotosDeProfil } from "@/hooks/use-photos-de-profil";
import { usePrix } from "@/hooks/use-decimales";
import { usePrixEnPlus } from "@/hooks/use-prix-en-plus";
import { libelleDOffre, offresQuiOuvrent, useCatalogueDesOffres } from "@/hooks/use-offres";
import { cleMonCabinet, useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useCoteDuPlus } from "@/hooks/use-cote-du-plus";
import { useMonAnnuel } from "@/hooks/use-mon-annuel";
import { useEstPrincipal } from "@/hooks/use-principal";
import { useQuestionsAMalica } from "@/hooks/use-questions-a-malica";
import { useRevenir } from "@/hooks/use-revenir";
import { useSuperposition } from "@/hooks/use-superposition";
import { plier } from "@/lib/mes-societes";
import { SocietesALaLigne } from "@/components/malica/societes-a-la-ligne";
import { useI18n, LOCALES, LOCALE_NAMES, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { licenceResiliee } from "@/lib/etat-de-la-licence";
import { dateEnLettres, quantite } from "@/lib/lisible";
import {
  nombre as entier,
  offreServie,
  ouverturesDuForfait,
  utilisateursInclus,
} from "@/lib/forfait";
import { identitePourAffichage } from "@/lib/nom-de-la-personne";
import { roleLisible } from "@/lib/role-lisible";
import { CANAL } from "@/lib/telemetrie";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type {
  FicheDeSociete,
  MonForfait,
  OffreAuCatalogue,
  SiegeDeLaLicence,
} from "@malica/socle/ports/repositories";

const OU = "routes/_authenticated/pme.reglages";

/**
 * Les écrans des Réglages, chacun derrière un bouton de l'accueil (maquette du
 * 6 décembre 2026) : sans page, l'accueil des Réglages.
 */
type PageDesReglages =
  | "abonnement"
  | "societes"
  | "utilisateurs"
  | "factures"
  | "photo"
  | "nom"
  | "telephone"
  | "signaler";
const PAGES: readonly PageDesReglages[] = [
  "abonnement",
  "societes",
  "utilisateurs",
  "factures",
  "photo",
  "nom",
  "telephone",
  "signaler",
];
/** Une grande tuile de l'accueil : la licence en un chiffre, et sa page. */
interface TuileDeLaLicence {
  page: "abonnement" | "societes" | "utilisateurs";
  titre: string;
  valeur: string;
  detail: string;
}

export const Route = createFileRoute("/_authenticated/pme/reglages")({
  staticData: { titre: "pme.reglages.titre" },
  validateSearch: (s: Record<string, unknown>): { page?: PageDesReglages } => ({
    ...(PAGES.includes(s["page"] as PageDesReglages) ? { page: s["page"] as PageDesReglages } : {}),
  }),
  head: () => ({
    meta: [
      { name: "description", content: "Langue, apparence, et ce dont Malica vous prévient." },
      { property: "og:title", content: "Réglages — Malica Office" },
      {
        property: "og:description",
        content: "Langue, apparence, et ce dont Malica vous prévient.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PmeReglages,
});

/**
 * Les Réglages — simples, en boutons (maquette approuvée le 6 décembre 2026).
 *
 * ================================================================ LE DESSIN
 *
 * L'accueil : la carte du compte (photo cerclée de vert, nom, adresse, rôle) et
 * ses trois gestes — Photo, Nom, Mes données ; trois grandes tuiles —
 * Abonnement, Sociétés, Utilisateurs — qui mènent à leur page ; le régime
 * d'imposition ; la langue et l'apparence en pastilles ; le côté du bouton
 * d'ajout ; « Signaler un problème » ; la déconnexion ; la version.
 *
 * Chaque bouton ouvre SON écran, et chaque écran porte le même retour (‹) : il
 * suit l'historique, et un lien ouvert directement retombe sur les Réglages
 * (`useRevenir`). Le retour du navigateur fait la même chose, puisque chaque
 * écran est une adresse (`?page=`).
 *
 * Sont partis de cet écran, et restent ailleurs : les alertes (la cloche de
 * l'en-tête), les échéances (l'accueil de la société, la barre du poste),
 * l'espace personnel et la bibliothèque (la barre du bas). Le balisage porte
 * les classes de `styles-pme.css`, section « écran · parametres » ; le poste
 * de bureau a sa feuille, `styles-pme-bureau-reglages.css`.
 *
 * ======================================================== L'ABONNEMENT, LU
 *
 * Une valeur absente s'écrit « — », jamais « 0 » : zéro est un fait, l'absence
 * n'en est pas un. Le plafond ne se vérifie jamais ici : il mord dans la base
 * (`memberships_place_disponible`), l'écran montre le refus (R6). Ce qu'un
 * forfait ne donne pas apparaît verrouillé et VISIBLE, jamais masqué :
 * `degradation()` en décide seule, depuis le forfait.
 */
function PmeReglages() {
  const { page } = Route.useSearch();
  return (
    <div data-ecran="parametres" data-rubrique={page ?? "accueil"} className="rg-rise">
      {/*
       * L'abonnement et les factures n'existent pas dans la coque Android : la
       * branche commerciale, pliée à la compilation, sort du paquet (`COMMERCE`,
       * vérifié par `outils/coque-sans-commerce.mjs`).
       */}
      {page === "abonnement" ? (
        COMMERCE ? (
          <PageAbonnement />
        ) : (
          <BarreDeRetour titre="pme.reglages.abo" />
        )
      ) : page === "societes" ? (
        <PageSocietes />
      ) : page === "utilisateurs" ? (
        <PageUtilisateurs />
      ) : page === "factures" ? (
        <>
          <BarreDeRetour titre="pme.reglages.factures.titre" />
          <div className="rg-corps">{COMMERCE ? <MesFactures /> : null}</div>
        </>
      ) : page === "photo" ? (
        <PagePhoto />
      ) : page === "nom" ? (
        <>
          <BarreDeRetour
            titre="pme.reglages.nom"
            aide={[{ texte: <TexteDAide cle="pme.reglages.profil.aide" /> }]}
          />
          <div className="rg-corps">
            <MonNom />
          </div>
        </>
      ) : page === "telephone" ? (
        <>
          <BarreDeRetour
            titre="pme.reglages.telephone"
            aide={[{ texte: <TexteDAide cle="onboarding.telephone.aide" /> }]}
          />
          <div className="rg-corps">
            <TelephoneDeLaSociete />
          </div>
        </>
      ) : page === "signaler" ? (
        <>
          <BarreDeRetour
            titre="pme.reglages.signaler"
            aide={[{ texte: <TexteDAide cle="pme.reglages.signaler.sous" /> }]}
          />
          <div className="rg-corps">
            <Signalement />
          </div>
        </>
      ) : (
        <AccueilDesReglages />
      )}
    </div>
  );
}

/** Une phrase du dictionnaire, dans la feuille d'un ⓘ. */
function TexteDAide({ cle }: { cle: MessageKey }) {
  const { t } = useI18n();
  return <>{t(cle)}</>;
}

/**
 * Le retour aux Réglages, et le titre de l'écran : le même en tête de chaque
 * écran ouvert depuis l'accueil des Réglages.
 */
function BarreDeRetour({
  titre,
  aide,
  compte,
}: {
  titre: MessageKey;
  /** L'explication de l'écran, derrière un ⓘ : rien ne s'écrit en permanence. */
  aide?: ParagrapheDAide[];
  /** Un compte court à droite du titre (« 1 sur 2 »). */
  compte?: string;
}) {
  const { t } = useI18n();
  const revenir = useRevenir();
  return (
    <div className="top">
      <button
        type="button"
        className="bk"
        aria-label={t("pme.regler.retour")}
        onClick={() => revenir("/pme/reglages")}
      >
        <svg viewBox="0 0 24 24" className="g" aria-hidden>
          <path d="M14.5 5.5L8 12l6.5 6.5" />
        </svg>
      </button>
      <h1 className="ttl">{t(titre)}</h1>
      {aide ? <Aide titre={t(titre)} paragraphes={aide} /> : null}
      {compte ? <span className="per">{compte}</span> : null}
    </div>
  );
}

/** La personne connectée : son nom, son adresse, sa photo et son rôle ici. */
function useMoi() {
  const pme = usePme();
  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  // La même lecture que « Nom » (`["mon-profil"]`) : une seule requête.
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
  });
  const acces = useMonAcces(pme.tenantId);
  // Ma photo, quand j'en ai une : elle prend la place de l'initiale.
  const photo = usePhotosDeProfil(compte.data ? [compte.data.id] : [])[compte.data?.id ?? ""];
  return {
    // Le nom que la personne a donné, jamais l'adresse seule (C4).
    identite: identitePourAffichage(profil.data, compte.data?.email ?? null),
    photo,
    role: acces.data?.role ?? null,
  };
}

/** L'avatar de la personne : sa photo, sinon son initiale. */
function Avatar({ moi }: { moi: ReturnType<typeof useMoi> }) {
  return (
    <span className="av" aria-hidden>
      {moi.photo ? <img src={moi.photo} alt="" /> : moi.identite.initiale}
    </span>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
 * L'ACCUEIL DES RÉGLAGES
 * ══════════════════════════════════════════════════════════════════════════ */

function AccueilDesReglages() {
  const { t, locale, setLocale } = useI18n();
  const pme = usePme();
  const { apparence, choisir } = useApparence();
  const { cote: coteDuPlus } = useCoteDuPlus();
  const catalogue = useCatalogueDesOffres().data;
  const moi = useMoi();
  const abo = useLAbonnement();
  const f = abo.forfait;
  const servie = offreServie(f);
  const fiches = useFichesDesSocietes();

  const apparences: Array<{ cle: Apparence; label: string }> = [
    { cle: "systeme", label: t("pme.reglages.apparence.systeme") },
    { cle: "paper", label: t("pme.reglages.apparence.paper") },
    { cle: "ink", label: t("pme.reglages.apparence.ink") },
  ];
  /** Les trois tuiles ; l'abonnement n'existe pas dans la coque Android. */
  const tuiles: TuileDeLaLicence[] = [
    ...(COMMERCE
      ? [
          {
            page: "abonnement" as const,
            titre: t("pme.reglages.abo"),
            valeur: servie ? libelleDOffre(catalogue, servie) : ABSENT,
            detail: f?.statut ? etatDeLicence(f.statut, t) : " ",
          },
        ]
      : []),
    {
      page: "societes",
      titre: t("pme.reglages.orgs"),
      valeur: nombre(abo.organisations.length, locale),
      detail: fiches.data
        ? t("pme.reglages.tuile.avecCompta", {
            count: fiches.data.filter((x) => x.cabinet).length,
          })
        : " ",
    },
    {
      page: "utilisateurs",
      titre: t("pme.reglages.sieges"),
      valeur: utilisateurs(f ?? null, locale),
      detail: t("pme.reglages.tuile.places"),
    },
  ];

  return (
    <>
      <h1>{t("pme.reglages.titre")}</h1>
      <div className="rg-corps">
        {/* Deux colonnes sur poste de bureau ; une seule, dans cet ordre, ailleurs. */}
        <div className="rg-col">
          <div className="card rg-compte">
            <Avatar moi={moi} />
            <span className="qui">
              <b>{moi.identite.nom}</b>
              {moi.identite.courriel ? <span className="ml">{moi.identite.courriel}</span> : null}
              {moi.role ? <span className="pill">{roleLisible(moi.role, t)}</span> : null}
            </span>
          </div>
          <nav className="rg-gestes" aria-label={t("pme.reglages.compte")}>
            <Link to="/pme/reglages" search={{ page: "photo" }} className="rg-geste">
              <span className="ic">
                {moi.photo ? <img src={moi.photo} alt="" /> : <IcAppareil />}
              </span>
              <span>{t("pme.reglages.photo")}</span>
            </Link>
            <Link to="/pme/reglages" search={{ page: "nom" }} className="rg-geste">
              <span className="ic">
                <IcCrayon />
              </span>
              <span>{t("pme.reglages.nom")}</span>
            </Link>
            {/* La notice dit comment demander la suppression de ses données (F-10). */}
            <Link to="/confidentialite" className="rg-geste" data-lien-confidentialite>
              <span className="ic">
                <IcBouclier />
              </span>
              <span>{t("pme.reglages.mesDonnees")}</span>
            </Link>
          </nav>
          {/* Son Mon espace des sociétés quittées : il part avec le compte (lot 4). */}
          <LienMonEspaceParti className="btn btn-sec rg-espace-parti" />

          <div className="rg-tuiles">
            {tuiles.map((x) => (
              <Link
                key={x.page}
                to="/pme/reglages"
                search={{ page: x.page }}
                className="rg-tuile"
                data-page={x.page}
              >
                <span>{x.titre}</span>
                <b>{x.valeur}</b>
                <span>{x.detail}</span>
              </Link>
            ))}
          </div>

          {/* Le régime commande la moitié des réponses de Malica : il se règle une fois. */}
          <div className="rows">
            <Link to="/pme/fiche" className="rw">
              <span className="bd">
                <b>{t("fiche.champ.imposition")}</b>
              </span>
              <IcChevron />
            </Link>
            {/* Le téléphone de la société, exigé depuis le 21 décembre 2026. */}
            <Link
              to="/pme/reglages"
              search={{ page: "telephone" }}
              className="rw"
              data-ligne-telephone
            >
              <span className="bd">
                <b>{t("pme.reglages.telephone")}</b>
                <span className="num" dir="ltr">
                  {pme.telephoneAConfirmer || !pme.telephone
                    ? t("pme.reglages.telephone.aConfirmer")
                    : pme.telephone}
                </span>
              </span>
              <IcChevron />
            </Link>
          </div>
        </div>

        <div className="rg-col">
          <div className="sec">
            <h2>{t("pme.reglages.langue")}</h2>
          </div>
          <div className="seg">
            {LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLocale(l)}
                aria-pressed={l === locale}
                className={cn(l === locale && "on")}
              >
                {LOCALE_NAMES[l]}
              </button>
            ))}
          </div>

          <div className="sec">
            <h2>
              {t("pme.reglages.apparence")}
              <Aide
                titre={t("pme.reglages.apparence")}
                paragraphes={[{ texte: t("pme.reglages.apparence.note") }]}
              />
            </h2>
          </div>
          <div className="seg">
            {apparences.map((a) => (
              <button
                key={a.cle}
                type="button"
                onClick={() => choisir(a.cle)}
                aria-pressed={a.cle === apparence}
                className={cn(a.cle === apparence && "on")}
              >
                {a.label}
              </button>
            ))}
          </div>

          <ReglageDuVerrou />
          <ReglageDesAvis />

          <div className="rows rg-lignes">
            {/* Planche 5 : le côté du bouton d'ajout, pour la main qui tient le téléphone. */}
            <Link to="/pme/bouton-plus" className="rw">
              <span className="bd">
                <b>
                  {t("pme.boutonPlus.titre")} <IconeDuPlus />
                </b>
                <span>
                  {coteDuPlus === "gauche"
                    ? t("pme.boutonPlus.gauche")
                    : t("pme.boutonPlus.droite")}
                </span>
              </span>
              <IcChevron />
            </Link>
            <Link to="/pme/reglages" search={{ page: "signaler" }} className="rw">
              <span className="bd">
                <b>{t("pme.reglages.signaler")}</b>
              </span>
              <IcChevron />
            </Link>
          </div>

          <SeDeconnecter className="btn btn-sec rg-sortie" />
          <Versions />
        </div>
      </div>
    </>
  );
}

/**
 * L'offre et le cabinet de chaque société, en un appel (planche 4). Sous
 * `mon-forfait` : tout geste qui change une offre ou un mandat relit aussi
 * cette liste (revue de #284).
 */
/**
 * Le verrouillage par l'empreinte ou le code du téléphone : seulement là où le
 * téléphone sait vérifier, c'est-à-dire dans l'application Android.
 */
function ReglageDuVerrou() {
  const { t } = useI18n();
  const { disponible, actif, choisir } = useReglageDuVerrou();
  if (!disponible) return null;
  const textes = {
    titre: t("verrou.titre"),
    detail: t("verrou.detail"),
    annuler: t("verrou.annuler"),
  };
  return (
    <>
      <div className="sec">
        <h2>
          {t("pme.reglages.verrou")}
          <Aide
            titre={t("pme.reglages.verrou")}
            paragraphes={[{ texte: t("pme.reglages.verrou.note") }]}
          />
        </h2>
      </div>
      <div className="seg" role="group" aria-label={t("pme.reglages.verrou")}>
        {([false, true] as const).map((voulu) => (
          <button
            key={String(voulu)}
            type="button"
            onClick={() => void choisir(voulu, textes)}
            aria-pressed={voulu === actif}
            className={cn(voulu === actif && "on")}
          >
            {t(voulu ? "pme.reglages.verrou.oui" : "pme.reglages.verrou.non")}
          </button>
        ))}
      </div>
    </>
  );
}

function useFichesDesSocietes() {
  const pme = usePme();
  const ids = pme.dossiers.length > 0 ? pme.dossiers.map((d) => d.id) : [pme.tenantId];
  return useQuery({
    queryKey: [CLE_FORFAIT, "fiches-des-societes", ...ids],
    queryFn: () => office().facturation.fichesDesSocietes(ids),
    staleTime: 5 * 60 * 1000,
  });
}

/* ══════════════════════════════════════════════════════════════════════════
 * LES ÉCRANS DES RÉGLAGES
 * ══════════════════════════════════════════════════════════════════════════ */

/**
 * Abonnement (maquette du 6 décembre 2026), web et PWA seulement — rendu sous
 * `COMMERCE` (`PmeReglages`) : la carte de l'offre — son nom, son
 * prix HT, son état, la jauge des lectures, trois chiffres —, ce qui reste à
 * régler, les offres en tuiles (au mois ou à l'année), les recharges, les
 * factures, et « Résilier » en simple texte. Le TTC et le report du mois dernier
 * viennent de la base (`prix_ttc`, `mon_report`) et se lisent dans le ⓘ (R3, R4).
 */
function PageAbonnement() {
  const { t, locale } = useI18n();
  /*
   * L'offre cliquée sur le site, lue une fois puis oubliée ici, en haut de la page : même quand
   * le choix des offres ne s'affiche pas (société archivée, licence résiliée), l'accueil n'y
   * renvoie plus.
   */
  const [offreDuSite] = useState(() => {
    const offre = lireLOffreDuSite();
    oublierLOffreDuSite();
    return offre;
  });
  const pme = usePme();
  const aLEchelle = usePrix();
  const catalogue = useCatalogueDesOffres().data;
  const abo = useLAbonnement();
  const f = abo.forfait;
  const servie = offreServie(f);
  const bientot = lecturesQuiSAchevent(f);
  // La comptabilité a choisi l'abonnement : aucun prix, son nom (8 novembre 2026).
  const prixAffiche = !f?.pris_en_charge_par;
  const lectureDuForfait = useForfait(pme.tenantId);
  const { ttc, report, lectures } = useTtcEtReport(f?.prix_mensuel_ht ?? null, prixAffiche);
  const aide: ParagrapheDAide[] = [
    { texte: t("pme.reglages.abo.sous") },
    { texte: t("pme.reglages.abo.facture") },
    ...(ttc
      ? [
          {
            texte: t("pme.reglages.abo.ttc", {
              ttc: aLEchelle(ttc.ttc),
              devise: pme.currency,
              tva: aLEchelle(ttc.tva),
              timbre: aLEchelle(ttc.timbre),
            }),
          },
        ]
      : []),
    ...(report
      ? [
          {
            texte: t("pme.reglages.abo.report", {
              count: report,
              n: quantite(String(report), locale),
            }),
          },
        ]
      : []),
  ];

  // Sous « Toutes les sociétés » : l'abonnement est celui d'UNE société, on la choisit.
  if (pme.societeAffichee === null) {
    return (
      <>
        <BarreDeRetour titre="pme.reglages.abo" aide={aide} />
        <div className="rg-corps">
          <SocietesALaLigne note="pme.toutes.parSociete" mode="ouvrir" />
        </div>
      </>
    );
  }
  const resiliee = licenceResiliee(f?.statut);
  return (
    <>
      <BarreDeRetour titre="pme.reglages.abo" aide={aide} />
      <div className="rg-corps">
        {/* « Mon abonnement » s'ouvre ici depuis l'accueil (`#mon-abonnement`). */}
        <div className="card abo hero" id="mon-abonnement">
          {/* Plusieurs sociétés : la carte dit de laquelle est cette offre. */}
          {pme.dossiers.length > 1 ? (
            <div className="kick">
              <u>{pme.orgName}</u>
            </div>
          ) : null}
          <div className="nm">
            <b>{servie ? libelleDOffre(catalogue, servie) : ABSENT}</b>
            {f?.statut ? (
              <span className={cn("pill", f.statut !== "active" && "am")}>
                <i aria-hidden />
                {etatDeLicence(f.statut, t)}
              </span>
            ) : null}
          </div>
          {/* Ce que Malica Office offre, avec sa fin ; donnée en entier, elle est l'offre au-dessus, sans prix. */}
          {f && !resiliee ? <CeQuiEstOffert forfait={f} /> : null}
          {prixAffiche && servie !== f?.offre ? null : prixAffiche ? (
            <p className="px">
              {f?.prix_mensuel_ht ? aLEchelle(f.prix_mensuel_ht) : ABSENT}{" "}
              <small>{t("pme.reglages.abo.parMois", { devise: pme.currency })}</small>
            </p>
          ) : f?.pris_en_charge_par ? (
            <p className="mn">
              {f.prix_mensuel_ht
                ? t("pme.reglages.abo.priseEnChargeEtComplement", {
                    comptabilite: f.pris_en_charge_par,
                    prix: aLEchelle(f.prix_mensuel_ht),
                    devise: pme.currency,
                  })
                : t("pme.reglages.abo.priseEnCharge", { comptabilite: f.pris_en_charge_par })}
            </p>
          ) : null}

          {/* Résiliée (B-17) : plus aucune lecture servie, le compteur ne se montre plus. */}
          {resiliee ? null : (
            <div className="q">
              <span className="hd">
                <u>{t("pme.reglages.abo.consommees")}</u>
                <b>
                  {nombre(f?.lectures_consommees, locale)} / {nombre(f?.lectures_droit, locale)}
                </b>
              </span>
              {/*
               * La barre ne se remplit que si les deux nombres existent : une barre
               * vide se lirait « zéro lecture ce mois », un fait, et il serait faux.
               */}
              {f ? (
                <span className={cn("bar", bientot !== null && "hot")}>
                  <i style={{ width: `${remplissage(f)}%` }} />
                </span>
              ) : (
                <span className="bar" aria-hidden />
              )}
              {bientot !== null ? (
                <p className="warn">{t("pme.reglages.abo.bientot", { count: bientot })}</p>
              ) : null}
              {abo.ennui ? <p className="refus">{abo.ennui}</p> : null}
            </div>
          )}
          {resiliee ? null : <CompteurDeQuestions tenantId={pme.tenantId} />}

          <div className="det">
            <div>
              <b>{nombre(f?.organisations, locale)}</b>
              <u>{t("pme.reglages.orgs")}</u>
            </div>
            <div>
              <b>{utilisateurs(f ?? null, locale)}</b>
              <u>{t("pme.reglages.sieges")}</u>
            </div>
            <div>
              <b>{report ? `+${nombre(report, locale)}` : nombre(report, locale)}</b>
              <u>{t("pme.reglages.abo.reportees")}</u>
            </div>
          </div>
        </div>

        {/* Tout ce que la page n'a pas pu lire, en un seul bloc, sous la carte. */}
        <RassemblerLesEchecs ou={OU} surface="societe">
          <LectureEnEchec lectures={[lectureDuForfait, ...lectures]} ou={OU} surface="societe" />
          {/*
           * Résiliée (B-17) : la garde dit la fin et comment repartir ; rien ne se paie ni ne
           * se change ici, les factures restent consultables. Archivée : rien ne se souscrit
           * ni ne se paie (F-18) ; la base le refuse aussi.
           */}
          {resiliee ? <LigneDesFactures /> : null}
          {!resiliee && !pme.archivee ? (
            <>
              {/* Ce qui reste à payer, juste sous l'offre : c'est le geste qui attend. */}
              <ARegler />
              {/* La proposition de la comptabilité, là où l'on regarde son abonnement. */}
              <AbonnementDeLaComptabilite tenantId={pme.tenantId} propositionsSeules />
              <div className="rg-partie">
                <div className="sec">
                  <h2>
                    {t("pme.reglages.offres")}
                    <Aide
                      titre={t("pme.reglages.offres")}
                      paragraphes={[{ texte: t("pme.reglages.offres.sous") }]}
                    />
                  </h2>
                </div>
                <OffresAuMoisOuALAnnee offreDuSite={offreDuSite} />
              </div>
              <div className="rg-partie">
                <div className="sec">
                  <h2>
                    {t("pme.reglages.recharges")}
                    <Aide
                      titre={t("pme.reglages.recharges")}
                      paragraphes={[{ texte: t("pme.reglages.recharges.sous") }]}
                    />
                  </h2>
                </div>
                <MesRecharges key={pme.tenantId} />
              </div>
              <MesRechargesDeQuestions key={`questions-${pme.tenantId}`}>
                <div className="sec">
                  <h2>
                    {t("pme.reglages.questions")}
                    <Aide
                      titre={t("pme.reglages.questions")}
                      paragraphes={[{ texte: t("pme.reglages.questions.sous") }]}
                    />
                  </h2>
                </div>
              </MesRechargesDeQuestions>
              <LigneDesFactures />
              {/* Résilier : en dernier, discret, toujours confirmé (CGV, art. 8). */}
              <Resilier />
            </>
          ) : null}
        </RassemblerLesEchecs>
      </div>
    </>
  );
}

/** Les questions à Malica, sous les lectures ; une offre qui n'en donne pas n'a pas de compteur. */
function CompteurDeQuestions({ tenantId }: { tenantId: string }) {
  const { t, locale } = useI18n();
  const q = useQuestionsAMalica(tenantId).solde;
  if (!q || q.sur === 0) return null;
  const utilisees = q.sur - q.restantes;
  return (
    <div className="q" data-questions>
      <span className="hd">
        <u>{t(q.essai ? "pme.reglages.abo.questions.essai" : "pme.reglages.abo.questions")}</u>
        <b>
          {nombre(utilisees, locale)} / {nombre(q.sur, locale)}
        </b>
      </span>
      <span className="bar">
        <i style={{ width: `${(utilisees / q.sur) * 100}%` }} />
      </span>
    </div>
  );
}

/**
 * Au mois ou à l'année : deux pastilles au-dessus des offres, quand la base
 * propose l'année. Une année déjà en cours se dit en carte, au-dessus des offres.
 */
function OffresAuMoisOuALAnnee({ offreDuSite }: { offreDuSite: string | null }) {
  const { t } = useI18n();
  const lectureDeLAnnee = useMonAnnuel();
  const annuel = lectureDeLAnnee.data ?? null;
  const [rythme, setRythme] = useState<"mois" | "annee">("mois");
  const proposition = annuel && !annuel.en_cours ? annuel.proposition : null;
  return (
    <>
      <LectureEnEchec lectures={[lectureDeLAnnee]} ou={OU} surface="societe" />
      {annuel?.en_cours ? <PayerALAnnee /> : null}
      {proposition ? (
        <div className="seg rg-rythme" role="group" aria-label={t("pme.reglages.offres")}>
          <button
            type="button"
            aria-pressed={rythme === "mois"}
            className={cn(rythme === "mois" && "on")}
            onClick={() => setRythme("mois")}
          >
            {t("pme.reglages.rythme.mois")}
          </button>
          <button
            type="button"
            aria-pressed={rythme === "annee"}
            className={cn(rythme === "annee" && "on")}
            onClick={() => setRythme("annee")}
          >
            {t("pme.reglages.annuel.titreCourt")} ·{" "}
            {t("pme.reglages.annuel.offerts", { count: proposition.mois_offerts })}
          </button>
        </div>
      ) : null}
      {proposition && rythme === "annee" ? (
        <PayerALAnnee />
      ) : (
        <ChangerDOffre offreDuSite={offreDuSite} />
      )}
    </>
  );
}

/** « Mes factures » : une ligne, qui ouvre la liste sur son propre écran (principal seul). */
function LigneDesFactures() {
  const { t } = useI18n();
  if (!useEstPrincipal()) return null;
  return (
    <div className="rows rg-lignes">
      <Link to="/pme/reglages" search={{ page: "factures" }} className="rw">
        <span className="bd">
          <b>{t("pme.reglages.factures.titre")}</b>
        </span>
        <IcChevron />
      </Link>
    </div>
  );
}

/**
 * Sociétés (planche 4) : la liste qu'on cherche, la fiche de chacune en
 * feuille, et « Une société de plus » — ouverte, ou verrouillée avec l'offre
 * qui l'ouvre ; elle ne disparaît dans aucun des deux cas.
 */
function PageSocietes() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  const catalogue = useCatalogueDesOffres().data;
  const prixEnPlus = usePrixEnPlus(pme.tenantId);
  const fiches = useFichesDesSocietes();
  const abo = useLAbonnement();
  const f = abo.forfait;
  const verrous = degradation(f, t, catalogue);
  const societesIncluses =
    catalogue?.find((o) => o.code === offreServie(f))?.organisations_incluses ?? null;
  return (
    <>
      <BarreDeRetour
        titre="pme.reglages.orgs"
        aide={[
          {
            texte: `${t("pme.reglages.org.matricule")} ${t("pme.reglages.org.matricule.fort")}`,
          },
          { texte: t("pme.reglages.orgs.ajouter.sous") },
        ]}
        /*
         * « n sur m » ne vaut que pour UNE licence : avec des sociétés sur plusieurs
         * licences, le nombre seul (staging, 3 novembre 2026 ; recette du 11 novembre, 3.1).
         */
        compte={
          [...abo.titulaire.values()].every(Boolean) && societesIncluses !== null
            ? t("pme.reglages.surTotal", {
                n: nombre(f?.organisations, locale),
                total: nombre(societesIncluses, locale),
              })
            : nombre(abo.organisations.length, locale)
        }
      />
      <div className="rg-corps">
        <ListeDesSocietes
          organisations={abo.organisations}
          titulaire={abo.titulaire}
          fiches={fiches.data ?? null}
        />
        {abo.organisations.length === 0 ? (
          <div className="card">
            <p className="t-body">{abo.ennui ?? t("pme.reglages.orgs.aucune")}</p>
          </div>
        ) : null}
        <div className="grp">
          {/*
           * La même entrée pour toutes les offres (recette du 11 novembre, 3.1) : une
           * société se crée toujours. La coque ne nomme ni offre ni prix.
           */}
          <Link
            to="/pme/societe-en-plus"
            className="inv"
            data-verrou={verrous.societes.ouvert ? undefined : verrous.societes.offre}
          >
            <i>
              <IcPlus />
            </i>
            <span className="bd">
              <b>{t("pme.reglages.orgs.ajouter")}</b>
              {/* Le prix est lu dans la grille, et dit au web et à la PWA seulement. */}
              {verrous.societes.ouvert &&
              prixEnPlus.data &&
              Number(prixEnPlus.data.prix_organisation_sup) > 0 ? (
                <span>
                  {t("pme.reglages.orgs.prix", {
                    inclus: String(prixEnPlus.data.organisations_incluses),
                    prix: aLEchelle(prixEnPlus.data.prix_organisation_sup),
                    devise: pme.currency,
                  })}
                </span>
              ) : null}
              {!verrous.societes.ouvert && COMMERCE ? (
                <>
                  <span>{t("pme.reglages.societes.verrou")}</span>
                  <em>{verrous.societes.offre}</em>
                  {verrous.societes.raison ? <span>{verrous.societes.raison}</span> : null}
                </>
              ) : null}
            </span>
          </Link>
        </div>
      </div>
    </>
  );
}

/**
 * Utilisateurs : une ligne par personne, sa fiche en feuille, et UNE seule
 * invitation, qui choisit le rôle — seulement si l'offre porte des places ;
 * sinon la carte verrouillée parle.
 */
function PageUtilisateurs() {
  const { t, locale } = useI18n();
  const catalogue = useCatalogueDesOffres().data;
  const abo = useLAbonnement();
  const f = abo.forfait;
  const verrous = degradation(f, t, catalogue);
  // « Inviter un propriétaire », depuis la transmission : l'invitation unique, pilotée.
  const invitation = useRef<InvitationPilotable>(null);
  return (
    <>
      <BarreDeRetour
        titre="pme.reglages.sieges"
        aide={[
          { texte: t("pme.reglages.sieges.sous") },
          { texte: t("pme.membres.roles.aide") },
          { texte: t("pme.membres.lede") },
        ]}
        compte={utilisateurs(f ?? null, locale)}
      />
      <div className="rg-corps">
        <Sieges abo={abo} verrou={verrous.sieges} />
        {/* Dans l'application Android, la base n'offre que les places incluses
            (`facturation.place_offrir`) : une place facturée reste au web et à la PWA. */}
        {verrous.sieges.ouvert ? (
          <InviterDansMonDossier
            ref={invitation}
            occupes={f?.sieges_occupes == null ? null : Number(f.sieges_occupes)}
          />
        ) : null}
        {/*
         * La transmission du rôle de propriétaire principal suit, pour lui, toujours, le
         * bouton d'abord (6 décembre 2026) : sans autre propriétaire, elle renvoie à
         * l'invitation unique ci-dessus, le rôle « Propriétaire » déjà choisi.
         */}
        <MesProprietaires
          onInviter={
            verrous.sieges.ouvert ? () => invitation.current?.inviterUnProprietaire() : undefined
          }
        />
      </div>
    </>
  );
}

/** Photo : la photo en grand, la changer, la retirer. */
function PagePhoto() {
  const moi = useMoi();
  return (
    <>
      <BarreDeRetour titre="pme.reglages.photo" />
      <div className="rg-corps">
        <div className="rg-photo">
          <Avatar moi={moi} />
        </div>
        <MaPhoto aUnePhoto={Boolean(moi.photo)} />
      </div>
    </>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
 * L'ABONNEMENT — UN SEUL ENDROIT LE LIT
 * ══════════════════════════════════════════════════════════════════════════ */

/*
 * ===================================== LES TYPES ET LE DÉPÔT SONT PARTIS AU SOCLE
 *
 * Quatre interfaces et un `creerDepotHttp("facturation")` vivaient ici, avec
 * leur mode d'emploi pour le jour où le port arriverait. Il est arrivé :
 * `FacturationRepository` est déclaré dans
 * `packages/socle/src/ports/repositories.ts` et monté dans `composition.ts`.
 *
 * Ce que ce déplacement achète, et ce n'est pas du rangement : un dépôt monté
 * hors de `composition.ts` échappe au test qui confronte chaque port au
 * contrat de l'API. Une méthode mal nommée ne se voyait qu'à l'exécution, sur
 * l'écran de quelqu'un.
 *
 * Et les trois écrans qui en avaient chacun leur copie — accueil, capture,
 * réglages — lisent désormais le même objet, lu UNE fois par le layout.
 */

/** Les clés de requête de l'abonnement, en un endroit : l'invitation les invalide. */
const CLE_FORFAIT = "mon-forfait";
const CLE_SIEGES = "forfait-sieges";
const CLE_ORGANISATIONS = "forfait-organisations";

interface LAbonnement {
  /** Par société : l'appelant est-il titulaire de sa licence ? Absente : pas encore lu. */
  titulaire: ReadonlyMap<string, boolean>;
  forfait: MonForfait | null;
  organisations: Array<{ tenantId: string; nom: string; lectures: number | null }>;
  sieges: SiegeDeLaLicence[];
  /** Vrai pendant la première lecture : « — » est alors une attente, pas une absence. */
  enCours: boolean;
  /**
   * Ce qui empêche de lire l'abonnement, dit à un dirigeant : un réseau
   * absent, un refus de l'API, ou une licence qu'il ne détient pas. `null`
   * quand tout va bien.
   */
  ennui: string | null;
}

/**
 * L'abonnement de cette licence — forfait, organisations, sièges.
 *
 * ======================================================== TROIS LECTURES, UNE
 *
 * Trois appels, montés ensemble, lus une fois : aucun autre endroit de cet
 * écran n'appelle `facturation`. Le jour où l'accueil et la capture auront
 * besoin du même forfait, cette fonction monte dans le layout `pme.tsx` et
 * descend par `pme-context` — un écran, une fenêtre de données, et aucun écran
 * qui appelle deux fois.
 *
 * ============================================== DEUX ABSENCES, PAS UNE SEULE
 *
 * `monForfait` rend `null` à qui ne détient AUCUNE licence : un collaborateur
 * n'en détient pas, et la base ne lui en montre aucune. Ce n'est pas la même
 * chose qu'un réseau coupé ou qu'un refus, et la phrase affichée le distingue —
 * sinon le dirigeant conclut qu'il n'a pas payé.
 *
 * `retry: false` : si l'API refuse, on le dit tout de suite. Trois tentatives
 * silencieuses, c'est huit secondes de « — » sans explication.
 */
function useLAbonnement(): LAbonnement {
  const { t } = useI18n();
  const pme = usePme();

  const acces = useMonAcces(pme.tenantId);

  /*
   * Le forfait ne se redemande pas : le layout l'a lu, sans `tenantId`,
   * puisque la licence appartient à la personne. Cet écran lisait
   * `["mon-forfait", tenantId]` quand l'accueil lisait `["mon-forfait"]` —
   * deux entrées de cache et un aller-retour de trop pour la même donnée.
   */
  const forfait = pme.forfait;

  /*
   * TOUTES LES SOCIÉTÉS, SANS SÉLECTION (3 novembre 2026). Chaque société de
   * la personne est lue pour elle-même (`licence_organisations_de`) : son
   * titulaire voit toute sa licence, un autre propriétaire voit cette
   * société-là. L'union se fait par société, et un siège par société et par
   * personne — un siège n'appartient qu'à une société.
   */
  const ids = pme.dossiers.length > 0 ? pme.dossiers.map((d) => d.id) : [pme.tenantId];
  /*
   * UN APPEL POUR TOUTES (7 novembre 2026). Une requête par société faisait,
   * pour un titulaire de cent sociétés, cent appels qui rendaient chacun la
   * licence entière. L'API lit chaque licence une fois et rend l'union, sans
   * doublon, dans l'ordre des sociétés. Les clés gardent leur préfixe : ce
   * qui invalidait `[CLE_SIEGES]` les rafraîchit toujours.
   */
  const lectures = useQuery({
    queryKey: [CLE_ORGANISATIONS, "societes", ...ids],
    queryFn: () => office().facturation.organisationsDesSocietes(ids),
    retry: false,
  });
  const places = useQuery({
    queryKey: [CLE_SIEGES, "societes", ...ids],
    queryFn: () => office().facturation.siegesDesSocietes(ids),
    retry: false,
  });
  const organisations = {
    data: lectures.data,
    error: lectures.error ?? null,
    isPending: lectures.isPending,
  };
  const sieges = {
    data: places.data,
    error: places.error ?? null,
    isPending: places.isPending,
  };

  const panne = organisations.error ?? sieges.error ?? null;
  const role = acces.data?.role ?? null;

  const ennui = forfait.illisible
    ? t("pme.reglages.verrou.nonLu")
    : panne
      ? texteDeLErreur(panne, OU, t("common.error"))
      : forfait.enCours
        ? null
        : forfait.ligne === null
          ? role === "collaborateur"
            ? t("pme.reglages.abo.collaborateur")
            : t("pme.reglages.abo.sansLicence")
          : null;

  /*
   * ========================================= LE REPLI, ET CE QU'IL NE FAIT PAS
   *
   * Tant que `facturation.organisations` ne répond pas, la liste des sociétés
   * vient des dossiers que le layout a déjà chargés : ce sont de vraies
   * organisations, pas des lignes inventées. Ce qui manque alors, ce sont les
   * lectures consommées par société : elles restent `null`, donc « — ». Le
   * repli ne fabrique jamais un nombre.
   */
  const listeOrgs =
    (organisations.data ?? []).length > 0
      ? (organisations.data ?? []).map((o) => ({
          tenantId: o.tenant_id,
          nom: o.nom,
          lectures: entier(o.lectures_consommees),
        }))
      : pme.dossiers.map((d) => ({ tenantId: d.id, nom: d.name, lectures: null }));

  return {
    forfait: forfait.ligne,
    organisations: listeOrgs,
    // Ce que la personne détient : par société, `true` si elle est titulaire
    // de sa licence. Vide tant que la base ne l'a pas dit.
    titulaire: new Map((organisations.data ?? []).map((o) => [o.tenant_id, o.titulaire === true])),
    sieges: sieges.data ?? [],
    enCours: forfait.enCours || organisations.isPending || sieges.isPending,
    ennui,
  };
}

interface Verrou {
  ouvert: boolean;
  /** L'offre qui l'ouvre, nommée : une carte verrouillée muette ne vend rien. */
  offre: string;
  /** Pourquoi c'est fermé, quand ce n'est pas l'offre qui en décide. */
  raison: string | null;
}

/**
 * La dégradation par offre — décidée dans `lib/forfait.ts`, et nulle part ici.
 *
 * | offre   | ce qui change sur cet écran                                    |
 * |---------|----------------------------------------------------------------|
 * | Basic   | pas de bloc sièges ouvert ; « Mes sièges » et « Mes sociétés » en cartes verrouillées |
 * | Solo    | idem : seul le volume de lectures change                        |
 * | Team    | les sièges s'ouvrent — invitation et retrait d'accès           |
 * | Premium | les sociétés s'ouvrent, et la vue par société avec elles        |
 *
 * Cette fonction décidait elle-même, et l'accueil décidait autrement : ici
 * `sieges_max > 1`, là `offre === "team" || "premium"`. Deux écrans jugeaient
 * le même fait sur deux données différentes, et les sièges n'étaient donc pas
 * ouverts aux deux endroits par la même règle.
 *
 * Il ne reste ici que l'habillage — le nom de l'offre qui ouvre, et la raison
 * quand ce n'est pas l'offre qui ferme mais le forfait qui n'est pas lu.
 */
function degradation(
  f: MonForfait | null,
  t: (k: MessageKey) => string,
  catalogue: readonly OffreAuCatalogue[] | undefined,
): { sieges: Verrou; societes: Verrou } {
  const ouvertures = ouverturesDuForfait(f, catalogue);
  const ouvrent = offresQuiOuvrent(catalogue);
  const inconnu = f ? null : t("pme.reglages.verrou.nonLu");
  return {
    sieges: { ouvert: ouvertures.sieges, offre: ouvrent.sieges?.libelle ?? "", raison: inconnu },
    societes: {
      ouvert: ouvertures.societes,
      offre: ouvrent.societes?.libelle ?? "",
      raison: inconnu,
    },
  };
}

/* ══════════════════════════════════════════════════════════════════════════
 * LES BLOCS
 * ══════════════════════════════════════════════════════════════════════════ */

/**
 * La liste des sociétés — planche 4, approuvée le 7 novembre 2026.
 *
 * Avant : une grande carte par société, cent treize à faire défiler. Ici :
 * une recherche (nom ou matricule), des filtres (par offre, sans
 * comptabilité), les sociétés de A à Z avec un index pour sauter, et la fiche
 * de la société — la même carte qu'avant — dans une feuille, au toucher.
 *
 * L'offre et le cabinet viennent d'UN appel (`fichesDesSocietes`) ; la carte
 * détaillée ne se lit qu'à l'ouverture de sa feuille.
 */
function ListeDesSocietes({
  organisations,
  titulaire,
  fiches,
}: {
  organisations: ReadonlyArray<{ tenantId: string; nom: string; lectures: number | null }>;
  titulaire: ReadonlyMap<string, boolean>;
  fiches: readonly FicheDeSociete[] | null;
}) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const catalogue = useCatalogueDesOffres().data;
  const [cherche, setCherche] = useState("");
  const [filtre, setFiltre] = useState<string>("toutes");
  const [ouverte, setOuverte] = useState<string | null>(null);
  const feuille = useRef<HTMLDivElement>(null);
  const fermer = useCallback(() => setOuverte(null), []);
  useSuperposition(ouverte !== null, fermer, feuille);

  const ficheDe = new Map((fiches ?? []).map((f) => [f.tenantId, f]));
  const matriculeDe = new Map(pme.dossiers.map((d) => [d.id, d.matricule ?? null]));
  const offres = new Map<string, number>();
  for (const f of fiches ?? []) if (f.offre) offres.set(f.offre, (offres.get(f.offre) ?? 0) + 1);
  const sansCompta = (fiches ?? []).filter((f) => !f.cabinet).length;

  const q = plier(cherche.trim());
  const retenues = organisations
    .filter((o) => {
      const f = ficheDe.get(o.tenantId);
      if (filtre === "sansCompta" && f?.cabinet) return false;
      if (filtre !== "toutes" && filtre !== "sansCompta" && f?.offre !== filtre) return false;
      if (!q) return true;
      return plier(o.nom).includes(q) || plier(matriculeDe.get(o.tenantId) ?? "").includes(q);
    })
    .sort((a, b) => a.nom.localeCompare(b.nom, locale));
  const lettreDe = (nom: string) => plier(nom).slice(0, 1).toLocaleUpperCase() || "#";
  const groupes = new Map<string, typeof retenues>();
  for (const o of retenues) {
    const l = lettreDe(o.nom);
    groupes.set(l, [...(groupes.get(l) ?? []), o]);
  }
  const org = ouverte ? organisations.find((o) => o.tenantId === ouverte) : undefined;

  return (
    <div className="societes">
      <label className="cherche">
        <svg viewBox="0 0 24 24" className="g" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          type="search"
          value={cherche}
          placeholder={t("pme.societes.chercher")}
          aria-label={t("pme.societes.chercher")}
          onChange={(e) => setCherche(e.target.value)}
        />
      </label>
      <div className="puces" role="group" aria-label={t("pme.reglages.orgs")}>
        <button
          type="button"
          aria-pressed={filtre === "toutes"}
          onClick={() => setFiltre("toutes")}
        >
          {t("pme.notifs.toutesSocietes")} <i>{nombre(organisations.length, locale)}</i>
        </button>
        {[...offres.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([o, n]) => (
            <button key={o} type="button" aria-pressed={filtre === o} onClick={() => setFiltre(o)}>
              {libelleDOffre(catalogue, o)} <i>{nombre(n, locale)}</i>
            </button>
          ))}
        {sansCompta > 0 ? (
          <button
            type="button"
            aria-pressed={filtre === "sansCompta"}
            onClick={() => setFiltre("sansCompta")}
          >
            {t("pme.reglages.sommaire.sansCompta")} <i>{nombre(sansCompta, locale)}</i>
          </button>
        ) : null}
      </div>
      {retenues.length === 0 ? <p className="t-body">{t("pme.societes.aucune")}</p> : null}
      <div className="az-liste">
        {/* Sur ordinateur, la liste se lit en tableau : ses colonnes, nommées. */}
        {retenues.length > 0 ? (
          <p className="az-tete rg-bureau-seul" aria-hidden>
            <span>{t("pme.reglages.societes.col.societe")}</span>
            <span>{t("pme.reglages.societes.col.comptabilite")}</span>
            <span>{t("pme.reglages.societes.col.offre")}</span>
          </p>
        ) : null}
        {[...groupes.entries()].map(([l, liste]) => (
          <section key={l} id={`societes-${l}`}>
            <p className="lettre">{l}</p>
            <ul>
              {liste.map((o) => {
                const f = ficheDe.get(o.tenantId);
                const matricule = matriculeDe.get(o.tenantId);
                const compta = f ? (f.cabinet ?? t("pme.reglages.sommaire.sansCompta")) : null;
                return (
                  <li key={o.tenantId}>
                    <button type="button" className="so" onClick={() => setOuverte(o.tenantId)}>
                      <span className="bd">
                        <b>{o.nom}</b>
                        {/* Une ligne au téléphone, d'un seul tenant (le rendu n'en bouge pas)… */}
                        <span className="rg-mobile-seul">
                          {[matricule, compta].filter(Boolean).join(" · ")}
                        </span>
                        {/* …deux colonnes sur ordinateur. */}
                        {matricule ? <span className="mat rg-bureau-seul">{matricule}</span> : null}
                        {compta ? (
                          <span className={cn("cab rg-bureau-seul", f && !f.cabinet && "sans")}>
                            {compta}
                          </span>
                        ) : null}
                      </span>
                      {f?.offre ? (
                        <em className={titulaire.get(o.tenantId) ? "acc" : undefined}>
                          {libelleDOffre(catalogue, f.offre)}
                        </em>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {groupes.size > 6 ? (
        <nav className="az" aria-label={t("pme.reglages.sommaire.index")}>
          {[...groupes.keys()].map((l) => (
            <a key={l} href={`#societes-${l}`}>
              {l}
            </a>
          ))}
        </nav>
      ) : null}
      {org
        ? createPortal(
            <div className="fiche-voile" onClick={fermer}>
              <div
                ref={feuille}
                className="fiche-feuille"
                role="dialog"
                aria-modal="true"
                aria-label={org.nom}
                onClick={(e) => e.stopPropagation()}
              >
                {/* Dans le portail, la portée des Réglages garde à la carte ses styles (revue de #284). */}
                <div data-ecran="parametres">
                  <Organisation org={org} titulaire={titulaire.get(org.tenantId)} />
                </div>
              </div>
            </div>,
            document.querySelector('[data-surface="pme"]') ?? document.body,
          )
        : null}
    </div>
  );
}

/**
 * Une organisation, et son mandat.
 *
 * Le matricule ne descend que pour le dossier COURANT (`pme.matricule`) : la
 * liste du contexte ne porte qu'un identifiant et un nom. Pour les autres,
 * « — » — et non le matricule du dossier ouvert, qui serait faux.
 *
 * Le mandat se lit par `identite.monCabinet`, sous la MÊME clé de requête que
 * le layout : une seule lecture pour les deux écrans. Son état et sa date
 * (« proposé le… », « actif depuis le… ») ne sont pas dans cette réponse : ils
 * restent dits comme non lus plutôt que devinés.
 */
function Organisation({
  org,
  titulaire,
}: {
  org: { tenantId: string; nom: string; lectures: number | null };
  /** Titulaire de la licence de cette société ? `undefined` : pas encore lu. */
  titulaire: boolean | undefined;
}) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const cabinet = useMonCabinet(org.tenantId);
  const dossier = pme.dossiers.find((d) => d.id === org.tenantId);
  /** Ce que la révocation a fait, dit ici : le bloc du mandat disparaît avec lui. */
  const [revoque, setRevoque] = useState<string | null>(null);
  /*
   * L'offre de CETTE société, sous la clé du layout (`mon-forfait`, id) : la
   * même lecture, pas une seconde vérité. Un propriétaire non titulaire en lit
   * le nom et les lectures, pas le prix (`mon_forfait`, branche du membre).
   */
  const forfait = useQuery({
    ...requeteDuForfait(org.tenantId),
    enabled: dossier !== undefined,
  });
  const catalogue = useCatalogueDesOffres().data;

  const matricule = dossier?.matricule ?? null;

  return (
    <div className="card org">
      <div className="hd">
        <b>{org.nom}</b>
        {/* Qui je suis dans cette société : la licence, ou le rôle. */}
        <span className={cn("etat", titulaire ? "ac" : "in")}>
          {titulaire
            ? t("pme.reglages.org.principal")
            : dossier?.role
              ? roleLisible(dossier.role, t)
              : t("pme.reglages.org.surLicence")}
        </span>
      </div>
      <span className="mf">
        <IcCadenas />
        {matricule ?? ABSENT}
      </span>
      {/* L'origine du matricule et son immuabilité : dans le ⓘ de « Sociétés ». */}
      {cabinet.data !== undefined ? (
        <p className="mn">
          {t("pme.reglages.org.cabinet")}{" "}
          <b>{cabinet.data?.name ?? t("pme.reglages.org.cabinet.aucun")}</b>
        </p>
      ) : cabinet.isPending ? (
        <p className="mn">{t("common.loading")}</p>
      ) : null}
      <LectureEnEchec lectures={[cabinet]} ou={OU} surface="societe" />
      {offreServie(forfait.data) ? (
        <p className="mn">
          {t("pme.reglages.org.offre")}{" "}
          <b>{libelleDOffre(catalogue, offreServie(forfait.data)!)}</b>
        </p>
      ) : null}
      <p className="mn">
        {t("pme.reglages.org.lectures")} <b>{nombre(org.lectures ?? undefined, locale)}</b>
      </p>
      {titulaire === false ? (
        <p className="mn">{t("pme.reglages.orgs.autreTitulaire", { societe: org.nom })}</p>
      ) : null}
      {/* La place « Comptable interne », comprise dans toute offre (7.2). */}
      <ComptableInterne tenantId={org.tenantId} />
      {/* Le propriétaire invite sa comptabilité, externe ou interne (7.1, 7.2) — une fois lu
          s'il en a déjà une : on n'en invite pas une seconde sur une panne. */}
      {dossier?.role === "dirigeant" && cabinet.data !== undefined ? (
        <InviterMaComptabilite tenantId={org.tenantId} aUnMandat={Boolean(cabinet.data)} />
      ) : null}
      {cabinet.data ? <LeMandat tenantId={org.tenantId} onRevoque={setRevoque} /> : null}
      {revoque && !cabinet.data ? (
        <p className="t-body" aria-live="polite">
          {revoque}
        </p>
      ) : null}
      {/* Accepter un abonnement est un geste d'achat : jamais dans la coque. */}
      {COMMERCE ? <AbonnementDeLaComptabilite tenantId={org.tenantId} /> : null}
    </div>
  );
}

/**
 * Le TTC du mois et le report du mois dernier, pour la page Abonnement.
 *
 * Les deux viennent de la base : `prix_ttc` par la fiscalité de la facture
 * (TVA en vigueur, droit de timbre), `mon_report` par le calcul mois par mois
 * de `facturation.report_de`. Sans émetteur désigné, pas de TTC — l'écran se
 * tait plutôt que de supposer un taux (R4). `actif` : faux quand la
 * comptabilité paie l'abonnement.
 */
function useTtcEtReport(ht: string | null, actif: boolean) {
  const pme = usePme();
  const ttc = useQuery({
    queryKey: ["prix-ttc", ht],
    queryFn: () => office().facturation.prixTtc(ht!),
    enabled: actif && ht !== null,
    staleTime: 10 * 60 * 1000,
  });
  const report = useQuery({
    queryKey: ["mon-report", pme.tenantId],
    queryFn: () => office().facturation.monReport(pme.tenantId),
    enabled: actif,
  });
  return {
    ttc: ttc.data ?? null,
    // Pas encore lu, le report n'est pas zéro ; sous la comptabilité qui paie, il n'y en a pas.
    report: actif && report.data === undefined ? null : (report.data?.report ?? 0),
    lectures: [ttc, report],
  };
}

/**
 * Le mandat : se lit, et se révoque.
 *
 * Les deux boutons étaient éteints jusqu'au 19 octobre 2026 — `identite` ne
 * savait ni lire ni révoquer un mandat depuis la PME. `mon_mandat` et
 * `mandat_revoquer` existent désormais.
 *
 * La révocation est irréversible pour cette comptabilité : elle demande un
 * motif (la comptabilité le lira à son journal) et une seconde touche. Elle ne
 * touche pas la licence — c'est la règle des scénarios D.
 */
export function LeMandat({
  tenantId,
  onRevoque,
}: {
  tenantId: string;
  /**
   * Le mandat révoqué, dit par la carte de la société : sans mandat, ce bloc
   * disparaît avec son cabinet, et sa phrase de retour avec lui.
   */
  onRevoque: (phrase: string) => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [ouvert, setOuvert] = useState(false);
  const [revoquer, setRevoquer] = useState(false);
  const [motif, setMotif] = useState("");
  const [retour, setRetour] = useState<string | null>(null);

  const mandat = useQuery({
    queryKey: ["mon-mandat", tenantId],
    queryFn: () => office().identity.monMandat(tenantId),
  });
  const fin = useMutation({
    mutationFn: () => office().identity.revoquerMandat(tenantId, motif.trim()),
    onSuccess: async () => {
      setRevoquer(false);
      onRevoque(t("pme.reglages.org.mandat.revoque"));
      /*
       * TOUT SE RELIT ENSEMBLE (staging, 3 novembre 2026). Les deux lectures
       * se suivaient : la carte gardait « Cabinet : Cabinet Ben Salah » le
       * temps de la première. Le cabinet, le mandat et l'abonnement qu'il
       * couvrait (il s'arrête avec le mandat) se relisent en même temps.
       */
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["mon-mandat", tenantId] }),
        qc.invalidateQueries({ queryKey: cleMonCabinet(tenantId) }),
        qc.invalidateQueries({ queryKey: ["abonnements-pour-moi", tenantId] }),
        qc.invalidateQueries({ queryKey: [CLE_FORFAIT, tenantId] }),
        qc.invalidateQueries({ queryKey: [CLE_FORFAIT, "fiches-des-societes"] }),
        /*
         * L'en-tête de la comptabilité (« TN · 1 société cliente ») et ses clients
         * se relisaient au bout de trente secondes : une comptabilité qui
         * ouvre l'application dans la foulée voyait encore le mandat révoqué
         * (13 novembre 2026, D1).
         */
        qc.invalidateQueries({ queryKey: ["cab-clients"] }),
        qc.invalidateQueries({ queryKey: ["cab-queue"] }),
        qc.invalidateQueries({ queryKey: ["cab-etat-clients"] }),
      ]);
    },
    onError: (e: unknown) => {
      setRetour(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  const m = mandat.data;

  return (
    <>
      <div className="acts">
        <button type="button" onClick={() => setOuvert((v) => !v)} aria-expanded={ouvert}>
          {t("pme.reglages.org.voirMandat")}
        </button>
        {m?.revocable ? (
          <button
            type="button"
            className="cut"
            onClick={() => (setRevoquer((v) => !v), setRetour(null))}
            aria-expanded={revoquer}
          >
            {t("pme.reglages.org.revoquer")}
          </button>
        ) : null}
      </div>

      {ouvert ? <LectureEnEchec lectures={[mandat]} ou={OU} surface="societe" /> : null}
      {ouvert && (mandat.data !== undefined || mandat.isPending) ? (
        <p className="mn" aria-live="polite">
          {mandat.isPending
            ? t("common.loading")
            : m
              ? t(
                  m.statut === "actif"
                    ? "pme.reglages.org.mandat.actif"
                    : "pme.reglages.org.mandat.propose",
                  {
                    nom: m.comptabilite,
                    date: dateEnLettres(m.depuis, locale),
                  },
                )
              : t("pme.reglages.org.cabinet.aucun")}
        </p>
      ) : null}

      {revoquer && m?.revocable ? (
        <div className="mt-2">
          {/* Ce que la révocation fait se dit au moment du geste, pas en permanence. */}
          <p className="t-body">{t("pme.reglages.org.revocation")}</p>
          {/* Ce que devient l'abonnement qu'elle payait, avant le geste (D-04).
              Web et PWA seulement : la coque ne parle pas d'abonnement.
              `__COMMERCE__`, plié avant le découpage (`capabilities/coque.ts`). */}
          {__COMMERCE__ ? (
            <LAbonnementApresLeMandat tenantId={tenantId} className="t-body" />
          ) : null}
          <p className="t-body">
            {t("pme.reglages.org.mandat.motif.aide", { nom: m.comptabilite })}
          </p>
          <input
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            placeholder={t("pme.reglages.org.mandat.motif")}
            aria-label={t("pme.reglages.org.mandat.motif")}
            className="mt-2 h-[46px] w-full border border-line-strong bg-transparent px-3 text-[14px]"
          />
          <button
            type="button"
            className="btn btn-sec btn-sup mt-2"
            disabled={fin.isPending || motif.trim() === ""}
            onClick={() => fin.mutate()}
          >
            {/*
             * Deux touches, pas trois (recette du 11 novembre 2026, 3.2) :
             * « Révoquer » ouvre, ce bouton nomme la comptabilité et agit. Le
             * motif exigé et le nom écrit sur le bouton sont la confirmation.
             */}
            {t("pme.reglages.org.mandat.confirmer", { nom: m.comptabilite })}
          </button>
        </div>
      ) : null}

      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </>
  );
}

/**
 * Les sièges, par organisation.
 *
 * La source est `facturation.sieges` : les membres de TOUTES les organisations
 * de la licence, groupés ici par le nom que la vue rend (`organisation`). Le
 * groupement est un calcul sur des données déjà chargées, pas une requête de
 * plus.
 *
 * Ce que la maquette montre et que la vue ne rend pas — les lectures par
 * siège — reste « — ». « 0 » dirait « il n'a rien lu ce mois » : c'est un
 * fait, et on ne l'a pas.
 */
function Sieges({ abo, verrou }: { abo: LAbonnement; verrou: Verrou }) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  const acces = useMonAcces(pme.tenantId);
  const dirigeant = acces.data?.role === "dirigeant";

  // Aucune place lue : la carte d'attente ou d'ennui, plus bas.
  const aucune = abo.sieges.length === 0;
  /*
   * PAR PERSONNE (planche 4, 7 novembre 2026) : « une ligne par personne, pas
   * par société ». Un propriétaire de cent sociétés se voyait cent fois. Ses
   * places, société par société — et « Retirer l'accès » — s'ouvrent dans
   * sa fiche, en feuille.
   */
  const personnes = grouperParPersonne(abo.sieges, locale);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const feuille = useRef<HTMLDivElement>(null);
  const fermer = useCallback(() => setOuverte(null), []);
  useSuperposition(ouverte !== null, fermer, feuille);
  const personne = personnes.find((x) => x.userId === ouverte);
  /** Ce que la transmission a fait, dit sous la liste : la fiche se ferme avec elle. */
  const [transmis, setTransmis] = useState<string | null>(null);
  const peutReprendre = (tenantId: string) =>
    abo.titulaire.get(tenantId) === true &&
    ((pme.dossiers.find((d) => d.id === tenantId)?.role ?? null) === "dirigeant" ||
      (tenantId === pme.tenantId && dirigeant));

  /*
   * « Transmettre le rôle principal » depuis la fiche d'un propriétaire (6 décembre 2026) :
   * le titulaire d'une de ses sociétés, vers un autre propriétaire de la même licence. La
   * société passée est celle où il est propriétaire ET l'appelant titulaire.
   */
  const transmission =
    personne && !personne.principal && personne.userId !== compte.data?.id
      ? personne.places.find((p) => p.role === "dirigeant" && peutReprendre(p.tenant_id))
      : undefined;

  return (
    <>
      <div className="personnes">
        {/* Sur ordinateur, les personnes se lisent en tableau : ses colonnes, nommées. */}
        {personnes.length > 0 ? (
          <p className="pe-tete rg-bureau-seul" aria-hidden>
            <span>{t("pme.reglages.personnes.col.personne")}</span>
            <span>{t("pme.reglages.personnes.col.role")}</span>
            <span>{t("pme.reglages.personnes.col.societes")}</span>
          </p>
        ) : null}
        {personnes.map((x) => {
          const moi = x.userId === compte.data?.id;
          return (
            <button
              key={x.userId}
              type="button"
              className="pe"
              onClick={() => setOuverte(x.userId)}
            >
              <span className={cn("av", moi && "me")} aria-hidden>
                {initiale(x.nom ?? x.email)}
              </span>
              <span className="bd">
                <b>{x.nom ?? x.email ?? ABSENT}</b>
                {/* L'adresse sous le nom, sur ordinateur, quand le nom existe. */}
                {x.nom && x.email ? <span className="ml rg-bureau-seul">{x.email}</span> : null}
                {/* Une ligne au téléphone, d'un seul tenant (le rendu n'en bouge pas)… */}
                <span className="rg-mobile-seul">
                  {roleLisible(x.rolePrincipal, t, x.principal)} ·{" "}
                  {t("pme.reglages.personnes.societes", { count: x.places.length })}
                </span>
                {/* …deux colonnes sur ordinateur. */}
                <span className="ro rg-bureau-seul">
                  {roleLisible(x.rolePrincipal, t, x.principal)}
                </span>
                <span className="nb rg-bureau-seul">
                  {t("pme.reglages.personnes.societes", { count: x.places.length })}
                </span>
              </span>
              {moi ? <em>{t("pme.reglages.personnes.vous")}</em> : null}
            </button>
          );
        })}
      </div>
      {personne
        ? createPortal(
            <div className="fiche-voile" onClick={fermer}>
              <div
                ref={feuille}
                className="fiche-feuille"
                role="dialog"
                aria-modal="true"
                aria-label={personne.nom ?? personne.email ?? ""}
                onClick={(e) => e.stopPropagation()}
              >
                <div data-ecran="parametres">
                  <p className="fiche-titre">{personne.nom ?? personne.email}</p>
                  {personne.places.map((s) => (
                    <div className="grp" key={s.tenant_id}>
                      <div className="t">
                        <b>{s.organisation}</b>
                      </div>
                      <Siege
                        siege={s}
                        moi={s.user_id === compte.data?.id}
                        dirigeant={peutReprendre(s.tenant_id)}
                      />
                    </div>
                  ))}
                  {transmission ? (
                    <div className="grp" data-transmettre-depuis-la-fiche>
                      <TransmettreLeRole
                        tenantId={transmission.tenant_id}
                        userId={personne.userId}
                        nom={personne.nom ?? personne.email ?? ABSENT}
                        libelle={t("pme.reglages.proprietaires.transmettre")}
                        onRetour={(r) => (setTransmis(r), r && fermer())}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>,
            document.querySelector('[data-surface="pme"]') ?? document.body,
          )
        : null}

      {transmis ? (
        <p className="t-body" aria-live="polite">
          {transmis}
        </p>
      ) : null}

      {aucune ? (
        <div className="card">
          <p className="t-body">
            {abo.enCours ? t("common.loading") : (abo.ennui ?? t("pme.reglages.sieges.aucun"))}
          </p>
        </div>
      ) : null}

      {/*
       * Fermée, c'est la carte verrouillée, qui nomme l'offre et ne disparaît
       * pas — « Mes utilisateurs · Team » est la seule chose qui apprenne à un
       * dirigeant en Basic que l'offre existe. Ouverte, l'invitation unique
       * suit, sous ce bloc.
       */}
      {verrou.ouvert || !COMMERCE ? null : (
        <div className="inv off" data-verrou={verrou.offre}>
          <i>
            <IcCadenas />
          </i>
          <span className="bd">
            <b>{t("pme.home.sieges")}</b>
            <span>{t("pme.reglages.sieges.verrou")}</span>
            <em>{verrou.offre}</em>
            {verrou.raison ? <span>{verrou.raison}</span> : null}
          </span>
        </div>
      )}
    </>
  );
}

/**
 * Une personne sur une place.
 *
 * « Retirer l'accès » appelle `facturation.libererPlace`. La base peut
 * refuser : tant qu'il reste des pièces personnelles à trancher, elle rend
 * `{ libere: false, motif, pieces }` — et c'est cette phrase-là qui s'affiche,
 * avec le nombre. Le refus n'est pas une panne : c'est la règle, et elle se
 * lit.
 *
 * Le bouton n'apparaît que pour un dirigeant, et jamais sur sa propre ligne.
 * Ce n'est pas une seconde vérité sur le droit — la base tranche, et elle
 * tranchera quoi qu'il arrive — c'est l'écran qui ne propose pas un geste dont
 * il sait déjà qu'il sera refusé.
 */
function Siege({
  siege,
  moi,
  dirigeant,
}: {
  siege: SiegeDeLaLicence;
  moi: boolean;
  dirigeant: boolean;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [retour, setRetour] = useState<string | null>(null);
  const [aConfirmer, setAConfirmer] = useState(false);
  const personne = siege.nom ?? siege.email ?? ABSENT;

  const liberer = useMutation({
    mutationFn: () => office().facturation.libererPlace(siege.tenant_id, siege.user_id),
    onSettled: () => setAConfirmer(false),
    onSuccess: async (r) => {
      if (r.libere) {
        setRetour(t("pme.reglages.siege.liberee"));
        await qc.invalidateQueries({ queryKey: [CLE_SIEGES] });
        await qc.invalidateQueries({ queryKey: [CLE_FORFAIT] });
      } else {
        /*
         * ======================================= LE MOTIF NE S'AFFICHE PLUS
         *
         * `r.motif` est un CODE de la base — « pieces_personnelles » et ses
         * voisins —, et il était recousu en fin de phrase, entre parenthèses.
         * Deux fautes en une : un identifiant machine sous les yeux d'un
         * dirigeant, et un morceau collé après la phrase, qui atterrit du
         * mauvais côté de droite à gauche.
         *
         * Aucune table ne traduit ces codes, et on n'en invente pas une. La
         * phrase dit donc le fait, qui EST le motif en clair : il reste des
         * pièces personnelles à trancher, et le compte passe par `count`, qui
         * accorde dans chaque langue.
         */
        setRetour(t("pme.reglages.siege.nonLiberee", { count: r.pieces }));
      }
    },
    onError: (e: unknown) => setRetour(texteDeLErreur(e, OU, t("common.error"))),
  });

  return (
    <>
      <div className="sg">
        <span className={cn("av", moi && "me")}>{initiale(siege.nom ?? siege.email)}</span>
        <span className="bd">
          {/*
           * Le nom d'usage d'abord ; sans lui, l'adresse — c'est elle que le
           * dirigeant reconnaît. L'identifiant technique ne s'affiche jamais
           * (recette du 21 octobre 2026). Avec un nom, l'adresse se lit
           * dessous.
           */}
          <b>{personne}</b>
          {siege.nom && siege.email ? <span className="ml">{siege.email}</span> : null}
          <span className={cn("ro", siege.role === "dirigeant" && "pr")}>
            <i />
            {roleLisible(siege.role, t, siege.titulaire)}
          </span>
        </span>
        {/* Pas de colonne « Lectures » : `licence_sieges_v` ne les porte pas,
            et un « — » permanent n'informait de rien. */}
      </div>
      {dirigeant && !moi ? (
        /*
         * `.acts` n'existe que sous `.org` dans la feuille : ici, c'est le
         * bouton secondaire commun qui sert, avec le survol vermillon des
         * gestes qui retirent quelque chose. Deux touches : la première dit de
         * qui et de quelle société il s'agit, la seconde agit.
         */
        aConfirmer ? (
          <>
            <p className="t-body my-3">
              {t("pme.reglages.siege.confirmation", {
                nom: personne,
                societe: siege.organisation,
              })}
            </p>
            <button
              type="button"
              className="btn btn-sec btn-sup"
              disabled={liberer.isPending}
              onClick={() => liberer.mutate()}
            >
              {t("pme.reglages.siege.confirmer")}
            </button>
            <button
              type="button"
              className="btn btn-sec mt-2"
              disabled={liberer.isPending}
              onClick={() => setAConfirmer(false)}
            >
              {t("common.cancel")}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-sec btn-sup"
            style={{ width: "auto" }}
            onClick={() => (setRetour(null), setAConfirmer(true))}
          >
            {t("pme.reglages.siege.confirmer")}
          </button>
        )
      ) : null}
      {retour ? (
        <p className="t-body" aria-live="polite">
          {retour}
        </p>
      ) : null}
    </>
  );
}

/*
 * Ce que l'appareil fait tourner.
 *
 * Trois nombres, parce qu'il y a trois choses : les ÉCRANS (le bundle web, mis
 * à jour en vol), l'APPLICATION (celle du magasin, qui porte les greffons
 * natifs), et le CANAL (staging, pilote, production — l'adresse de l'API et la
 * file des mises à jour). Pendant le test, c'est la première chose qu'on
 * demande à qui signale une anomalie ; autant qu'elle soit sous ses yeux.
 */
function Versions() {
  const { t } = useI18n();
  const [native, setNative] = useState<{ version: string; build: string } | null>(null);

  useEffect(() => {
    let vivant = true;
    void coque()
      .versions.native()
      .then((v) => {
        if (vivant) setNative(v);
      })
      .catch(() => undefined);
    return () => {
      vivant = false;
    };
  }, []);

  const ecrans = versionClient().split("/")[1] ?? "0.0.0";

  return (
    <p className="foot">
      {t("pme.reglages.version.ecrans")} {ecrans}
      {native ? (
        <>
          {" · "}
          {t("pme.reglages.version.application")} {native.version} ({native.build})
        </>
      ) : null}
      {/*
       * Le canal est celui des mises à jour de la COQUE (staging, pilote, production). Dans
       * un navigateur, il n'y en a pas : la page disait « canal atelier » sur l'adresse du
       * pilote (22 novembre 2026). Elle ne le dit plus que dans l'application.
       */}
      {estNatif() ? (
        <>
          {" · "}
          {t("pme.reglages.version.canal")} {CANAL}
        </>
      ) : null}
    </p>
  );
}

/*
 * Signaler un problème.
 *
 * Ni de la télémétrie ni un journal : un geste. La phrase de la personne
 * arrive telle quelle, avec l'écran, l'appareil et la version — ce que le
 * pilote lit chaque semaine. Aucune pièce ne passe par là : pas d'image, pas
 * de montant, pas de texte relevé.
 *
 * Son propre écran depuis le 6 décembre 2026 : le champ, le bouton, le retour.
 */
function Signalement() {
  const { t } = useI18n();
  const pme = usePme();
  const [message, setMessage] = useState("");

  const envoi = useMutation({
    mutationFn: () =>
      office().signalements.deposer({
        tenantId: pme.tenantId,
        versionClient: versionClient(),
        appareil: typeof navigator === "undefined" ? null : navigator.userAgent.slice(0, 300),
        ou: "/pme/reglages",
        message: message.trim(),
      }),
    onSuccess: () => setMessage(""),
  });

  const retour = envoi.isSuccess
    ? t("pme.reglages.signaler.merci")
    : envoi.isError
      ? texteDeLErreur(envoi.error, OU, t("common.error"))
      : "";

  return (
    <form
      className="rg-form"
      onSubmit={(e) => {
        e.preventDefault();
        envoi.mutate();
      }}
    >
      <label>
        <span>{t("pme.reglages.signaler.champ")}</span>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={2000}
          rows={6}
        />
      </label>
      <button type="submit" className="btn" disabled={message.trim() === "" || envoi.isPending}>
        {t("pme.reglages.signaler.envoyer")}
      </button>
      {retour ? (
        <p className="t-body" role={envoi.isError ? "alert" : "status"} aria-live="polite">
          {retour}
        </p>
      ) : null}
    </form>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
 * TROIS ÉTATS, JAMAIS DEUX
 *
 * la valeur · le vide (« rien ce mois-ci ») · l'absence (« je ne sais pas
 * encore »). Les trois s'écrivent différemment, et c'est ici que ça se décide.
 * ══════════════════════════════════════════════════════════════════════════ */

/** L'absence. Un tiret cadratin, jamais un zéro. */
const ABSENT = "—";

function nombre(n: number | string | null | undefined, locale: string): string {
  const v = entier(n);
  return v === null ? ABSENT : quantite(String(v), locale);
}

/** « occupés / inclus », propriétaire compris (`utilisateursInclus`), ou l'absence. */
function utilisateurs(f: MonForfait | null, locale: string): string {
  const u = utilisateursInclus(f);
  return u === null
    ? `${ABSENT} / ${ABSENT}`
    : `${quantite(String(u.occupes), locale)} / ${quantite(String(u.inclus), locale)}`;
}

/**
 * La part consommée du plafond, bornée : une barre à 140 % déborde la carte.
 *
 * Les entiers de PostgreSQL arrivent en chaînes selon le pilote : les lire par
 * `entier()` plutôt que de les supposer `number` évite une barre à `NaN %`.
 */
function remplissage(f: MonForfait): number {
  const droit = entier(f.lectures_droit);
  const consommees = entier(f.lectures_consommees);
  if (droit === null || consommees === null || droit <= 0) return 0;
  return Math.min(100, Math.round((consommees / droit) * 100));
}

/**
 * Combien il en reste quand il n'en reste plus beaucoup — ou `null`.
 *
 * Le seuil n'est pas réglementaire : c'est le moment où l'écran passe du
 * compte rendu à l'avertissement. Il vit dans une constante nommée plutôt
 * qu'écrit deux fois, dans un `cn()` et dans un `t()`.
 */
const AVERTIR_SOUS = 10;
function lecturesQuiSAchevent(f: MonForfait | null): number | null {
  const reste = entier(f?.lectures_restantes);
  return reste !== null && reste <= AVERTIR_SOUS ? reste : null;
}

/** L'initiale de l'avatar — dérivée du nom ou de l'adresse, faute de mieux. */
function initiale(valeur: string | null): string {
  const c = (valeur ?? "").trim().charAt(0);
  return c === "" ? "·" : c.toUpperCase();
}

/** L'état de la licence, dit en mots ; un état inconnu garde son code. */
function etatDeLicence(code: string, t: (k: MessageKey) => string): string {
  if (code === "active") return t("pme.reglages.abo.etat.active");
  if (code === "suspendue") return t("pme.reglages.abo.etat.suspendue");
  if (code === "resiliee") return t("pme.reglages.abo.etat.resiliee");
  return code;
}

/**
 * Un groupement, pas une requête : les sièges sont déjà chargés.
 *
 * La clé est `tenant_id` et non le nom : deux sociétés peuvent porter le même
 * nom, et les fondre en un groupe donnerait un plafond de sièges faux. Le nom
 * ne sert qu'à l'affichage, et l'identifiant à l'invitation.
 */
/** Les places d'une personne, toutes sociétés : une ligne par personne. */
function grouperParPersonne(
  sieges: readonly SiegeDeLaLicence[],
  locale: string,
): Array<{
  userId: string;
  nom: string | null;
  email: string | null;
  rolePrincipal: string;
  /** Le propriétaire principal : titulaire de la licence d'une de ses sociétés. */
  principal: boolean;
  places: SiegeDeLaLicence[];
}> {
  const par = new Map<string, SiegeDeLaLicence[]>();
  for (const s of sieges) par.set(s.user_id, [...(par.get(s.user_id) ?? []), s]);
  return [...par.entries()]
    .map(([userId, places]) => {
      places.sort((a, b) => a.organisation.localeCompare(b.organisation, locale));
      const roles = places.map((p) => p.role);
      return {
        userId,
        nom: places.find((p) => p.nom)?.nom ?? null,
        email: places.find((p) => p.email)?.email ?? null,
        // Le rôle le plus fort qu'elle tient quelque part : propriétaire d'abord.
        rolePrincipal: roles.includes("dirigeant") ? "dirigeant" : (roles[0] ?? "collaborateur"),
        principal: places.some((p) => p.titulaire === true),
        places,
      };
    })
    .sort((a, b) => b.places.length - a.places.length);
}

/* ══════════════════════════════════════════════════════════════════════════
 * LES ICÔNES DE L'ÉCRAN
 *
 * Elles portent `.g` : la feuille leur donne leur taille, leur épaisseur et
 * leurs jointures, et les règles d'écran les resserrent où il faut (13 px dans
 * `.org .mf`, 18 px pour `.rw .ar`).
 * ══════════════════════════════════════════════════════════════════════════ */

function IcCadenas() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <rect x="5" y="10.5" width="14" height="10" rx="1.5" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function IcPlus() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <path d="M12 5.5v13M5.5 12h13" />
    </svg>
  );
}

function IcChevron() {
  return (
    <svg viewBox="0 0 24 24" className="g ar" aria-hidden>
      <path d="M9.5 5.5L16 12l-6.5 6.5" />
    </svg>
  );
}

/** L'appareil photo — le geste « Photo » quand il n'y a pas encore de photo. */
function IcAppareil() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <path d="M4 8h3l2-2.5h6L17 8h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function IcCrayon() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />
    </svg>
  );
}

function IcBouclier() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <path d="M12 3.5 5 6v5.5c0 4.2 3 7.6 7 9 4-1.4 7-4.8 7-9V6l-7-2.5z" />
    </svg>
  );
}
