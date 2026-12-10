/**
 * La fiche d'une pièce (PME) — lecture citée, règlement et suivi d'une facture ou d'un reçu.
 *
 * Route `/pme/piece/$pieceId`, l'écran du dirigeant ou de son collaborateur. Une carte de
 * décision, puis trois onglets — Lecture, Règlement, Suivi — que `?onglet=` peut ouvrir.
 * Les données viennent du dossier de la pièce (`capture.dossier`), des gestes du circuit
 * (envoyer, garder, renvoyer, supprimer, demander au cabinet) et des droits de la personne :
 * l'écran propose ce que la base accepte, il ne devine pas un rôle.
 *
 * Ce qui est sensible ici : une correction ajoute une précision à côté de la lecture sans la
 * réécrire (R7) ; un règlement ne se modifie pas, il s'annule par une ligne motivée ; une pièce
 * transmise ne revient que sur accord du cabinet. Une pièce absente se dit calmement, sans
 * message de panne. `remountDeps` remonte l'écran à chaque pièce.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { totalDesPaiements } from "@/lib/total-des-paiements";

import { useDecimales } from "@/hooks/use-decimales";
import { useSuperposition } from "@/hooks/use-superposition";

import { BandeauSocieteDeLaPiece } from "@/components/malica/societes-a-la-ligne";
import { useI18n, type MessageKey } from "@/i18n";
import { AffichageSignale } from "@/components/malica/affichage-signale";
import { CommentCEstPaye } from "@/components/malica/comment-c-est-paye";
import { DemandeDeSuppression } from "@/components/malica/DemandeDeSuppression";
import {
  AUCUNE_RETENUE,
  FeuilleDeCorrection,
  type GenreDeSaisie,
} from "@/components/malica/feuille-de-correction";
import { LigneDeLecture } from "@/components/malica/ligne-de-lecture";
import { PiedDeLecture } from "@/components/malica/pied-de-lecture";
import { MotDuChamp } from "@/components/malica/mot-du-champ";
import { ChampDeDate } from "@/components/malica/champ-de-date";
import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { useRetourDuGeste } from "@/hooks/use-retour-du-geste";
import { annoncerLaSuppression } from "@/lib/avis-de-suppression";
import { ZoneDeLaPhoto } from "@/components/malica/zone-de-la-photo";
import { QuestionDuType } from "@/components/malica/question-du-type";
import { NomDeLEmetteur } from "@/components/malica/nom-de-l-emetteur";
import { usePme } from "@/components/malica/pme-context";
import { DocumentView } from "@/components/malica/document-view";
import { pagesJpegDuPdf } from "@/capabilities/pages-du-pdf";
import { MalicaAvatar } from "@/components/malica/office-ui";
import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { ImprimerDepuisLaPme } from "@/components/malica/imprimer-les-pieces";
import { Aide } from "@/components/malica/aide";
import { PieceQuiAccompagneFiche } from "@/components/malica/piece-qui-accompagne";
import { EcranSelonLaFamille } from "@/components/malica/piece-par-famille";
import { RattacherUnDocument } from "@/components/malica/rattacher-un-document";
import { CarteDuRetour } from "@/components/malica/retour-du-cabinet";
import { DemandeDuSiege } from "@/components/malica/demande-du-siege";
import { RetournerAuClient } from "@/components/malica/retourner-au-client";
import { ConfirmationSurPlace, EcranEnvoye, PasEncoreParti } from "@/components/malica/envoye";
import { RefusDeLecture } from "@/components/malica/lecture-refusee";
import { LignesAVerifier } from "@/components/malica/lignes-a-verifier";
import { VersionPrecedente } from "@/components/malica/version-precedente";
import {
  libelleDuChamp,
  libelleDuRefus,
  motifDeLEtat,
  motifDeRefusConnu,
} from "@/lib/champ-lisible";
import {
  dateEnChiffres,
  jourEtMois,
  momentDeLEnvoi,
  montant,
  montantEtDevise,
  quantite,
} from "@/lib/lisible";
import { montantDeLaPiece } from "@/lib/totaux-des-pieces";
import { pieceSuivanteATransmettre } from "@/lib/envoi";
import { office } from "@/verticals/malica-office/composition";
import type { Citation, EnvoiDUnePiece, GesteDeRetour } from "@malica/socle/ports/repositories";
import type { JugementDUneCorrection } from "@malica/socle/ports/repositories";
import { STATUTS_PRECISABLES } from "@malica/socle/statut-de-la-piece";
import { estIntrouvable, texteDeLErreur } from "@/lib/erreur-lisible";
import { codeDuVerdict } from "@malica/socle/verdicts";
import { droitsDeLaPiece } from "@/lib/droits-de-la-piece";
import { depuisUniteMineure, enUnitesExactes } from "@malica/socle/somme-decimale";
import { clePiecesLues, usePiecesLues } from "@/hooks/use-pieces-lues";
import { useDossiers } from "@/hooks/use-dossiers";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { aLeDroit, useMonAcces } from "@/hooks/use-mon-acces";
import { useDestinationDeLEnvoi } from "@/hooks/use-destination-de-l-envoi";
import {
  useDemander,
  useEnvoyer,
  useGarder,
  useGestesDuCircuit,
  useMettreAuPrive,
  useRenvoyer,
  useResteAEnvoyer,
  useSupprimer,
} from "@/hooks/use-gestes-du-circuit";
import { dossierDeLaPiece } from "@/lib/dossiers";
import { RAISON_LONGUE } from "@/lib/lecture";
import {
  CHAMP_DE_LA_RETENUE,
  dateAEnregistrer,
  etatDuChamp,
  type FaitsDeLecture,
  lectureGlobalementPeuSure,
  noteDeSuppression,
  ouEnEstLaPiece,
  retenueDeduite,
} from "@/lib/fiche-de-la-piece";
import { motDuStatut as motDeStatut } from "@/lib/statut";
import { carteDuRecu, demandeDuSiegeATrancher, etatDeMaDemande } from "@malica/socle/circuit";
import {
  statutDuCircuit,
  TON_PME,
  type StatutDuCircuit,
  type TonDuStatut,
} from "@malica/socle/statut-d-envoi";
import { codeDeLecture, demandeUnGeste, issueDeLecture } from "@malica/socle/issue-de-lecture";
import { useRevenir } from "@/hooks/use-revenir";
import { useBureau } from "@/hooks/use-bureau";
import {
  piecesDeLaBibliotheque,
  placeDansLaBibliotheque,
  toucheDeNavigation,
} from "@/lib/ordre-de-la-bibliotheque";
import { estUnIdentifiant } from "@/lib/identifiant";

export const Route = createFileRoute("/_authenticated/pme/piece/$pieceId")({
  head: () => ({
    meta: [
      { title: "Ma pièce — Malica Office" },
      {
        name: "description",
        content:
          "Lecture citée d'une pièce : chaque montant ouvre sa zone source ; où elle en est chez votre comptabilité.",
      },
      { property: "og:title", content: "Ma pièce — Malica Office" },
      {
        property: "og:description",
        content:
          "Lecture citée d'une pièce : chaque montant ouvre sa zone source ; où elle en est chez votre comptabilité.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  /*
   * L'onglet à ouvrir : « Produire un nouveau reçu », depuis la fiche d'un
   * reçu qui ne compte plus, ouvre la facture sur ses règlements. Un
   * paramètre inconnu est ignoré, jamais une erreur.
   */
  validateSearch: (s: Record<string, unknown>): { onglet?: Onglet } =>
    ONGLETS.includes(s["onglet"] as Onglet) ? { onglet: s["onglet"] as Onglet } : {},
  /*
   * Une autre pièce, un autre écran : sans cela, le routeur garde le
   * composant et son état d'une pièce à l'autre (« Validée » affiché sur la
   * suivante, boutons disparus — audit du 27 octobre 2026).
   */
  remountDeps: ({ params }) => params,
  component: PieceScreenDeLaPiece,
});

const ONGLETS = ["lecture", "reglement", "suivi"] as const;
type Onglet = (typeof ONGLETS)[number];

/**
 * Une pièce, un écran : passer d'une pièce à une autre (la mère d'un reçu, le
 * reçu d'une facture) remonte l'écran, au lieu de garder l'onglet, la feuille
 * ou l'erreur de la précédente.
 */
function PieceScreenDeLaPiece() {
  const { pieceId } = Route.useParams();
  // Une adresse qui ne porte pas d'identifiant n'interroge pas la base.
  if (!estUnIdentifiant(pieceId)) return <PieceIntrouvable />;
  return (
    <>
      <BandeauSocieteDeLaPiece />
      {/* Une carte fiscale, une déclaration CNSS, un PV, un relevé ont leur écran (planche A). */}
      <EcranSelonLaFamille key={pieceId} pieceId={pieceId} commun={<PieceScreen />} />
    </>
  );
}

/**
 * UNE PIÈCE QUI N'EST PLUS LÀ N'EST PAS UNE PANNE (audit du 25 octobre 2026).
 *
 * Une suppression accordée par le cabinet efface la pièce ; la notification,
 * un lien gardé ou une adresse mal copiée y mènent encore. L'écran le dit
 * calmement, avec son chemin de retour — jamais « Une erreur est survenue ».
 * Il ne dit pas « supprimée » : la pièce d'une autre société, ou qui n'a
 * jamais existé, arrive ici aussi, et la base n'en dit rien (recette D, D-11).
 */
function PieceIntrouvable() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const revenir = useRevenir();
  return (
    <div data-ecran="dossier">
      <div className="top">
        <button
          type="button"
          className="bk"
          aria-label={t("pme.regler.retour")}
          onClick={() => revenir("/pme/list")}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{t("pme.piece.title")}</span>
      </div>
      <div className="centr calme" role="status">
        <i />
        <div>
          <p>{t("pme.piece.introuvable")}</p>
          <button type="button" onClick={() => void navigate({ to: "/pme/list" })}>
            {t("pme.regler.retour")}
          </button>
        </div>
      </div>
    </div>
  );
}

/*
 * ================================ LES MOTS DE CET ÉCRAN SONT AU DICTIONNAIRE
 *
 * Le bloc `MOTS` qui vivait ici rassemblait trente-deux libellés en dur, en
 * français, assumés en commentaire comme une dette nommée. Ils sont entrés au
 * dictionnaire le 18 octobre 2026 sous `pme.piece.*`, dans les trois langues,
 * et chaque site d'affichage appelle `t()`.
 *
 * Les quatre compteurs de la page — pièces, mouvements, points, étapes —
 * passent par la variable `count` : `Intl.PluralRules` accorde, là où un
 * `n > 1 ? "s" : ""` n'accordait qu'en français et laissait l'arabe faux.
 */

interface ExtractArticle {
  designation: string;
  quantity: string | null;
  unit_price_ht: string | null;
  unit_price_ttc: string | null;
  total_ht: string | null;
  tax_code: string | null;
}

interface ExtractPayload {
  issuer?: string;
  document_date?: string;
  document_kind?: string;
  currency?: string;
  lines?: Array<{
    label: string;
    tax_code: string;
    base_ht: string;
    vat_amount: string;
    ttc: string;
  }>;
  articles?: ExtractArticle[];
  other_charges?: Array<{ code: string; label: string; amount: string }>;
  references?: Record<string, string>;
  totals?: { base_ht: string; vat: string; ttc: string; withholding?: string | null };
}

/** Les composantes d'une ligne que le crayon corrige, et leur chemin de citation. */
type ChampDeLigne = "designation" | "quantity" | "unit_price_ht" | "total_ht" | "tax_code";
const ARTICLE = /^articles\[(\d+)\]\.(designation|quantity|unit_price_ht|total_ht|tax_code)$/;
/** La date de la pièce : elle se confirme ou se corrige au crayon (10 décembre 2026). */
const CHAMP_DE_LA_DATE = "document_date";

/** Les montants du pied et les droits, qu'ouvre le crayon ; les lignes, c'est `ARTICLE`. */
const MONTANT_DU_PIED = /^(totals\.(base_ht|vat|ttc|withholding)|other_charges\[\d+\]\.amount)$/;

/**
 * Ce que la personne saisit : un libellé, une quantité, un code de TVA du référentiel, un montant —
 * ou, pour la retenue à la source, un taux CHOISI dans la liste du référentiel (le montant se calcule).
 */
function genreDeSaisie(champ: string): GenreDeSaisie {
  if (champ === CHAMP_DE_LA_RETENUE) return "retenue";
  if (champ === CHAMP_DE_LA_DATE) return "date";
  const ligne = ARTICLE.exec(champ);
  if (!ligne) return "montant";
  return ligne[2] === "designation"
    ? "texte"
    : ligne[2] === "quantity"
      ? "quantite"
      : ligne[2] === "tax_code"
        ? "code"
        : "montant";
}

/**
 * Le dossier d'une pièce — l'écran du dessin `ecrans/malica-dossier.html`.
 *
 * ================================================================= CE QU'IL EST
 *
 * Une facture ne vit jamais seule : une commande l'annonce, une livraison
 * l'atteste, des règlements la soldent, des reçus les prouvent. L'écran montre
 * la chaîne entière, le maillon absent, et ce qu'on peut encore faire.
 *
 * ===================================================== CE QUI NE SE NÉGOCIE PAS
 *
 * Quatre comportements ont coûté cher et sont portés par le câblage, pas par le
 * balisage. Les voici, et où ils sont dans ce fichier :
 *
 *   1. UNE CORRECTION EST UNE ÉCRITURE NOUVELLE (R7). `capture.preciser`
 *      AJOUTE une précision à côté de la lecture ; jamais un UPDATE. La
 *      lecture garde ce qu'elle a réellement lu.
 *   2. UN RÈGLEMENT NE SE MODIFIE PAS. Il s'annule par une ligne datée et
 *      motivée : `capture.motifsDAnnulation` puis `capture.annulerPaiement`.
 *      Ces deux appels vivent dans `CommentCEstPaye`, monté plus bas, et
 *      l'écran n'en propose aucun autre chemin.
 *   3. UNE PIÈCE TRANSMISE NE REVIENT QUE SUR ACCORD DU CABINET :
 *      `collab.demanderSurPiece(id, 'rappel' | 'suppression')`, et l'état se
 *      lit par `collab.demandesDUnePiece`. Aucun rappel unilatéral.
 *   4. LA CHAÎNE : `capture.piecesIssuesDe` — ce qui est né de cette pièce.
 *
 * ============================================================== LE STYLE VIENT DU CSS
 *
 * `data-ecran="dossier"` sur la racine, et les classes du dessin relevées dans
 * `styles-pme.css` sous `[data-surface="pme"] [data-ecran="dossier"]`. Aucune
 * classe utilitaire par-dessus : les écrans pleins (lecture, soulagement,
 * visionneuse, détail) gardent le leur, le dessin ne les décrit pas.
 */
function PieceScreen() {
  const { pieceId } = Route.useParams();
  const { t, locale } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  // Les décimales de la devise viennent du pack. `null` tant qu'on ne les a
  // pas : on n'en suppose aucune (R4).
  const decimales = useDecimales();
  const [zoom, setZoom] = useState<Citation | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Au bureau, la pièce se lit à côté de sa lecture : la source s'y montre, sans plein écran. */
  const bureau = useBureau();
  /*
   * La requête de lecture est morte en route — téléphone verrouillé, page
   * rechargée, réseau coupé — mais la lecture continue côté serveur. On
   * attend son résultat au lieu d'annoncer une panne.
   */
  const [attente, setAttente] = useState(false);
  /**
   * « Envoyé » : la transmission vient d'aboutir (maquette du 27 octobre
   * 2026). Un état d'écran — rouvrir une pièce transmise ne
   * rejoue pas l'écran.
   */
  const [envoye, setEnvoye] = useState<EnvoiDUnePiece | null>(null);
  /**
   * Le même écran après « Renvoyer », à l'heure du renvoi que la base a
   * posée, et chez qui : le propriétaire (le siège renvoie) ou le cabinet.
   */
  const [renvoye, setRenvoye] = useState<{ le: string; chez: EnvoiDUnePiece["chez"] } | null>(null);
  /** La feuille « Retourner à {prénom} » du propriétaire. */
  const [retournerOuvert, setRetournerOuvert] = useState(false);
  const [montrerPiece, setPiece] = useState(false);
  const [montrerDetail, setDetail] = useState(false);
  /**
   * L'onglet ouvert, et la feuille « Ajouter un règlement ».
   *
   * 24 octobre 2026, maquette validée par Wissem (« encore trop d'écriture,
   * il faut une séparation de section ») : une carte de décision, puis trois
   * onglets — Lecture, Règlement, Suivi — au lieu de quinze blocs empilés.
   */
  const ongletDemande = Route.useSearch().onglet;
  const [onglet, setOnglet] = useState<Onglet>(ongletDemande ?? "lecture");
  const [ajoutOuvert, setAjoutOuvert] = useState(false);
  /** Le retour de chaque geste : la ligne touchée revient sous les yeux, un halo, une annonce. */
  const { signaler, region: regionDuRetour } = useRetourDuGeste();
  // Le bouton retour ferme d'abord ce qui est ouvert par-dessus la pièce.
  useSuperposition(
    montrerPiece,
    useCallback(() => setPiece(false), []),
  );
  useSuperposition(
    montrerDetail,
    useCallback(() => setDetail(false), []),
  );

  // Qui reçoit la pièce. Sans mandat, elle reste au dossier — et l'écran le
  // dit autrement plutôt que d'inventer un destinataire.
  const cabinet = useMonCabinet(pme.tenantId);

  /**
   * Qui je suis dans ce dossier — `dirigeant` ou `collaborateur`.
   *
   * Le bloc « Revenir dessus » croise le RÔLE et la visibilité de la pièce, et
   * rien d'autre : un siège corrige librement sa propre saisie mais ne la
   * supprime pas, un dirigeant tranche. Sans ce rôle, l'écran offrirait à un
   * siège un geste que la base lui refuse.
   */
  const acces = useMonAcces(pme.tenantId);
  const envoiVers = useDestinationDeLEnvoi(pme.tenantId);

  const navigate = useNavigate();
  const navigateList = () => navigate({ to: "/pme/list" });
  const revenir = useRevenir();

  const dossier = useQuery({
    queryKey: ["piece", pieceId],
    queryFn: () => office().capture.dossier(pieceId),
  });

  /*
   * ==================================================== LE SCAN FINAL
   *
   * Ce que la personne voit avant de taper « Lire » est EXACTEMENT ce qui
   * sera lu : les images de page telles qu'elles sont enregistrées dans le
   * PDF, découpées sans les décoder. Un PDF qui ne vient pas de nous (un
   * fichier déposé) n'en porte pas forcément : la visionneuse prend alors
   * le relais.
   */
  const contenuBrut = dossier.data?.contenu ?? null;
  const pagesScan = useMemo(
    () => (contenuBrut ? pagesJpegDuPdf(contenuBrut).map((b) => URL.createObjectURL(b)) : []),
    [contenuBrut],
  );
  useEffect(() => () => pagesScan.forEach((u) => URL.revokeObjectURL(u)), [pagesScan]);

  /*
   * Une lecture tourne-t-elle déjà pour cette pièce ? Demandé au retour sur
   * l'écran, et redemandé tant que c'est le cas : le résultat arrive par le
   * dossier, pas par la requête qui l'a lancée.
   */
  const lue = dossier.data?.extraction != null;
  const etat = useQuery({
    queryKey: ["lecture-en-cours", pieceId],
    queryFn: () => office().malica.etatDeLecture(pieceId),
    enabled: !lue,
    refetchInterval: (q) => (q.state.data?.enCours || attente ? 3_000 : false),
  });
  useEffect(() => {
    if (!etat.data || etat.data.enCours) return;
    if (attente) {
      setAttente(false);
      void qc.invalidateQueries({ queryKey: ["piece", pieceId] });
      void qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] });
    }
  }, [etat.data, attente, qc, pieceId, pme.tenantId]);

  /**
   * Une pièce qui en ACCOMPAGNE une autre — un reçu, un justificatif — ne se
   * lit jamais : elle a sa propre fiche (maquette du 25 octobre 2026). La
   * base dit si c'est le cas ; `null` pour toute autre pièce.
   */
  const accompagne = useQuery({
    queryKey: ["piece-qui-accompagne", pieceId, locale],
    queryFn: () => office().capture.pieceQuiAccompagne(pieceId, locale),
    enabled: !lue,
  });

  /**
   * LA CHAÎNE — ce qui est né de cette pièce (reçu, talons), puis ce qui lui a
   * été RATTACHÉ après la lecture (bon de livraison, avoir, devis).
   *
   * `CommentCEstPaye` invalide `joints` quand il produit un reçu : la liste de
   * l'onglet Suivi le montre aussitôt.
   */
  const joints = useQuery({
    queryKey: ["joints", pieceId],
    queryFn: () => office().capture.piecesIssuesDe(pieceId),
  });
  const rattachees = useQuery({
    queryKey: ["rattachees", pieceId],
    queryFn: () => office().capture.piecesRattachees(pieceId),
  });
  /*
   * Ce que la comptabilité a dit en retournant la pièce : motif, note, geste,
   * et si le geste est fait. Sous la clé de la pièce : tout ce qui la relit
   * (rattacher, préciser la date, répondre) relit aussi le retour.
   */
  /*
   * Le statut, du Socle (`statutDuCircuit`) : le même que la liste. Le retour
   * se lit quand il y en a un — du cabinet, ou du propriétaire au siège.
   */
  const leStatut: StatutDuCircuit | null = dossier.data
    ? statutDuCircuit({
        vis: dossier.data.piece.vis,
        status: dossier.data.piece.status,
        gardeeLe: dossier.data.piece.gardeeLe,
        suivi: dossier.data.suivi,
        circuit: dossier.data.circuit,
        // Le même fait que la liste : sans comptabilité, la pièce est « Rangée ».
        comptabilite: cabinet.isSuccess ? cabinet.data !== null : null,
      })
    : null;
  const retour = useQuery({
    queryKey: ["piece", pieceId, "retour", locale],
    queryFn: () => office().capture.retourDeLaPiece(pieceId, locale),
    enabled: leStatut?.statut === "retour",
  });
  /*
   * Le nom de l'émetteur des documents rattachés : la lecture que la
   * bibliothèque a déjà faite, sous sa clé. « Facture achat » seul ne dit pas
   * QUEL bon de livraison est là.
   */
  /*
   * La même liste dit aussi où en est la LECTURE de cette pièce
   * (`issueDeLecture`) : un échec se voit ici comme sur l'accueil et à la
   * capture, par la même règle et la même source.
   */
  // « Pièce suivante » de l'écran Envoyé se choisit dans la même liste.
  const luesDuDossier = usePiecesLues({
    enabled: !lue || (rattachees.data ?? []).length > 0 || envoye !== null || renvoye !== null,
  });
  const cettePiece = (luesDuDossier.data ?? []).find((x) => x.id === pieceId) ?? null;
  /*
   * Au bureau, J / K passent d'une pièce à l'autre dans l'ordre de la Bibliothèque —
   * seulement quand sa liste est déjà là (le cache de `pieces-lues`) : on ne la
   * relit pas pour un raccourci.
   */
  const place = useMemo(
    () =>
      bureau && luesDuDossier.data
        ? placeDansLaBibliotheque(piecesDeLaBibliotheque(luesDuDossier.data), pieceId)
        : null,
    [bureau, luesDuDossier.data, pieceId],
  );
  const allerALaPiece = useCallback(
    (id: string | null) => {
      if (id) void navigate({ to: "/pme/piece/$pieceId", params: { pieceId: id } });
    },
    [navigate],
  );
  useEffect(() => {
    if (!place) return;
    const surTouche = (e: KeyboardEvent) => {
      const sens = toucheDeNavigation(e);
      if (!sens) return;
      e.preventDefault();
      allerALaPiece(sens === "suivante" ? place.suivante : place.precedente);
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, [place, allerALaPiece]);
  const issue = cettePiece ? issueDeLecture(cettePiece) : null;
  // Une pièce lue n'est jamais en échec, même si la liste en cache le croit
  // encore : la relecture vient de réussir sur cet écran.
  const echecDeLecture = !lue && issue && demandeUnGeste(issue) ? issue : null;
  const [rattacherOuvert, setRattacherOuvert] = useState(false);
  /** Le document dont on a ouvert le détachement, et le motif saisi. */
  const [aDetacher, setADetacher] = useState<string | null>(null);
  const [motifDetache, setMotifDetache] = useState("");
  const detacher = useMutation({
    mutationFn: (autreId: string) => office().capture.detacher(pieceId, autreId, motifDetache),
    onSuccess: async () => {
      setADetacher(null);
      setMotifDetache("");
      setError(null);
      await qc.invalidateQueries({ queryKey: ["rattachees", pieceId] });
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });

  /**
   * Les règlements, pour l'état de règlement du chapeau.
   *
   * LECTURE SEULE ici : aucune mutation de paiement ne part de ce bloc. Les
   * gestes — inscrire, annuler avec motif, rattacher la preuve — appartiennent
   * à `CommentCEstPaye`, qui les porte depuis le 13 octobre avec ses gardes.
   * Deux chemins pour la même écriture seraient deux occasions de divergence.
   */
  const paiements = useQuery({
    queryKey: ["paiements", pieceId],
    queryFn: () => office().capture.paiementsDUnePiece(pieceId),
  });

  /** Le nom d'un type de document vient du référentiel traduit, jamais du code. */
  const sept = useDossiers();
  const nomDuType = (code: string | null) =>
    sept.types.find((x) => x.code === code)?.libelle ?? null;
  /*
   * La fiche dit le DOSSIER puis le type précis : « Tickets et reçus · Reçu de
   * paiement » (maquette du 25 octobre 2026). Le même dossier que la tuile
   * choisie à la capture et que la carte de l'accueil.
   */
  const dossierEtType = (code: string | null, vente: boolean) => {
    const d = sept.parCode(
      dossierDeLaPiece({ typeDeDocument: code, kind: vente ? "facture_vente" : null }, sept.types),
    );
    const type = nomDuType(code);
    // Un côté proposé au cabinet le dit : « Ventes · à confirmer par le cabinet ».
    const dossierDit =
      d?.libelle && coteAConfirmer
        ? t("pme.piece.sens.aConfirmer", { dossier: d.libelle })
        : d?.libelle;
    return [dossierDit, type].filter(Boolean).join(" · ") || null;
  };

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["piece", pieceId] }),
      // Le jugement suit chaque geste : sans elle, la carte de Malica et le statut gardaient
      // le verdict d'avant (un nom, un type, une date corrigés — 8 décembre 2026).
      qc.invalidateQueries({ queryKey: ["proposition", pieceId] }),
      qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] }),
      // La liste dit l'issue de la lecture à l'accueil, à la capture et ici.
      qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) }),
    ]);
  };

  /*
   * ================================================ EFFACER UN BROUILLON
   *
   * Une photo ratée, un reçu personnel, un document qui n'a rien à faire là.
   *
   * La base décide, pas cet écran : `capture_piece_supprimer` refuse une pièce
   * transmise, engagée dans une écriture, ou servant de justificatif. On ne
   * propose donc le geste que lorsqu'il a une chance d'aboutir — mais si
   * quelqu'un le tente ailleurs, le refus vient quand même.
   *
   * Deux temps, jamais un seul : un effacement ne se déclenche pas par mégarde.
   */
  const [confirmerSuppression, setConfirmerSuppression] = useState(false);
  useSuperposition(
    confirmerSuppression,
    useCallback(() => setConfirmerSuppression(false), []),
  );

  /*
   * LES GESTES DU CIRCUIT — par leur seule porte (`use-gestes-du-circuit.ts`).
   *
   * Chaque hook rend `null` quand le Socle ne propose pas le geste : la fiche
   * ne peut pas dessiner « Transmettre », « Garder », « Rappeler » ou
   * « Supprimer » sur une pièce où il échouerait (revue Codex de #146 : le
   * Suivi offrait « Transmettre » sur une pièce retournée au siège).
   */
  const faitsDuCircuit = dossier.data
    ? {
        id: pieceId,
        vis: dossier.data.piece.vis,
        status: dossier.data.piece.status,
        gardeeLe: dossier.data.piece.gardeeLe ?? null,
        suivi: dossier.data.suivi,
        circuit: dossier.data.circuit,
        // Ce que la base dit de sa lecture : un reçu ne se lit jamais, et au
        // plafond une pièce part non lue (`gestesDuCircuit`).
        accompagne: Boolean(accompagne.data),
        lectureRefusee: dossier.data.lectureRefusee ?? null,
      }
    : null;
  const gestes = useGestesDuCircuit(pme.tenantId, faitsDuCircuit);
  /** À qui elle reste à envoyer, par moi : le seul prédicat (`resteAEnvoyer`). */
  const resteAEnvoyerDe = useResteAEnvoyer(pme.tenantId);
  const resteIci = faitsDuCircuit ? resteAEnvoyerDe(faitsDuCircuit) : null;

  const supprimer = useSupprimer(pme.tenantId, faitsDuCircuit, {
    onSuccess: async () => {
      // La bibliothèque le dit en arrivant, une fois : rien ne se fait en silence.
      const lue = dossier.data?.extraction?.payload as ExtractPayload | undefined;
      annoncerLaSuppression({
        nom: lue?.issuer ?? null,
        date: lue?.document_date ?? null,
      });
      await qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] });
      // L'accueil montre les pièces lues : sans cela, la pièce effacée y restait.
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
      // `replace` : le retour de la bibliothèque ne ramène pas à la pièce effacée.
      void navigate({ to: "/pme/list", replace: true });
    },
    onError: (e: unknown) => {
      setConfirmerSuppression(false);
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error")));
    },
  });

  /**
   * LA DIRE À LA SOCIÉTÉ — la sortie de l'espace privé, sans mandat.
   *
   * `entite` n'est pas une transmission : la base ne pose `transmise_le` que
   * pour `partage`, et seul `partage` prévient le cabinet. La pièce entre dans
   * la bibliothèque de la société, devient lisible (B6 ne vise que
   * `personnel`), et la transmission reste la décision séparée qu'elle doit
   * être.
   *
   * Et le retour est libre : `capture_piece_set_vis` n'exige un accord que
   * pour quitter `partage`. On ne ferme donc rien en ouvrant ceci.
   */
  const versLaSociete = useMutation({
    mutationFn: () => office().collab.setPieceVis(pieceId, "entite"),
    onSuccess: async () => {
      setError(null);
      await invalidate();
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });

  /**
   * UNE CORRECTION EST UNE ÉCRITURE NOUVELLE (R7).
   *
   * Le type de la pièce, corrigé après la lecture (la feuille « Qu'est-ce que
   * c'est ? »). La réponse est une entrée nouvelle — jamais une modification
   * de la lecture ; le dossier la rend ensuite comme si elle avait été lue.
   * Dans un dossier dont le cabinet tient les livres, le sens (achat ou
   * vente) n'est pas à la PME : la feuille ne le propose pas, la base le
   * refuse (29 octobre 2026).
   */
  const preciser = useMutation({
    mutationFn: async ({
      valeur,
      sens,
    }: {
      valeur: string;
      /** Le côté d'un type qui ne le fixe pas (un avoir) : la porte touchée le dit. */
      sens?: "facture_achat" | "facture_vente";
    }) => {
      if (valeur !== piece?.documentKind) {
        await office().capture.preciser(pieceId, "document_kind", valeur);
      }
      /*
       * « Ventes → Avoir » est un avoir sur vente (22 novembre 2026). Le côté
       * s'écrit à part, et seulement pour un type rangé selon le côté. Quand le
       * cabinet tient les livres, la base l'inscrit comme une proposition « à
       * confirmer » : le comptable tranche, rien ne bloque.
       */
      const rangeSelonLeCote = sept.types.find((x) => x.code === valeur)?.dossierSiVente;
      if (sens && rangeSelonLeCote && sens !== sensDeLaPiece) {
        await office().capture.preciser(pieceId, "sens", sens);
      }
      // Le jugement suit la réponse : sans nouvelle analyse, le verdict
      // d'avant (« sens à confirmer ») resterait affiché.
      await office().capture.analyser(pieceId);
    },
    onSuccess: async () => {
      setError(null);
      setCorrigerType(false);
      await invalidate();
      signaler("type", t("pme.retour.type"), "ok");
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });
  /** La feuille « Qu'est-ce que c'est ? », rouverte pour corriger le type. */
  const [corrigerType, setCorrigerType] = useState(false);

  /**
   * LE NOM DE L'ÉMETTEUR SE CORRIGE (3 novembre 2026).
   *
   * Recette, facture MyTek : la lecture a pris le logo, lu « MITEK », pour le
   * nom. Le crayon devant le nom ouvre la saisie ; la réponse est une
   * précision (R7), la lecture reste telle qu'elle a été faite. Le jugement
   * suit, comme pour le type : le tiers et le libellé de l'écriture portent
   * le nom retenu.
   */
  /**
   * La feuille du nom, et où revenir ensuite : le titre, ou la ligne de Lecture d'où on l'a
   * ouverte. Elle se ferme quand la coche du bouton a fini (8 décembre 2026).
   */
  const [corrigerNom, setCorrigerNom] = useState<{ retour: string } | null>(null);
  const corrigerLeNom = useMutation({
    mutationFn: async (nom: string) => {
      await office().capture.preciser(pieceId, "issuer", nom);
      await office().capture.analyser(pieceId);
    },
    onSuccess: async () => {
      setError(null);
      await invalidate();
    },
  });

  /**
   * LE CRAYON DE LA FACTURE (10 novembre 2026).
   *
   * Un crayon à côté de chaque composante du pied : la feuille du bas montre la
   * zone de la photo, la personne corrige, et la base inscrit une précision
   * (R7) puis rejuge la pièce. Le message de la feuille — « la facture tombe
   * juste » ou « pas encore » — est le jugement rendu, jamais un calcul d'écran.
   */
  const [crayon, setCrayon] = useState<{ champ: string; libelle: string; retour: string } | null>(
    null,
  );
  /** Les codes de TVA du référentiel à la date de la pièce — lus seulement quand on en choisit un. */
  const codesDeTva = useQuery({
    queryKey: ["codes-tva", pieceId, locale],
    queryFn: () => office().capture.codesDeTva(pieceId, locale),
    enabled: crayon !== null && genreDeSaisie(crayon.champ) === "code",
  });
  /** Les retenues à la source du référentiel à la date de la pièce — lues seulement quand on en choisit une. */
  const retenuesAChoisir = useQuery({
    queryKey: ["retenues-a-choisir", pieceId, locale],
    queryFn: () => office().capture.retenuesAChoisir(pieceId, locale),
    enabled: crayon !== null && genreDeSaisie(crayon.champ) === "retenue",
  });
  const corrigerUnChamp = useMutation({
    // La retenue ne se saisit pas : on envoie le taux choisi (ou « aucune »), le serveur calcule le montant.
    mutationFn: (v: { champ: string; valeur: string }) =>
      v.champ === CHAMP_DE_LA_RETENUE
        ? office().capture.corrigerLaRetenue(pieceId, v.valeur === AUCUNE_RETENUE ? null : v.valeur)
        : office().capture.corrigerLeChamp(pieceId, v.champ, v.valeur),
    onSuccess: async () => {
      setError(null);
      // La proposition suit le jugement : sans cela, l'écran garderait celle d'avant.
      await qc.invalidateQueries({ queryKey: ["proposition", pieceId] });
      await invalidate();
    },
  });

  /**
   * « Envoyer » — un seul geste, deux passages (lot 4) : le siège au
   * propriétaire, le propriétaire au comptable. La base choisit d'après les
   * droits de la personne, jamais d'après l'écran, et rend chez qui c'est parti.
   */
  const transmettre = useEnvoyer(pme.tenantId, faitsDuCircuit, {
    onSuccess: async (r) => {
      setError(null);
      // Relire d'abord : l'écran dit « depuis 10:42 » avec l'heure posée par
      // la base, pas celle du téléphone.
      await invalidate();
      setEnvoye(r);
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });

  /**
   * La remettre dans l'espace privé — le geste du dessin, « LIBRE » seulement.
   *
   * La base tient le mur (R6) : elle refuse dès que la pièce est partie ou
   * comptabilisée. L'écran ne l'offre donc que là où il peut aboutir.
   */
  const remettreAuPrive = useMettreAuPrive(pme.tenantId, faitsDuCircuit, {
    onSuccess: async () => {
      setError(null);
      await invalidate();
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });

  /**
   * Donner la date que la lecture n'a pas su lire.
   *
   * La base refuse une date a venir : un doigt qui ripe sur un selecteur
   * donne « 2027 » aussi facilement que « 2026 », et une facture rangee dans
   * un exercice qui n'a pas commence disparait de toutes les declarations
   * sans rien signaler.
   */
  const dater = useMutation({
    mutationFn: async (date: string) => {
      await office().capture.daterLaPiece(pieceId, date);
      // Le jugement suit la date, comme il suit le sens : sans nouvelle
      // analyse, il resterait celui d'une pièce « date à saisir ».
      await office().capture.analyser(pieceId);
    },
    onSuccess: async () => {
      setError(null);
      // Les charges changent de mois : leur lecture est a refaire.
      await qc.invalidateQueries({ queryKey: ["charges-sans-date", pme.tenantId] });
      await qc.invalidateQueries({ queryKey: ["charges-articles", pme.tenantId] });
      await invalidate();
      // Depuis le crayon, la feuille dit elle-même « Date confirmée » ou « Date corrigée ».
      if (crayon?.champ !== CHAMP_DE_LA_DATE)
        signaler("lecture:document_date", t("pme.retour.date"));
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });

  /**
   * Garder chez soi — l'autre moitié de la décision.
   *
   * Rien ne distinguait « j'ai décidé de la garder » de « je n'ai pas encore
   * répondu », donc la question revenait à chaque visite — et un écran qui
   * redemande ce qu'on vient de lui dire apprend à ne plus répondre.
   */
  const garder = useGarder(pme.tenantId, faitsDuCircuit, {
    onSuccess: async () => {
      setError(null);
      await invalidate();
      signaler("statut", t("pme.garder.confirme"), "ok");
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });

  /**
   * LE GESTE INVERSE SE DEMANDE, IL NE SE PREND PAS.
   *
   * Le 10 octobre 2026 j'avais livré un rappel unilatéral, pour sortir d'un
   * état qu'on n'avait pas choisi. Le commanditaire a tranché le lendemain :
   * « le rappel de la pièce doit être approuvé par le cabinet ».
   *
   * Il a raison : le cabinet travaille sur ce qu'il a reçu, et une pièce qui
   * disparaît de sa file sans un mot est pire que l'état bloqué.
   */
  const rappeler = useDemander(pme.tenantId, faitsDuCircuit, "rappel", {
    onSuccess: async () => {
      setError(null);
      // La demande se lit dans `demandes-piece` : sans elle, le bouton restait
      // et rien ne disait que la demande était partie (audit du 27 octobre).
      await qc.invalidateQueries({ queryKey: ["demandes-piece", pieceId] });
      await invalidate();
    },
    // « Pas encore parti » se dit sur place ; seul un refus rédigé (4xx) a
    // une phrase à ajouter. Une panne reste au journal.
    onError: (e: unknown) => {
      const refus = texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", "");
      if (refus) setError(refus);
    },
  });

  /**
   * Et la suppression d'une pièce déjà reçue se demande, elle aussi.
   *
   * Même mécanisme, autre objet : le cabinet la conserve, c'est son métier.
   * La décision s'inscrit au journal, quelle qu'elle soit.
   */
  const demanderSuppression = useDemander(pme.tenantId, faitsDuCircuit, "suppression", {
    onSuccess: async () => {
      setError(null);
      await qc.invalidateQueries({ queryKey: ["demandes-piece", pieceId] });
      await invalidate();
    },
    // « Pas encore parti » se dit sur place ; seul un refus rédigé (4xx) a
    // une phrase à ajouter. Une panne reste au journal.
    onError: (e: unknown) => {
      const refus = texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", "");
      if (refus) setError(refus);
    },
  });

  // L'état des demandes, par objet et par étape, tel que la base le lit.
  const demandes = useQuery({
    queryKey: ["demandes-piece", pieceId],
    queryFn: () => office().collab.etatDesDemandes(pieceId),
  });
  const mesDroits = acces.data?.droits ?? [];
  // MA demande, à l'étape où je la fais : au propriétaire (siège), au cabinet.
  const dernierFaitDuRappel = etatDeMaDemande(
    demandes.data ?? [],
    "rappel",
    gestes?.demanderA ?? null,
  );
  const demandeDeRappel = dernierFaitDuRappel?.fait ?? null;
  const noteDuRappel = dernierFaitDuRappel?.note ?? null;
  /**
   * Le refus du rappel, dit UNE fois et visible quel que soit l'onglet ou l'état
   * de la pièce (lue ou non) : avant, il ne se lisait que dans « Suivi », et pas
   * du tout sur une pièce encore chez le cabinet sans lecture.
   */
  const refusDuRappel =
    demandeDeRappel === "refusee" ? (
      <p className="f-note" role="status">
        {t("pme.transmettre.rappel.refuse", { note: noteDuRappel ?? "" })}
      </p>
    ) : null;
  const dernierFaitDeSuppression = etatDeMaDemande(
    demandes.data ?? [],
    "suppression",
    gestes?.demanderA ?? null,
  );
  const demandeDeSuppression = dernierFaitDeSuppression?.fait ?? null;
  // La demande d'un siège qui attend le propriétaire.
  const aTrancher = demandeDuSiegeATrancher(demandes.data ?? [], mesDroits);
  // Les motifs gouvernés de « Retourner à {prénom} » : le référentiel, comme au cabinet.
  const motifs = useQuery({
    queryKey: ["rejet-motifs", locale],
    queryFn: () => office().supervision.motifs(locale),
    enabled: gestes?.retournerAuSiege ?? false,
  });

  const read = useMutation({
    mutationFn: () => office().malica.lirePiece(pieceId),
    onSuccess: async () => {
      setError(null);
      await invalidate();
    },
    onError: (e: unknown) => {
      /*
       * La chaîne de lecture parle en CODES, jamais en prose : la fonction
       * serveur ne transmet qu'un message nu, et c'est ici qu'il devient une
       * phrase dans la langue du dirigeant.
       */
      // Une requête morte n'est pas une lecture morte : le serveur continue.
      if (e instanceof TypeError) {
        setAttente(true);
        void etat.refetch();
        return;
      }
      const code = e instanceof Error ? e.message : "";
      const codeConnu = codeDeLecture(code);
      if (codeConnu) {
        setError(t(RAISON_LONGUE[codeConnu]));
        return;
      }
      /*
       * ======================== ET LE MOTIF DE REFUS A SON TRADUCTEUR, LUI AUSSI
       *
       * `RAISON_LONGUE` ne connaît que les quatre codes
       * `lecture.*`. Un MOTIF de refus — `piece_personnelle`,
       * `plafond_atteint`, `licence_suspendue` — tombait donc dans
       * `texteDeLErreur`, qui affiche le message brut de l'API. Relevé au
       * rendu le 18 octobre, textuellement, sous les yeux du dirigeant :
       *
       *     piece_personnelle
       *
       * `libelleDuRefus` existe, est testé, et traduit exactement ces motifs.
       * C'est la quatrième fois dans ce dépôt qu'un traducteur juste n'est pas
       * importé par l'écran qui en a besoin.
       *
       * `motifDeRefusConnu` garde l'appel : `libelleDuRefus` a un repli
       * attrape-tout (« je ne sais pas pourquoi »), et l'appeler sans garde
       * aurait avalé les pannes de réseau dans une phrase rassurante.
       */
      if (motifDeRefusConnu(code)) {
        setError(libelleDuRefus(code, t));
        return;
      }
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error")));
    },
  });

  /*
   * ================================ LA DATE QUAND LA PIÈCE N'EN PORTE PAS
   *
   * On propose le JOUR DU SCAN. Mais on ne le glisse pas en douce dans la
   * lecture : il s'affiche, il est modifiable, et il ne devient la date de la
   * pièce qu'au moment où l'utilisateur confirme. L'extraction garde sa date
   * vide — c'est ce qui s'est réellement lu sur le document (R7).
   *
   * Une facture de janvier scannée en mars et datée de mars part dans la
   * mauvaise déclaration de TVA.
   */
  const jourDuScan = (dossier.data?.piece.createdAt ?? new Date().toISOString()).slice(0, 10);
  const [dateSaisie, setDateSaisie] = useState<string | null>(null);
  // La date déjà donnée par la personne (une précision) : c'est elle que le
  // champ rouvre, jamais le jour du scan.
  const datePrecisee = dossier.data?.precisions["document_date"] ?? null;
  const dateRetenue = dateSaisie ?? datePrecisee ?? jourDuScan;
  /** Enregistre la valeur du champ — y compris le jour proposé, gardé tel quel. */
  const enregistrerLaDate = (v: string) => {
    const date = dateAEnregistrer(
      v,
      datePrecisee,
      dater.isPending ? (dater.variables ?? null) : null,
    );
    if (date) dater.mutate(date);
  };

  /*
   * Les droits hors TVA, et le pack qui les nomme. Le libellé et la référence
   * légale d'un droit vivent dans `ref.fiscal_charges`, datés et versionnés :
   * on les lit (R4), on ne les écrit pas dans l'écran.
   */
  const packDroits = useQuery({
    queryKey: ["droits-du-pack", pme.packId],
    enabled: !!pme.packId,
    queryFn: () => office().referential.fiscalCharges(pme.packId!, locale),
  });

  const propositionServeur = useQuery({
    queryKey: ["proposition", pieceId, dateRetenue, dossier.data?.extraction?.id ?? null],
    queryFn: () => office().office.propositionDePiece(pieceId, dateRetenue),
    enabled: Boolean(dossier.data?.extraction),
  });
  const proposalAttempt = propositionServeur.data
    ? propositionServeur.data.ok
      ? { ok: true as const, value: propositionServeur.data.proposition }
      : {
          ok: false as const,
          verdict: propositionServeur.data.verdict ?? null,
          verdictCode: propositionServeur.data.verdictCode ?? null,
          controlesEnDefaut: propositionServeur.data.controlesEnDefaut ?? [],
        }
    : null;
  const proposal = proposalAttempt?.ok ? proposalAttempt.value : null;
  /** Le jugement dit que les montants lus ne ferment pas le total (`coherence_arithmetique`). */
  const totalNeFermePas =
    proposalAttempt != null &&
    !proposalAttempt.ok &&
    proposalAttempt.controlesEnDefaut.includes("coherence_arithmetique");
  /*
   * ANO-025 : un champ lu sous le seuil de réserve n'affiche pas la coche
   * « source », qui dirait une certitude. Le jugement déterministe le nomme ;
   * l'écran le dit « à vérifier », et la zone source reste à un toucher.
   */
  const aVerifier = new Set(propositionServeur.data?.champsAVerifier ?? []);
  // Tant que le jugement n'est pas arrivé (chargement, échec), la confiance est
  // INCONNUE : ni coche « source », ni « à vérifier » — on ne dit rien de faux.
  const confianceConnue = propositionServeur.isSuccess;
  /*
   * Pilote, « Facture achat 2026/142 » : le jugement ne nomme plus que les champs réellement
   * douteux, et dit pourquoi, en mots simples. Une confiance seulement GLOBALE (la désignation)
   * se dit UNE fois, en tête de la lecture, au lieu de s'accrocher à chaque ligne.
   */
  const raisonsDeLecture = propositionServeur.data?.raisonsDeLecture;
  const lectureGlobale = lectureGlobalementPeuSure({
    confianceConnue,
    confianceGlobale: propositionServeur.data?.confianceGlobale,
  });
  /*
   * UN SEUL ÉTAT PAR CHAMP, pour l'onglet Lecture et pour le détail (8 décembre 2026) : ce que le
   * jugement dit douteux, ce que le calcul prouve, ce qu'une personne a corrigé (le serveur le
   * dit, à partir des précisions). L'écran ne tranche rien.
   */
  const faitsDeLecture: FaitsDeLecture = {
    confianceConnue,
    aVerifier,
    raisons: raisonsDeLecture,
    prouves: new Set(dossier.data?.prouves ?? []),
    corriges: new Map((propositionServeur.data?.champsCorriges ?? []).map((c) => [c.champ, c])),
  };
  const etatDe = (...champs: string[]) => etatDuChamp(faitsDeLecture, champs);

  /**
   * « Renvoyer » une pièce retournée : elle repart au cabinet, son retour
   * clos, et RIEN ne s'inscrit ici (« Malica sans blocage », 28 octobre 2026).
   * Le renvoi passait par le « Oui » ci-dessous et inscrivait l'écriture — après
   * une contre-passation, celle de l'ancienne lecture, avec ses montants faux.
   * Le cabinet propose sur la lecture courante, ou force. L'écran « Envoyé. »
   * dit l'heure de la base.
   */
  const renvoyer = useRenvoyer(pme.tenantId, faitsDuCircuit, {
    onSuccess: async ({ le }) => {
      setError(null);
      // Renvoyée là d'où elle est revenue : au propriétaire, ou au cabinet.
      const chez = leStatut?.chez === "proprietaire" ? "proprietaire" : "cabinet";
      await invalidate();
      setRenvoye({ le, chez });
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });

  /*
   * OUVRIR, C'EST VOIR (lot 4). Le propriétaire qui ouvre la pièce qu'un siège
   * lui a envoyée la « voit » : le siège lit « Vue par {prénom} ». Une fois
   * par envoi ; deux propriétaires qui ouvrent ensemble n'en écrivent qu'une
   * (la base tranche). Un refus rédigé se dit ; une panne va au journal.
   */
  const voir = useMutation({
    mutationFn: () => office().supervision.voir(pieceId),
    onSuccess: () => invalidate(),
    onError: (e: unknown) => {
      const refus = texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", "");
      if (refus) setError(refus);
    },
  });
  const aVoir = gestes?.voirALOuverture ?? false;
  const { mutate: marquerVue, isIdle: pasEncoreVue } = voir;
  useEffect(() => {
    if (aVoir && pasEncoreVue) marquerVue();
  }, [aVoir, pasEncoreVue, marquerVue]);

  if (dossier.isPending)
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  if (!dossier.data) {
    /*
     * UNE PIÈCE SUPPRIMÉE N'EST PAS UNE PANNE (audit du 25 octobre 2026).
     *
     * Une suppression accordée par le cabinet efface la pièce ; la
     * notification, un lien gardé, y menaient encore — et l'écran disait
     * « Une erreur est survenue », sans chemin de retour.
     */
    if (estIntrouvable(dossier.error)) return <PieceIntrouvable />;
    return <p className="text-sm text-signal-warn">{t("common.error")}</p>;
  }

  const { piece, contenu, extraction, citations, lectureRefusee } = dossier.data;

  /** Reprendre la photo REMPLACE cette pièce : le scanner le sait. */
  const reprendreLaPhoto = () =>
    pme.reprendreLaPhoto({ id: piece.id, vis: piece.vis, ensuite: "fiche" });

  /**
   * Où la pièce est — et c'est ce qui décide si elle peut être lue.
   *
   * Les trois valeurs existent en base depuis le 18 octobre, et le type du
   * socle les porte depuis le 19 : plus de conversion à faire ici. `entite`
   * est la bibliothèque de la société — lue, rangée, pas transmise.
   */
  const vis = piece.vis;

  /**
   * Pourquoi cette pièce n'est pas lue, ou `null` si rien ne s'y oppose.
   *
   * Le refus INSCRIT d'abord ; à défaut, celui que la visibilité implique.
   * Trente pièces privées n'avaient aucun refus au journal — l'inscription
   * est récente — et l'écran les montrait comme des pièces qui attendent leur
   * tour. Elles n'attendent rien, et cela se DÉRIVE plutôt que de s'écrire
   * (R7 : on ne réécrit pas un fait).
   */
  /*
   * Le refus du dernier travail compte aussi (`issueDeLecture`) : relancée sur une pièce
   * toujours privée, la lecture est refusée sans que le journal inscrive un refus de plus
   * (même motif) — l'écran disait alors « la lecture n'a pas abouti » (pilote, 8 décembre 2026).
   */
  const motifNonLue = motifDeLEtat(
    lectureRefusee ?? (issue?.kind === "refusee" ? { motif: issue.motif } : null),
    vis,
  );

  // Une citation par champ : la dernière écrite est celle qui fait foi.
  const byField = new Map(citations.map((c) => [c.field, c]));
  const payload = extraction?.payload as ExtractPayload | undefined;
  // Le Socle propose une écriture : sinon la lecture est « à corriger ».
  const proposable = Boolean(proposal?.pivot.approvable);

  /**
   * Un montant du Socle, dans la langue du lecteur — ou rien s'il n'y en a pas.
   *
   * Le type disait `string | undefined` ; le serveur rend `null`. C'est ce
   * mensonge qui a planté l'écran le 4 octobre 2026.
   */
  const lisible = (valeur: string | null | undefined) => {
    const rendu = montant(valeur, locale);
    return rendu === "" ? null : rendu;
  };

  /** « 2026-08-31 » se lit mal ; « 31/08/2026 » se lit — dans l'ordre de la locale. */
  const jourLisible = (iso: string | undefined | null) =>
    iso ? dateEnChiffres(iso, locale) : null;

  /**
   * Le statut de la pièce, un mot et une couleur (« Malica sans blocage »,
   * §2) — le même que dans la liste, dérivé au Socle des faits de la base.
   * La PME ne voit aucune écriture : « Prise en charge » le dit à sa place.
   */
  const statutComplet = leStatut!;
  const statut = statutComplet.statut;
  const priseEnCharge = statut === "prise_en_charge";
  /** Le cabinet, nommé quand on le connaît : « Vue par CABINET D’ESSAI ». */
  const nomDuCabinet = dossier.data.suivi?.vuePar ?? cabinet.data?.name ?? null;
  const motDuStatut = (s: StatutDuCircuit) => motDeStatut(s, nomDuCabinet, t);

  /** Les articles relevés sur la pièce. Le contrat les porte ; l'écran les montre. */
  const articles = payload?.articles ?? [];
  /*
   * LES MONTANTS QUI FONT FOI — le cabinet décide (1er novembre 2026).
   *
   * Relevé sur staging le 30 octobre : le cabinet avait forcé l'écriture
   * (HT 1 663,000, TVA 306,610), et la fiche disait encore « TVA 5,460 ·
   * Droit de timbre 2,000 », la lecture fausse. Prise en charge, la pièce
   * montre les montants de l'écriture du cabinet — jamais l'écriture
   * elle-même ; avant, ceux de la lecture.
   */
  const duCabinet = dossier.data.montantsDuCabinet ?? null;
  const totaux = duCabinet
    ? { base_ht: duCabinet.baseHt, vat: duCabinet.tva, ttc: duCabinet.ttc }
    : payload?.totals;
  const droits = droitsDeLaPiece(
    duCabinet ? duCabinet.droits : payload?.other_charges,
    packDroits.data ?? [],
  );
  /*
   * Ce que la lecture avait lu sous un montant corrigé : la précision le garde, à côté (R7). L'état
   * du champ (lu, prouvé, corrigé — par qui) est celui de toute la fiche (`etatDe`).
   */
  const corrections = new Map(dossier.data.corrections.map((c) => [c.champ, c]));
  /**
   * Les corrections qui changent les MONTANTS lus ; « C'est juste » n'en est pas une, ni la date
   * corrigée (sa ligne dit elle-même « Corrigé »).
   */
  const aCorrigeLaLecture = dossier.data.corrections.some(
    (c) => !c.confirme && c.champ !== CHAMP_DE_LA_DATE,
  );
  const decimalesDeLaPiece = dossier.data.decimalesDeLaPiece;
  /** La remise globale lue au pied, lisible ; montrée sans crayon. */
  const remiseLisible = lisible(dossier.data.remiseLue?.valeur);
  /** La date LUE sur la pièce, avant toute précision ; `null` si la lecture n'en a pas trouvé. */
  const dateLueDeLaPiece = corrections.has(CHAMP_DE_LA_DATE)
    ? (corrections.get(CHAMP_DE_LA_DATE)?.lue ?? null)
    : datePrecisee === null
      ? (payload?.document_date ?? null)
      : null;
  /** La valeur lue d'origine sous un champ corrigé, lisible ; rien sinon. */
  const lueSous = (champ: string) => {
    const c = corrections.get(champ);
    return c ? lisible(c.lue) : null;
  };
  /** Ce que la lecture avait lu à ce champ : la valeur retenue si personne n'y a touché. */
  const valeurLueDe = (champ: string): string | null => {
    const c = corrections.get(champ);
    if (c) return c.lue;
    const ligne = ARTICLE.exec(champ);
    if (ligne) return articles[Number(ligne[1])]?.[ligne[2] as ChampDeLigne] ?? null;
    const droit = /^other_charges\[(\d+)\]\.amount$/.exec(champ);
    if (droit) return droits[Number(droit[1])]?.montant ?? null;
    if (champ === CHAMP_DE_LA_RETENUE) return payload?.totals?.withholding ?? null;
    return champ === "totals.base_ht"
      ? (totaux?.base_ht ?? null)
      : champ === "totals.vat"
        ? (totaux?.vat ?? null)
        : (totaux?.ttc ?? null);
  };
  /**
   * Le crayon : tant que la pièce n'est pas engagée (même garde que la date) ;
   * sans décimales au référentiel, la saisie n'a pas de borne : pas de crayon.
   */
  const ouvrirLeCrayon =
    STATUTS_PRECISABLES.has(piece.status) && decimalesDeLaPiece !== null
      ? (champ: string, libelle: string, retour: string = champ) => {
          corrigerUnChamp.reset();
          setCrayon({ champ, libelle, retour });
        }
      : undefined;
  /**
   * Le crayon de la date (10 décembre 2026) : une date lue, « À vérifier » ou non, se confirme ou
   * se corrige tant que la pièce n'est pas engagée, et la date dite l'emporte. Une écriture du
   * cabinet la fige (cadenas).
   */
  const ouvrirLeCrayonDeDate =
    STATUTS_PRECISABLES.has(piece.status) && duCabinet === null && dateLueDeLaPiece !== null
      ? (retour: string) => {
          dater.reset();
          setCrayon({ champ: CHAMP_DE_LA_DATE, libelle: t("pme.extract.date"), retour });
        }
      : undefined;
  /** Ce que la lecture avait lu à ce champ, tel qu'on l'affiche dans la feuille. */
  const luPourLaFeuille = (champ: string): string | null => {
    if (champ === CHAMP_DE_LA_DATE) return jourLisible(dateLueDeLaPiece) ?? null;
    const v = valeurLueDe(champ);
    if (v === null) return null;
    const genre = genreDeSaisie(champ);
    return genre === "quantite"
      ? quantite(v, locale)
      : genre === "montant" || genre === "retenue"
        ? lisible(retenueDeduite(v))
        : v;
  };
  /** Le nom d'un champ du pied, dans la langue de la personne. */
  const libelleDuChampDuPied = (champ: string): string => {
    const ligne = ARTICLE.exec(champ);
    if (ligne)
      return t("pme.crayon.ligne.de", {
        champ: t(`pme.crayon.ligne.${ligne[2] as ChampDeLigne}`),
        n: Number(ligne[1]) + 1,
      });
    const droit = /^other_charges\[(\d+)\]\.amount$/.exec(champ);
    if (droit) return droits[Number(droit[1])]?.libelle ?? champ;
    if (champ === CHAMP_DE_LA_RETENUE) return t("pme.extract.retenue");
    return champ === "totals.base_ht"
      ? t("pme.extract.base")
      : champ === "totals.vat"
        ? t("pme.extract.vat")
        : t("pme.verifie.total");
  };
  /** Les montants que le moteur retient après la correction, libellés. */
  const montantsRetenus = (j: JugementDUneCorrection | null, corrige: string | null) =>
    j?.montants
      ? [
          {
            champ: "totals.base_ht",
            libelle: t("pme.extract.base"),
            valeur: lisible(j.montants.baseHt),
          },
          { champ: "totals.vat", libelle: t("pme.extract.vat"), valeur: lisible(j.montants.tva) },
          ...j.montants.droits.map((v, i) => ({
            champ: `other_charges[${i}].amount`,
            libelle: droits[i]?.libelle ?? t("pme.extract.droitInconnu"),
            valeur: lisible(v),
          })),
          { champ: "totals.ttc", libelle: t("pme.verifie.total"), valeur: lisible(j.montants.ttc) },
        ].flatMap((m) =>
          m.valeur === null
            ? []
            : [{ libelle: m.libelle, valeur: m.valeur, corrige: m.champ === corrige }],
        )
      : [];
  // Le sens, la date et la devise aussi : ceux de l'écriture, quand elle fait foi.
  // Le côté dit (ou proposé au cabinet) l'emporte sur le côté lu (22 novembre 2026).
  const coteDit = dossier.data?.precisions["sens"] ?? null;
  const coteAConfirmer = coteDit ? null : (dossier.data?.precisions["sens_propose"] ?? null);
  const sensDeLaPiece =
    duCabinet?.documentKind ?? coteDit ?? coteAConfirmer ?? payload?.document_kind;
  const dateDeLaPiece = duCabinet?.dateEcriture ?? payload?.document_date;
  const deviseDeLaPiece = duCabinet?.devise ?? payload?.currency ?? pme.currency;

  /** Le numéro porté par le document, s'il en porte un. */
  const reference = payload?.references
    ? (Object.values(payload.references).find((v) => v && v.trim().length > 0) ?? null)
    : null;

  /*
   * ============================== ON BRANCHE SUR UN CODE, PAS SUR UNE PHRASE
   *
   * La conversion vit au Socle, en un seul endroit, avec son épreuve : un
   * verdict est un code, même quand il s'écrit en français, et le comparer
   * accent par accent depuis un autre paquet tombait en silence le jour d'une
   * reformulation.
   */
  const verdictBloquant =
    proposalAttempt && !proposalAttempt.ok
      ? (proposalAttempt.verdictCode ?? codeDuVerdict(proposalAttempt.verdict ?? null))
      : null;
  const raisonDuBlocage =
    verdictBloquant === "rejet"
      ? t("pme.bloque.rejet")
      : verdictBloquant === "anomalie"
        ? t("pme.bloque.anomalie")
        : verdictBloquant === "rapprocher"
          ? t("pme.bloque.rapprocher")
          : t("pme.confirm.review");

  /**
   * Trois lignes, chacune pointant sa source.
   *
   * L'émetteur, la date, et LA TVA — parce que c'est la seule des trois qui
   * soit de l'argent pour le dirigeant. Le total, lui, est déjà au chapeau.
   */
  const lignesCitees: Array<{
    cle: string;
    label: string;
    valeur: string | null;
    champ: string;
    /** Le montant vient de l'écriture du cabinet : il n'a pas de source sur la pièce. */
    parLeCabinet?: boolean;
    /**
     * Ce que la lecture portait, quand le cabinet a écrit AUTRE CHOSE (9 décembre 2026) : la ligne
     * dit « Corrigé par » le cabinet, la valeur lue dessous, et un cadenas — la personne ne la
     * change plus. `null` : le cabinet a gardé la lecture.
     */
    luSousLeCabinet?: string | null;
  }> = [
    {
      cle: "issuer",
      label: t("pme.extract.issuer"),
      valeur: payload?.issuer ?? null,
      champ: "issuer",
    },
    {
      cle: "date",
      label: t("pme.extract.date"),
      valeur: jourLisible(dateDeLaPiece),
      champ: "document_date",
      parLeCabinet: duCabinet !== null,
      luSousLeCabinet:
        duCabinet && payload?.document_date && payload.document_date !== duCabinet.dateEcriture
          ? jourLisible(payload.document_date)
          : null,
    },
    {
      cle: "tva",
      label:
        sensDeLaPiece === "facture_vente"
          ? t("pme.verifie.tvaCollectee")
          : t("pme.verifie.tvaRecuperee"),
      valeur: lisible(totaux?.vat),
      champ: "totals.vat",
      parLeCabinet: duCabinet !== null,
      luSousLeCabinet:
        duCabinet && payload?.totals?.vat && Number(payload.totals.vat) !== Number(duCabinet.tva)
          ? lisible(payload.totals.vat)
          : null,
    },
  ];

  const voirLaSource = (champ: string) => {
    const c = byField.get(champ);
    if (!c) return;
    setZoom(c);
    // Au bureau, la pièce est déjà à côté : la zone citée s'y éclaire.
    if (!bureau) setPiece(true);
  };

  /* ============================================================== JE LIS
   *
   * Plein écran, sans la barre basse : ce sont les deux seuls moments où le
   * produit demande qu'on ne fasse rien d'autre. Le dessin du dossier ne
   * décrit pas ces écrans ; ils gardent leur propre balisage.
   *
   * Une barre de progression mentirait — la lecture n'a pas d'étapes connues
   * d'avance. Un souffle dit la vérité : je travaille, et je ne sais pas
   * encore pour combien de temps.
   */
  if (read.isPending || attente || etat.data?.enCours) {
    return (
      <div className="pt-safe rg-rise fixed inset-0 z-40 flex w-full flex-col items-center justify-center bg-background px-11 text-center">
        <MalicaAvatar size={66} alt="Malica" rond />
        <p className="mt-[26px] text-[19px] leading-[1.5] tracking-[-0.01em]">
          {t("pme.lecture.titre")}
        </p>
        <p className="mt-2 text-[14px] leading-[1.6] text-text-2">{t("pme.lecture.sous")}</p>
        <div className="rg-breathe mt-[30px] h-0.5 w-[130px] bg-foreground" />
        {/*
         * La lecture continue sans l'écran : le serveur la mène à son terme et
         * le dossier le dira. Rester devant n'est pas une obligation.
         */}
        <Link
          to="/pme/list"
          className="mt-8 inline-flex min-h-[44px] items-center text-[11px] font-medium uppercase tracking-wider text-muted-foreground"
        >
          {t("pme.lecture.arrierePlan")}
        </Link>
        {dossier.data && dossier.data.tokens.length > 0 ? (
          <p className="mt-[26px] font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
            {t("pme.lecture.releve", { mots: dossier.data.tokens.length })}
          </p>
        ) : null}
      </div>
    );
  }

  /* ============================================================== ENVOYÉ
   *
   * La transmission vient d'aboutir : plein écran, dans le style de « C'est
   * réglé » (maquette « Écran Envoyé », validée le 27 octobre 2026). Qui l'a
   * reçue, depuis quand — l'heure de la base —, ce qui se passe ensuite, et
   * la trace que la pièce garde.
   */
  const envoi = renvoye ?? envoye;
  if (envoi && (envoi.chez === "proprietaire" || piece.vis === "partage")) {
    // Le même écran aux deux passages : chez le propriétaire, ou au cabinet,
    // nommés comme partout (`useDestinationDeLEnvoi`).
    const qui = envoiVers.quiPour(envoi.chez);
    // L'heure que la base a posée pour cet envoi.
    const parti = envoi.le;
    const depuis = momentDeLEnvoi(parti, locale);
    const suivanteADecider = pieceSuivanteATransmettre(
      luesDuDossier.data ?? [],
      pieceId,
      (p) => resteAEnvoyerDe(p) !== null,
    );
    const fermer = () => {
      setEnvoye(null);
      setRenvoye(null);
    };
    return (
      <EcranEnvoye
        titre={t("envoi.titre")}
        quoi={t("envoi.piece.chez", {
          piece: payload?.issuer ?? t("envoi.piece.sansNom"),
          qui,
          quand: depuis.quand,
        })}
        suite={envoiVers.suite(envoi.chez)}
        trace={envoiVers.trace(envoi.chez, jourEtMois(parti, locale))}
        principale={
          suivanteADecider
            ? {
                libelle: t("envoi.suivante"),
                action: () =>
                  void navigate({
                    to: "/pme/piece/$pieceId",
                    params: { pieceId: suivanteADecider.id },
                  }),
              }
            : { libelle: t("envoi.lot.revenir"), action: () => void navigateList() }
        }
        secondaire={{
          libelle: t("envoi.voir"),
          action: () => {
            fermer();
            setOnglet("suivi");
          },
        }}
        lien={
          rappeler
            ? {
                libelle: t("envoi.rappel"),
                action: () => {
                  fermer();
                  rappeler.mutate();
                },
              }
            : null
        }
      />
    );
  }

  /* ============================================================ LA PIÈCE
   *
   * La visionneuse s'ouvre par « Voir la facture », ou par une source citée —
   * et c'est alors la zone exacte qui s'affiche, ce qui est tout l'intérêt.
   */
  if (montrerPiece) {
    return (
      <div className="pt-safe fixed inset-0 z-40 flex w-full flex-col bg-background">
        {/*
         * Le retour est le bouton rond du produit, comme partout ailleurs
         * (7 novembre 2026, demande du dirigeant) : plus de « ‹ Vos documents »
         * en texte.
         */}
        <div className="top border-b border-border">
          <button
            type="button"
            className="bk"
            aria-label={t("pme.piece.retour")}
            onClick={() => setPiece(false)}
          >
            <svg viewBox="0 0 24 24" className="g" aria-hidden>
              <path d="M14.5 5.5L8 12l6.5 6.5" />
            </svg>
          </button>
          {/*
           * Le NOM du champ, pas son chemin. Cette ligne rendait `zoom.field`
           * — le chemin machine — en capitales anglaises : la personne lisait
           * « ISSUER » sous la photo de sa facture. C'est la dette D42.
           */}
          {zoom ? (
            <span className="ms-auto text-[11px] uppercase tracking-wide text-muted-foreground">
              {libelleDuChamp(zoom.field, t)}
            </span>
          ) : null}
        </div>
        <div className="flex-1 overflow-y-auto p-[22px]">
          {contenu ? (
            <DocumentView contenu={contenu} highlight={zoom} label={t("pme.piece.title")} />
          ) : (
            <p className="border border-border bg-card p-4 text-xs text-muted-foreground">
              {t("pme.doc.error")}
            </p>
          )}
        </div>
      </div>
    );
  }

  /*
   * ============================================== UNE VERSION PRÉCÉDENTE
   *
   * Une nouvelle photo a remplacé celle-ci (« Reprendre la photo ») : elle
   * n'est plus dans les listes, jamais effacée, et ne se traite plus — c'est
   * la nouvelle qui porte le retour, les rattachements et la file. On la
   * montre, et le chemin vers la version courante — la dernière de la chaîne.
   */
  if (piece.remplaceePar) {
    const courante = piece.versionCourante;
    return (
      <div data-ecran="dossier">
        <div className="top">
          <button
            type="button"
            className="bk"
            aria-label={t("pme.regler.retour")}
            onClick={() => revenir("/pme/list")}
          >
            <svg viewBox="0 0 24 24" className="g" aria-hidden>
              <path d="M14.5 5.5L8 12l6.5 6.5" />
            </svg>
          </button>
          <span className="ttl">{t("piece.versionPrecedente.titre")}</span>
        </div>
        <div className="f-id">
          <button
            type="button"
            className="f-vign"
            aria-label={t("pme.piece.voir")}
            onClick={() => setPiece(true)}
          >
            <ApercuDePiece pieceId={pieceId} />
          </button>
        </div>
        <VersionPrecedente
          className="centr calme"
          onVoir={() => void navigate({ to: "/pme/piece/$pieceId", params: { pieceId: courante } })}
        />
      </div>
    );
  }

  /*
   * LA FEUILLE DU CRAYON — une seule, ouverte depuis le détail ou depuis une ligne de Lecture
   * (8 décembre 2026 : le crayon est sur la ligne). Elle se ferme seule quand la coche du bouton a
   * fini, et la fiche ramène la ligne touchée avec son halo.
   */
  /*
   * La date passe par la même feuille (10 décembre 2026, « un geste ») ; elle s'enregistre par
   * `dater`, qui reprojette les articles au mois de la date retenue puis rejuge la pièce.
   */
  const crayonDeDate = crayon?.champ === CHAMP_DE_LA_DATE;
  const feuilleDuCrayon =
    crayon && (decimalesDeLaPiece !== null || crayonDeDate) ? (
      <FeuilleDeCorrection
        key={crayon.champ}
        champ={crayon.libelle}
        genre={genreDeSaisie(crayon.champ)}
        choix={codesDeTva.data ?? []}
        retenues={retenuesAChoisir.data}
        lu={luPourLaFeuille(crayon.champ)}
        /*
         * « C'est juste » (9 décembre 2026) : la valeur lue, redite telle quelle. Pas sur un champ
         * déjà corrigé (ce serait défaire la correction), ni sur la retenue, qui se choisit dans
         * le référentiel et ne se lit pas comme un code.
         */
        luCanonique={
          crayonDeDate
            ? dateLueDeLaPiece
            : corrections.has(crayon.champ) || genreDeSaisie(crayon.champ) === "retenue"
              ? null
              : valeurLueDe(crayon.champ)
        }
        retenue={crayonDeDate ? (dateDeLaPiece ?? null) : null}
        devise={deviseDeLaPiece}
        decimales={decimalesDeLaPiece ?? 0}
        zone={
          <ZoneDeLaPhoto
            contenu={contenu}
            citation={byField.get(crayon.champ)}
            onVoirLaPhoto={() => {
              setCrayon(null);
              voirLaSource(crayon.champ);
              setPiece(true);
            }}
          />
        }
        enCours={crayonDeDate ? dater.isPending : corrigerUnChamp.isPending}
        faitLe={
          crayonDeDate
            ? dater.isSuccess
              ? dater.submittedAt
              : 0
            : corrigerUnChamp.isSuccess
              ? corrigerUnChamp.submittedAt
              : 0
        }
        erreur={
          (crayonDeDate ? dater.isError : corrigerUnChamp.isError)
            ? texteDeLErreur(
                crayonDeDate ? dater.error : corrigerUnChamp.error,
                "routes/_authenticated/pme.piece.$pieceId",
                t("common.error"),
              )
            : null
        }
        jugement={crayonDeDate ? null : (corrigerUnChamp.data?.jugement ?? null)}
        montantsRetenus={montantsRetenus(corrigerUnChamp.data?.jugement ?? null, crayon.champ)}
        champsAVerifier={(corrigerUnChamp.data?.jugement.aVerifier ?? []).map(libelleDuChampDuPied)}
        onEnregistrer={(valeur) =>
          crayonDeDate
            ? dater.mutate(valeur)
            : corrigerUnChamp.mutate({ champ: crayon.champ, valeur })
        }
        onFermer={() => {
          corrigerUnChamp.reset();
          dater.reset();
          setCrayon(null);
        }}
        onTermine={() => {
          const retour = crayon.retour;
          corrigerUnChamp.reset();
          dater.reset();
          setCrayon(null);
          // Une ligne de Lecture : la fiche revient dessus ; sinon, le détail reste ouvert.
          if (retour.startsWith("lecture:")) {
            setDetail(false);
            setOnglet("lecture");
          }
          signaler(retour, t("pme.retour.corrige", { champ: crayon.libelle }));
        }}
      />
    ) : null;

  /** La feuille du nom de l'émetteur : la même mécanique que le crayon (8 décembre 2026). */
  const feuilleDuNom = corrigerNom ? (
    <NomDeLEmetteur
      actuel={payload?.issuer ?? ""}
      aConfirmer={etatDe("issuer").genre !== "corrige"}
      zone={
        <ZoneDeLaPhoto
          contenu={contenu}
          citation={byField.get("issuer")}
          onVoirLaPhoto={() => {
            setCorrigerNom(null);
            voirLaSource("issuer");
            setPiece(true);
          }}
        />
      }
      enCours={corrigerLeNom.isPending}
      faitLe={corrigerLeNom.isSuccess ? corrigerLeNom.submittedAt : 0}
      erreur={
        corrigerLeNom.isError
          ? texteDeLErreur(
              corrigerLeNom.error,
              "routes/_authenticated/pme.piece.$pieceId",
              t("common.error"),
            )
          : null
      }
      onEnregistrer={(nom) => corrigerLeNom.mutate(nom)}
      onFermer={() => {
        corrigerLeNom.reset();
        setCorrigerNom(null);
      }}
      onTermine={() => {
        const retour = corrigerNom.retour;
        corrigerLeNom.reset();
        setCorrigerNom(null);
        signaler(retour, t("pme.retour.nom"));
      }}
    />
  ) : null;

  /* ====================================================== LE DÉTAIL DES LIGNES
   *
   * Ce que le dirigeant reconnaît. Il se souvient d'avoir acheté trois cents
   * ramettes, pas d'un total hors taxe — et c'est en relisant les
   * désignations et les prix unitaires qu'il repère une erreur de lecture que
   * les totaux, eux, ne trahissent pas.
   */
  if (montrerDetail) {
    return (
      <div className="pt-safe fixed inset-0 z-40 flex w-full flex-col bg-background">
        {/*
         * Le retour est le bouton rond du produit, comme partout ailleurs
         * (7 novembre 2026, demande du dirigeant) : plus de « ‹ Vos documents »
         * en texte.
         */}
        <div className="top border-b border-border">
          <button
            type="button"
            className="bk"
            aria-label={t("pme.piece.retour")}
            onClick={() => setDetail(false)}
          >
            <svg viewBox="0 0 24 24" className="g" aria-hidden>
              <path d="M14.5 5.5L8 12l6.5 6.5" />
            </svg>
          </button>
          <span className="num ms-auto text-[11px] uppercase tracking-wide text-muted-foreground">
            {t("pme.detail.compte", { count: articles.length })}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto px-[22px] py-4">
          <p className="text-[24px] font-semibold leading-[1.15] tracking-[-0.025em]">
            {t("pme.detail.titre")}
          </p>
          <LignesAVerifier pieceId={pieceId} />
          {articles.length === 0 ? (
            <p className="mt-4 border border-border bg-card p-4 text-[13.5px] leading-[1.55] text-text-2">
              {t("pme.detail.aucun")}
            </p>
          ) : (
            <div className="mt-4">
              {articles.map((a, i) => (
                <LigneDeLecture
                  key={i}
                  index={i}
                  article={a}
                  lisible={lisible}
                  quantite={(q) => quantite(q, locale)}
                  corrections={corrections}
                  etatDe={etatDe}
                  devise={deviseDeLaPiece}
                  onCorriger={ouvrirLeCrayon}
                />
              ))}
              {/*
               * LE PIED DE FACTURE EN ENTIER, et pas seulement la base. Montrer
               * une base sans sa TVA et sans son total laisse la personne
               * incapable de vérifier que le produit a bien lu — ce qui est la
               * seule chose qu'on lui demande. Un montant non lu s'y dit « non
               * lu », et mène à sa source quand il en a une.
               */}
              <PiedDeLecture
                base={{
                  champ: "totals.base_ht",
                  libelle: t("pme.extract.base"),
                  valeur: lisible(totaux?.base_ht),
                  aUneSource: byField.has("totals.base_ht"),
                  etat: etatDe("totals.base_ht", "lines[0].base_ht"),
                  lue: lueSous("totals.base_ht"),
                }}
                tva={{
                  champ: "totals.vat",
                  libelle: t("pme.extract.vat"),
                  valeur: lisible(totaux?.vat),
                  aUneSource: byField.has("totals.vat"),
                  etat: etatDe("totals.vat"),
                  lue: lueSous("totals.vat"),
                }}
                droits={droits.map((d, i) => ({
                  cle: `${d.code}-${i}`,
                  champ: `other_charges[${i}].amount`,
                  libelle: d.connu ? d.libelle : `${d.libelle} · ${t("pme.extract.droitInconnu")}`,
                  valeur: lisible(d.montant),
                  etat: etatDe(`other_charges[${i}].amount`),
                  lue: lueSous(`other_charges[${i}].amount`),
                }))}
                total={{
                  champ: "totals.ttc",
                  // Avec une retenue, le total imprimé est le net à payer (22 novembre 2026).
                  libelle: dossier.data.retenue
                    ? t("pme.extract.netAPayer")
                    : duCabinet
                      ? t("pme.verifie.totalTtc")
                      : t("pme.verifie.total"),
                  valeur: lisible(totaux?.ttc),
                  aUneSource: byField.has("totals.ttc"),
                  etat: etatDe("totals.ttc"),
                  lue: lueSous("totals.ttc"),
                }}
                retenue={{
                  champ: CHAMP_DE_LA_RETENUE,
                  libelle: t("pme.extract.retenue"),
                  valeur: lisible(
                    retenueDeduite(
                      dossier.data.retenue?.montant ??
                        corrections.get(CHAMP_DE_LA_RETENUE)?.valeur ??
                        payload?.totals?.withholding ??
                        null,
                    ),
                  ),
                  aUneSource: byField.has(CHAMP_DE_LA_RETENUE),
                  etat: etatDe(CHAMP_DE_LA_RETENUE),
                }}
                remise={
                  remiseLisible && dossier.data.remiseLue
                    ? {
                        libelle: t("pme.extract.remise"),
                        valeur: remiseLisible,
                        prouvee: dossier.data.remiseLue.prouvee,
                      }
                    : null
                }
                totalAvantRetenue={lisible(dossier.data.retenue?.totalTtc ?? null)}
                devise={deviseDeLaPiece}
                parLeCabinet={duCabinet !== null}
                totalNeFermePas={totalNeFermePas}
                onVoirLaSource={voirLaSource}
                onCorriger={ouvrirLeCrayon}
              />
              {/*
               * Code de TVA à taux nul, base saisie qui ne tient pas : le moteur
               * propose la base que le total prouve (TTC − droits). Un geste la
               * prend ; la saisie n'est jamais remplacée sans lui.
               */}
              {dossier.data.baseProposee && ouvrirLeCrayon ? (
                <button
                  type="button"
                  disabled={corrigerUnChamp.isPending}
                  onClick={() =>
                    corrigerUnChamp.mutate({
                      champ: "totals.base_ht",
                      valeur: dossier.data.baseProposee!,
                    })
                  }
                  className="mt-3 h-10 w-full rounded-full border border-border text-[13px] font-medium disabled:opacity-40"
                >
                  {t("pme.crayon.baseProposee", {
                    montant: montantEtDevise(
                      lisible(dossier.data.baseProposee) ?? "",
                      deviseDeLaPiece,
                    ),
                  })}
                </button>
              ) : null}
            </div>
          )}
          <p className="mt-4 text-[11.5px] leading-[1.5] text-muted-foreground">
            {aCorrigeLaLecture ? t("pme.crayon.provenance") : t("pme.detail.provenance")}
          </p>
        </div>
        {feuilleDuCrayon}
        {regionDuRetour}
      </div>
    );
  }

  // Une demande ne se suit qu'où elle se fait : au propriétaire, ou au cabinet.
  const noteSuppression = demanderSuppression
    ? demandeDeSuppression === "demandee" || demandeDeSuppression === "refusee"
      ? demandeDeSuppression
      : null
    : noteDeSuppression(demandeDeSuppression, vis);
  /** À qui je demande : mon propriétaire (le siège), ou le cabinet. */
  const aQuiJeDemande = envoiVers.quiPour(demanderSuppression?.a ?? "cabinet");
  /**
   * « Demander la suppression », quand elle peut l'être : une demande déjà
   * inscrite ne se redemande pas ; une demande retirée (la pièce était revenue
   * au privé) ou accordée peut l'être. La fiche lue et la pièce partie sans
   * avoir été lue l'offrent toutes deux, par ce seul calcul.
   */
  const demanderLaSuppression =
    demanderSuppression &&
    (!demandeDeSuppression ||
      demandeDeSuppression === "retiree" ||
      demandeDeSuppression === "accordee")
      ? demanderSuppression
      : null;
  /** Où en est ma demande de suppression : dite une fois, lue aux deux endroits. */
  const suiviDeLaSuppression =
    noteSuppression === "demandee" && dernierFaitDeSuppression ? (
      <ConfirmationSurPlace
        titre={
          dernierFaitDeSuppression.transmise
            ? t("circuit.demande.transmise", { cabinet: aQuiJeDemande })
            : t("envoi.suppression.fait", { qui: aQuiJeDemande })
        }
        detail={t("envoi.demande.detail", {
          qui: dernierFaitDeSuppression.transmise ? envoiVers.quiPour("cabinet") : aQuiJeDemande,
          quand: momentDeLEnvoi(dernierFaitDeSuppression.createdAt, locale).quand,
        })}
      />
    ) : demanderSuppression?.isError ? (
      <PasEncoreParti
        qui={aQuiJeDemande}
        reessayer={() => demanderSuppression.mutate(demanderSuppression.variables)}
        enCours={demanderSuppression.isPending}
      />
    ) : noteSuppression === "refusee" ? (
      <p className="f-note">{t("pme.piece.suppressionRefusee")}</p>
    ) : null;

  /**
   * Chez le cabinet, pas encore lue, et plus supprimable d'ici : la seule
   * sortie est de le demander. Une pièce RENDUE par le cabinet (retournée,
   * sa photo reprise) se supprime encore sans rien demander (`gestesDuCircuit`) :
   * elle n'est pas dans ce cas.
   */
  const chezLeCabinetNonLue = vis === "partage" && piece.status === "capturee" && !supprimer;

  /* ========================================================= PAS ENCORE LUE
   *
   * Le scan final, en grand, AVANT le geste : c'est lui qui sera lu, pas
   * l'aperçu de l'appareil photo. Deux gestes seulement — lire, ou reprendre
   * la photo (elle remplace celle-ci). Rien ne part tant que la personne n'a pas vu.
   */
  if (!extraction && accompagne.isPending) {
    return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (!extraction && accompagne.data) {
    return (
      <PieceQuiAccompagneFiche
        pieceId={pieceId}
        typeDeDocument={piece.documentKind}
        donnees={accompagne.data}
        onAgrandir={() => setPiece(true)}
      />
    );
  }

  /** Les deux gestes de la carte d'échec, dans l'ordre que la cause décide. */
  const reprendreEnEchec = (classe: "pr" | "sc") => (
    <button type="button" className={classe} onClick={reprendreLaPhoto}>
      {t("pme.verifie.corriger")}
    </button>
  );
  const relireEnEchec = (classe: "pr" | "sc", libelle: MessageKey) => (
    <button
      type="button"
      className={classe}
      onClick={() => read.mutate()}
      disabled={read.isPending}
    >
      {t(libelle)}
    </button>
  );

  if (!extraction) {
    return (
      <div className="rg-rise flex flex-col gap-4 px-1 pt-2">
        <p className="text-[24px] font-semibold leading-[1.15] tracking-[-0.025em]">
          {t("pme.piece.title")}
        </p>
        <p className="text-[13.5px] leading-[1.55] text-text-2">{t("pme.scan.final")}</p>
        {/*
         * ============================ POURQUOI ELLE N'A PAS ÉTÉ LUE, ÉCRIT ICI
         *
         * La base inscrit le motif depuis le 19 octobre, et aucun écran ne le
         * lisait : le dirigeant au plafond de son forfait voyait cet écran
         * exactement comme celui d'une pièce qui attend son tour. Il tapait
         * « Lire », et rien ne se passait.
         *
         * Le bouton reste : c'est la base qui tranche, et un plafond relevé la
         * minute d'après doit pouvoir être essayé sans quitter l'écran.
         */}
        {refusDuRappel}
        {motifNonLue === null ? null : (
          <RefusDeLecture
            motif={motifNonLue}
            dateLisible={
              lectureRefusee
                ? new Intl.DateTimeFormat(locale, { dateStyle: "short" }).format(
                    new Date(lectureRefusee.le),
                  )
                : null
            }
          />
        )}
        {echecDeLecture ? (
          <div className="echec-lecture" role="alert">
            <p className="tt">{t("pme.lecture.echec.titre")}</p>
            <p>
              {t(
                echecDeLecture.code
                  ? RAISON_LONGUE[echecDeLecture.code]
                  : "pme.lecture.court.echec",
              )}
            </p>
            <p className="nd">{t("pme.lecture.echec.nonDecomptee")}</p>
            {/*
             * Le geste principal suit la cause, comme à la capture : la photo en cause, la
             * reprendre ; sinon (un lecteur absent, une erreur de notre côté, une cause
             * inconnue) relire d'abord, et reprendre la photo reste offert en second.
             */}
            {echecDeLecture.kind === "a_reprendre" ? (
              <>
                {reprendreEnEchec("pr")}
                {relireEnEchec("sc", "pme.lecture.relireMeme")}
              </>
            ) : (
              <>
                {relireEnEchec("pr", "pme.lecture.relire")}
                {reprendreEnEchec("sc")}
              </>
            )}
          </div>
        ) : null}
        {pagesScan.length > 0 ? (
          <div className="flex flex-col gap-3">
            {pagesScan.map((url, i) => (
              <figure key={url} className="border border-border bg-card">
                <img src={url} alt={t("pme.scan.page", { n: i + 1 })} className="block w-full" />
                {pagesScan.length > 1 ? (
                  <figcaption className="num px-3 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                    {t("pme.scan.page", { n: i + 1 })}
                  </figcaption>
                ) : null}
              </figure>
            ))}
          </div>
        ) : contenu ? (
          <DocumentView contenu={contenu} highlight={null} label={t("pme.piece.title")} />
        ) : (
          <p className="border border-border bg-card p-4 text-xs text-muted-foreground">
            {t("pme.doc.error")}
          </p>
        )}
        {/*
         * ================================== LA SORTIE DE L'ESPACE PRIVÉ, SANS CABINET
         *
         * Une pièce `personnel` n'est jamais lue (B6), et « Lire la pièce »
         * sur une pièce privée ne pouvait donc QUE échouer. Le message disait
         * la sortie — « tant que vous ne la transmettez pas » — mais le seul
         * bouton qui l'offrait était gardé par `cabinet.data` : sans mandat de
         * cabinet, il n'y avait aucun bouton, donc aucune sortie. Le dirigeant
         * qui essaie seul était dans une impasse fermée.
         *
         * « La dire à la société » n'est pas une transmission : `entite` est
         * la bibliothèque de la société — lue, rangée, et elle ne part chez
         * personne. Elle n'a besoin d'aucun mandat, et la transmission reste
         * la décision séparée qu'elle doit être.
         *
         * Le bouton de lecture ne disparaît pas pour autant : c'est la base
         * qui tranche, et un plafond relevé la minute d'après doit pouvoir
         * être essayé sans quitter l'écran. Il passe seulement SECOND quand
         * on sait qu'il ne peut pas aboutir.
         */}
        {vis === "personnel" ? (
          <div className="manque" data-k="attente">
            <p className="t-body">{t("pme.piece.versLaSociete.sous")}</p>
            <button
              type="button"
              disabled={versLaSociete.isPending}
              onClick={() => versLaSociete.mutate()}
              className="mt-3 h-[54px] w-full bg-foreground text-[16px] font-semibold text-background disabled:opacity-50"
            >
              {t("pme.piece.versLaSociete")}
            </button>
          </div>
        ) : null}
        {/*
         * ============================ CHEZ LE CABINET, PAS ENCORE LUE
         *
         * Plus aucune pièce ne part sans être lue (`une_piece_non_lue_ne_part_pas`).
         * Deux cas restent : celles parties avant le 3 novembre, et la nouvelle
         * photo d'une pièce déjà partie, qui hérite de son partage. L'écran les
         * montrait comme une pièce qui attend chez soi, sans « Supprimer » ni
         * raison : la personne restait devant deux boutons sans comprendre. Il
         * dit maintenant où elle est, garde la lecture, et offre la seule
         * sortie qui existe : la demander au cabinet.
         */}
        {chezLeCabinetNonLue ? (
          <div className="manque" data-k="attente">
            <p className="t-body font-semibold">
              {t("pme.piece.partieNonLue", { cabinet: envoiVers.quiPour("cabinet") })}
            </p>
            <p className="t-body mt-1">
              {t("pme.piece.partieNonLue.sous", { qui: aQuiJeDemande })}
            </p>
          </div>
        ) : null}
        {/* Après un échec, ses deux gestes sont dans la carte d'échec, au-dessus. */}
        {echecDeLecture ? null : (
          <>
            <button
              type="button"
              onClick={() => read.mutate()}
              className={
                vis === "personnel"
                  ? "h-[48px] w-full border border-border text-[14px] font-medium"
                  : "h-[54px] w-full bg-foreground text-[16px] font-semibold text-background"
              }
            >
              {t("pme.read.run")}
            </button>
            <button
              type="button"
              onClick={reprendreLaPhoto}
              className="h-[48px] w-full border border-border text-[14px] font-medium"
            >
              {t("pme.verifie.corriger")}
            </button>
          </>
        )}
        {chezLeCabinetNonLue && demanderLaSuppression ? (
          <DemandeDeSuppression
            variante="mobile"
            qui={aQuiJeDemande}
            enCours={demanderLaSuppression.isPending}
            onConfirmer={(motif) => demanderLaSuppression.mutate(motif)}
          />
        ) : null}
        {chezLeCabinetNonLue ? suiviDeLaSuppression : null}
        {/*
         * Supprimer, tout court (26 octobre 2026) : « Reprendre » efface ET
         * rouvre l'appareil photo ; une photo prise par erreur n'avait aucune
         * sortie sans en reprendre une autre. Offert quand le circuit le
         * permet (`gestesDuCircuit`) : la sienne, ou toutes pour qui en a le
         * droit — pas la pièce que le siège a déjà envoyée au propriétaire.
         */}
        {supprimer ? (
          confirmerSuppression ? (
            <ConfirmerLaSuppression
              enCours={supprimer.isPending}
              onConfirmer={() => supprimer.mutate()}
              onAnnuler={() => setConfirmerSuppression(false)}
            />
          ) : (
            <button
              type="button"
              onClick={() => setConfirmerSuppression(true)}
              className="h-[48px] w-full text-[14px] font-medium text-signal-stop"
            >
              {t("pme.supprimer.action")}
            </button>
          )
        ) : null}
        {error ? <p className="text-xs text-signal-warn">{error}</p> : null}
      </div>
    );
  }

  /* ══════════════════════════════════════════════════════════════════════════
   * LE DOSSIER
   *
   * À partir d'ici, c'est le dessin. Tout ce qui s'affiche vient d'un appel ;
   * rien n'est fabriqué. Trois états par champ, jamais deux : la valeur, le
   * vide, et l'absence — « — » quand on ne sait pas, jamais « 0 ».
   * ══════════════════════════════════════════════════════════════════════════ */

  const vente = sensDeLaPiece === "facture_vente";
  const achat = sensDeLaPiece === "facture_achat";
  const devise = deviseDeLaPiece;

  /*
   * `vis` est lue plus haut, avant la branche « pas encore lue » : c'est elle
   * qui décide si la pièce peut être lue, et donc ce que cet écran propose.
   *
   * La branche `entite` n'est plus inerte : `Visibility` porte les trois
   * valeurs depuis le 19 octobre, et l'écran de capture y met les pièces
   * destinées à la société avant de les faire lire.
   */
  // Le siège envoie au propriétaire : le référentiel le dit, pas un nom de rôle.
  const siege = aLeDroit(acces.data, "envoi.proprietaire");

  /**
   * Le mois de la pièce, pour la pastille du haut. Rien si la date manque.
   *
   * On ne construit la date que sur une forme VÉRIFIÉE : `new Date("")` puis
   * `Intl.DateTimeFormat` lève, et l'écran entier tomberait pour une pastille.
   */
  const dateDuDoc = /^\d{4}-\d{2}-\d{2}/.test(payload?.document_date ?? "")
    ? payload!.document_date!
    : null;
  const periode = dateDuDoc
    ? new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit" }).format(
        new Date(dateDuDoc),
      )
    : null;

  const titreDeLaPiece =
    [nomDuType(piece.documentKind), reference].filter(Boolean).join(" ") || t("pme.piece.title");

  /*
   * ---------------------------------------------- L'ÉTAT DE RÈGLEMENT
   *
   * Somme des lignes NON ÉTEINTES : la base répond les deux faces d'un
   * paiement annulé (`eteint`), et « ce qui est payé aujourd'hui » a donc une
   * seule définition, au Socle. L'écran ne choisit rien.
   *
   * Sans les décimales du pack, on ne convertit pas : trois décimales sont
   * tunisiennes, et la première juridiction à deux aurait affiché mille fois
   * le montant payé (R4).
   */
  const payeMineur = paiements.isSuccess ? totalDesPaiements(paiements.data) : null;
  // En unités exactes de la devise, jamais par un flottant.
  const ttcMineur = (() => {
    if (!totaux?.ttc || decimales === null) return null;
    try {
      return Number(enUnitesExactes(totaux.ttc, decimales));
    } catch {
      return null;
    }
  })();
  const resteMineur = ttcMineur !== null && payeMineur !== null ? ttcMineur - payeMineur : null;
  const resteLisible =
    resteMineur !== null && decimales !== null
      ? lisible(depuisUniteMineure(Math.max(resteMineur, 0), decimales))
      : null;

  /*
   * ---------------------------------------------- CE QUE J'AI VÉRIFIÉ
   *
   * Uniquement des faits que le produit connaît : un refus de lecture, une
   * date absente, un verdict qui bloque, un classement
   * retenu. Aucun contrôle inventé — une liste de coches qui ne vient d'aucun
   * appel apprend à ne plus lire la liste.
   *
   * Les signalements de lecture (`extraction.flags`) n'y sont PAS : ils
   * appartiennent à la supervision du cabinet, qui en parle la langue.
   */
  const dateAbsente = !payload?.document_date;
  const controles: Array<{
    cle: string;
    k: "ok" | "q" | "no" | "az";
    p: string;
    sous?: string | null;
  }> = [];
  if (dossier.data.lectureRefusee) {
    controles.push({ cle: "refus", k: "no", p: t("pme.piece.lectureRefusee") });
  }
  if (dateAbsente) {
    // La question est posée ici ; le champ qui y répond est dans le bloc de
    // lecture, à la ligne « Date », là où la personne la cherche.
    controles.push({ cle: "date", k: "q", p: t("pme.date.manque.lede") });
  }
  /*
   * LE SENS N'EST PAS UNE QUESTION POUR LA PME (décision du dirigeant, 29
   * octobre 2026). Un achat ou une vente que la lecture ne tranche pas, ou
   * qu'elle contredit, se tranche au cabinet ; l'écran ne demandait « Oui,
   * c'est bien une vente de ma société » qu'à quelqu'un qui ne confirme rien.
   * Une pièce qui n'attend que cela n'est pas bloquée pour la PME : elle
   * l'envoie, c'est tout.
   */
  const sensAuCabinet =
    proposalAttempt != null &&
    !proposalAttempt.ok &&
    proposalAttempt.controlesEnDefaut.length > 0 &&
    proposalAttempt.controlesEnDefaut.every((c) => c === "sens_de_la_piece");
  if (!proposable && !sensAuCabinet && proposalAttempt && !proposalAttempt.ok) {
    /*
     * LA RAISON PASSE DEVANT LE BOUTON MORT.
     *
     * 10 octobre 2026 : la phrase du serveur — un verdict collé à des motifs
     * techniques — s'affichait en 12,5 px SOUS le bouton, donc hors de
     * l'écran. Quand une action est impossible, la raison est l'information
     * principale ; le bouton n'est qu'un rappel de ce qui viendra après.
     */
    controles.push({
      cle: "bloque",
      k: "no",
      p: raisonDuBlocage,
      sous: t("pme.bloque.geste"),
    });
  }

  /** La chaîne : la pièce elle-même, puis ce qui en est né. */
  const nes = joints.data ?? [];
  const lesRattachees = rattachees.data ?? [];

  /*
   * ══════════════════════════════════════════ UNE DÉCISION, TROIS ONGLETS
   *
   * 24 octobre 2026, Wissem, sur les captures de la fiche : « encore trop
   * d'écriture, il faut une séparation de section, ultra intuitif, avec des
   * boutons et des actions ». Maquette validée (« C bon ») : la pièce en tête,
   * UNE carte de décision, l'avancement, puis Lecture · Règlement · Suivi.
   *
   * La carte pose une seule question à la fois, dans cet ordre : la date si
   * elle manque, l'envoi au cabinet, le reste à payer — puis elle devient une ligne calme, le statut
   * de la pièce. Elle ne demande jamais de confirmer une écriture : la PME
   * n'en voit aucune (« Malica sans blocage », 28 octobre 2026). Aucun geste
   * n'est perdu : chacun a aussi sa place dans un onglet.
   */
  /*
   * Retournée par la comptabilité : la carte du retour remplace la décision.
   * Une pièce retournée n'est jamais prise en charge (son écriture est
   * contre-passée), et rien ne s'y confirme.
   */
  const retourEnCours = statut === "retour" ? (retour.data ?? null) : null;
  /** Le prénom du siège, pour « Retourner à Sami ». */
  const leSiege = dossier.data.circuit?.auteur ?? t("circuit.siege");
  /*
   * Retournée, la pièce est RENDUE au client : il la supprime ou la garde sans
   * rien demander, et les demandes au cabinet ne se proposent plus
   * (« Malica sans blocage ») — c'est `gestesDuCircuit` qui le dit.
   */
  // Tant que le retour se lit, aucune carte (relecture de #114).
  const retourSeLit = statut === "retour" && retour.isPending;
  // Où elle en est chez le cabinet : envoyée, vue, prise en charge.
  const ouEnEst = ouEnEstLaPiece(dossier.data.suivi);
  const derniereFaite = ouEnEst.map((e) => e.le !== null).lastIndexOf(true);
  /*
   * La décision d'envoyer : le geste de la fiche (`useEnvoyer`), quand la pièce
   * reste à envoyer — une pièce gardée ne se propose plus ici ; elle garde
   * « Transmettre quand même » dans le Suivi.
   */
  const envoyerIci = transmettre && resteIci === transmettre.vers ? transmettre : null;
  const aTransmettre = envoyerIci?.vers === "cabinet" ? envoyerIci : null;
  const auProprietaire = envoyerIci?.vers === "proprietaire" ? envoyerIci : null;
  const recu = carteDuRecu(gestes, resteIci);
  /** La carte d'une pièce reçue porte l'envoi au comptable : avec un cabinet. */
  const recuAuComptable = recu?.envoyerAuComptable && cabinet.data ? aTransmettre : null;
  /** L'envoi au comptable, gardée ou non : le Suivi y porte « Transmettre quand même ». */
  const versLeComptable = transmettre?.vers === "cabinet" ? transmettre : null;
  /** « Garder » sur la décision d'envoyer — pas la sortie d'une carte de retour. */
  const garderIci = gestes?.garder ? garder : null;
  /** « Garder » sur la carte d'un retour du comptable. */
  const garderLeRetour = gestes?.garderLeRetour ? garder : null;
  const resteAPayer = resteMineur !== null && resteMineur > 0;
  const bloquee = !proposable && !sensAuCabinet && proposalAttempt != null && !proposalAttempt.ok;

  const constats = controles.filter((c) => c.k === "ok" || c.cle === "refus");
  /** La lecture a été corrigée à la main (une précision, R7) : la carte dit ce que le moteur en pense. */
  const montantsCorriges = aCorrigeLaLecture;
  /**
   * « À envoyer », et le jugement n'a rien à redire : la fiche dit « Prête à envoyer », en vert —
   * le mot vient du moteur (la proposition passe), jamais d'un calcul d'écran.
   */
  const pretAEnvoyer = statut === "a_envoyer" && proposal !== null && aVerifier.size === 0;

  const ouvrirLeReglement = () => {
    setOnglet("reglement");
    setAjoutOuvert(true);
  };
  const allerA = (o: "lecture" | "reglement" | "suivi") => {
    setOnglet(o);
    document.getElementById("onglets-de-la-piece")?.scrollIntoView({ behavior: "smooth" });
  };

  /*
   * Le geste propre au motif, branché sur ce qui existe déjà sur la fiche : la
   * feuille « Rattacher un document », l'onglet Lecture pour la date, le
   * Règlement. Reprendre la photo, répondre et supprimer sont des sorties de
   * la carte elle-même (`sortiesDuRetour`).
   */
  const faireLeGesteDuRetour = (geste: GesteDeRetour) => {
    if (geste === "joindre_document" || geste === "joindre_facture_conforme") {
      allerA("suivi");
      setRattacherOuvert(true);
    } else if (geste === "corriger_date") allerA("lecture");
    else if (geste === "voir_reglement") allerA("reglement");
  };

  /*
   * Les cases que le jugement dit « à vérifier » et que personne n'a encore réglées (9 décembre
   * 2026, « un geste ») : la carte les compte, et « Vérifier » ouvre la feuille de la première —
   * le nom, ou le crayon d'un montant. Une case corrigée ou confirmée sort du compte.
   */
  const casesAVerifier = STATUTS_PRECISABLES.has(piece.status)
    ? [...aVerifier].filter((c) => etatDe(c).genre === "aVerifier")
    : [];
  const ouvrirLaCaseAVerifier = (champ: string) => {
    if (champ === "issuer") setCorrigerNom({ retour: "lecture:issuer" });
    else if (champ === CHAMP_DE_LA_DATE && ouvrirLeCrayonDeDate)
      ouvrirLeCrayonDeDate(`lecture:${CHAMP_DE_LA_DATE}`);
    else if (ouvrirLeCrayon && (MONTANT_DU_PIED.test(champ) || ARTICLE.test(champ)))
      ouvrirLeCrayon(champ, libelleDuChampDuPied(champ));
    else allerA("lecture");
  };

  /**
   * Un geste de la carte. `envoi` : le geste écrit en base — pendant l'écriture, son bouton passe
   * en Azure avec son mot (« Envoi… »), le bouton qui enregistre de tout le produit.
   */
  type Geste = {
    libelle: string;
    action: () => void;
    principal?: boolean;
    eteint?: boolean;
    envoi?: { enCours: boolean; libelle: string };
  };
  const decision: {
    ton: "ve" | TonDuStatut;
    titre: string;
    sous?: string;
    /** Ce que le moteur vient d'établir, en une ligne verte (« La facture tombe juste »). */
    constat?: string;
    gestes: Geste[];
  } =
    !priseEnCharge && dateAbsente
      ? {
          ton: "am",
          titre: t("pme.date.manque.lede"),
          gestes: [
            {
              libelle: t("pme.piece.decision.date"),
              action: () => allerA("lecture"),
              principal: true,
            },
          ],
        }
      : !priseEnCharge && demandeDeRappel === "demandee"
        ? {
            /*
             * Rappeler et inscrire se contredisent : tant que le cabinet n'a
             * pas tranché le rappel, la base refuse toute inscription. On le
             * dit au lieu d'offrir un bouton qui échouerait.
             */
            ton: "az",
            titre: t("refus.piece.rappelEnAttente"),
            gestes: [],
          }
        : !priseEnCharge && bloquee && totalNeFermePas
          ? montantsCorriges
            ? {
                /*
                 * Corrigés à la main, les montants ne tombent toujours pas juste : rien n'est
                 * bloqué (« Malica sans blocage ») — la personne revoit la photo, ou envoie, et le
                 * cabinet tranchera.
                 */
                ton: "am",
                titre: t("pme.decision.montants.aRevoir"),
                sous: t("pme.crayon.sansBloquer"),
                gestes: [
                  ...(envoyerIci
                    ? [
                        {
                          libelle: auProprietaire
                            ? t("circuit.envoyer")
                            : t("pme.transmettre.action"),
                          action: () => envoyerIci.mutate(),
                          eteint: Boolean(garderIci?.isPending),
                          principal: true,
                          envoi: { enCours: envoyerIci.isPending, libelle: t("pme.envoi.enCours") },
                        },
                      ]
                    : []),
                  { libelle: t("pme.decision.revoirPhoto"), action: () => setPiece(true) },
                ],
              }
            : {
                // Le calcul ne ferme pas : une alerte (ambre), pas une erreur — la personne vérifie.
                ton: "am",
                titre: t("pme.decision.montants.titre"),
                sous: t("pme.decision.montants.sous"),
                gestes: [
                  {
                    libelle: t("pme.decision.verifierMontants"),
                    action: () => setDetail(true),
                    principal: true,
                  },
                  { libelle: t("pme.verifie.corriger"), action: reprendreLaPhoto },
                ],
              }
          : !priseEnCharge && bloquee
            ? {
                // La raison passe devant le bouton mort (10 octobre 2026).
                ton: "ve",
                titre: raisonDuBlocage,
                sous: t("pme.bloque.geste"),
                gestes: [
                  ...(envoyerIci
                    ? [
                        {
                          libelle: auProprietaire
                            ? t("circuit.envoyer")
                            : t("pme.transmettre.action"),
                          action: () => envoyerIci.mutate(),
                          eteint: Boolean(garderIci?.isPending),
                          principal: true,
                          envoi: { enCours: envoyerIci.isPending, libelle: t("pme.envoi.enCours") },
                        },
                      ]
                    : []),
                  { libelle: t("pme.verifie.corriger"), action: reprendreLaPhoto },
                ],
              }
            : auProprietaire
              ? {
                  // Le siège envoie au propriétaire : un geste, jamais « Garder ».
                  ton: "am",
                  titre: t("circuit.envoyer.question"),
                  sous: t("circuit.envoyer.aide"),
                  gestes: [
                    {
                      libelle: t("circuit.envoyer"),
                      action: () => auProprietaire.mutate(),
                      principal: true,
                      envoi: { enCours: auProprietaire.isPending, libelle: t("pme.envoi.enCours") },
                    },
                  ],
                }
              : recu
                ? {
                    /*
                     * La pièce d'un siège, reçue : le propriétaire l'envoie au
                     * comptable s'il y en a un et qu'il ne l'a pas gardée — et
                     * la retourne au siège dans tous les cas (lot 4, revue
                     * Codex de #146).
                     */
                    ton: TON_PME[statut],
                    titre:
                      recuAuComptable && cabinet.data
                        ? t("circuit.recue.question", { qui: leSiege, cabinet: cabinet.data.name })
                        : t("circuit.recue.titre", { qui: leSiege }),
                    sous: recuAuComptable
                      ? t("circuit.recue.aide", { qui: leSiege })
                      : t("circuit.recue.aide.sansEnvoi", { qui: leSiege }),
                    gestes: [
                      ...(recuAuComptable
                        ? [
                            {
                              libelle: t("pme.transmettre.action"),
                              action: () => recuAuComptable.mutate(),
                              principal: true,
                              envoi: {
                                enCours: recuAuComptable.isPending,
                                libelle: t("pme.envoi.enCours"),
                              },
                            },
                          ]
                        : []),
                      {
                        libelle: t("circuit.retourner", { qui: leSiege }),
                        action: () => setRetournerOuvert(true),
                        eteint: Boolean(recuAuComptable?.isPending),
                        principal: !recuAuComptable,
                      },
                    ],
                  }
                : casesAVerifier.length > 0
                  ? {
                      /*
                       * Des cases à vérifier passent devant la transmission : un compte, un
                       * bouton. Rien n'est bloqué (« Malica sans blocage ») : transmettre reste
                       * offert, le cabinet tranchera.
                       */
                      ton: "am",
                      titre: t("pme.decision.aVerifier.titre", { count: casesAVerifier.length }),
                      gestes: [
                        {
                          libelle: t("pme.decision.aVerifier.geste"),
                          action: () => ouvrirLaCaseAVerifier(casesAVerifier[0] as string),
                          principal: true,
                        },
                        ...(aTransmettre && cabinet.data
                          ? [
                              {
                                libelle: t("pme.transmettre.action"),
                                action: () => aTransmettre.mutate(),
                                envoi: {
                                  enCours: aTransmettre.isPending,
                                  libelle: t("pme.envoi.enCours"),
                                },
                              },
                            ]
                          : []),
                      ],
                    }
                  : aTransmettre && cabinet.data
                    ? {
                        /*
                         * La transmission est une DÉCISION (4 et 7 octobre) : deux
                         * boutons de même poids — garder chez soi est légitime.
                         */
                        ton: "az",
                        titre: t("pme.transmettre.question", { cabinet: cabinet.data.name }),
                        sous: t("pme.transmettre.chezvous"),
                        // Les montants corrigés tombent juste : le moteur l'a dit, la carte le redit.
                        ...(montantsCorriges && !totalNeFermePas
                          ? { constat: t("pme.decision.tombeJuste") }
                          : {}),
                        gestes: [
                          {
                            libelle: t("pme.transmettre.action"),
                            action: () => aTransmettre.mutate(),
                            eteint: Boolean(garderIci?.isPending),
                            principal: true,
                            envoi: {
                              enCours: aTransmettre.isPending,
                              libelle: t("pme.envoi.enCours"),
                            },
                          },
                          ...(garderIci
                            ? [
                                {
                                  libelle: t("pme.garder.action"),
                                  action: () => garderIci.mutate(),
                                  eteint: aTransmettre.isPending,
                                  envoi: {
                                    enCours: garderIci.isPending,
                                    libelle: t("pme.enregistrement.enCours"),
                                  },
                                },
                              ]
                            : []),
                        ],
                      }
                    : resteAPayer
                      ? {
                          ton: "az",
                          titre: t("pme.piece.decision.reste", {
                            montant: resteLisible ?? "",
                            devise,
                          }),
                          gestes: [
                            {
                              libelle: t("pme.paiement.ajouterUn"),
                              action: ouvrirLeReglement,
                              principal: true,
                            },
                          ],
                        }
                      : // Rien à faire : la carte dit où la pièce en est, un mot.
                        {
                          ton: TON_PME[statut],
                          titre: motDuStatut(statutComplet),
                          // Gardée : ce que cela change, dit une fois (la comptabilité ne la voit pas).
                          ...(statut === "gardee" ? { sous: t("pme.decision.gardee") } : {}),
                          gestes: [],
                        };

  return (
    <div data-ecran="dossier">
      {/* ── la barre du haut ─────────────────────────────────────────── */}
      <div className="top">
        {/* Le retour dit « Retour », comme les neuf autres écrans. */}
        <button
          type="button"
          className="bk"
          aria-label={t("pme.regler.retour")}
          onClick={() => revenir("/pme/list")}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{titreDeLaPiece}</span>
        {periode ? <span className="per">{periode}</span> : null}
        {place ? (
          <span className="pb-nav">
            <span>{t("pme.piece.bureau.position", { rang: place.rang, total: place.total })}</span>
            <button
              type="button"
              aria-label={t("pme.piece.bureau.precedente")}
              title={t("pme.piece.bureau.precedente")}
              disabled={!place.precedente}
              onClick={() => allerALaPiece(place.precedente)}
            >
              K
            </button>
            <button
              type="button"
              aria-label={t("pme.piece.bureau.suivante")}
              title={t("pme.piece.bureau.suivante")}
              disabled={!place.suivante}
              onClick={() => allerALaPiece(place.suivante)}
            >
              J
            </button>
          </span>
        ) : null}
        <button
          type="button"
          className="bk"
          aria-label={t("pme.piece.plusDActions")}
          onClick={() => allerA("suivi")}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <circle cx="5" cy="12" r="1.2" />
            <circle cx="12" cy="12" r="1.2" />
            <circle cx="19" cy="12" r="1.2" />
          </svg>
        </button>
      </div>

      {/*
       * Au bureau (maquette « Pièce — lecture côte à côte ») : la pièce à
       * gauche, avec son zoom ; sa lecture à droite. Un champ cité éclaire sa
       * zone ici, au lieu d'ouvrir le plein écran du téléphone.
       */}
      <CoteACote
        document={
          bureau ? (
            contenu ? (
              <DocumentView contenu={contenu} highlight={zoom} label={t("pme.piece.title")} />
            ) : (
              <p className="pb-vide">{t("pme.doc.error")}</p>
            )
          ) : null
        }
      >
        {/* ── 1 · la pièce : la vraie page, qui, combien ─────────────────── */}
        <div className="f-id">
          <button
            type="button"
            className="f-vign"
            aria-label={t("pme.piece.voir")}
            onClick={() => setPiece(true)}
          >
            <ApercuDePiece pieceId={pieceId} />
          </button>
          <div className="f-qui">
            <span
              className={`f-etat ${pretAEnvoyer ? "ok" : TON_PME[statut]}`}
              data-retour-cle="statut"
            >
              {statut === "gardee" ? (
                <svg viewBox="0 0 24 24" className="g" aria-hidden>
                  <rect x="5" y="11" width="14" height="9" rx="2" />
                  <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                </svg>
              ) : (
                <i />
              )}
              {pretAEnvoyer ? t("pme.piece.statut.pretAEnvoyer") : motDuStatut(statutComplet)}
            </span>
            <div className="f-nom-bloc" data-retour-cle="issuer">
              <h1 className="f-nom">
                <span>{payload?.issuer ?? t("pme.piece.title")}</span>
                {/*
                 * Le nom se corrige tant que la pièce n'est pas engagée — la
                 * base le redit (`capture_precision_persist`).
                 */}
                {STATUTS_PRECISABLES.has(piece.status) ? (
                  <button
                    type="button"
                    className="f-crayon"
                    onClick={() => setCorrigerNom({ retour: "issuer" })}
                    aria-label={t("pme.piece.nom.modifier")}
                    title={t("pme.piece.nom.modifier")}
                  >
                    <svg viewBox="0 0 24 24" className="g" aria-hidden>
                      <path d="M4 20h4L19 9l-4-4L4 16z" />
                    </svg>
                  </button>
                ) : null}
              </h1>
              {etatDe("issuer").genre === "corrige" ? <MotDuChamp etat={etatDe("issuer")} /> : null}
            </div>
            <div className="f-typ" data-retour-cle="type">
              {/*
               * Le type se corrige après la lecture (23 octobre 2026), tant que
               * la pièce n'est pas engagée — la base le redit.
               */}
              {STATUTS_PRECISABLES.has(piece.status) ? (
                <button
                  type="button"
                  className={vente ? "puce vent" : "puce"}
                  disabled={preciser.isPending}
                  onClick={() => setCorrigerType(true)}
                  aria-label={`${dossierEtType(piece.documentKind, vente) ?? t("pme.piece.sens.inconnu")} — ${t("pme.piece.type.modifier")}`}
                >
                  {dossierEtType(piece.documentKind, vente) ?? t("pme.piece.sens.inconnu")}
                  <svg viewBox="0 0 24 24" className="g" aria-hidden>
                    <path d="M4 20h4L19 9l-4-4L4 16z" />
                  </svg>
                </button>
              ) : (
                <span className={vente ? "puce vent" : "puce"}>
                  {dossierEtType(piece.documentKind, vente) ?? t("pme.piece.sens.inconnu")}
                </span>
              )}
              {payload?.document_date ? (
                <span className="dt">{jourLisible(payload.document_date)}</span>
              ) : null}
              {etatDe("document_kind", "sens").genre === "corrige" ? (
                <MotDuChamp etat={etatDe("document_kind", "sens")} geste="type" />
              ) : null}
            </div>
          </div>
        </div>
        {corrigerType ? (
          <QuestionDuType
            documents={[nomDuType(piece.documentKind) ?? t("pme.piece.title")]}
            actuel={{ typeDeDocument: piece.documentKind, kind: vente ? "facture_vente" : null }}
            sensAuCabinet={cabinet.data?.tientLesLivres ?? false}
            mode="correction"
            onRepondre={(code, sens) =>
              code === piece.documentKind && (!sens || sens === sensDeLaPiece)
                ? setCorrigerType(false)
                : preciser.mutate({ valeur: code, ...(sens ? { sens } : {}) })
            }
            onAnnuler={() => setCorrigerType(false)}
          />
        ) : null}

        <div className="f-mt">
          <AffichageSignale
            pieceId={pieceId}
            ecran="pme"
            source={duCabinet ? "cabinet" : "lecture"}
            valeurs={{ ttc: totaux?.ttc, base_ht: totaux?.base_ht, tva: totaux?.vat }}
          />
          <div className={vente ? "amt vent" : "amt"}>
            {/* Un avoir retranche : son total se lit en négatif (22 novembre 2026). Une retenue
              à la source tranchée : le montant est le net à payer, le TTC et la retenue se
              disent à côté — la même règle que la Bibliothèque et le pied de la lecture
              (le dirigeant, 23 novembre 2026 : « tout doit être conforme, harmonisé »). */}
            {lisible(
              montantDeLaPiece(
                { total: totaux?.ttc ?? null, devise: null, typeDeDocument: piece.documentKind },
                sept.types,
              ),
            ) ?? "—"}{" "}
            <u>
              {devise} {dossier.data.retenue ? t("pme.extract.netAPayer") : t("pme.extract.ttc")}
            </u>
          </div>
          <div className="f-puces">
            <span>
              {t("pme.extract.base")} <b>{lisible(totaux?.base_ht) ?? "—"}</b>
            </span>
            <span>
              {t("pme.extract.vat")} <b>{lisible(totaux?.vat) ?? "—"}</b>
            </span>
            {droits.map((d, i) => (
              <span key={`${d.code}-${i}`}>
                {d.libelle} <b>{lisible(d.montant) ?? "—"}</b>
                {d.connu ? null : <em> · {t("pme.extract.droitInconnu")}</em>}
              </span>
            ))}
            {dossier.data.retenue ? (
              <>
                <span data-entete="ttc">
                  {t("pme.extract.ttc")} <b>{lisible(dossier.data.retenue.totalTtc) ?? "—"}</b>
                </span>
                <span data-entete="retenue">
                  {t("pme.extract.retenue")} <b>−{lisible(dossier.data.retenue.montant) ?? "—"}</b>
                </span>
              </>
            ) : null}
          </div>
        </div>

        {/* ── 2 · LA décision du moment ─────────────────────────────────── */}
        {aTrancher ? (
          <DemandeDuSiege
            pieceId={pieceId}
            objet={aTrancher}
            auteur={dossier.data.circuit?.auteur ?? null}
            chezLeComptable={piece.vis === "partage"}
            onTranchee={async () => {
              await qc.invalidateQueries({ queryKey: ["demandes-piece", pieceId] });
              await invalidate();
            }}
          />
        ) : null}
        {retournerOuvert ? (
          <RetournerAuClient
            pieceId={pieceId}
            motifs={motifs.data ?? []}
            destinataire={leSiege}
            onFermer={() => setRetournerOuvert(false)}
            onRetournee={async () => {
              setRetournerOuvert(false);
              await invalidate();
            }}
          />
        ) : null}
        {retourSeLit ? (
          <div className="f-dec az" role="status">
            <p className="f-dec-titre">{t("common.loading")}</p>
          </div>
        ) : retourEnCours ? (
          <CarteDuRetour
            pieceId={pieceId}
            retour={retourEnCours}
            onGeste={() => faireLeGesteDuRetour(retourEnCours.geste)}
            onReprendreLaPhoto={reprendreLaPhoto}
            onVoirLeFait={() => allerA("suivi")}
            renvoyer={
              renvoyer ? { action: () => renvoyer.mutate(), enCours: renvoyer.isPending } : null
            }
            garder={
              garderLeRetour
                ? { action: () => garderLeRetour.mutate(), enCours: garderLeRetour.isPending }
                : null
            }
            supprimer={
              supprimer ? { action: () => supprimer.mutate(), enCours: supprimer.isPending } : null
            }
          />
        ) : (
          <div className={`f-dec ${decision.ton}`}>
            <div className="f-dec-tete">
              <MalicaAvatar size={44} alt="Malica" rond />
              <div>
                <p className="f-dec-titre">
                  {decision.titre}
                  <Aide
                    titre={t("pme.piece.revenir")}
                    paragraphes={[
                      ...(decision.sous ? [{ texte: decision.sous }] : []),
                      { texte: t("pme.piece.foot") },
                    ]}
                  />
                </p>
                {decision.sous && decision.gestes.length === 0 ? (
                  <p className="f-dec-sous">{decision.sous}</p>
                ) : null}
                {decision.constat ? (
                  <p className="f-dec-constat" role="status">
                    <span aria-hidden>✓ </span>
                    {decision.constat}
                  </p>
                ) : null}
              </div>
            </div>
            {decision.gestes.length > 0 ? (
              <div className={decision.gestes.length > 1 ? "f-dec-gestes deux" : "f-dec-gestes"}>
                {/* Le principal plein d'abord : à gauche, à droite en arabe. */}
                {[...decision.gestes]
                  .sort((a, b) => Number(Boolean(b.principal)) - Number(Boolean(a.principal)))
                  .map((g) =>
                    g.envoi ? (
                      <BoutonDEnregistrement
                        key={g.libelle}
                        libelle={g.libelle}
                        libelleEnCours={g.envoi.libelle}
                        fait={g.libelle}
                        enCours={g.envoi.enCours}
                        faitLe={0}
                        incomplet={g.eteint ?? false}
                        classe={g.principal ? "pr" : ""}
                        onClick={g.action}
                      />
                    ) : (
                      <button
                        key={g.libelle}
                        type="button"
                        className={g.principal ? "pr" : undefined}
                        disabled={g.eteint}
                        onClick={g.action}
                      >
                        {g.libelle}
                      </button>
                    ),
                  )}
              </div>
            ) : null}
          </div>
        )}

        {error ? (
          <div className="rev">
            <span className="q lock">
              <i />
              {t("common.error")}
            </span>
            <p>{error}</p>
          </div>
        ) : null}

        {/* ── 3 · où elle en est : envoyée, vue, prise en charge — aucune écriture ── */}
        {/* Le siège suit SON passage, au propriétaire : pas le chemin du cabinet. */}
        {piece.vis === "partage" && !siege ? (
          <div className="f-ou">
            <span>{t("pme.piece.ou")}</span>
            <div className="f-carte f-jr">
              {ouEnEst.map((e, i) => (
                <div
                  key={e.cle}
                  className={
                    i === derniereFaite
                      ? `courante ${TON_PME[statut]}`
                      : e.le !== null
                        ? "faite"
                        : "attente"
                  }
                >
                  <i />
                  <span>{motDuStatut({ statut: e.cle, chez: "cabinet", qui: null })}</span>
                  <u>{e.le ? momentDeLEnvoi(e.le, locale).quand : t("pme.piece.ou.avenir")}</u>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {refusDuRappel}

        {/* ── 4 · les onglets ───────────────────────────────────────────── */}
        <div
          id="onglets-de-la-piece"
          className="f-ong"
          role="tablist"
          aria-label={t("pme.piece.onglets")}
        >
          {(
            [
              ["lecture", t("pme.piece.onglet.lecture")],
              [
                "reglement",
                vente ? t("pme.piece.onglet.encaissement") : t("pme.piece.onglet.reglement"),
              ],
              ["suivi", t("pme.piece.onglet.suivi")],
            ] as const
          ).map(([cle, libelle]) => (
            <button
              key={cle}
              type="button"
              role="tab"
              id={`onglet-${cle}`}
              aria-controls={`panneau-${cle}`}
              aria-selected={onglet === cle}
              onClick={() => setOnglet(cle)}
            >
              {libelle}
            </button>
          ))}
        </div>

        {/* ── 4a · Lecture ──────────────────────────────────────────────── */}
        {onglet === "lecture" ? (
          <div
            className="f-pan"
            role="tabpanel"
            id="panneau-lecture"
            aria-labelledby="onglet-lecture"
          >
            {lectureGlobale ? (
              <p className="f-note am" role="status">
                {t("pme.lecture.globalePeuSure")}
              </p>
            ) : null}
            <div className="f-carte">
              {lignesCitees.map((l) => {
                const cle = `lecture:${l.champ}`;
                const etat = etatDe(l.champ);
                /*
                 * Le crayon sur la ligne (8 décembre 2026) : l'émetteur ouvre la feuille du nom, la
                 * TVA celle du montant. La date lue aussi (10 décembre 2026) : la confirmer ou la
                 * changer, et la date dite l'emporte (`dateDeLaPiece`).
                 */
                const crayonDeLaLigne =
                  l.cle === "issuer" && STATUTS_PRECISABLES.has(piece.status) ? (
                    <button
                      type="button"
                      className="f-crayon"
                      onClick={() => setCorrigerNom({ retour: cle })}
                      aria-label={t("pme.piece.nom.modifier")}
                      title={t("pme.piece.nom.modifier")}
                    >
                      <svg viewBox="0 0 24 24" className="g" aria-hidden>
                        <path d="M4 20h4L19 9l-4-4L4 16z" />
                      </svg>
                    </button>
                  ) : l.cle === "date" && ouvrirLeCrayonDeDate ? (
                    <button
                      type="button"
                      className="f-crayon"
                      onClick={() => ouvrirLeCrayonDeDate(cle)}
                      aria-label={t("pme.crayon.modifier", { champ: l.label })}
                      title={t("pme.crayon.modifier", { champ: l.label })}
                    >
                      <svg viewBox="0 0 24 24" className="g" aria-hidden>
                        <path d="M4 20h4L19 9l-4-4L4 16z" />
                      </svg>
                    </button>
                  ) : l.cle === "tva" && ouvrirLeCrayon ? (
                    <button
                      type="button"
                      className="f-crayon"
                      onClick={() => ouvrirLeCrayon(l.champ, t("pme.extract.vat"), cle)}
                      aria-label={t("pme.crayon.modifier", { champ: l.label })}
                      title={t("pme.crayon.modifier", { champ: l.label })}
                    >
                      <svg viewBox="0 0 24 24" className="g" aria-hidden>
                        <path d="M4 20h4L19 9l-4-4L4 16z" />
                      </svg>
                    </button>
                  ) : null;
                const valeur = (
                  <span className={l.cle === "issuer" ? "vl" : "vl mt"}>{l.valeur ?? "—"}</span>
                );
                if (
                  l.cle === "date" &&
                  (l.valeur === null ||
                    (datePrecisee !== null &&
                      !byField.get(l.champ) &&
                      STATUTS_PRECISABLES.has(piece.status)))
                )
                  /*
                   * La pièce ne porte pas de date lisible : le jour du scan est proposé,
                   * modifiable, et la saisie pose une PRÉCISION (R7). Une fois donnée, la date
                   * reste modifiable tant que la pièce n'est pas engagée, et le champ rouvre
                   * CETTE date. Pendant l'enregistrement : Azure et sa roue, jamais l'ambre.
                   */
                  return (
                    <div className="f-ligne" key={l.cle} data-retour-cle={cle}>
                      <span className="bd">
                        <span className="lb">{l.label}</span>
                        {dater.isPending ? (
                          <span className="en-cours" role="status">
                            {t("pme.enregistrement.enCours")}
                          </span>
                        ) : datePrecisee !== null ? (
                          <MotDuChamp etat={etat} geste="saisie" avecRaison />
                        ) : (
                          <span className="mot-champ" data-ton="am">
                            <span className="mot">
                              <span aria-hidden>! </span>
                              {t("piece.date.duScan")}
                            </span>
                          </span>
                        )}
                      </span>
                      <ChampDeDate
                        valeur={dateRetenue}
                        max={new Date().toISOString().slice(0, 10)}
                        etiquette={l.label}
                        enCours={dater.isPending}
                        onChange={(v) => {
                          setDateSaisie(v);
                          // Un champ `date` rend une chaîne vide tant que la saisie est
                          // incomplète : on n'enregistre que ce qui est une date.
                          enregistrerLaDate(v);
                        }}
                        // Garder le jour proposé est une réponse : quitter le champ
                        // l'enregistre, même sans l'avoir changé.
                        onBlur={enregistrerLaDate}
                      />
                    </div>
                  );
                if (l.parLeCabinet)
                  return (
                    <div className="f-ligne" key={l.cle}>
                      <span className="bd">
                        <span className="lb">{l.label}</span>
                        {l.luSousLeCabinet ? (
                          <MotDuChamp
                            etat={{
                              genre: "corrige",
                              aRevoir: false,
                              raison: null,
                              par: cabinet.data?.name ?? nomDuCabinet,
                              parVous: false,
                              confirme: false,
                            }}
                            lue={l.luSousLeCabinet}
                          />
                        ) : (
                          <span className="et ok">{t("statut.pme.prise_en_charge")}</span>
                        )}
                      </span>
                      {valeur}
                      {l.luSousLeCabinet ? (
                        // Corrigée par le cabinet, la valeur ne se change plus ici : un cadenas, nommé.
                        <span
                          className="f-cadenas"
                          role="img"
                          aria-label={t("pme.champ.verrouille")}
                        >
                          <svg viewBox="0 0 24 24" className="g" aria-hidden>
                            <rect x="5" y="11" width="14" height="9" rx="2" />
                            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                          </svg>
                        </span>
                      ) : null}
                    </div>
                  );
                return (
                  <div className="f-ligne" key={l.cle} data-retour-cle={cle}>
                    {byField.get(l.champ) ? (
                      <button
                        type="button"
                        className="f-source"
                        onClick={() => voirLaSource(l.champ)}
                        aria-label={`${l.label} — ${t("pme.citation.show")}`}
                      >
                        <span className="bd">
                          <span className="lb">{l.label}</span>
                          {etat.genre === "inconnu" ? (
                            <span className="et">{t("pme.citation.show")}</span>
                          ) : (
                            <MotDuChamp
                              etat={etat}
                              avecRaison
                              lue={
                                l.cle === "tva"
                                  ? lueSous(l.champ)
                                  : l.cle === "date" && !corrections.get(l.champ)?.confirme
                                    ? (jourLisible(corrections.get(l.champ)?.lue) ?? null)
                                    : null
                              }
                            />
                          )}
                        </span>
                        {valeur}
                      </button>
                    ) : (
                      <span className="f-source">
                        <span className="bd">
                          <span className="lb">{l.label}</span>
                          {etat.genre === "corrige" ? (
                            <MotDuChamp etat={etat} />
                          ) : (
                            <span className="et">{t("pme.citation.missing")}</span>
                          )}
                        </span>
                        {valeur}
                      </span>
                    )}
                    {crayonDeLaLigne}
                  </div>
                );
              })}
            </div>
            <p className="f-note">{t("pme.verifie.source")}</p>
            {articles.length > 0 ? (
              <button type="button" className="f-bouton" onClick={() => setDetail(true)}>
                {t("pme.detail.voir")}
              </button>
            ) : null}

            {/*
             * Les constats que la carte de décision pose déjà (le sens, la date,
             * le blocage) n'y sont pas redits : une phrase, un seul endroit.
             */}
            {constats.length > 0 ? (
              <>
                <div className="f-tit">
                  <h2>{t("pme.piece.verifie")}</h2>
                  <span>{t("pme.piece.points", { count: constats.length })}</span>
                </div>
                <div className="ctrl">
                  {constats.map((c) => (
                    <div className={`ck ${c.k}`} key={c.cle}>
                      <i>
                        <svg viewBox="0 0 24 24" className="g" aria-hidden>
                          {c.k === "ok" ? (
                            <path d="M4.5 12.5l4.5 4.5 10-10" />
                          ) : c.k === "q" ? (
                            <>
                              <circle cx="12" cy="12" r="8.5" />
                              <path d="M9.6 9.6a2.5 2.5 0 1 1 3.2 2.6c-.6.2-.8.7-.8 1.3v.4" />
                              <path d="M12 17.2v.3" />
                            </>
                          ) : c.k === "az" ? (
                            <>
                              <path d="M8 6.5L4 10.5l4 4" />
                              <path d="M4 10.5h12a4 4 0 0 1 0 8h-6" />
                            </>
                          ) : (
                            <>
                              <circle cx="12" cy="12" r="8.5" />
                              <path d="M9 9l6 6M15 9l-6 6" />
                            </>
                          )}
                        </svg>
                      </i>
                      <div>
                        <p>{c.p}</p>
                        {c.sous ? <p>{c.sous}</p> : null}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        ) : null}

        {/* ── 4b · Règlement ─────────────────────────────────────────────
          UN RÈGLEMENT NE SE MODIFIE PAS : il s'annule par une ligne datée et
          motivée, dans `CommentCEstPaye`. Le bloc reste, comptabilisée ou
          non (recette du 20 octobre) : la facture constate la dette, le
          règlement l'éteint, souvent des semaines plus tard. */}
        {onglet === "reglement" ? (
          <div
            className="f-pan"
            role="tabpanel"
            id="panneau-reglement"
            aria-labelledby="onglet-reglement"
          >
            <CommentCEstPaye
              pieceId={pieceId}
              visDeLaPiece={piece.vis === "partage" ? "partage" : "personnel"}
              dateDeLaPiece={payload?.document_date ?? null}
              /* Le facteur vient du PACK, jamais d'un « × 1000 » (R4). */
              ttcMineur={ttcMineur}
              devise={devise}
              /*
               * Le sens vient du TYPE TRANCHÉ : `null` sinon, et le reçu ne se
               * propose pas — un reçu de dépense posé sur une vente est faux.
               */
              sens={achat ? "depense" : vente ? "revenu" : null}
              tiers={payload?.issuer ?? null}
              reference={reference}
              decimales={decimales}
              ajoutOuvert={ajoutOuvert}
              onAjout={setAjoutOuvert}
              onInscrit={() => signaler("reglement", t("pme.retour.reglement"), "ok")}
            />
          </div>
        ) : null}

        {/* ── 4c · Suivi ─────────────────────────────────────────────────── */}
        {onglet === "suivi" ? (
          <div className="f-pan" role="tabpanel" id="panneau-suivi" aria-labelledby="onglet-suivi">
            {/* Le rôle vient de `acces.monAcces`, pas de l'offre. */}
            {siege ? (
              <div className="centr calme">
                <i />
                <p>{t("pme.piece.siege")}</p>
              </div>
            ) : null}

            {/* Le cabinet : transmise, gardée, ou à décider. */}
            {/*
             * Une pièce comptée et transmise ne se rappelle plus — mais la
             * réponse à un rappel demandé avant reste lisible ici (audit du
             * 25 octobre 2026 : le refus du cabinet ne se voyait nulle part).
             */}
            {siege ? (
              /*
               * Le siège suit SON passage (lot 4) : chez le propriétaire, ou
               * passée par lui chez le comptable. Il demande au propriétaire ;
               * accordée sur une pièce chez le comptable, la demande y part
               * d'elle-même, et il le lit.
               */
              <div className="f-carte f-cab">
                <p className="f-cab-etat">{motDuStatut(statutComplet)}</p>
                {dernierFaitDuRappel?.transmise && dernierFaitDuRappel.fait === "demandee" ? (
                  <ConfirmationSurPlace
                    titre={t("circuit.demande.transmise", {
                      cabinet: envoiVers.quiPour("cabinet"),
                    })}
                    detail={t("envoi.demande.detail", {
                      qui: envoiVers.quiPour("cabinet"),
                      quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
                    })}
                  />
                ) : demandeDeRappel === "demandee" && dernierFaitDuRappel ? (
                  <ConfirmationSurPlace
                    titre={t("envoi.rappel.fait", { qui: envoiVers.quiPour("proprietaire") })}
                    detail={t("envoi.demande.detail", {
                      qui: envoiVers.quiPour("proprietaire"),
                      quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
                    })}
                  />
                ) : demandeDeRappel === "refusee" ? null : rappeler?.a === "proprietaire" ? (
                  rappeler.isError ? (
                    <PasEncoreParti
                      qui={envoiVers.quiPour("proprietaire")}
                      reessayer={() => rappeler.mutate()}
                      enCours={rappeler.isPending}
                    />
                  ) : (
                    <button
                      type="button"
                      className="f-bouton"
                      disabled={rappeler.isPending}
                      onClick={() => rappeler.mutate()}
                    >
                      {rappeler.isPending ? t("common.loading") : t("envoi.rappel")}
                    </button>
                  )
                ) : null}
              </div>
            ) : cabinet.data &&
              (piece.vis === "partage"
                ? !priseEnCharge || demandeDeRappel === "demandee" || demandeDeRappel === "refusee"
                : versLeComptable) ? (
              <div className="f-carte f-cab">
                {piece.vis === "partage" ? (
                  <>
                    <p className="f-cab-etat">
                      {t("pme.transmettre.faite", { cabinet: cabinet.data.name })}
                    </p>
                    {demandeDeRappel === "demandee" && dernierFaitDuRappel ? (
                      /* Un geste court : la confirmation remplace le bouton, et reste. */
                      <ConfirmationSurPlace
                        titre={t("envoi.rappel.fait", { qui: cabinet.data.name })}
                        detail={t("envoi.demande.detail", {
                          qui: cabinet.data.name,
                          quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
                        })}
                      />
                    ) : demandeDeRappel === "refusee" ? null : rappeler?.a !==
                      "cabinet" ? null : rappeler.isError ? (
                      <PasEncoreParti
                        qui={cabinet.data.name}
                        reessayer={() => rappeler.mutate()}
                        enCours={rappeler.isPending}
                      />
                    ) : (
                      <button
                        type="button"
                        className="f-bouton"
                        disabled={rappeler.isPending}
                        onClick={() => rappeler.mutate()}
                      >
                        {rappeler.isPending
                          ? t("common.loading")
                          : t("pme.transmettre.rappeler", { cabinet: cabinet.data.name })}
                      </button>
                    )}
                  </>
                ) : !versLeComptable ? null : resteIci !== "cabinet" ? (
                  /*
                   * Gardée : la décision prise, et son chemin de retour —
                   * « Transmettre quand même » ne se ferme jamais, tant que le
                   * circuit offre l'envoi (pas sur une pièce retournée au siège).
                   */
                  <>
                    <p className="f-cab-etat">{t("pme.garder.faite")}</p>
                    <BoutonDEnregistrement
                      libelle={t("pme.garder.quandmeme", { cabinet: cabinet.data.name })}
                      libelleEnCours={t("pme.envoi.enCours")}
                      fait={t("pme.transmettre.action")}
                      enCours={versLeComptable.isPending}
                      faitLe={0}
                      classe="f-bouton"
                      onClick={() => versLeComptable.mutate()}
                    />
                  </>
                ) : (
                  <>
                    <p className="f-cab-etat">
                      {t("pme.transmettre.question", { cabinet: cabinet.data.name })}
                    </p>
                    <p className="f-note">{t("pme.transmettre.chezvous")}</p>
                    {/* Le principal plein d'abord : à gauche, à droite en arabe. */}
                    <div className={garderIci ? "f-dec-gestes deux" : "f-dec-gestes"}>
                      <BoutonDEnregistrement
                        libelle={t("pme.transmettre.action")}
                        libelleEnCours={t("pme.envoi.enCours")}
                        fait={t("pme.transmettre.action")}
                        enCours={versLeComptable.isPending}
                        faitLe={0}
                        incomplet={Boolean(garderIci?.isPending)}
                        classe="pr"
                        onClick={() => versLeComptable.mutate()}
                      />
                      {garderIci ? (
                        <BoutonDEnregistrement
                          libelle={t("pme.garder.action")}
                          libelleEnCours={t("pme.enregistrement.enCours")}
                          fait={t("pme.garder.confirme")}
                          enCours={garderIci.isPending}
                          faitLe={0}
                          incomplet={versLeComptable.isPending}
                          classe=""
                          onClick={() => garderIci.mutate()}
                        />
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {/*
             * Documents liés : ce qui est né de cette pièce (reçus, talons), puis
             * ce qui lui a été rattaché — et le geste pour en rattacher un.
             */}
            <div className="f-tit">
              <h2>
                {t("pme.piece.liees")}
                <Aide
                  titre={t("pme.piece.liees")}
                  paragraphes={[{ texte: t("pme.piece.chaine.foot") }]}
                />
              </h2>
              {/*
               * Le compte dit les documents LIÉS, pas la pièce elle-même : « 1 document » au-dessus de
               * « Aucun reçu ni justificatif n'est encore rattaché » se contredisait (pilote, 22
               * novembre 2026). Rien de lié, pas de compte.
               */}
              {nes.length + lesRattachees.length + (piece.remplace ? 1 : 0) > 0 ? (
                <span>
                  {t("pme.piece.chaine.pieces", {
                    count: nes.length + lesRattachees.length + (piece.remplace ? 1 : 0),
                  })}
                </span>
              ) : null}
            </div>
            <div className="f-carte">
              {/* La photo que celle-ci a remplacée : gardée, jamais effacée. */}
              {piece.remplace ? (
                <Link
                  className="f-ligne"
                  to="/pme/piece/$pieceId"
                  params={{ pieceId: piece.remplace }}
                  preload="intent"
                >
                  <span className="bd">
                    <span className="lb">{t("piece.versionPrecedente.titre")}</span>
                    <span className="vl-g">
                      {nomDuType(piece.documentKind) ?? t("pme.piece.title")}
                    </span>
                  </span>
                  <svg viewBox="0 0 24 24" className="g ch" aria-hidden>
                    <path d="M9.5 5.5L16 12l-6.5 6.5" />
                  </svg>
                </Link>
              ) : null}
              {nes.map((p) => (
                <Link
                  key={p.id}
                  className="f-ligne"
                  to="/pme/piece/$pieceId"
                  params={{ pieceId: p.id }}
                  preload="intent"
                >
                  <span className="bd">
                    <span className="lb">{t("pme.piece.chaine.issueDe")}</span>
                    <span className="vl-g">
                      {nomDuType(p.documentKind) ?? t("pme.piece.title")}
                    </span>
                  </span>
                  <span className="dt">{jourLisible(p.createdAt) ?? "—"}</span>
                  <svg viewBox="0 0 24 24" className="g ch" aria-hidden>
                    <path d="M9.5 5.5L16 12l-6.5 6.5" />
                  </svg>
                </Link>
              ))}
              {lesRattachees.map((p) =>
                aDetacher === p.id ? (
                  <div key={p.id} className="f-ligne f-detache">
                    <label className="bd">
                      <span className="lb">{t("pme.rattacher.pourquoi")}</span>
                      <input
                        type="text"
                        value={motifDetache}
                        onChange={(e) => setMotifDetache(e.target.value)}
                      />
                    </label>
                    <span className="f-detache-gestes">
                      <button
                        type="button"
                        onClick={() => {
                          setADetacher(null);
                          setMotifDetache("");
                        }}
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        className="sup"
                        disabled={detacher.isPending || motifDetache.trim() === ""}
                        onClick={() => detacher.mutate(p.id)}
                      >
                        {detacher.isPending ? t("common.loading") : t("pme.rattacher.detacher")}
                      </button>
                    </span>
                  </div>
                ) : (
                  <div key={p.id} className="f-ligne f-liee">
                    <Link
                      className="bd"
                      to="/pme/piece/$pieceId"
                      params={{ pieceId: p.id }}
                      preload="intent"
                    >
                      <span className="lb">
                        {[t("pme.rattacher.rattachee"), nomDuType(p.documentKind)]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      <span className="vl-g">
                        {(luesDuDossier.data ?? []).find((x) => x.id === p.id)?.emetteur ??
                          nomDuType(p.documentKind) ??
                          t("pme.piece.title")}
                      </span>
                    </Link>
                    {piece.vis !== "personnel" ? (
                      <button
                        type="button"
                        className="f-mini"
                        onClick={() => {
                          setADetacher(p.id);
                          setMotifDetache("");
                        }}
                      >
                        {t("pme.rattacher.detacher")}
                      </button>
                    ) : null}
                  </div>
                ),
              )}
              {nes.length === 0 && lesRattachees.length === 0 && !piece.remplace ? (
                <div className="f-ligne">
                  <span className="bd">
                    <span className="et">{t("pme.piece.chaine.vide")}</span>
                  </span>
                </div>
              ) : null}
              {/*
               * Rattacher : seulement une pièce de la société — la base refuse
               * l'espace privé, et l'écran ne propose pas ce qu'elle refuserait.
               */}
              {piece.vis !== "personnel" ? (
                <button type="button" className="f-ligne" onClick={() => setRattacherOuvert(true)}>
                  <span className="bd">
                    <span className="lb-a">{t("pme.rattacher.action")}</span>
                  </span>
                  <svg viewBox="0 0 24 24" className="g ch" aria-hidden>
                    <path d="M12 5.5v13M5.5 12h13" />
                  </svg>
                </button>
              ) : null}
              <button type="button" className="f-ligne" onClick={() => allerA("reglement")}>
                <span className="bd">
                  <span className="lb-a">{t("pme.piece.joindreAuReglement")}</span>
                </span>
                <svg viewBox="0 0 24 24" className="g ch" aria-hidden>
                  <path d="M9.5 5.5L16 12l-6.5 6.5" />
                </svg>
              </button>
            </div>

            {/*
             * Joindre par photo ou import (planche 6) passe par la coque : ce
             * qui échoue — sélection, dépôt, rattachement, réseau — se dit ICI,
             * sur la pièce où l'on est revenu (revue de #286).
             */}
            {pme.captureError ? (
              <p role="alert" className="mt-3 text-[13px] leading-snug text-signal-warn">
                {pme.captureError}
              </p>
            ) : null}
            <RattacherUnDocument
              pieceId={pieceId}
              vis={piece.vis}
              dejaLiees={new Set([...nes, ...lesRattachees].map((p) => p.id))}
              ouvert={rattacherOuvert}
              onFermer={() => setRattacherOuvert(false)}
            />

            {/* ── REVENIR DESSUS ────────────────────────────────────────────
              Ce bloc lit `vis` et le RÔLE, et rien d'autre :
                personnel            → libre : corriger, supprimer
                entite · siège       → avant validation : corriger, demander
                entite · dirigeant   → libre : corriger, mettre au privé, supprimer
                partage              → sur accord : corriger, demander
              « Corriger » reprend la PHOTO : R7 interdit d'effacer un relevé. */}
            <div className="f-tit">
              <h2>
                {t("pme.piece.revenir")}
                <Aide
                  titre={t("pme.piece.revenir")}
                  paragraphes={[
                    {
                      titre:
                        vis === "partage"
                          ? t("pme.piece.elleEstPartie")
                          : vis === "entite" && siege
                            ? t("pme.piece.elleAttend")
                            : t("pme.piece.rienNestSorti"),
                      texte:
                        vis === "partage"
                          ? t("pme.piece.elleEstPartie.texte")
                          : vis === "entite" && siege
                            ? t("pme.piece.elleAttend.texte")
                            : t("pme.piece.rienNestSorti.texte"),
                    },
                  ]}
                />
              </h2>
              <span>
                {vis === "partage"
                  ? t("pme.piece.revenir.surAccord")
                  : vis === "entite" && siege
                    ? t("pme.piece.revenir.avantValidation")
                    : t("pme.piece.revenir.libre")}
              </span>
            </div>
            {confirmerSuppression && supprimer ? (
              /* Deux temps, jamais un seul : un effacement ne part pas par mégarde. */
              <ConfirmerLaSuppression
                enCours={supprimer.isPending}
                onConfirmer={() => supprimer.mutate()}
                onAnnuler={() => setConfirmerSuppression(false)}
              />
            ) : (
              <div className="f-carte">
                {/* Imprimer l'original (7.7) : une pièce de la société, jamais le privé. */}
                {vis === "partage" ? (
                  <ImprimerDepuisLaPme
                    pieces={[piece.id]}
                    portee="piece"
                    nom={payload?.issuer ?? t("cab.biblio.imprimer")}
                    libelle={t("cab.biblio.imprimer")}
                    classe="f-ligne"
                    classeDuTexte="lb"
                    enLigne
                  />
                ) : null}
                <button type="button" className="f-ligne" onClick={reprendreLaPhoto}>
                  <span className="bd">
                    <span className="lb-a">{t("pme.verifie.corriger")}</span>
                  </span>
                  <svg viewBox="0 0 24 24" className="g ch" aria-hidden>
                    <path d="M9.5 5.5L16 12l-6.5 6.5" />
                  </svg>
                </button>
                {STATUTS_PRECISABLES.has(piece.status) ? (
                  <button
                    type="button"
                    className="f-ligne"
                    disabled={preciser.isPending}
                    onClick={() => setCorrigerType(true)}
                  >
                    <span className="bd">
                      <span className="lb-a">{t("pme.piece.type.modifier")}</span>
                    </span>
                    <svg viewBox="0 0 24 24" className="g ch" aria-hidden>
                      <path d="M9.5 5.5L16 12l-6.5 6.5" />
                    </svg>
                  </button>
                ) : null}
                {/* La remettre au privé n'a de sens que si elle n'y est pas. */}
                {remettreAuPrive ? (
                  <button
                    type="button"
                    className="f-ligne"
                    disabled={remettreAuPrive.isPending}
                    onClick={() => remettreAuPrive.mutate()}
                  >
                    <span className="bd">
                      <span className="lb-a">
                        {remettreAuPrive.isPending
                          ? t("common.loading")
                          : t("pme.piece.mettreAuPrive")}
                      </span>
                    </span>
                  </button>
                ) : null}
                {demanderLaSuppression ? (
                  <DemandeDeSuppression
                    variante="dossier"
                    qui={aQuiJeDemande}
                    enCours={demanderLaSuppression.isPending}
                    onConfirmer={(motif) => demanderLaSuppression.mutate(motif)}
                  />
                ) : null}
                {/*
                 * Effacer : tant que la pièce n'est pas partie au cabinet ni
                 * comptée. `entite` est encore « chez le client » — la base le
                 * dit (`capture_piece_supprimer`) ; l'écran ne l'offrait qu'au
                 * privé, et une pièce de la société restait sans sortie
                 * (26 octobre 2026). Le collaborateur, lui, demande. Rendue par
                 * le comptable, elle se supprime sans rien demander : le Socle
                 * le dit (`gestesDuCircuit`), pas cet écran.
                 */}
                {supprimer ? (
                  <button
                    type="button"
                    className="f-ligne sup"
                    onClick={() => setConfirmerSuppression(true)}
                  >
                    <span className="bd">
                      <span className="lb-a">{t("pme.supprimer.action")}</span>
                    </span>
                  </button>
                ) : null}
              </div>
            )}
            {/* Hors partage, une vieille demande ne parle plus : le « Supprimer » ordinaire suffit. */}
            {suiviDeLaSuppression}
          </div>
        ) : null}
      </CoteACote>
      {feuilleDuCrayon}
      {feuilleDuNom}
      {regionDuRetour}
    </div>
  );
}

/**
 * « Supprimer cette pièce ? » — la même confirmation partout où la fiche l'offre (la pièce non
 * lue, le Suivi). Elle dit la conséquence (la photo part, rien ne s'annule), puis les gestes
 * empilés : le bouton qui supprime passe en Azure pendant l'effacement (8 décembre 2026).
 */
function ConfirmerLaSuppression({
  enCours,
  onConfirmer,
  onAnnuler,
}: {
  enCours: boolean;
  onConfirmer: () => void;
  onAnnuler: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      className="flex flex-col gap-2 rounded-[18px] border border-border bg-card p-4"
      role="group"
      aria-labelledby="confirmer-la-suppression"
      data-testid="confirmer-la-suppression"
    >
      <p id="confirmer-la-suppression" className="text-[15px] font-semibold leading-[1.35]">
        {t("pme.supprimer.sur")}
      </p>
      <p className="text-[13px] leading-[1.45] text-text-2">{t("pme.supprimer.consequence")}</p>
      <BoutonDEnregistrement
        libelle={t("pme.supprimer.oui")}
        libelleEnCours={t("pme.suppression.enCours")}
        fait={t("pme.supprimee.titre")}
        enCours={enCours}
        faitLe={0}
        classe="mt-1 min-h-[48px] w-full rounded-full border border-signal-stop px-4 text-[14.5px] font-semibold text-signal-stop"
        onClick={onConfirmer}
      />
      <button
        type="button"
        onClick={onAnnuler}
        disabled={enCours}
        className="min-h-[44px] text-[13.5px] font-semibold disabled:opacity-40"
      >
        {t("common.cancel")}
      </button>
    </div>
  );
}

/**
 * La pièce à côté de sa lecture, au bureau. Sans `document` — le téléphone —, la
 * lecture seule, sans enveloppe : le dessin du téléphone ne change pas d'un nœud.
 */
function CoteACote({ document, children }: { document: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  if (document === null) return <>{children}</>;
  return (
    <div className="pb-cote">
      <section className="pb-doc" aria-label={t("pme.piece.bureau.laPiece")}>
        {document}
      </section>
      <section className="pb-lec" aria-label={t("pme.piece.bureau.lecture")}>
        {children}
      </section>
    </div>
  );
}
