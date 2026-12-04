import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { coque, COMMERCE, estNatif, versionClient } from "@/capabilities/coque";
import {
  ARegler,
  MesFactures,
  ChangerDOffre,
  MesProprietaires,
  MesRecharges,
  MonNom,
  PayerALAnnee,
  Resilier,
} from "@/components/malica/abonnement-pilote";
import { useApparence, type Apparence } from "@/components/malica/apparence";
import { Aide } from "@/components/malica/aide";
import { AbonnementDeLaComptabilite } from "@/components/malica/abonnement-pilote";
import { ComptableInterne } from "@/components/malica/comptable-interne";
import { InviterMaComptabilite } from "@/components/malica/inviter-ma-comptabilite";
import { LAbonnementApresLeMandat } from "@/components/malica/l-abonnement-apres-le-mandat";
import { InviterDansMonDossier } from "@/components/malica/inviter-dans-mon-dossier";
import { usePme } from "@/components/malica/pme-context";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { LienConfidentialite } from "@/components/malica/lien-confidentialite";
import { LienMonEspaceParti } from "@/components/malica/mon-espace-parti";
import { MaPhoto } from "@/components/malica/ma-photo";
import { usePhotosDeProfil } from "@/hooks/use-photos-de-profil";
import { usePrix } from "@/hooks/use-decimales";
import { usePrixEnPlus } from "@/hooks/use-prix-en-plus";
import { libelleDOffre, offresQuiOuvrent, useCatalogueDesOffres } from "@/hooks/use-offres";
import { cleMonCabinet, useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useCoteDuPlus } from "@/hooks/use-cote-du-plus";
import { useSuperposition } from "@/hooks/use-superposition";
import { plier } from "@/lib/mes-societes";
import { SocietesALaLigne } from "@/components/malica/societes-a-la-ligne";
import { useI18n, LOCALES, LOCALE_NAMES, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { licenceResiliee } from "@/lib/etat-de-la-licence";
import { dateEnLettres, quantite } from "@/lib/lisible";
import { nombre as entier, ouverturesDuForfait, utilisateursInclus } from "@/lib/forfait";
import { identitePourAffichage } from "@/lib/nom-de-la-personne";
import { roleLisible } from "@/lib/role-lisible";
import { cibleDeRetourDesReglages } from "@/lib/suite-de-l-arrivee";
import { CANAL } from "@/lib/telemetrie";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type {
  FicheDeSociete,
  MonForfait,
  OffreAuCatalogue,
  OrganisationDeLaLicence,
  SiegeDeLaLicence,
} from "@malica/socle/ports/repositories";

/**
 * Les pages des Réglages (planche 4) : sans page, le sommaire. `preferences`
 * n'existe que sur ordinateur, où le sommaire devient une colonne de sections :
 * au téléphone, elle se lit comme le sommaire, sans rien de plus ni de moins.
 */
type PageDesReglages = "abonnement" | "societes" | "utilisateurs" | "preferences";
const PAGES: readonly PageDesReglages[] = ["abonnement", "societes", "utilisateurs", "preferences"];
/** La section ouverte dans la colonne de gauche, sur ordinateur. */
type Rubrique = "compte" | PageDesReglages;
/** Les pages de la licence : une ligne du sommaire, une entrée de la colonne. */
interface RubriqueDeLaLicence {
  page: "abonnement" | "societes" | "utilisateurs";
  titre: string;
  detail: string;
  valeur: string | null;
  teinte: "acc" | "az" | "am";
  icone: ReactNode;
}

export const Route = createFileRoute("/_authenticated/pme/reglages")({
  // `depuis` : la suite de l'arrivée (C1). La flèche de retour y ramène, à la même étape.
  validateSearch: (
    s: Record<string, unknown>,
  ): { page?: PageDesReglages; depuis?: "forfait" | "comptabilite" } => ({
    ...(PAGES.includes(s["page"] as PageDesReglages) ? { page: s["page"] as PageDesReglages } : {}),
    ...(s["depuis"] === "forfait" || s["depuis"] === "comptabilite" ? { depuis: s["depuis"] } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Réglages — Malica Office" },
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
 * Mon espace — le compte, l'abonnement, les organisations, les sièges, les
 * données, et ce que l'appareil fait tourner.
 *
 * ================================================================ LE DESSIN
 *
 * Cet écran suit `malica-parametres.html`. Le balisage porte les classes de
 * `styles-pme.css`, section « écran · parametres » (`.sec`, `.card`, `.moi`,
 * `.abo`, `.bar`, `.org`, `.etat`, `.grp`, `.sg`, `.inv`, `.rows`, `.rw`,
 * `.note`) : la feuille existe, elle n'a pas à être réécrite en utilitaires.
 * `data-ecran="parametres"` est posé une fois, sur la racine ;
 * `data-surface="pme"` l'est par le layout `pme.tsx`, et nulle part ailleurs.
 *
 * Trois choses de la maquette ne sont PAS portées, et c'est délibéré :
 *
 *   — la rangée « Basic · Solo · Team · Premium » en tête, en onglets. Depuis
 *     le 19 octobre 2026, l'offre SE CHOISIT bien depuis l'application — par
 *     le propriétaire principal, dans « Changer d'offre » plus bas
 *     (`abonnement-pilote.tsx`), sur la grille que la base rend, avec ce qui
 *     empêcherait d'y passer. Pas dans un onglet de démonstration.
 *   — `.app`, `.top` et `.nav`. Le layout les tient déjà : deux cadres
 *     concentriques feraient deux barres de navigation.
 *   — le TTC calculé dans l'écran (« HT × 1,19 + 1 DT de timbre »). Un taux
 *     de TVA et un droit de timbre sont des faits fiscaux : depuis le
 *     19 octobre 2026, le TTC s'affiche, mais c'est la base qui le calcule
 *     (`public.prix_ttc`), par la fiscalité de la facture (R3, R4).
 *
 * ======================================================== L'ABONNEMENT, LU
 *
 * Le dépôt `facturation` est au contrat depuis le 17 octobre — cinq méthodes,
 * relevées dans `contrat/rpc.json` : `monForfait`, `sieges`, `organisations`,
 * `inviterSiege`, `libererPlace`. Cet écran les appelle pour de bon.
 *
 * Deux règles tiennent pendant que l'implémentation côté API s'écrit :
 *
 *   — une valeur absente s'écrit « — », jamais « 0 ». Zéro est un fait
 *     comptable, l'absence n'en est pas un, et les confondre sur l'écran qui
 *     porte la facture est la faute que ce produit ne peut pas se permettre.
 *   — `isPending` et `isError` se disent en toutes lettres, au même endroit :
 *     `useLAbonnement()`, plus bas. C'est le SEUL endroit du fichier qui lit
 *     le forfait, et le seul à monter quand la lecture passera dans le layout
 *     et descendra par `pme-context` (un écran, une fenêtre de données).
 *
 * Et le plafond ne se vérifie jamais ici : il mord dans la base, par le
 * déclencheur `memberships_place_disponible`. L'écran invite, la base refuse,
 * l'écran montre le refus. Une seconde vérité côté client serait pire
 * qu'aucune (R6).
 *
 * ========================================= LA RÈGLE DE DÉGRADATION, ENTIÈRE
 *
 * Ce qu'un forfait ne donne pas apparaît verrouillé et VISIBLE, jamais masqué.
 * Un dirigeant en Basic doit lire « Mes sièges · Team » : c'est ainsi qu'il
 * apprend que l'offre existe. Un produit qui cache ce qu'il vend ne le vend
 * pas. `degradation()` en décide seule, et seulement depuis le forfait.
 */
function PmeReglages() {
  const { t, locale, setLocale } = useI18n();
  const { apparence, choisir } = useApparence();
  const { cote: coteDuPlus } = useCoteDuPlus();
  const { page, depuis } = Route.useSearch();
  const navigate = useNavigate();
  const pme = usePme();
  const aLEchelle = usePrix();
  const catalogue = useCatalogueDesOffres().data;
  const ids = pme.dossiers.length > 0 ? pme.dossiers.map((d) => d.id) : [pme.tenantId];
  /** L'offre et le cabinet de chaque société, en un appel (planche 4). */
  const fiches = useQuery({
    // Sous `mon-forfait` : tout geste qui change une offre ou un mandat relit
    // aussi cette liste (revue de #284).
    queryKey: [CLE_FORFAIT, "fiches-des-societes", ...ids],
    queryFn: () => office().facturation.fichesDesSocietes(ids),
    staleTime: 5 * 60 * 1000,
  });
  /** « 100 Basic · 4 Team · 2 Premium » : les offres des sociétés, les plus nombreuses d'abord. */
  const resumeDesOffres = (() => {
    const n = new Map<string, number>();
    for (const x of fiches.data ?? []) if (x.offre) n.set(x.offre, (n.get(x.offre) ?? 0) + 1);
    return [...n.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([o, k]) => `${nombre(k, locale)} ${libelleDOffre(catalogue, o)}`)
      .join(" · ");
  })();

  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  // La même lecture que « Mon nom » (`["mon-profil"]`) : une seule requête.
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
  });
  // Le nom que la personne a donné (inscription, puis Réglages), jamais l'adresse seule (C4).
  const identite = identitePourAffichage(profil.data, compte.data?.email ?? null);
  const acces = useMonAcces(pme.tenantId);
  // Ma photo, quand j'en ai une : elle prend la place de l'initiale.
  const maPhoto = usePhotosDeProfil(compte.data ? [compte.data.id] : [])[compte.data?.id ?? ""];
  const prixEnPlus = usePrixEnPlus(pme.tenantId);

  const abo = useLAbonnement();
  const f = abo.forfait;
  const verrous = degradation(f, t, catalogue);
  const societesIncluses =
    catalogue?.find((o) => o.code === f?.offre)?.organisations_incluses ?? null;
  const bientot = lecturesQuiSAchevent(f);

  const apparences: Array<{ cle: Apparence; label: string }> = [
    { cle: "systeme", label: t("pme.reglages.apparence.systeme") },
    { cle: "paper", label: t("pme.reglages.apparence.paper") },
    { cle: "ink", label: t("pme.reglages.apparence.ink") },
  ];

  /*
   * Sur ordinateur, « Préférences » est une page ; au téléphone, elle reste
   * dans le sommaire : la même adresse y montre le sommaire entier.
   */
  const rubrique: Rubrique = page ?? "compte";
  const pageMobile = page === "preferences" ? undefined : page;
  /** Les pages de la licence, lues une fois : le sommaire et la colonne les montrent. */
  const licence: RubriqueDeLaLicence[] = [
    ...(COMMERCE
      ? [
          {
            page: "abonnement" as const,
            titre: t("pme.reglages.abo"),
            detail: resumeDesOffres || (f?.offre ? libelleDOffre(catalogue, f.offre) : ABSENT),
            valeur: null,
            teinte: "acc" as const,
            icone: <IcCarte />,
          },
        ]
      : []),
    {
      page: "societes",
      titre: t("pme.reglages.orgs"),
      detail: fiches.data
        ? t("pme.reglages.sommaire.avecCompta", {
            count: fiches.data.filter((x) => x.cabinet).length,
          })
        : " ",
      valeur: nombre(abo.organisations.length, locale),
      teinte: "az",
      icone: <IcImmeuble />,
    },
    {
      page: "utilisateurs",
      titre: t("pme.reglages.sieges"),
      detail: t("pme.reglages.abo.siegesOccupes"),
      valeur: utilisateurs(f ?? null, locale),
      teinte: "am",
      icone: <IcPersonnes />,
    },
  ];

  return (
    <div data-ecran="parametres" data-rubrique={rubrique} className="rg-rise">
      {pageMobile ? (
        // Sur ordinateur, la colonne des sections remplace le retour, sauf
        // pendant la suite de l'arrivée, qui ramène à son étape.
        <div className={cn("top", !depuis && "rg-mobile-seul")}>
          <button
            type="button"
            className="bk"
            aria-label={t("pme.regler.retour")}
            onClick={() => void navigate(cibleDeRetourDesReglages(depuis))}
          >
            <svg viewBox="0 0 24 24" className="g" aria-hidden>
              <path d="M14.5 5.5L8 12l6.5 6.5" />
            </svg>
          </button>
        </div>
      ) : null}
      <h1 className={pageMobile ? "rg-bureau-seul" : undefined}>{t("pme.reglages.titre")}</h1>

      <NavDesReglages rubrique={rubrique} licence={licence} />

      <div className="rg-corps">
        {/* ─────────────────────────────────────────────────── le compte */}
        {!pageMobile ? (
          <div className="rg-groupe" data-pour="compte">
            {/*
             * 23 octobre 2026 (« trop d'écriture, simplifier sans rien perdre ») :
             * chaque phrase d'explication de cet écran est passée derrière le ⓘ de
             * son titre (`components/malica/aide.tsx`). Rien n'est supprimé.
             */}
            <div className="sec rg-tete">
              <h2>
                {t("pme.reglages.compte")}
                <Aide
                  titre={t("pme.reglages.compte")}
                  paragraphes={[{ texte: t("pme.reglages.profil.aide") }]}
                />
              </h2>
            </div>
            {/*
             * Le profil en tête (maquette du 1er novembre 2026) : l'initiale en grand,
             * le nom que la personne a écrit (`identity.profiles`), son adresse, son
             * rôle et sa société. Aucun nom n'est inventé : sans prénom, l'adresse.
             */}
            <div className="card profil">
              <span className="av" aria-hidden>
                {maPhoto ? <img src={maPhoto} alt="" /> : identite.initiale}
              </span>
              <b>{identite.nom}</b>
              {identite.courriel ? <span className="ml">{identite.courriel}</span> : null}
              <span className="pills">
                {acces.data?.role ? (
                  <span className="pill">{roleLisible(acces.data.role, t)}</span>
                ) : null}
                {/* Plusieurs sociétés : chacune a sa carte plus bas, aucune n'est « la » société. */}
                {pme.dossiers.length <= 1 ? (
                  <span className="pill neutre">{pme.orgName}</span>
                ) : null}
              </span>
              {/*
               * Le pluriel passe par `count` : « 1 organisation(s) » n'existe dans
               * aucune langue, et l'arabe ne s'accorde pas comme le français.
               */}
              <span className="ro">
                {t("pme.reglages.compte.orgs", { count: pme.dossiers.length })}
              </span>
              <MaPhoto aUnePhoto={Boolean(maPhoto)} />
              <MonNom />
              {/* Son Mon espace des sociétés quittées : il part avec le compte (lot 4). */}
              <LienMonEspaceParti className="btn btn-sec mt-2" />
              <LienConfidentialite className="btn btn-sec mt-2" />
              <SeDeconnecter className="btn btn-sec mt-2" />
            </div>

            {/*
             * ============================================ LE SOMMAIRE (planche 4)
             *
             * 7 novembre 2026, approuvé : « un sommaire court, puis une liste qu'on
             * cherche ». Les Réglages d'un compte de cent sociétés faisaient 55 000
             * pixels — une carte par société, une carte de sièges par société.
             * Chaque thème a désormais sa page ; ce sommaire en dit l'essentiel en
             * chiffres. L'abonnement n'existe pas dans la coque Android.
             */}
            <div className="sommaire rg-mobile-seul">
              {licence.map((r) => (
                <Link key={r.page} to="/pme/reglages" search={{ page: r.page }} className="it">
                  <span className={`ic ${r.teinte}`} aria-hidden>
                    {r.icone}
                  </span>
                  <span className="t">
                    <b>{r.titre}</b>
                    <span>{r.detail}</span>
                  </span>
                  {r.valeur !== null ? <span className="v">{r.valeur}</span> : null}
                  <IcChevron />
                </Link>
              ))}
            </div>
          </div>
        ) : null}

        {/* Sous « Toutes les sociétés » : l'abonnement est celui d'UNE société, on la choisit. */}
        {page === "abonnement" && COMMERCE && pme.societeAffichee === null ? (
          <SocietesALaLigne note="pme.toutes.parSociete" mode="ouvrir" />
        ) : null}

        {page === "abonnement" && COMMERCE && pme.societeAffichee !== null ? (
          <>
            {/* ─────────────────────────────────────────────── l'abonnement */}
            {/* « Mon abonnement » s'ouvre ici depuis l'accueil (`#mon-abonnement`). */}
            <div className="sec rg-tete" id="mon-abonnement">
              <h2>
                {t("pme.reglages.abo")}
                <Aide
                  titre={t("pme.reglages.abo")}
                  paragraphes={[
                    { texte: t("pme.reglages.abo.sous") },
                    ...(COMMERCE ? [{ texte: t("pme.reglages.abo.facture") }] : []),
                  ]}
                />
              </h2>
            </div>
            {/*
             * L'offre en cours, en carte de tête (maquette du 1er novembre 2026) :
             * son nom en grand, son état en pastille, le prix et ce qu'il comprend.
             */}
            <div className="card abo hero">
              <div className="kick">
                {/* Plusieurs sociétés : la carte dit de laquelle est cette offre. */}
                <u>
                  {pme.dossiers.length > 1
                    ? `${t("pme.reglages.abo.kicker")} · ${pme.orgName}`
                    : t("pme.reglages.abo.kicker")}
                </u>
                {f?.statut ? (
                  <span className={cn("pill", f.statut !== "active" && "am")}>
                    <i aria-hidden />
                    {etatDeLicence(f.statut, t)}
                  </span>
                ) : null}
              </div>
              <div className="nm">
                <b>{f?.offre ? libelleDOffre(catalogue, f.offre) : ABSENT}</b>
                {/*
                 * La comptabilité a choisi l'abonnement : aucun prix, son nom
                 * (décision du 8 novembre 2026). Un complément payé par la
                 * société, s'il y en a un, se lit en plus.
                 */}
                {COMMERCE && !f?.pris_en_charge_par ? (
                  <span className="px">
                    {f?.prix_mensuel_ht ? aLEchelle(f.prix_mensuel_ht) : ABSENT}
                    <small>{t("pme.reglages.abo.parMois", { devise: pme.currency })}</small>
                  </span>
                ) : null}
              </div>
              {f?.pris_en_charge_par ? (
                <p className="mn">
                  {f.prix_mensuel_ht
                    ? t("pme.reglages.abo.priseEnChargeEtComplement", {
                        comptabilite: f.pris_en_charge_par,
                        prix: aLEchelle(f.prix_mensuel_ht),
                        devise: pme.currency,
                      })
                    : t("pme.reglages.abo.priseEnCharge", { comptabilite: f.pris_en_charge_par })}
                </p>
              ) : COMMERCE ? (
                <TtcEtReport ht={f?.prix_mensuel_ht ?? null} />
              ) : null}

              <div className="det">
                <div>
                  <u>{t("pme.reglages.abo.organisations")}</u>
                  <b>{nombre(f?.organisations, locale)}</b>
                </div>
                <div>
                  <u>{t("pme.reglages.abo.siegesOccupes")}</u>
                  <b>{utilisateurs(f ?? null, locale)}</b>
                </div>
                <div>
                  <u>{t("pme.reglages.abo.siegesMax")}</u>
                  <b>{plafond(f, locale, t)}</b>
                </div>
                <div>
                  <u>{t("pme.reglages.abo.lectures")}</u>
                  <b>{nombre(f?.lectures_droit, locale)}</b>
                </div>
              </div>

              {/* Résiliée (B-17) : plus aucune lecture servie, le compteur ne se montre plus. */}
              {licenceResiliee(f?.statut) ? null : (
                <div className="q">
                  <span className="hd">
                    <u>{t("pme.reglages.abo.consommees")}</u>
                    <b>
                      {nombre(f?.lectures_consommees, locale)} / {nombre(f?.lectures_droit, locale)}
                    </b>
                  </span>
                  {/*
                   * La barre ne se remplit que si les deux nombres existent. Une barre
                   * vide se lit « zéro lecture ce mois » — un fait, et il serait faux.
                   * Sans la ligne, on montre la piste nue et on dit pourquoi.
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
                  {abo.ennui ? <p className="warn">{abo.ennui}</p> : null}
                </div>
              )}
            </div>

            {/* ──────────────────────────── changer d'offre, et les recharges */}
            {/*
             * Le `<span>` d'un `.sec` est une ÉTIQUETTE courte (« Licence en
             * direct ») : une phrase y écrasait le titre en colonne d'une lettre,
             * relevé sur l'appareil le 19 octobre. La phrase va dessous.
             */}
            {/*
             * Résiliée (B-17) : la garde dit la fin et comment repartir ; rien ne se paie ni ne
             * se change ici. Les factures, elles, restent consultables.
             * Archivée : rien ne se souscrit ni ne se paie (F-18) ; la base le refuse aussi.
             */}
            {COMMERCE && licenceResiliee(f?.statut) ? <MesFactures /> : null}
            {COMMERCE && !licenceResiliee(f?.statut) && !pme.archivee ? (
              <>
                {/* Ce qui reste à payer, juste sous l'offre : c'est le geste qui attend. */}
                <ARegler />
                {/* La proposition de la comptabilité, là où l'on regarde son abonnement. */}
                <AbonnementDeLaComptabilite tenantId={pme.tenantId} propositionsSeules />
                <div className="sec">
                  <h2>
                    {t("pme.reglages.offres")}
                    <Aide
                      titre={t("pme.reglages.offres")}
                      paragraphes={[{ texte: t("pme.reglages.offres.sous") }]}
                    />
                  </h2>
                </div>
                {/* Sur ordinateur, les offres se rangent en grille. */}
                <div className="rg-offres">
                  <ChangerDOffre />
                </div>
                <PayerALAnnee />
                <MesFactures />

                <div className="sec">
                  <h2>
                    {t("pme.reglages.recharges")}
                    <Aide
                      titre={t("pme.reglages.recharges")}
                      paragraphes={[{ texte: t("pme.reglages.recharges.sous") }]}
                    />
                  </h2>
                </div>
                <MesRecharges />
                {/* Résilier : en dernier, discret, toujours confirmé (CGV, art. 8). */}
                <Resilier />
              </>
            ) : null}
          </>
        ) : null}

        {page === "societes" ? (
          <>
            {/* ───────────────────────────────────────────── les organisations */}
            <div className="sec rg-tete">
              <h2>
                {t("pme.reglages.orgs")}
                <Aide
                  titre={t("pme.reglages.orgs")}
                  paragraphes={[
                    {
                      texte: `${t("pme.reglages.org.matricule")} ${t("pme.reglages.org.matricule.fort")}`,
                    },
                    { texte: t("pme.reglages.orgs.ajouter.sous") },
                  ]}
                />
              </h2>
              {/*
               * « n sur m » ne vaut que pour UNE licence : avec des sociétés sur
               * plusieurs licences, « 2 sur 1 » mêlait la mienne et celle d'un autre
               * titulaire (staging, 3 novembre 2026). Le nombre seul, alors.
               */}
              <span>
                {/* Les sociétés DE la licence sur celles que son offre comprend
                  (« 1 sur 2 » en Premium ; recette du 11 novembre, 3.1). */}
                {[...abo.titulaire.values()].every(Boolean) && societesIncluses !== null
                  ? t("pme.reglages.surTotal", {
                      n: nombre(f?.organisations, locale),
                      total: nombre(societesIncluses, locale),
                    })
                  : nombre(abo.organisations.length, locale)}
              </span>
            </div>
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
            {/*
             * « Une deuxième société ». Ouverte, elle ajoute une organisation à la
             * licence ; verrouillée, elle dit sous quelle offre elle s'ouvre. Elle ne
             * disparaît dans aucun des deux cas.
             */}
            <div className="grp">
              {/*
               * La même entrée pour toutes les offres (recette du 11 novembre, 3.1) :
               * une société se crée toujours. Hors de l'offre qui les regroupe, elle
               * vit sur sa propre licence, et l'entrée dit, sur le web seulement,
               * l'offre qui les regroupe. La coque ne nomme ni offre ni prix.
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
            {/* Sur ordinateur, la situation fiscale vit avec les sociétés (maquette). */}
            <TitreDeLaSituationFiscale className="rg-bureau-seul" />
            <div className="rows rg-bureau-seul">
              <LienDeLaFiche />
            </div>
          </>
        ) : null}

        {page === "utilisateurs" ? (
          <>
            {/* ───────────────────────────────────────────────────── les sièges */}
            <div className="sec rg-tete">
              <h2>
                {t("pme.reglages.sieges")}
                <Aide
                  titre={t("pme.reglages.sieges")}
                  paragraphes={[
                    { texte: t("pme.reglages.sieges.sous") },
                    { texte: t("pme.membres.roles.aide") },
                    { texte: t("pme.membres.lede") },
                  ]}
                />
              </h2>
              {/* Le même compte que la ligne de l'abonnement : occupés sur inclus. */}
              <span>{utilisateurs(f ?? null, locale)}</span>
            </div>
            <Sieges abo={abo} verrou={verrous.sieges} />

            {/*
             * ============================================= UNE SEULE INVITATION
             *
             * L'écran en portait trois le 19 octobre — « Qui entre dans ce
             * dossier », « Inviter un siège » sous chaque société, « Inviter un
             * propriétaire ». Il n'en reste qu'une, qui choisit le rôle
             * (`inviter-dans-mon-dossier.tsx`), et elle n'apparaît que si l'offre
             * porte des places : sinon c'est la carte verrouillée, plus haut, qui
             * parle. La transmission de la licence suit, seulement quand il y a un
             * autre propriétaire à qui la transmettre.
             */}
            {verrous.sieges.ouvert ? (
              <>
                {/* Dans l'application Android, la base n'offre que les places
              incluses (`facturation.place_offrir`, 20261023120000) : une place
              qui serait facturée est un achat, et reste au web et à la PWA. */}
                <InviterDansMonDossier
                  occupes={f?.sieges_occupes == null ? null : Number(f.sieges_occupes)}
                />
                <MesProprietaires />
              </>
            ) : null}
          </>
        ) : null}

        {!pageMobile ? (
          <>
            <div className="rg-groupe" data-pour="preferences">
              {/* Sur ordinateur, ces réglages ont leur page et son titre. */}
              <div className="sec rg-tete rg-bureau-seul">
                <h2>{t("pme.reglages.preferences")}</h2>
              </div>
              {/* ──────────────────────── la fiche, les alertes, les échéances */}
              <TitreDeLaSituationFiscale className="rg-mobile-seul" />
              <div className="rows">
                {/*
                 * La porte vers la situation fiscale. Elle est ici et non sur
                 * l'accueil : ce réglage se fait une fois puis se revisite rarement.
                 * Mais il commande la moitié des réponses de Malica — sans régime
                 * connu, elle ne peut ni qualifier une opération ni répondre sur une
                 * déduction. Sur ordinateur, elle se range avec les sociétés.
                 */}
                <LienDeLaFiche className="rg-mobile-seul" />
                {/*
                 * Pas d'interrupteurs de notification : rien n'envoie encore. On mène
                 * là où les alertes existent réellement plutôt que de faire basculer
                 * trois boutons qui ne changeraient rien. Ils reviendront avec l'envoi.
                 */}
                <Link to="/pme/notifications" className="rw">
                  <span className="bd">
                    <b>{t("pme.nav.notifs")}</b>
                  </span>
                  <IcChevron />
                </Link>
                <Link to="/pme/echeances" className="rw">
                  <span className="bd">
                    <b>{t("pme.nav.echeances")}</b>
                  </span>
                  <IcChevron />
                </Link>
              </div>
            </div>

            {/* ───────────────────────────────── la langue et l'apparence */}
            <div className="rg-groupe rg-langue" data-pour="compte">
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
            </div>

            <div className="rg-groupe rg-apparence" data-pour="compte">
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
                    {/* La vignette du thème, sur ordinateur seulement (maquette). */}
                    <span className="vg rg-bureau-seul" data-apparence={a.cle} aria-hidden />
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rg-groupe" data-pour="preferences">
              {/* Planche 5 (7 novembre 2026) : le côté du « + », pour la main qui tient le téléphone. */}
              <div className="rows">
                <Link to="/pme/bouton-plus" className="rw">
                  <span className="bd">
                    <b>{t("pme.boutonPlus.titre")}</b>
                    <span>
                      {coteDuPlus === "gauche"
                        ? t("pme.boutonPlus.gauche")
                        : t("pme.boutonPlus.droite")}
                    </span>
                  </span>
                  <IcChevron />
                </Link>
              </div>

              {/* ───────────────────────────────────────────────── vos données */}
              <div className="sec">
                <h2>
                  {t("pme.reglages.donnees")}
                  <Aide
                    titre={t("pme.reglages.donnees")}
                    paragraphes={[
                      { texte: t("pme.reglages.note") },
                      {
                        titre: t("pme.reglages.donnees.espace"),
                        texte: t("pme.reglages.donnees.espace.sous"),
                      },
                      {
                        titre: t("pme.reglages.donnees.biblio"),
                        texte: t("pme.reglages.donnees.biblio.sous"),
                      },
                      {
                        titre: t("pme.reglages.donnees.conservation"),
                        texte: t("pme.reglages.donnees.conservation.sous"),
                      },
                    ]}
                  />
                </h2>
              </div>
              <div className="rows">
                <Link to="/pme/coffre" className="rw">
                  <span className="bd">
                    <b>{t("pme.reglages.donnees.espace")}</b>
                  </span>
                  <IcChevron />
                </Link>
                <Link to="/pme/list" className="rw">
                  <span className="bd">
                    <b>{t("pme.reglages.donnees.biblio")}</b>
                  </span>
                  <IcChevron />
                </Link>
                <div className="rw">
                  <span className="bd">
                    <b>{t("pme.reglages.donnees.conservation")}</b>
                  </span>
                  <span className="vl">{t("pme.reglages.donnees.conservation.valeur")}</span>
                </div>
                {/*
                 * Le bouton éteint « Changer de forfait » est parti le 19 octobre :
                 * l'offre se change pour de bon dans « Changer d'offre », plus haut.
                 * Un second geste, mort, au même écran, se lisait « pas encore ».
                 */}
              </div>

              {/* ───────────────────────── signaler, les pannes, la version */}
              <div className="sec">
                <h2>
                  {t("pme.reglages.signaler")}
                  <Aide
                    titre={t("pme.reglages.signaler")}
                    paragraphes={[{ texte: t("pme.reglages.signaler.sous") }]}
                  />
                </h2>
              </div>
              <Signalement />

              <div className="sec">
                <h2>{t("pme.reglages.version")}</h2>
              </div>
              <Versions />

              <p className="foot">{t("pme.reglages.pied")}</p>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Les sections des Réglages, en colonne — sur ordinateur seulement (maquette
 * « NavReglages ») : Vous, la licence, l'application. Au téléphone, le
 * sommaire tient ce rôle ; les pages de la licence sont les mêmes lignes.
 */
function NavDesReglages({
  rubrique,
  licence,
}: {
  rubrique: Rubrique;
  licence: readonly RubriqueDeLaLicence[];
}) {
  const { t } = useI18n();
  /*
   * La section ouverte est dite par la page, pas devinée par le routeur : il
   * tiendrait « Compte » (sans recherche) pour actif sous toutes les autres.
   */
  const entree = (r: Rubrique, titre: string, detail: string) => (
    <Link
      key={r}
      to="/pme/reglages"
      search={r === "compte" ? {} : { page: r }}
      className="it"
      activeOptions={{ exact: true }}
      aria-current={r === rubrique ? "page" : undefined}
    >
      <b>{titre}</b>
      <span>{detail}</span>
    </Link>
  );
  return (
    <nav className="rg-nav rg-bureau-seul" aria-label={t("pme.reglages.bureau.nav")}>
      <p className="gr">{t("pme.reglages.bureau.vous")}</p>
      {entree("compte", t("pme.reglages.compte"), t("pme.reglages.bureau.compte"))}
      <p className="gr">{t("pme.reglages.bureau.licence")}</p>
      {licence.map((r) =>
        entree(r.page, r.titre, r.valeur !== null ? `${r.detail} · ${r.valeur}` : r.detail),
      )}
      <p className="gr">{t("pme.reglages.bureau.application")}</p>
      {entree("preferences", t("pme.reglages.preferences"), t("pme.reglages.preferences.detail"))}
    </nav>
  );
}

/**
 * Le titre de la situation fiscale, avec son ⓘ (la fiche, les alertes, les
 * échéances) : dans les préférences au téléphone, avec les sociétés sur
 * ordinateur — une seule source pour les deux places.
 */
function TitreDeLaSituationFiscale({ className }: { className: string }) {
  const { t } = useI18n();
  return (
    <div className={cn("sec", className)}>
      <h2>
        {t("fiche.titre")}
        <Aide
          titre={t("fiche.titre")}
          paragraphes={[
            { titre: t("fiche.champ.imposition"), texte: t("fiche.sous") },
            { titre: t("pme.nav.notifs"), texte: t("pme.reglages.alertes.sous") },
            { titre: t("pme.nav.echeances"), texte: t("pme.reglages.echeances.sous") },
          ]}
        />
      </h2>
    </div>
  );
}

/** La porte vers la situation fiscale : dans les préférences au téléphone, avec les sociétés sur ordinateur. */
function LienDeLaFiche({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <Link to="/pme/fiche" className={cn("rw", className)}>
      <span className="bd">
        <b>{t("fiche.champ.imposition")}</b>
      </span>
      <IcChevron />
    </Link>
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
      ? texteDeLErreur(panne, "routes/_authenticated/pme.reglages", t("common.error"))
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
 * | Team    | les sièges s'ouvrent — invitation et reprise de place          |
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
    queryKey: [CLE_FORFAIT, org.tenantId],
    queryFn: () => office().facturation.monForfait(org.tenantId),
    enabled: dossier !== undefined,
    retry: false,
    staleTime: 5 * 60 * 1000,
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
      <p className="mn">
        {t("pme.reglages.org.cabinet")}{" "}
        <b>{cabinet.data?.name ?? t("pme.reglages.org.cabinet.aucun")}</b>
      </p>
      {forfait.data?.offre ? (
        <p className="mn">
          {t("pme.reglages.org.offre")} <b>{libelleDOffre(catalogue, forfait.data.offre)}</b>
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
      {/* Le propriétaire invite sa comptabilité, externe ou interne (7.1, 7.2). */}
      {dossier?.role === "dirigeant" ? (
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
 * Le TTC du mois et le report du mois dernier, sous le prix HT.
 *
 * Les deux viennent de la base : `prix_ttc` par la fiscalité de la facture
 * (TVA en vigueur, droit de timbre), `mon_report` par le calcul mois par mois
 * de `facturation.report_de`. Sans émetteur désigné, pas de TTC — l'écran se
 * tait plutôt que de supposer un taux (R4).
 */
function TtcEtReport({ ht }: { ht: string | null }) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const aLEchelle = usePrix();
  const ttc = useQuery({
    queryKey: ["prix-ttc", ht],
    queryFn: () => office().facturation.prixTtc(ht!),
    enabled: ht !== null,
    staleTime: 10 * 60 * 1000,
  });
  const report = useQuery({
    queryKey: ["mon-report", pme.tenantId],
    queryFn: () => office().facturation.monReport(pme.tenantId),
  });
  const n = report.data?.report ?? 0;
  return (
    <>
      {ttc.data ? (
        <p className="ttc">
          {t("pme.reglages.abo.ttc", {
            ttc: aLEchelle(ttc.data.ttc),
            devise: pme.currency,
            tva: aLEchelle(ttc.data.tva),
            timbre: aLEchelle(ttc.data.timbre),
          })}
        </p>
      ) : null}
      {n > 0 ? (
        <p className="ttc">
          {t("pme.reglages.abo.report", { count: n, n: quantite(String(n), locale) })}
        </p>
      ) : null}
    </>
  );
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
      setRetour(texteDeLErreur(e, "routes/_authenticated/pme.reglages", t("common.error")));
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

      {ouvert ? (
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
   * places, société par société — et « Reprendre la place » — s'ouvrent dans
   * sa fiche, en feuille.
   */
  const personnes = grouperParPersonne(abo.sieges, locale);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const feuille = useRef<HTMLDivElement>(null);
  const fermer = useCallback(() => setOuverte(null), []);
  useSuperposition(ouverte !== null, fermer, feuille);
  const personne = personnes.find((x) => x.userId === ouverte);
  const peutReprendre = (tenantId: string) =>
    abo.titulaire.get(tenantId) === true &&
    ((pme.dossiers.find((d) => d.id === tenantId)?.role ?? null) === "dirigeant" ||
      (tenantId === pme.tenantId && dirigeant));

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
                  {roleLisible(x.rolePrincipal, t)} ·{" "}
                  {t("pme.reglages.personnes.societes", { count: x.places.length })}
                </span>
                {/* …deux colonnes sur ordinateur. */}
                <span className="ro rg-bureau-seul">{roleLisible(x.rolePrincipal, t)}</span>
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
                </div>
              </div>
            </div>,
            document.querySelector('[data-surface="pme"]') ?? document.body,
          )
        : null}

      {aucune ? (
        <div className="card">
          <p className="t-body">
            {abo.enCours ? t("common.loading") : (abo.ennui ?? t("pme.reglages.sieges.aucun"))}
          </p>
        </div>
      ) : null}

      {/*
       * Fermée, c'est la carte verrouillée, qui nomme l'offre et ne disparaît
       * pas — « Mes sièges · Team » est la seule chose qui apprenne à un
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
 * « Reprendre la place » appelle `facturation.libererPlace`. La base peut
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

  const liberer = useMutation({
    mutationFn: () => office().facturation.libererPlace(siege.tenant_id, siege.user_id),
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
    onError: (e: unknown) =>
      setRetour(texteDeLErreur(e, "routes/_authenticated/pme.reglages", t("common.error"))),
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
          <b>{siege.nom ?? siege.email ?? ABSENT}</b>
          {siege.nom && siege.email ? <span className="ml">{siege.email}</span> : null}
          <span className={cn("ro", siege.role === "dirigeant" && "pr")}>
            <i />
            {roleLisible(siege.role, t)}
          </span>
        </span>
        {/* Pas de colonne « Lectures » : `licence_sieges_v` ne les porte pas,
            et un « — » permanent n'informait de rien. */}
      </div>
      {dirigeant && !moi ? (
        /*
         * `.acts` n'existe que sous `.org` dans la feuille : ici, c'est le
         * bouton secondaire commun qui sert, avec le survol vermillon des
         * gestes qui retirent quelque chose.
         */
        <button
          type="button"
          className="btn btn-sec btn-sup"
          style={{ width: "auto" }}
          disabled={liberer.isPending}
          onClick={() => liberer.mutate()}
        >
          {t("pme.reglages.siege.reprendre")}
        </button>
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
 * Le champ et le bouton gardent leurs utilitaires : la feuille d'écran ne
 * style aucune zone de saisie, et ce bloc marche depuis le 13 octobre.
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
      ? texteDeLErreur(envoi.error, "routes/_authenticated/pme.reglages", t("common.error"))
      : "";

  return (
    <div className="card">
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={2000}
        rows={2}
        placeholder={t("pme.reglages.signaler.champ")}
        aria-label={t("pme.reglages.signaler")}
        className="mt-2 w-full border border-line-strong bg-transparent px-3 py-2 text-[14px] leading-[1.45] placeholder:text-muted-foreground"
      />
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="t-meta" aria-live="polite">
          {retour}
        </span>
        <button
          type="button"
          className="btn"
          style={{ width: "auto" }}
          disabled={message.trim() === "" || envoi.isPending}
          onClick={() => envoi.mutate()}
        >
          {t("pme.reglages.signaler.envoyer")}
        </button>
      </div>
    </div>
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
 * Le plafond de places. Vide quand la ligne est lue (`sieges_inclus` connu) :
 * l'offre n'en a pas (grille du 19 octobre) — on le dit, on n'écrit pas « — ».
 */
function plafond(f: MonForfait | null, locale: string, t: (k: MessageKey) => string): string {
  if (f && f.sieges_max === null && f.sieges_inclus !== null) return t("pme.reglages.sansPlafond");
  return nombre(f?.sieges_max, locale);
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
        places,
      };
    })
    .sort((a, b) => b.places.length - a.places.length);
}

/* ══════════════════════════════════════════════════════════════════════════
 * LES TROIS ICÔNES DE L'ÉCRAN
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

function IcCarte() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10h18" />
    </svg>
  );
}

function IcImmeuble() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <path d="M4 21V5l8-2v18M12 9h8v12" />
    </svg>
  );
}

function IcPersonnes() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" />
    </svg>
  );
}
