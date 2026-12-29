/**
 * L'accueil de la PME — ce qui attend le dirigeant, ses dossiers et ses pièces récentes.
 *
 * Écran de la PME, sa page d'entrée : les sept dossiers en pochettes, le résumé de la
 * période, les pièces récentes, un accès direct à Malica et au cabinet mandaté. Un dossier
 * neuf est renvoyé vers l'écran d'arrivée (`/pme/bienvenue`).
 *
 * Les données viennent de `useAccueil` et de la coque PME. Un compteur absent s'affiche « — »,
 * jamais « 0 » : zéro est un fait comptable, l'absence n'en est pas un. L'offre se voit au
 * compteur de lectures et aux cartes verrouillées, visibles et jamais masquées. Le dépôt
 * « cabinet » n'est pas au contrat : aucun appel n'est inventé pour lui.
 */
import { InvitationsPourMoi } from "@/components/malica/InvitationsPourMoi";
import { sensDuSolde } from "@/lib/sens-du-solde";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import portraitMalica from "@/assets/malica.webp";
import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import {
  attendLaPersonne,
  avancementDeLaListe,
  derniereRemise,
  etatDeLAccueil,
  piecesAExporter,
  piecesALire,
  piecesEnEchec,
  raisonCourte,
} from "@/lib/lecture";
import {
  aLireHorsDeLaFile,
  ecarterLesRefusees,
  identifiantsDuLot,
  piecesTenuesParLaFile,
} from "@/lib/lot-de-capture";
import { useDestinationDeLEnvoi } from "@/hooks/use-destination-de-l-envoi";
import type { MessageKey } from "@malica/socle/messages";
import { reprisesDesLots, type AttenteDuLot } from "@/lib/lots-en-cours";
import { useLotsEnCours } from "@/hooks/use-lots-en-cours";
import { motDuStatut } from "@/lib/statut";
import { statutDuCircuit } from "@malica/socle/statut-d-envoi";
import { issueDeLecture } from "@malica/socle/issue-de-lecture";
import { PastilleAEnvoyer } from "@/components/malica/file-locale";
import { LectureEnEchec, type LectureSuivie } from "@/components/malica/lecture-en-echec";
import { RailDesDossiers } from "@/components/malica/rail-des-dossiers";
import { usePme } from "@/components/malica/pme-context";
import { useMotsDeLaTva } from "@/hooks/use-declarations-de-tva";
import { useAccueil } from "@/hooks/use-accueil";
import { ChoixDuMois } from "@/components/malica/choix-du-mois";
import { moisDeLAdresse } from "@/lib/mois-de-l-adresse";
import { arriveeAPresenter, useArriveeVue } from "@/hooks/use-arrivee-vue";
import { useBureau } from "@/hooks/use-bureau";
import {
  legendeDe,
  montantDeLaLigne,
  useChiffreDeLaSociete,
  useChiffresParSociete,
} from "@/hooks/use-chiffres-par-societe";
import { libelleDOffre, useCatalogueDesOffres } from "@/hooks/use-offres";
import { useNonAssujetti } from "@/hooks/use-regime-tva";
import { currentPeriod } from "@/hooks/use-tva";
import { COMMERCE } from "@/capabilities/coque";
import { lireLOffreDuSite } from "@/lib/offre-du-site";
import { useNomDeLaPiece } from "@/hooks/use-nom-de-la-piece";
import { useI18n } from "@/i18n";
import { nombre, utilisateursInclus } from "@/lib/forfait";
import { jourLocal, jourOuInstant, montant, montantSigne } from "@/lib/lisible";
import { echeancesParJour } from "@/lib/echeances-par-jour";
import { montantDeLaPiece } from "@/lib/totaux-des-pieces";
import { nomPourSaluer } from "@/lib/nom-de-la-personne";
import { office } from "@/verticals/malica-office/composition";
import { usePiecesLues, usePiecesLuesDesSocietes } from "@/hooks/use-pieces-lues";
import { epinglees, ordreDesSocietes, recentes, societesMontrees } from "@/lib/mes-societes";
import { useDossiers } from "@/hooks/use-dossiers";
import { ExporterDepuisLaPme } from "@/components/malica/exporter-depuis-la-pme";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { dossierDeLaPiece } from "@/lib/dossiers";
import type { PieceLue } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/pme/")({
  staticData: { titre: "pme.nav.home" },
  head: () => ({
    meta: [
      {
        name: "description",
        content: "Ce que Malica a préparé : la TVA récupérée, le résultat, ce qui attend.",
      },
      { property: "og:title", content: "Espace société — Malica Office" },
      {
        property: "og:description",
        content: "Ce que Malica a préparé : la TVA récupérée, le résultat, ce qui attend.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  // Le mois que montre la carte de TVA, choisi sur la carte (recette Play, 7 décembre 2026).
  validateSearch: moisDeLAdresse,
  component: Accueil,
});

/*
 * ================================================= LES TROIS LIBELLÉS, AU DICTIONNAIRE
 *
 * « Lectures restantes », « Mes sièges » et « Mes sociétés » vivaient ici en
 * français, nommés comme une dette. Ils sont entrés au dictionnaire le
 * 18 octobre 2026 — `pme.home.lectures`, `pme.home.sieges`,
 * `pme.home.societes` — et se lisent désormais par `t()` dans les trois
 * langues. Rien sur cet écran n'est plus en dur.
 *
 * Les noms des offres (« Team », « Premium ») ne se traduisent pas, mais ne
 * s'écrivent pas ici non plus : ils viennent du catalogue (`ref.offres`).
 */

/*
 * ========================================== L'ABONNEMENT VIENT DU CONTEXTE
 *
 * Trente lignes vivaient ici : une interface `Forfait`, un `DepotFacturation`
 * local et un `creerDepotHttp("facturation")` posé à côté du point de
 * composition — donc hors du test qui confronte chaque port au contrat. La
 * capture et les réglages en avaient chacun leur copie, sur deux clés de
 * cache, avec deux règles de dégradation qui ne jugeaient pas le même fait.
 *
 * `FacturationRepository` existe maintenant au socle, `composition.ts` le
 * monte, et le layout `pme.tsx` le lit UNE fois — ce que la règle du câblage
 * demandait depuis le début. Cet écran le reçoit, et ne demande rien.
 */

/**
 * Un entier rendu par la base, ou l'absence — qui s'écrit « — » et jamais « 0 ».
 *
 * Il lisait `typeof valeur === "number"`, et les `integer` de PostgreSQL
 * arrivent en chaînes selon le pilote : un compteur bien rempli aurait pu
 * s'afficher « — ». `nombre()` lit les deux formes, et n'invente aucun zéro.
 */
function compte(valeur: number | string | null | undefined): string {
  const n = nombre(valeur);
  return n === null ? "—" : String(n);
}

/** Ce qu'un lot laissé en route attend, en une phrase. */
const REPRISE: Record<AttenteDuLot, MessageKey> = {
  en_lecture: "pme.reprise.enLecture",
  a_envoyer: "pme.reprise.aEnvoyer",
  a_verifier: "pme.reprise.aVerifier",
  non_lues: "pme.reprise.nonLues",
  a_lire: "pme.reprise.aLire",
};

/** L'écran, pour le journal des pannes. */
const ECRAN = "routes/_authenticated/pme.index";

/** Combien de cartes une rangée montre : au-delà, « Tout voir ». */
const RANGEE = 8;
/** Combien de pièces récentes, en grille de deux. */
const RECENTES = 4;

/**
 * L'accueil PME — le dessin validé (`livraison/ecrans/malica-accueil.html`,
 * bloc `data-plan="solo"`), porté tel quel.
 *
 * ============================================================== CE QUI A CHANGÉ
 *
 * Le balisage, et lui seul. Le câblage est celui d'avant, ligne pour ligne :
 * `useAccueil(periode)`, `usePme()`, `usePanneauMalica`, la requête
 * `mon-cabinet`, la redirection vers `/pme/bienvenue` pour un dossier neuf,
 * `useSuperposition`, les clés i18n. Les mêmes données, une autre structure.
 *
 * ================================================ LE CSS EXISTE, ON NE L'ÉCRIT PAS
 *
 * `styles-pme.css` porte déjà toutes les règles du dessin sous
 * `[data-surface="pme"] [data-ecran="accueil"]`. Cet écran pose donc
 * `data-ecran="accueil"` sur sa racine et n'emploie QUE les classes du dessin —
 * `.chips .me .chip .pad .tiles .tile .tl .bdg .ar .sec .hero .amb .por .in
 * .sig .cta .stack .acts .act .hd .pg .lock .ask .q .mic .g`. Aucune classe
 * utilitaire par-dessus : une seule d'entre elles contredirait le dessin.
 *
 * `.app` du dessin n'est PAS rendu, et c'est délibéré : la règle portée
 * `[data-ecran="accueil"] .app{padding-top:4rem}` réservait la place de la
 * rangée de démonstration « Basic · Solo · Team · Premium », qui n'existe pas
 * dans l'application. Le cadre (largeur maximale, fond, aires sûres) est déjà
 * tenu par le layout `pme.tsx`.
 *
 * `.nav` non plus : la barre du bas est rendue par `pme.tsx`, une fois pour
 * tous les écrans PME. La redessiner ici en ferait deux.
 *
 * ================================================== L'ABONNEMENT NE S'AFFICHE PAS
 *
 * La rangée des quatre forfaits est une affordance de maquette. Dans
 * l'application, l'offre se voit à deux endroits seulement : le compteur de
 * lectures, et les cartes `.lock` — visibles, jamais masquées, parce qu'un
 * produit qui cache ce qu'il vend ne le vend pas.
 *
 * ============================================ CE QUI N'EST PAS BRANCHÉ, ET POURQUOI
 *
 * `cabinet.documents` et `cabinet.accuserReception` n'existent pas : le dépôt
 * `cabinet` n'est pas au contrat. Aucun appel n'est inventé pour eux — l'écran
 * du cabinet côté PME viendra avec sa route.
 *
 * `facturation.monForfait`, lui, est au contrat et branché ci-dessous. Son
 * implémentation d'API s'écrit pendant que ceci se lit : la carte des lectures
 * et les cartes verrouillées doivent donc tenir sans elle. Chargement, échec,
 * licence absente — les trois rendent la même chose : « — », jamais « 0 ».
 * Zéro est un fait comptable ; l'absence n'en est pas un.
 */
/**
 * L'accueil d'UNE société, ou — quand l'en-tête dit « Toutes les sociétés » — le MÊME accueil
 * pour toutes (dirigeant, 6 décembre 2026) : le salut, la TVA, les charges, la carte Malica et
 * les échéances, sous le même dessin. Les briques communes sont plus bas (`Salut`,
 * `CarteMalica`, `IndicateurDesEcheances`, `RangeeDesEcheances`) ; seules les lectures
 * diffèrent : celles de la société ouverte, ou celles de chaque société.
 */
function Accueil() {
  const pme = usePme();
  const navigate = useNavigate();
  /*
   * L'offre cliquée sur le site par un compte qui existe déjà (maquette validée le 23 décembre
   * 2026) : l'arrivée ne revient plus, l'accueil mène donc à « Changer d'offre », où elle est
   * armée. La page de l'abonnement l'oublie dès qu'elle l'a lue : ce renvoi ne joue qu'une fois.
   */
  useEffect(() => {
    if (COMMERCE && lireLOffreDuSite()) {
      void navigate({ to: "/pme/reglages", search: { page: "abonnement" }, replace: true });
    }
  }, [navigate]);
  return pme.societeAffichee === null ? <AccueilDesSocietes /> : <PmeHome />;
}

function PmeHome() {
  const { t, locale } = useI18n();
  const nomDeLaPiece = useNomDeLaPiece();
  const pme = usePme();
  const nonAssujetti = useNonAssujetti();
  const periode = currentPeriod();
  const a = useAccueil(periode);
  const navigate = useNavigate();
  /*
   * La carte de TVA peut regarder un autre mois (`?mois=`). Elle lit alors la même série,
   * arrêtée à ce mois : le chiffre est celui que l'accueil aurait montré ce mois-là. Le reste de
   * l'écran (Malica, ce qui attend) reste au mois du jour.
   */
  const { mois: moisDemande } = Route.useSearch();
  const carte = useAccueil(moisDemande ?? periode);
  const motsTva = useMotsDeLaTva()(carte.tva);
  const moisAvecChiffre = new Set(
    [...a.serie, ...carte.serie]
      .filter((m) => m.solde !== null && !m.aucunePiece)
      .map((m) => m.periode),
  );

  /*
   * -------------------------------------- LA BARRE DE QUESTION MÈNE À L'ÉCRAN
   *
   * Elle ouvrait un panneau par-dessus l'accueil, en langue Edition One, et le
   * commentaire de ce fichier l'annonçait : « c'est l'écran converser, qui aura
   * son propre dessin avec la route `pme.malica` ». Il l'a — `pme.malica.tsx`,
   * `data-ecran="chat"`, dessiné dans `malica-chat.html` : son en-tête, les
   * sources citées, le composeur collant, l'escalade au cabinet.
   *
   * Relevé avant de brancher : AUCUN lien du dépôt ne menait à `/pme/malica`.
   * L'écran était enregistré, fini et injoignable — et le panneau qu'il
   * remplace restait le seul chemin vers la conversation. Les deux ensemble,
   * c'étaient deux dessins pour une même chose, ce que R9 interdit.
   *
   * Le crochet `usePanneauMalica` ne disparaît pas : le cabinet continue de
   * s'en servir (`cabinet.tsx`), et c'est sa surface à lui.
   */
  const allerALaConversation = () => void navigate({ to: "/pme/malica" });

  /*
   * L'offre se traite à UN endroit, et cinq gestes y mènent : la chip du haut
   * et les quatre cartes du bas. Un seul raccourci, donc — cinq `navigate`
   * recopiés se seraient désyncé au premier renommage de route.
   */

  /*
   * La pastille à l'initiale de la personne a quitté cet écran : elle est dans
   * la barre d'application du layout, donc sur les quinze écrans et plus
   * seulement ici. Le calcul de l'initiale est monté avec elle, dans
   * `pme.tsx`. Cet écran ne lit plus le compte du tout.
   */

  /**
   * L'arrivée, une seule fois.
   *
   * Deux conditions, et il faut les deux : un dossier qui n'a jamais reçu de
   * pièce, ET une présentation jamais congédiée PAR CE COMPTE (lu sur le
   * serveur : elle ne revient ni à la reconnexion ni sur un autre appareil).
   * Sans la seconde, « plus tard » ramènerait ici — un écran dont on ne peut
   * pas sortir.
   *
   * On attend que les pièces soient chargées : rediriger pendant le
   * chargement montrerait l'arrivée à un dossier qui en a déjà cent.
   */
  const dossierNeuf = a.jamaisRienDepose;
  // L'arrivée fait confirmer le matricule : c'est le geste du propriétaire
  // principal. Un co-propriétaire invité ne reconfirme pas un matricule que
  // le titulaire a déjà vérifié (recette du 11 novembre 2026, 4.3).
  const titulaire = pme.forfait.ligne?.titulaire === true;
  const arrivee = useArriveeVue();
  const presenterLArrivee = arriveeAPresenter({
    dossierNeuf,
    titulaire,
    archivee: pme.archivee === true,
    arrivee,
  });
  useEffect(() => {
    // `replace` : revenir depuis l'accueil de bienvenue ne doit pas retomber
    // sur l'accueil qui renvoie aussitôt à la bienvenue.
    if (presenterLArrivee) void navigate({ to: "/pme/bienvenue", replace: true });
  }, [presenterLArrivee, navigate]);

  // Qui attend, exactement. « Votre comptable » est une périphrase : le
  // dirigeant connaît son cabinet par son nom, et c'est ce nom qui doit
  // apparaître quand quelque chose lui est retourné.
  const cabinet = useMonCabinet(pme.tenantId);

  /*
   * L'OFFRE, LUE UNE FOIS — PAR LE LAYOUT.
   *
   * La licence appartient à la PERSONNE, pas au dossier. Le layout la lit
   * sans `tenantId` et la passe par contexte ; cet écran la reçoit.
   *
   * Pas de repli : `ligne` vaut `null` pendant le chargement comme en cas
   * d'échec, et `null` aussi quand il n'y a pas de licence. Les trois sont la
   * même chose à l'écran — on ne sait pas — et l'écran le dit d'une seule
   * façon. Une valeur de secours à 0 serait une affirmation.
   */
  const f = pme.forfait.ligne;
  const utilisateurs = utilisateursInclus(f);

  /*
   * Ce que l'offre ouvre — décidé dans `lib/forfait.ts`, à un seul endroit.
   *
   * Il y en avait deux : ici sur le nom de l'offre, aux réglages sur
   * `sieges_max`. Deux écrans jugeaient le même fait sur deux données
   * différentes. Une offre inconnue — chargement, échec, licence absente —
   * n'ouvre rien : la carte reste verrouillée, et verrouillée elle dit ce
   * qu'elle ferait.
   */

  const mois = (p: string) =>
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
      new Date(`${p}-01T00:00:00Z`),
    );
  const moisCourant = mois(periode);
  // Le mois de la carte, avec son année dès qu'il n'est pas de l'année en cours.
  const moisDeLaCarte = (p: string) =>
    p.slice(0, 4) === periode.slice(0, 4)
      ? mois(p)
      : new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
          new Date(`${p}-01T00:00:00Z`),
        );

  /*
   * ============================================ LE PETIT LIBELLÉ DE LA CARTE DE TVA
   *
   * Deux défauts relevés le 4 novembre 2026, réglés dans le même libellé, sans
   * rien ajouter à la carte :
   *
   *  - pendant le chargement, il nommait le mois courant, puis basculait sur
   *    le mois retenu (`moisDeLaCarte`). Il ne nomme plus aucun mois tant que
   *    les lectures qui le décident ne sont pas arrivées ;
   *  - un propriétaire de plusieurs sociétés ne savait pas de laquelle étaient
   *    les chiffres. La carte calcule sur la société OUVERTE (`pme.tenantId`,
   *    nommée `pme.orgName`) — pas sur le filtre de la bibliothèque
   *    (`pme.societeAffichee`), que l'accueil ne lit pas. C'est donc elle que le
   *    libellé nomme, et seulement quand il y en a plusieurs.
   */
  const plusieursSocietes = pme.dossiers.length > 1;
  const kickerTva = carte.tvaEnCours
    ? plusieursSocietes
      ? t("pme.home.tva.kicker.attente.societe", { societe: pme.orgName })
      : t("pme.home.tva.kicker.attente")
    : plusieursSocietes
      ? t("pme.home.tva.kicker.societe", {
          month: moisDeLaCarte(carte.tva.periode),
          societe: pme.orgName,
        })
      : t("pme.home.tva.kicker", { month: moisDeLaCarte(carte.tva.periode) });

  /*
   * ================================================= « PRESQUE » À 0 %, ET POURQUOI
   *
   * 10 octobre 2026. L'accueil disait « Presque. Il me manque encore quelques
   * factures » pendant que la carte d'à côté disait « prête à 0 % ». La cause
   * tenait en une ligne : un booléen déguisé en nombre, et « quelques
   * factures » inventait une quantité que le produit ne peut pas connaître.
   *
   * La phrase dit ce qui est VRAI et sur quoi on peut agir : ce qui attend une
   * réponse, compté, ou rien. Elle porte maintenant le titre de la carte à la
   * une, à la place de « 3 pièces. On les vérifie ? » du dessin — qui disait la
   * même chose, avec un nombre que seul le socle connaît.
   */
  /*
   * Les deux phrases de la carte se dérivent d'UN état (`etatDeLAccueil`).
   * Relevé sur staging le 30 octobre 2026 : « AUDICORP attend 3 précisions »
   * au-dessus de « Tout est en ordre. octobre est bouclé. » — l'une comptait
   * les retours, l'autre seulement les pièces à envoyer.
   */
  const attendent = t("pme.home.voix.attendent", { count: a.enAttente });

  /*
   * L'écart avec le mois précédent — la seule phrase de cet écran qui compare.
   * `null` d'un côté ou de l'autre et elle l'avoue : « pas encore de quoi
   * comparer » plutôt qu'un zéro qui passerait pour une stagnation.
   */
  /*
   * Recette Play, 7 décembre 2026 : « Pas encore de quoi comparer » sous « Une échéance est en
   * retard » — une phrase sans sujet, qui ne répondait à rien. Faute d'écart, la carte se tait.
   */
  const ecartPhrase =
    a.ecart === null
      ? null
      : a.moisDeSuite >= 2
        ? t("pme.home.ecart.suite", {
            ecart: montantSigne(a.ecart, locale),
            mois: mois(a.serie[a.serie.length - 2]!.periode),
            suite: a.moisDeSuite,
          })
        : t("pme.home.ecart.simple", {
            ecart: montantSigne(a.ecart, locale),
            mois: mois(a.serie[a.serie.length - 2]!.periode),
          });

  // Ce que le cabinet a retourné, dit à son nom quand on le connaît.
  const attendCabinet = cabinet.data
    ? t("pme.home.attend.cabinet", { cabinet: cabinet.data.name, count: a.retournees })
    : t("pme.home.attend", { count: a.retournees });

  /*
   * ===================================================== LA CARTE À LA UNE, ET SON GESTE
   *
   * Trois situations, trois phrases, et un bouton qui n'est JAMAIS un
   * cul-de-sac :
   *
   *   le cabinet a retourné quelque chose → ce qu'il attend   → ouvrir ce qui est à régler
   *   des pièces attendent une réponse    → combien, comptées → ouvrir la liste
   *   rien n'attend                       → l'état du mois    → photographier
   *
   * Le dernier cas couvre aussi le dossier vide : le geste proposé est celui
   * qui fait exister le produit, pas un lien vers une liste sans lignes.
   */

  /*
   * ============================================== LES RANGÉES, LUES DANS LA BASE
   *
   * Une lecture déjà faite ailleurs : `capture.listAvecLecture`, sous la clé
   * de la bibliothèque — toutes les pièces, avec leur type, l'émetteur, la
   * date et le total. Pas `capture.list` : elle s'arrête aux cent dernières,
   * et un dossier perdrait ses pièces les plus anciennes (revue de #80).
   * Les noms des types viennent du référentiel traduit, jamais du code.
   */
  const lues = usePiecesLues();
  const sept = useDossiers();
  const catalogue = useCatalogueDesOffres().data;

  // Une pièce se nomme par son dossier, comme sa carte et sa tuile de capture.
  const nomDuDossier = (p: PieceLue) =>
    sept.parCode(dossierDeLaPiece(p, sept.types, sept.inconnu?.code ?? null))?.libelle;
  const jour = (iso: string) => jourOuInstant(iso, locale);
  const { enRetard, lectures: lecturesDesEcheances } = useEcheancesDeLAccueil();
  const lectures = [...a.lectures, ...carte.lecturesDeLaTva, ...lecturesDesEcheances];
  // Le montant d'une pièce lue et sa devise : la carte du téléphone et le tableau du poste.
  const montantLu = (p: PieceLue) =>
    p.total ? `${montant(montantDeLaPiece(p, sept.types), locale)} ${p.devise ?? a.devise}` : "—";

  // Ce qui attend la personne : ce que Malica a lu et qui reste à envoyer, et
  // ce que le cabinet a renvoyé — les deux comptes de la carte, en pages.
  const lesLues = (lues.data ?? []).filter((p) => p.vis !== "personnel");
  /*
   * À LIRE — ce qui a été pris et attend encore une décision : ni lu, ni gardé
   * pour soi. 24 octobre 2026 : « plus tard » existait, mais rien ne
   * retrouvait ces pièces. Elles restent `personnel` jusqu'à « Pour qui ? »
   * (B6), d'où le filtre sur le statut et non sur la visibilité.
   */
  // Sans les pièces que la file tient : refusées, ou abandonnées (H-24).
  const aLire = aLireHorsDeLaFile(piecesALire(lues.data ?? []), pme.file.elements);
  /*
   * À EXPORTER (G5, maquette pme-export-bibliotheque) — pour la seule société
   * SANS comptabilité : ses pièces n'ont personne à qui partir, elle les remet
   * à un comptable extérieur. « À exporter » compte celles qu'aucun export n'a
   * remises ; ensuite, « Remis le … ». Une société avec comptabilité n'a pas
   * cette ligne.
   */
  const sansComptabilite = cabinet.isSuccess && cabinet.data === null;
  const aExporter = sansComptabilite ? piecesAExporter(lues.data ?? []) : [];
  const remisLe = sansComptabilite ? derniereRemise(lues.data ?? []) : null;
  // Une fois l'export lancé, les pièces sortent de « à exporter » : la feuille reste ouverte
  // jusqu'à ce que la personne la referme, et ne disparaît pas avec son compteur.
  const [exportMonte, setExportMonte] = useState(false);
  if (!exportMonte && aExporter.length > 0) setExportMonte(true);

  // L'indicateur « Vos charges » n'existe qu'au bureau : le téléphone ne lit rien de plus.
  const bureau = useBureau();
  const charges = useChiffreDeLaSociete("charges", periode, bureau);
  /*
   * 24 octobre 2026, Wissem : « rien ne dit que la lecture casse ». Une pièce
   * dont la lecture a échoué se voit ici, en rouge, avec sa raison ; la carte
   * mène à la plus récente, dont la fiche porte les gestes.
   */
  /*
   * LES LOTS LAISSÉS EN ROUTE (maquette du 25 décembre 2026) : « Plus tard », la croix ou la
   * fiche quittaient le parcours sans que rien n'y ramène. Chaque lot se reprend à son étape ; ses
   * pièces ne se redisent ni dans la carte des échecs ni dans « À lire ».
   */
  const lots = useLotsEnCours(pme.tenantId);
  const { destination } = useDestinationDeLEnvoi(pme.tenantId);
  const reprises = pme.archivee
    ? []
    : reprisesDesLots(
        lots.lire(),
        ecarterLesRefusees(
          lues.data ?? [],
          identifiantsDuLot(piecesTenuesParLaFile(pme.file.elements)),
        ),
        destination,
      );
  const enReprise = new Set(reprises.flatMap((r) => r.pieces));
  const resteALire = aLire.some((p) => !enReprise.has(p.id));
  const enEchec = piecesEnEchec(lues.data ?? []).filter((p) => !enReprise.has(p.id));
  const premierEchec = enEchec.at(0) ?? null;
  const raisonDuPremier = premierEchec ? raisonCourte(issueDeLecture(premierEchec)) : null;
  const aTraiter = lesLues
    .filter(attendLaPersonne)
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
    .slice(0, RANGEE);
  const dejaVues = new Set(aTraiter.map((p) => p.id));
  const recentes = lesLues
    .filter((p) => p.status !== "capturee" && !dejaVues.has(p.id))
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
    .slice(0, RECENTES);

  /*
   * « EN ORDRE » NE SE DIT PLUS PAR-DESSUS UN RETARD (pilote, 22 novembre 2026) : la carte
   * disait « Tout est en ordre : novembre est bouclé » au-dessus de quatre échéances « En
   * retard » et de quatre pièces « à exporter ». L'état compte aussi les échéances passées
   * et non faites, et ce qui reste à remettre au comptable.
   */
  const etat = etatDeLAccueil({ ...a, enRetard, aExporter: aExporter.length });
  const phrase = phraseDeLAccueil(t, etat, {
    enRetard,
    aExporter: aExporter.length,
    chezLeCabinet: a.chezLeCabinet,
    enAttente: a.enAttente,
    documentsNonLus: a.documentsNonLus,
    mois: moisCourant,
    piecesEnEchec: lues.isError,
    echeancesEnEchec: lecturesDesEcheances.some((q) => q.isError),
  });
  const aRegler = etat === "a_regler";
  const aVerifier = a.enAttente > 0;
  const titreHero = aRegler ? attendCabinet : phrase;
  // Sous un retour, ce qui reste à envoyer s'il y en a ; jamais « en ordre ».
  const sousHero = aRegler && aVerifier ? attendent : ecartPhrase;

  return (
    /*
     * `data-ecran="accueil"` : le marqueur qui fait descendre sur cet arbre les
     * 80 règles du dessin. Les marges négatives annulent le `px-4 py-5` du
     * layout — `.chips` et `.pad` portent les leurs, et le dessin ne veut pas
     * de double gouttière.
     */
    <div data-ecran="accueil" className="-mx-4 -my-5 flex min-h-0 flex-1 flex-col">
      {/* Un cabinet propose ? Le dirigeant répond avant tout le reste. */}
      <div className="px-5 pt-3">
        {/*
         * Une autre société l'attend (8 novembre 2026) : un dirigeant déjà
         * installé ne repasse plus par « Choisissez votre espace », et
         * l'invitation de sa deuxième société restait introuvable.
         */}
        <InvitationsPourMoi ouvrir={pme.afficherSociete} />
        <PastilleAEnvoyer />
      </div>

      {/*
       * Ce qui reste de la deuxième des cinq formes d'en-tête : RIEN.
       *
       * En sont partis, le 19 octobre 2026, la pastille à l'initiale et les
       * deux chips de porte — « Réglages » et « Changer d'espace ». Les deux
       * premières vivent maintenant dans la barre d'application, qui est
       * rendue ici comme ailleurs ; les redire sur cet écran aurait fait deux
       * fois la même porte à 70 px d'écart. « Changer d'espace » est supprimé.
       *
       * Les chips de dossier sont parties le même soir, et pour la MÊME
       * raison — je les avais gardées en écrivant « sur l'accueil le choix est
       * le geste de l'écran ». Sur un téléphone à une seule société, cela
       * donnait le nom de la société DEUX FOIS, à 120 px d'écart : une fois
       * dans la barre, une fois en pastille verte. Relevé en service, sur
       * « ALGORIA FACTORY SUARL ».
       *
       * La barre d'application porte la société, et elle seule : un nom quand
       * il n'y en a qu'une, un sélecteur dès qu'il y en a deux. Le geste
       * existe toujours, il n'est écrit qu'une fois.
       */}

      <div className="pad">
        <Salut />
        <LectureEnEchec lectures={lectures} ou={ECRAN} surface="societe" />

        {/* Un lot laissé en route : où l'on en était, à un toucher. */}
        {reprises.map((r) => (
          <Link
            key={r.pieces[0]}
            to="/pme/capturer"
            search={{
              pieces: r.pieces.join(","),
              etape: r.etape,
              ...(r.vue ? { vue: r.vue } : {}),
            }}
            className="reprise"
          >
            <img src={portraitMalica} alt="" width={620} height={620} />
            <span className="bd">
              <b>{t(REPRISE[r.attente], { count: r.nombre })}</b>
              {r.nonLues > 0 ? <span>{t("pme.reprise.nonLues", { count: r.nonLues })}</span> : null}
            </span>
            <span className="voir">{t("pme.reprise.reprendre")}</span>
          </Link>
        ))}

        {/* Juste sous le salut : un échec de lecture se voit avant tout le reste. */}
        {premierEchec ? (
          <div role="status">
            <Link to="/pme/piece/$pieceId" params={{ pieceId: premierEchec.id }} className="echec">
              <span className="ic" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="g">
                  <path d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 7.5v5.5M12 16.5v.5" />
                </svg>
              </span>
              <span className="bd">
                <b>{t("pme.home.echecs.titre", { count: enEchec.length })}</b>
                {raisonDuPremier ? <span>{t(raisonDuPremier)}</span> : null}
              </span>
              <span className="voir">{t("pme.home.echecs.voir")}</span>
            </Link>
          </div>
        ) : null}

        {/*
         * ========================================= L'ACCUEIL « PRINCIPE SPOTIFY »
         *
         * 23 octobre 2026, maquette validée par Wissem (« Go ») : une porte par
         * destination. Onze blocs menaient à six endroits, dont trois à la
         * bibliothèque, trois aux réglages et deux à la TVA. L'ordre validé :
         * le chiffre du mois, ce que Malica a préparé, Malica, les dossiers,
         * les pièces récentes, les échéances, l'abonnement. Les aperçus sont
         * les vraies pages, lues dans la base (`ApercuDePiece`).
         */}

        {/*
         * ── 1. le chiffre du mois ───────────────────────────────────────
         * Sur le poste, la bande des quatre indicateurs : la TVA, les charges, les
         * échéances et ce qui reste à remettre. Les deux derniers n'existent que là ;
         * le téléphone les lit plus bas, dans ses rangées.
         */}
        <div className="bureau-kpis">
          <div className="mois" aria-busy={carte.tvaEnCours || undefined}>
            <ChoixDuMois
              periode={carte.tva.periode}
              moisCourant={periode}
              libelle={kickerTva}
              avecChiffre={moisAvecChiffre}
              choisir={(p) =>
                void navigate({
                  to: "/pme",
                  search: p === periode ? {} : { mois: p },
                  replace: true,
                })
              }
            />
            {nonAssujetti ? (
              <span className="v">
                <b className="t">{t("pme.home.tva.nonAssujetti")}</b>
              </span>
            ) : (
              <>
                <span className="v">
                  <b>
                    {carte.tva.solde === null
                      ? "—"
                      : montant(carte.tva.solde.replace(/^-/, ""), locale)}
                  </b>
                  {/* En chargement, aucun sens : « à confirmer » serait déjà un état. */}
                  {/* La devise suit le montant : sans solde, pas de « TND » orphelin (recette H-14). */}
                  <u>
                    {carte.tva.solde === null ? null : `${carte.devise} `}
                    {carte.tvaEnCours
                      ? null
                      : carte.tva.aucunePiece
                        ? t("pme.tva.aucunePiece")
                        : motsTva.sens}
                  </u>
                </span>
                <span className="dt">
                  {motsTva.lignes.length > 0 ? (
                    motsTva.lignes.map((l) => <span key={l}>{l}</span>)
                  ) : (
                    <>
                      <span>
                        {t("pme.tva.col.collectee")}{" "}
                        <b>
                          {carte.tva.collectee === null
                            ? "—"
                            : montant(carte.tva.collectee, locale)}
                        </b>
                      </span>
                      <span>
                        {t("pme.tva.col.deductible")}{" "}
                        <b>
                          {carte.tva.recuperee === null
                            ? "—"
                            : montant(carte.tva.recuperee, locale)}
                        </b>
                      </span>
                      {carte.tva.credit ? (
                        <span>
                          {t("pme.tva.col.credit")} <b>{montant(carte.tva.credit, locale)}</b>
                        </span>
                      ) : null}
                    </>
                  )}
                  {/* Une pièce que la TVA ne compte pas se dit : le chiffre est incomplet. */}
                  {carte.tva.horsDuCalcul > 0 ? (
                    <span>{t("pme.home.tva.horsCalcul", { count: carte.tva.horsDuCalcul })}</span>
                  ) : null}
                </span>
              </>
            )}
            {/* Toute la carte mène à l'écran de TVA de ce mois ; le choix du mois passe au-dessus. */}
            <Link
              to="/pme/tva"
              search={{ mois: carte.tva.periode }}
              className="voir"
              aria-label={t("pme.home.tva.ouvrir", { mois: moisDeLaCarte(carte.tva.periode) })}
            />
          </div>
          {/* Les charges, et leur sens : la tuile d'hier, en une ligne sous le chiffre. Au bureau,
            l'indicateur porte le total HT du mois : la lecture de l'écran Charges (sa ligne sous
            « Toutes les sociétés »), jamais un calcul d'ici ; absent, « — », jamais « 0 ». */}
          <Link to="/pme/charges" className="ligne">
            <b>{t("pme.home.card.charges")}</b>
            {bureau ? (
              <span className="v" aria-busy={charges.etat === "enCours" || undefined}>
                {charges.etat === "calcule" ? (
                  <>
                    {montant(charges.montant, locale)} <u>{charges.devise}</u>
                  </>
                ) : (
                  "—"
                )}
              </span>
            ) : null}
            <span>
              {a.chargesEcart === null
                ? t("pme.home.charges.sous")
                : a.chargesEcart < 0
                  ? t("pme.home.charges.baisse", { pourcent: Math.abs(Math.round(a.chargesEcart)) })
                  : t("pme.home.charges.hausse", { pourcent: Math.round(a.chargesEcart) })}
            </span>
            {/* Sans comptabilité, le chiffre vient de la lecture : la mention de l'écran Charges. */}
            {bureau && sansComptabilite ? <span>{t("pme.charges.estimation")}</span> : null}
            <Chevron className="g ar" />
          </Link>
          <IndicateurDesEcheances />
          <Link
            to="/pme/list"
            className="nav-desktop remettre-kpi"
            data-attente={(sansComptabilite ? aExporter.length : a.enAttente) > 0 || undefined}
          >
            <span className="k">
              {sansComptabilite ? t("pme.bureau.kpi.aRemettre") : t("statut.pme.a_envoyer")}
            </span>
            <span className="v">
              {a.piecesLues
                ? t("pme.home.dossier.pieces", {
                    count: sansComptabilite ? aExporter.length : a.enAttente,
                  })
                : "—"}
            </span>
          </Link>
        </div>

        <div className="bureau-corps">
          <div className="bureau-principal">
            {/* ── 2. ce qu'elle a préparé : les vraies pages, qui défilent ──── */}
            {aTraiter.length > 0 ? (
              <>
                <div className="sec">
                  <h2>{t("pme.home.prepare")}</h2>
                  <Link to="/pme/list">
                    {t("common.toutVoir")} <Chevron className="g fl" />
                  </Link>
                </div>
                <div className="rail">
                  {aTraiter.map((p) => (
                    <Link
                      key={p.id}
                      to="/pme/piece/$pieceId"
                      params={{ pieceId: p.id }}
                      className="doc"
                    >
                      <span className="pg">
                        <ApercuDePiece pieceId={p.id} />
                        {/* Le mot du statut, ambre : à envoyer, ou revenue du cabinet. */}
                        <span className="etq">
                          <i />
                          {motDuStatut(statutDuCircuit(p), cabinet.data?.name ?? null, t)}
                        </span>
                      </span>
                      <b>{nomDeLaPiece(p)}</b>
                      <span>
                        {[nomDuDossier(p), jour(p.dateDocument ?? p.createdAt)]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {p.total ? <em>{montant(montantDeLaPiece(p, sept.types), locale)}</em> : null}
                    </Link>
                  ))}
                </div>
              </>
            ) : null}

            {/* ── 3. Malica, au cœur de l'écran ─────────────────────────────── */}
            <CarteMalica titre={titreHero} sous={sousHero}>
              <span className="gestes">
                {aRegler || aVerifier ? (
                  <button
                    type="button"
                    className="cta"
                    onClick={() => void navigate({ to: aRegler ? "/pme/regler" : "/pme/list" })}
                  >
                    {t("doc.open")}
                    <FlecheDroite />
                  </button>
                ) : pme.archivee ? null : (
                  <button
                    type="button"
                    className="cta"
                    disabled={pme.capturing}
                    // Planche 9 : « Ajouter des pièces », pas l'appareil directement.
                    onClick={() => void navigate({ to: "/pme/capturer" })}
                  >
                    {t("pme.capture.photo")}
                    <FlecheDroite />
                  </button>
                )}
                {resteALire ? (
                  <Link to="/pme/a-lire" className="cta sec2 a-lire">
                    {t("pme.home.aLire.titre")} · {aLire.length}
                  </Link>
                ) : null}
                {/* La conversation reste accessible depuis la carte Malica. */}
                <button type="button" className="cta sec2" onClick={allerALaConversation}>
                  {t("pme.home.demander")}
                </button>
              </span>
            </CarteMalica>

            {/* ── 3 bis. à exporter : une société sans comptabilité remet ses pièces ─── */}
            {exportMonte || remisLe ? (
              <div className="exp-home" data-testid="a-exporter">
                {exportMonte ? (
                  <>
                    {aExporter.length > 0 ? (
                      <p>
                        <b>{t("pme.accueil.aExporter", { count: aExporter.length })}</b>{" "}
                        {t("pme.accueil.aExporterTexte")}
                      </p>
                    ) : null}
                    <ExporterDepuisLaPme
                      quandFerme={() => setExportMonte(false)}
                      pieces={aExporter.map((p) => p.id)}
                      societes={[{ id: pme.tenantId, nom: pme.orgName, n: aExporter.length }]}
                      titre={t("pme.accueil.exporter")}
                      libelle={t("pme.accueil.exporter")}
                      classe="more"
                      classeDuTexte="sub"
                    />
                  </>
                ) : null}
                {remisLe ? (
                  <p className="sub">{t("pme.accueil.remisLe", { date: jour(remisLe) })}</p>
                ) : null}
              </div>
            ) : null}

            {/* ── 4. vos dossiers : les sept, toujours (`ref.dossiers`) ──────── */}
            {a.piecesLues ? <DossiersDeLAccueil pieces={lesLues} /> : null}

            {/* ── 5. récemment lues ─────────────────────────────────────────── */}
            {recentes.length > 0 ? (
              <div className="bureau-bloc">
                <div className="sec">
                  <h2>{t("pme.home.recentes")}</h2>
                  <Link to="/pme/list">
                    {t("common.toutVoir")} <Chevron className="g fl" />
                  </Link>
                </div>
                <div className="recentes">
                  {recentes.map((p) => (
                    <Link key={p.id} to="/pme/piece/$pieceId" params={{ pieceId: p.id }}>
                      <ApercuDePiece pieceId={p.id} className="mini" />
                      <span className="bd">
                        <b>{nomDeLaPiece(p)}</b>
                        <span>{montantLu(p)}</span>
                      </span>
                    </Link>
                  ))}
                </div>
                <div className="nav-desktop recentes-tableau">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{t("pme.bloc.achats.fournisseur")}</th>
                        <th scope="col">{t("pme.bureau.col.dossier")}</th>
                        <th scope="col">{t("pme.extract.date")}</th>
                        <th scope="col">{t("pme.bloc.ech.etat")}</th>
                        <th scope="col" className="net">
                          {t("pme.extract.netAPayer")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentes.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <Link to="/pme/piece/$pieceId" params={{ pieceId: p.id }}>
                              {nomDeLaPiece(p)}
                            </Link>
                          </td>
                          <td>{nomDuDossier(p) ?? "—"}</td>
                          <td className="mono">{jour(p.dateDocument ?? p.createdAt)}</td>
                          <td>
                            <span className="puce">
                              {motDuStatut(statutDuCircuit(p), cabinet.data?.name ?? null, t)}
                            </span>
                          </td>
                          <td className="net">{montantLu(p)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </div>

          <div className="bureau-cote">
            {/* ── 6. les échéances ── */}
            <RangeeDesEcheances />

            {/* ── 7. l'abonnement, en une ligne : les trois cartes d'hier ───── */}
            {/* Planche 4 : l'abonnement a sa page ; elle n'existe pas dans la coque. */}
            <Link
              to="/pme/reglages"
              search={COMMERCE ? { page: "abonnement" } : {}}
              className="ligne abo"
            >
              <b>{f?.offre ? libelleDOffre(catalogue, f.offre) : "—"}</b>
              <span>
                {/*
                 * Les mêmes comptes que la bibliothèque et les Réglages (pilote, 22 novembre 2026) :
                 * l'accueil disait « 10 / 30 lectures » (consommées) quand la bibliothèque disait
                 * « 20 / 30 restantes », et « 0 / 0 utilisateurs » quand les Réglages disaient
                 * « 1 / 1 » — le titulaire compte (`utilisateursInclus`).
                 */}
                {t("pme.home.abo.ligne", {
                  reste: compte(f?.lectures_restantes),
                  droit: compte(f?.lectures_droit),
                  utilisateurs: t("pme.home.abo.utilisateurs", {
                    occupes: compte(utilisateurs?.occupes),
                    inclus: compte(utilisateurs?.inclus),
                    ...(utilisateurs ? { count: utilisateurs.inclus } : {}),
                  }),
                })}
              </span>
              <Chevron className="g ar" />
            </Link>
          </div>
        </div>
        {pme.captureError ? (
          <p
            role="alert"
            className="mt-3 border border-s-2 border-border border-s-signal-stop bg-card px-3 py-2 text-[12px]"
          >
            {pme.captureError}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ===========================================================================
 *
 *   LES BRIQUES COMMUNES AUX DEUX ACCUEILS
 *
 * L'accueil d'une société et celui de toutes les sociétés les composent : un seul dessin,
 * une seule lecture des échéances, un seul salut.
 */

/** Le salut, avec le prénom quand la personne l'a écrit ; le jour au-dessus, sur le poste. */
function Salut() {
  const { t, locale } = useI18n();
  // Le prénom de la personne, pour le salut ; écrit dans les réglages.
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
    staleTime: 10 * 60 * 1000,
  });
  const heure = new Date().getHours();
  /*
   * Le salut porte le prénom quand la personne l'a écrit (Réglages, depuis le
   * 19 octobre 2026 : `identity.profiles.prenom`). Sans prénom, le salut nu —
   * jamais un prénom deviné depuis l'adresse.
   */
  // Le prénom écrit dans les Réglages ; à défaut, le nom donné à l'inscription
  // (« Bonsoir. » sans nom, recette du 11 novembre 2026, 4.4).
  const prenom = nomPourSaluer(profil.data);
  const salut = prenom
    ? t(
        heure < 12
          ? "pme.home.greet.morning.prenom"
          : heure < 18
            ? "pme.home.greet.afternoon.prenom"
            : "pme.home.greet.evening.prenom",
        { prenom },
      )
    : t(
        heure < 12
          ? "pme.home.greet.morning"
          : heure < 18
            ? "pme.home.greet.afternoon"
            : "pme.home.greet.evening",
      );

  return (
    <>
      <span className="nav-desktop date">
        {new Intl.DateTimeFormat(locale, {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }).format(new Date())}
      </span>
      <h1>{salut}</h1>
    </>
  );
}

/**
 * Les échéances des sociétés que montre l'en-tête (`societesMontrees`) : celles de la société
 * ouverte sur son accueil, celles de toutes sous « Toutes les sociétés » (3 novembre 2026, puis
 * 6 décembre 2026) — la même liste, sous la même clé de cache, que l'écran des échéances. Le calendrier se dérive
 * d'abord (idempotent), puis se lit — sinon un compte dont personne n'a encore ouvert ses
 * échéances n'en verrait aucune ici (revue de #80).
 */
function useEcheancesDeLAccueil() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const societes = societesMontrees(pme);
  const derivation = useQuery({
    queryKey: ["echeances-derivation", ...societes],
    queryFn: () => office().collab.deriverEcheances(societes),
    staleTime: 60_000,
  });
  const echeances = useQuery({
    queryKey: ["echeances", ...societes, locale],
    queryFn: () => office().collab.echeances(societes, locale),
    enabled: derivation.isFetched,
  });
  const ajd = jourLocal(new Date());
  const aujourdhui = Date.parse(`${ajd}T00:00:00Z`);
  // Une ligne par jour : le jour et le nombre, pas la composition (22 novembre 2026).
  const prochaines = echeancesParJour(echeances.data ?? [], ajd, RANGEE);
  /*
   * Compté en JOURS, comme l'écran des échéances (« 1 échéance dépassée ») : le 20 novembre
   * et ses quatre déclarations sont une échéance, pas quatre. Tant que les échéances ne sont
   * pas lues (ou si leur lecture échoue), le retard est inconnu.
   */
  const enRetard = echeances.isSuccess
    ? echeancesParJour(
        echeances.data.filter((e) => Date.parse(`${e.dueDate}T00:00:00Z`) < aujourdhui),
        ajd,
        Number.POSITIVE_INFINITY,
      ).length
    : null;
  const quand = (jours: number) =>
    jours < 0
      ? t("pme.home.ech.retard")
      : jours === 0
        ? t("pme.home.ech.aujourdhui")
        : t("pme.home.ech.dans", { count: jours });
  // L'indicateur du poste : la prochaine échéance à venir, quand rien n'est en retard.
  const prochaine = prochaines.find((e) => e.jours >= 0) ?? null;
  const lectures: readonly LectureSuivie[] = [derivation, echeances];
  return { plusieurs: societes.length > 1, prochaines, prochaine, enRetard, quand, lectures };
}

/** L'indicateur des échéances, dans la bande du poste. */
function IndicateurDesEcheances() {
  const { t, locale } = useI18n();
  const { prochaine, enRetard, quand } = useEcheancesDeLAccueil();
  return (
    <Link
      to="/pme/echeances"
      className="nav-desktop ech-kpi"
      data-retard={(enRetard ?? 0) > 0 || undefined}
    >
      <span className="k">{t("pme.home.card.echeances")}</span>
      <span className="v">
        {enRetard !== null && enRetard > 0
          ? t("pme.bureau.kpi.enRetard", { count: enRetard })
          : prochaine
            ? jourOuInstant(prochaine.dueDate, locale)
            : "—"}
      </span>
      {prochaine ? (
        <span className="s">
          {prochaine.seule ?? t("pme.home.ech.groupe", { count: prochaine.n })} ·{" "}
          {quand(prochaine.jours)}
        </span>
      ) : null}
    </Link>
  );
}

/** La rangée des prochaines échéances ; avec plusieurs sociétés, chacune dit la sienne. */
function RangeeDesEcheances() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const { prochaines, plusieurs, quand } = useEcheancesDeLAccueil();
  if (prochaines.length === 0) return null;
  return (
    <div className="bureau-bloc">
      <div className="sec">
        <h2>{t("pme.home.card.echeances")}</h2>
        <Link to="/pme/echeances">
          {t("common.toutVoir")} <Chevron className="g fl" />
        </Link>
      </div>
      <div className="rail">
        {prochaines.map((e) => (
          <Link
            key={e.cle}
            to="/pme/echeances"
            className={e.jours < 0 ? "ech ret" : e.jours <= 7 ? "ech pro" : "ech"}
          >
            <span className="j">{jourOuInstant(e.dueDate, locale)}</span>
            <b>{e.seule ?? t("pme.home.ech.groupe", { count: e.n })}</b>
            {plusieurs ? (
              <span>{pme.dossiers.find((d) => d.id === e.tenantId)?.name ?? ""}</span>
            ) : null}
            <span>{quand(e.jours)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * « Vos dossiers » : les sept, toujours (`ref.dossiers`). L'accueil d'une société lui passe ses
 * pièces ; celui de toutes les sociétés, les pièces de toutes (consigne du 6 décembre 2026) — la
 * bibliothèque et le dossier, ouverts depuis là, suivent l'en-tête.
 */
function DossiersDeLAccueil({ pieces }: { pieces: readonly PieceLue[] }) {
  const { t } = useI18n();
  const sept = useDossiers();
  if (sept.dossiers.length === 0) return null;
  return (
    <div className="bureau-bloc dossiers-accueil">
      <div className="sec">
        <h2>{t("pme.home.dossiers")}</h2>
        <Link to="/pme/list">
          {t("common.toutVoir")} <Chevron className="g fl" />
        </Link>
      </div>
      <RailDesDossiers pieces={pieces} />
    </div>
  );
}

/** La phrase de la carte Malica, dérivée d'UN état (`etatDeLAccueil`). */
function phraseDeLAccueil(
  t: ReturnType<typeof useI18n>["t"],
  etat: ReturnType<typeof etatDeLAccueil>,
  n: {
    enRetard: number | null;
    aExporter: number;
    chezLeCabinet: number;
    enAttente: number;
    documentsNonLus: number;
    mois: string;
    piecesEnEchec: boolean;
    echeancesEnEchec: boolean;
  },
) {
  switch (etat) {
    case "pieces_a_lire":
      return t(n.piecesEnEchec ? "pme.home.voix.piecesIllisibles" : "pme.home.voix.piecesALire");
    case "vide":
      return t("pme.home.voix.rien");
    case "en_ordre":
      return t("pme.home.voix.enOrdre", { mois: n.mois });
    case "en_retard":
      return t("pme.home.voix.enRetard", { count: n.enRetard ?? 0 });
    case "a_exporter":
      return t("pme.home.voix.aExporter", { count: n.aExporter });
    case "chez_le_cabinet":
      return t("pme.home.voix.chezLeCabinet", { count: n.chezLeCabinet, mois: n.mois });
    case "en_lecture":
      return t("pme.home.voix.enLecture", { count: n.documentsNonLus });
    case "echeances_a_lire":
      return t(
        n.echeancesEnEchec ? "pme.home.voix.echeancesIllisibles" : "pme.home.voix.echeancesALire",
      );
    default:
      return t("pme.home.voix.attendent", { count: n.enAttente });
  }
}

/** La carte Malica, au cœur de l'écran : son portrait, sa phrase, ses gestes. */
function CarteMalica({
  titre,
  sous,
  children,
}: {
  titre: string;
  sous: string | null;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="hero">
      <span className="amb" aria-hidden="true" />
      {/*
       * Le portrait de Malica, 620 px de côté : le dessin le peint à 134 px,
       * soit 268 px sur un écran à densité 2. La cible tient à moins de
       * 40 Ko en WebP.
       */}
      <span className="por">
        <img src={portraitMalica} alt="Malica" width={620} height={620} />
      </span>
      <span className="in">
        <span className="sig">
          <i />
          {t("malica.chat.her")}
        </span>
        <h3>{titre}</h3>
        {sous ? <p>{sous}</p> : null}
        {children}
      </span>
      <span className="stack" aria-hidden="true">
        <svg viewBox="0 0 48 48" className="g" style={{ strokeWidth: 2 }}>
          <rect x="17" y="7" width="24" height="31" rx="4" transform="rotate(11 29 22.5)" />
          <g transform="rotate(-6 20 27.5)">
            <rect x="8" y="12" width="24" height="31" rx="4" />
            <path className="ln" d="M14 22h12M14 27.5h12M14 33h7" />
          </g>
        </svg>
      </span>
    </div>
  );
}

/* ===========================================================================
 *
 *   L'ACCUEIL DE TOUTES LES SOCIÉTÉS (dirigeant, 6 décembre 2026)
 *
 * « Toutes les sociétés » ouvrait un écran à part (compteurs, échéances, liste des
 * sociétés). Le dirigeant veut l'accueil habituel, consolidé :
 *
 *  - la TVA : une ligne par société, le solde que le moteur rend pour ELLE, dans sa devise.
 *    Jamais de total : deux matricules ne se déclarent pas ensemble (R3) ;
 *  - les charges : la carte mène à l'écran Charges, qui les dit société par société ;
 *  - la carte Malica compte sur toutes les sociétés : les pièces de chacune, les échéances
 *    de toutes ;
 *  - Photographier et Me demander ouvrent leur écran sans quitter « Toutes » : la capture
 *    demande elle-même « Pour qui ? », Malica répond sur toutes les sociétés ; le retour
 *    ramène donc à « Toutes les sociétés » (consigne du 6 décembre 2026, qui retire les
 *    pastilles « Pour quelle société ? ») ;
 *  - « Vos dossiers » : les sept, sur les pièces de toutes les sociétés (même consigne).
 *
 * Les autres blocs d'une seule société (le rail « préparé », les récentes, l'export,
 * l'abonnement) ne s'y montrent pas : leur place est l'accueil de la société.
 */

/** Combien de sociétés la carte de TVA nomme avant « et N autres ». */
const TVA_MONTREES = 5;

function AccueilDesSocietes() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const navigate = useNavigate();
  const periode = currentPeriod();
  const mois = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
    new Date(`${periode}-01T00:00:00Z`),
  );

  // Les sociétés dans l'ordre du sélecteur : épinglées, récentes, puis de A à Z.
  const [ordre] = useState(() => {
    const o = ordreDesSocietes(pme.dossiers, epinglees(), recentes(), locale);
    return [...o.epinglees, ...o.recentes, ...o.autres];
  });

  // La TVA de chaque société : la même lecture, sous la même clé, que l'écran TVA sous « Toutes ».
  const tva = useChiffresParSociete("tva", periode);

  // Les pièces de chaque société : la même lecture que la bibliothèque, en un appel par société.
  const lectures = usePiecesLuesDesSocietes(pme.dossiers.map((d) => d.id));
  // Une seule société sans réponse, et aucun compte « de toutes » n'est vrai.
  const piecesLues = lectures.every((q) => q.data !== undefined);
  const pieces = lectures.flatMap((q) => q.data ?? []);
  const lesPieces = pieces.filter((p) => p.vis !== "personnel");
  const etatDesPieces = avancementDeLaListe(lesPieces);
  const { enRetard, lectures: lecturesDesEcheances } = useEcheancesDeLAccueil();
  const etat = etatDeLAccueil({ ...etatDesPieces, piecesLues, enRetard });
  const aRegler = etat === "a_regler";
  const aVerifier = etatDesPieces.enAttente > 0;
  const attendent = t("pme.home.voix.attendent", { count: etatDesPieces.enAttente });
  const titre = aRegler
    ? t("pme.home.attend", { count: etatDesPieces.retournees })
    : phraseDeLAccueil(t, etat, {
        enRetard,
        aExporter: 0,
        chezLeCabinet: etatDesPieces.chezLeCabinet,
        enAttente: etatDesPieces.enAttente,
        documentsNonLus: etatDesPieces.documentsNonLus,
        mois,
        piecesEnEchec: lectures.some((q) => q.isError),
        echeancesEnEchec: lecturesDesEcheances.some((q) => q.isError),
      });
  const sous =
    aRegler && aVerifier ? attendent : t("pme.toutes.surN", { count: pme.dossiers.length });

  return (
    <div data-ecran="accueil" className="-mx-4 -my-5 flex min-h-0 flex-1 flex-col">
      <div className="px-5 pt-3">
        <InvitationsPourMoi ouvrir={pme.afficherSociete} />
        <PastilleAEnvoyer />
      </div>
      <div className="pad">
        <Salut />
        <LectureEnEchec
          lectures={[...lectures, ...lecturesDesEcheances]}
          ou={ECRAN}
          surface="societe"
        />

        <div className="bureau-kpis">
          {/* La TVA : une ligne par société, jamais additionnée. */}
          <Link to="/pme/tva" className="mois">
            <span className="k">{t("pme.home.tva.kicker", { month: mois })}</span>
            <ul className="par-societe">
              {ordre.slice(0, TVA_MONTREES).map((d) => {
                const c = tva.get(d.id) ?? { etat: "enCours" as const };
                return (
                  <li key={d.id} data-chiffre={c.etat}>
                    <span className="nm">{d.name}</span>
                    {c.etat === "calcule" ? (
                      <b dir="ltr">
                        {montantDeLaLigne(c, locale)} <u>{c.devise}</u>
                      </b>
                    ) : null}
                    <small>{legendeDe(t, "tva", c)}</small>
                  </li>
                );
              })}
            </ul>
            {ordre.length > TVA_MONTREES ? (
              <span className="dt">
                {t("pme.home.tva.etAutres", { count: ordre.length - TVA_MONTREES })}
              </span>
            ) : null}
          </Link>
          {/* Les charges : l'écran Charges les dit société par société. */}
          <Link to="/pme/charges" className="ligne">
            <b>{t("pme.home.card.charges")}</b>
            <span>{t("pme.home.charges.sous")}</span>
            <Chevron className="g ar" />
          </Link>
          <IndicateurDesEcheances />
          <Link
            to="/pme/list"
            className="nav-desktop remettre-kpi"
            data-attente={etatDesPieces.enAttente > 0 || undefined}
          >
            <span className="k">{t("statut.pme.a_envoyer")}</span>
            <span className="v">
              {piecesLues ? t("pme.home.dossier.pieces", { count: etatDesPieces.enAttente }) : "—"}
            </span>
          </Link>
        </div>

        <div className="bureau-corps">
          <div className="bureau-principal">
            <CarteMalica titre={titre} sous={sous}>
              <span className="gestes">
                {aRegler || aVerifier ? (
                  // La bibliothèque sous « Toutes » montre les pièces de toutes les sociétés.
                  <button
                    type="button"
                    className="cta"
                    onClick={() => void navigate({ to: "/pme/list" })}
                  >
                    {t("doc.open")}
                    <FlecheDroite />
                  </button>
                ) : (
                  /*
                   * Sous « Toutes », la capture demande elle-même « Pour qui ? » (le dossier qui
                   * reçoit la pièce), et l'en-tête reste sur « Toutes » : le retour y ramène.
                   */
                  <button
                    type="button"
                    className="cta"
                    onClick={() => void navigate({ to: "/pme/capturer" })}
                  >
                    {t("pme.capture.photo")}
                    <FlecheDroite />
                  </button>
                )}
                {/* Malica, sous « Toutes », répond sur toutes les sociétés. */}
                <button
                  type="button"
                  className="cta sec2"
                  onClick={() => void navigate({ to: "/pme/malica" })}
                >
                  {t("pme.home.demander")}
                </button>
              </span>
            </CarteMalica>
            {/* Les dossiers, comme sur l'accueil d'une société : les pièces de toutes. */}
            {piecesLues ? <DossiersDeLAccueil pieces={lesPieces} /> : null}
          </div>
          <div className="bureau-cote">
            <RangeeDesEcheances />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
 *
 *   LES SIGNES DU DESSIN
 *
 * Repris trait pour trait de `malica-accueil.html`. Ils portent `class="g"`,
 * la seule règle d'icône commune aux dix écrans : `stroke:currentColor`,
 * `fill:none`, bouts arrondis. La taille vient toujours du contexte
 * (`.tile i svg`, `.act .hd i svg`, `.lock svg`, `.ar`), jamais de l'icône.
 */

/** Le chevron des tuiles et des titres de section. */
function Chevron({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className}>
      <path d="M9.5 5.5L16 12l-6.5 6.5" />
    </svg>
  );
}

/**
 * La flèche du bouton de la carte à la une.
 *
 * `fl` est le marqueur que la feuille miroite en arabe : gardée telle quelle,
 * une flèche « suivante » pointe vers ce qu'on vient de lire.
 */
function FlecheDroite() {
  return (
    <svg viewBox="0 0 24 24" className="g fl">
      <path d="M4.5 12h14" />
      <path d="M14 7.5l4.5 4.5L14 16.5" />
    </svg>
  );
}
