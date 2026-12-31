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

import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { duDeLaPiece } from "@malica/socle/engines/reglements/etat";
import { totalDesPaiements } from "@malica/socle/engines/reglements/total";
import { useSoldeDeLaPiece } from "@/lib/use-solde-de-la-piece";

import { useSuperposition } from "@/hooks/use-superposition";

import { BandeauSocieteDeLaPiece } from "@/components/malica/societes-a-la-ligne";
import { useNomDeLaDeclaration, useNomDeLaPiece } from "@/hooks/use-nom-de-la-piece";
import { useI18n, type MessageKey } from "@/i18n";
import { AffichageSignale } from "@/components/malica/affichage-signale";
import { CommentCEstPaye } from "@/components/malica/comment-c-est-paye";
import { VisionneuseDeLaPiece } from "@/components/malica/visionneuse-de-la-piece";
import { CoteACote } from "@/components/malica/cote-a-cote";
import { DemandeDeSuppression } from "@/components/malica/DemandeDeSuppression";
import {
  AUCUNE_RETENUE,
  FeuilleDeCorrection,
  type GenreDeSaisie,
} from "@/components/malica/feuille-de-correction";
import { LigneDeLecture } from "@/components/malica/ligne-de-lecture";
import { PiedDeLecture } from "@/components/malica/pied-de-lecture";
import { TexteQuiDefile } from "@/components/malica/texte-qui-defile";
import { MotDuChamp } from "@/components/malica/mot-du-champ";
import { ChampDeDate } from "@/components/malica/champ-de-date";
import { useRetourDuGeste } from "@/hooks/use-retour-du-geste";
import { annoncerLaSuppression } from "@/lib/avis-de-suppression";
import { ZoneDeLaPhoto } from "@/components/malica/zone-de-la-photo";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { QuestionDuType } from "@/components/malica/question-du-type";
import { NomDeLEmetteur } from "@/components/malica/nom-de-l-emetteur";
import {
  FeuilleDeLIdentifiantEtranger,
  LigneDeLIdentifiantEtranger,
} from "@/components/malica/identifiant-etranger";
import { usePme } from "@/components/malica/pme-context";
import { DocumentView } from "@/components/malica/document-view";
import { pagesJpegDuPdf } from "@/capabilities/pages-du-pdf";
import { MalicaAvatar } from "@/components/malica/office-ui";
import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { ImprimerDepuisLaPme } from "@/components/malica/imprimer-les-pieces";
import { Aide } from "@/components/malica/aide";
import { PieceQuiAccompagneFiche } from "@/components/malica/piece-qui-accompagne";
import { EcranSelonLaFamille } from "@/components/malica/piece-par-famille";
import { NoteDeLaPiece } from "@/components/malica/note-de-la-piece";
import {
  CarteDeDecision,
  CarteDuCircuit,
  CarteDuRetourDuCircuit,
  ConfirmerLaSuppression,
  DemandesDuCircuit,
  GestesQuiFinissent,
  RefusDuRappel,
  SortiesDuCircuit,
  SuiviDeLaSuppression,
} from "@/components/malica/gestes-de-la-piece";
import { useGestesDeLaPiece } from "@/hooks/use-gestes-de-la-piece";
import {
  decisionDuCircuit,
  decisionSelonLeJugement,
  gestesSobres,
  retourDuCircuit,
  type DecisionDeLaPiece,
  type JugementDeLaLecture,
} from "@/lib/gestes-de-la-piece";
import { RattacherUnDocument } from "@/components/malica/rattacher-un-document";
import { EcranEnvoye } from "@/components/malica/envoye";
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
  jourLocal,
  momentDeLEnvoi,
  montant,
  montantEtDevise,
  quantite,
} from "@/lib/lisible";
import { montantDeLaPiece } from "@/lib/totaux-des-pieces";
import { pieceSuivanteATransmettre } from "@/lib/envoi";
import { office } from "@/verticals/malica-office/composition";
import { montantsRetenus } from "@/lib/montants-retenus";
import { poserLeType } from "@/lib/type-au-crayon";
import type { Citation, EnvoiDUnePiece, GesteDeRetour } from "@malica/socle/ports/repositories";
import { CHAMP_DE_L_IDENTIFIANT_ETRANGER } from "@malica/socle/identifiant-etranger";
import { sensRetenuDeLaPiece } from "@malica/socle/sens-de-la-piece";
import { STATUTS_PRECISABLES } from "@malica/socle/statut-de-la-piece";
import { estIntrouvable, texteDeLErreur } from "@/lib/erreur-lisible";
import { ErreurReseau } from "@/lib/transport/erreurs";
import { codeDuVerdict } from "@malica/socle/verdicts";
import { droitsDeLaPiece } from "@/lib/droits-de-la-piece";
import { depuisUniteMineure, enUnitesExactes } from "@malica/socle/somme-decimale";
import { clePiecesLues, usePiecesLues } from "@/hooks/use-pieces-lues";
import { useDossiers } from "@/hooks/use-dossiers";
import { useTvaPrise } from "@/hooks/use-declarations-de-tva";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { aLeDroit, useMonAcces } from "@/hooks/use-mon-acces";
import { useDestinationDeLEnvoi } from "@/hooks/use-destination-de-l-envoi";
import { dossierDeLaPiece } from "@/lib/dossiers";
import { RAISON_LONGUE, typeDeLaPiece } from "@/lib/lecture";
import {
  CHAMP_DE_LA_RETENUE,
  dateAEnregistrer,
  etatDuChamp,
  type FaitsDeLecture,
  lectureGlobalementPeuSure,
  ouEnEstLaPiece,
  type EtapeDuSuivi,
  retenueDeduite,
} from "@/lib/fiche-de-la-piece";
import { motDuStatut as motDeStatut } from "@/lib/statut";
import {
  statutDuCircuit,
  TON_PME,
  type StatutDuCircuit,
  type StatutPme,
} from "@malica/socle/statut-d-envoi";
import { codeDeLecture, demandeUnGeste, issueDeLecture } from "@malica/socle/issue-de-lecture";
import { controlesNonTranches } from "@malica/socle/lecture-par-champ";
import { useRevenir } from "@/hooks/use-revenir";
import { useBureau } from "@/hooks/use-bureau";
import {
  piecesDeLaBibliotheque,
  placeDansLaBibliotheque,
  toucheDeNavigation,
} from "@/lib/ordre-de-la-bibliotheque";
import { estUnIdentifiant } from "@/lib/identifiant";

const OU = "routes/_authenticated/pme.piece.$pieceId";

export const Route = createFileRoute("/_authenticated/pme/piece/$pieceId")({
  staticData: { titre: "pme.piece.title" },
  head: () => ({
    meta: [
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
  return (
    <SansLaPiece>
      <div className="centr calme" role="status">
        <i />
        <div>
          <p>{t("pme.piece.introuvable")}</p>
          <button type="button" onClick={() => void navigate({ to: "/pme/list" })}>
            {t("pme.regler.retour")}
          </button>
        </div>
      </div>
    </SansLaPiece>
  );
}

/** La fiche quand la pièce n'est pas là, introuvable ou illisible : son en-tête, et le retour. */
function SansLaPiece({ children }: { children: ReactNode }) {
  const { t } = useI18n();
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
      {children}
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

/** La base et la TVA d'un taux, au crayon du taux (12 décembre 2026). */
const TAUX_DU_PIED = /^lines\[(\d+)\]\.(base_ht|vat_amount)$/;
/** Les montants du pied, les taux et les droits, qu'ouvre le crayon ; les lignes, c'est `ARTICLE`. */
const MONTANT_DU_PIED =
  /^(totals\.(base_ht|vat|ttc|withholding)|other_charges\[\d+\]\.amount|lines\[\d+\]\.(base_ht|vat_amount))$/;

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
  const nomDeLaDeclaration = useNomDeLaDeclaration();
  const nomDeLaPiece = useNomDeLaPiece();
  const pme = usePme();
  const qc = useQueryClient();
  const [zoom, setZoom] = useState<Citation | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Au bureau, la pièce se lit à côté de sa lecture : la source s'y montre, sans plein écran. */
  const bureau = useBureau();
  /*
   * La requête de lecture est morte en route — téléphone verrouillé, page
   * rechargée, réseau coupé — mais la lecture continue côté serveur. On
   * attend son résultat au lieu d'annoncer une panne.
   *
   * L'instant de la coupure, et non un simple « oui » : ce que le serveur disait AVANT elle
   * (« aucune lecture en cours ») ne met pas fin à l'attente. `null` : on n'attend rien.
   */
  const [attente, setAttente] = useState<number | null>(null);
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

  const tvaPrise = useTvaPrise(pieceId);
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
  const [scanIllisible, setScanIllisible] = useState(false);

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
    refetchInterval: (q) => (q.state.data?.enCours || attente !== null ? 3_000 : false),
  });
  useEffect(() => {
    if (!etat.data || etat.data.enCours) return;
    if (attente !== null && etat.dataUpdatedAt > attente) {
      setAttente(null);
      void qc.invalidateQueries({ queryKey: ["piece", pieceId] });
      void qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] });
    }
  }, [etat.data, etat.dataUpdatedAt, attente, qc, pieceId, pme.tenantId]);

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
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["rattachees", pieceId] }),
        // Un avoir détaché ne se déduit plus de ce qui reste dû.
        qc.invalidateQueries({ queryKey: ["paiements"] }),
      ]);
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
  const soldeDeLaPiece = useSoldeDeLaPiece(pieceId);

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
  const g = useGestesDeLaPiece({
    pieceId,
    faits: faitsDuCircuit,
    statut: leStatut,
    auteurDuCircuit: dossier.data?.circuit?.auteur ?? null,
    vueParLeCabinet: dossier.data?.suivi?.vuePar ?? null,
    ou: "routes/_authenticated/pme.piece.$pieceId",
    invalider: invalidate,
    surErreur: setError,
    surEnvoyee: setEnvoye,
    surRenvoyee: setRenvoye,
    surGardee: () => signaler("statut", t("pme.garder.confirme"), "ok"),
    surSupprimee: async () => {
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
  });
  const {
    resteAEnvoyerDe,
    supprimer,
    confirmerSuppression,
    setConfirmerSuppression,
    refusDeSuppression,
    rappeler,
    demandeDeRappel,
  } = g;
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
      grille,
    }: {
      valeur: string;
      /** Le côté d'un type qui ne le fixe pas (un avoir) : la porte touchée le dit. */
      sens?: "facture_achat" | "facture_vente";
      /** Le type PRÉCIS (un chèque, une vignette) : la base inscrit la grille, le type suit. */
      grille?: string;
    }) => {
      await poserLeType(
        pieceId,
        { code: valeur, ...(grille ? { grille } : {}), ...(sens ? { sens } : {}) },
        {
          type: piece?.documentKind,
          sens: sensDeLaPiece,
          confirme: piece?.documentKindStatut === "confirme",
          rangeSelonLeCote: Boolean(sept.types.find((x) => x.code === valeur)?.dossierSiVente),
        },
      );
      // Le jugement suit la réponse : sans nouvelle analyse, le verdict
      // d'avant (« sens à confirmer ») resterait affiché.
      await office().capture.analyser(pieceId);
    },
    onSuccess: async () => {
      setError(null);
      setCorrigerType(false);
      // Un type précis (un chèque) a son écran : la vue de la pièce change avec lui.
      await Promise.all([
        invalidate(),
        qc.invalidateQueries({ queryKey: ["vue-de-la-lecture", pieceId] }),
      ]);
      signaler("type", t("pme.retour.type"), "ok");
    },
    onError: (e: unknown) =>
      setError(texteDeLErreur(e, "routes/_authenticated/pme.piece.$pieceId", t("common.error"))),
  });
  /** La feuille « Qu'est-ce que c'est ? », rouverte pour corriger le type. */
  const [corrigerType, setCorrigerType] = useState(false);
  const ouvrirLeType = () => {
    setError(null);
    setCorrigerType(true);
  };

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
  /*
   * La partie nommée : l'émetteur d'un achat, ou le CLIENT d'une vente (12 décembre 2026), que la
   * base inscrit à part (`client`) : le nom du client ne s'écrit jamais dans `issuer`.
   */
  const [corrigerNom, setCorrigerNom] = useState<{
    retour: string;
    partie: "issuer" | "client";
  } | null>(null);
  const corrigerLeNom = useMutation({
    mutationFn: async ({ partie, nom }: { partie: "issuer" | "client"; nom: string }) => {
      await office().capture.preciser(pieceId, partie, nom);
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
  /** Le crayon de l'identifiant fiscal d'un client étranger (25 décembre 2026). */
  const [crayonEtranger, setCrayonEtranger] = useState(false);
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
      if (e instanceof ErreurReseau) {
        setAttente(Date.now());
        // Une réponse demandée avant la coupure ne compte pas : on redemande.
        void qc
          .cancelQueries({ queryKey: ["lecture-en-cours", pieceId] })
          .then(() => etat.refetch());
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
  const jourDuScan = jourLocal(new Date(dossier.data?.piece.createdAt ?? Date.now()));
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
  /*
   * CE QUE LA PERSONNE A DONNÉ L'EMPORTE (décision du dirigeant, 25 décembre 2026). Un contrôle
   * qu'elle a tranché n'est plus un échec à l'écran : sa valeur est retenue, la comptabilité décide.
   */
  const enDefaut = proposalAttempt && !proposalAttempt.ok ? proposalAttempt.controlesEnDefaut : [];
  const nonTranches = controlesNonTranches(
    enDefaut,
    (propositionServeur.data?.champsCorriges ?? []).map((c) => c.champ),
  );
  const trancheParUnePersonne = enDefaut.length > 0 && nonTranches.length === 0;
  /** Le jugement dit que les montants LUS ne ferment pas le total (`coherence_arithmetique`). */
  const totalNeFermePas = nonTranches.includes("coherence_arithmetique");
  /*
   * ANO-025 : un champ lu sous le seuil de réserve n'affiche pas la coche
   * « source », qui dirait une certitude. Le jugement déterministe le nomme ;
   * l'écran le dit « à vérifier », et la zone source reste à un toucher.
   */
  const aVerifier = new Set(propositionServeur.data?.champsAVerifier ?? []);
  // Tant que le jugement n'est pas arrivé (chargement, échec), la confiance est
  // INCONNUE : ni coche « source », ni « à vérifier » — on ne dit rien de faux.
  const confianceConnue = propositionServeur.isSuccess;
  const jugementIllisible = propositionServeur.isError && propositionServeur.data === undefined;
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
    return (
      <SansLaPiece>
        <LectureEnEchec lectures={[dossier]} ou={OU} surface="societe" />
      </SansLaPiece>
    );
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
   * LA TVA DE CHAQUE TAUX ET LEUR TOTAL (12 décembre 2026, ticket de pharmacie à deux taux) : à
   * plusieurs taux sans total de TVA imprimé, la fiche disait « je n'ai pas lu » une TVA que le
   * jugement prouvait. Le total et les taux viennent du jugement (`tvaDuJugement`) ; l'écran ne
   * calcule rien, et rien ne se dit quand une base manque.
   */
  const tvaDuJugement = duCabinet ? null : (dossier.data.tvaDuJugement ?? null);
  const tvaAffichee = totaux?.vat ?? tvaDuJugement?.total ?? null;
  const tvaParLaSomme = !totaux?.vat && tvaDuJugement?.origineDuTotal === "somme";
  /** « 7 % » : le taux du paramétrage, dans la langue de la personne. */
  const pourcent = (taux: string) =>
    new Intl.NumberFormat(langueDesNombres(locale), {
      style: "percent",
      maximumFractionDigits: 2,
    }).format(Number(taux));
  /** Le taux d'une ligne de TVA, nommé ; le code lu quand le jugement ne le dit pas. */
  const tauxDeLaLigne = (i: number) => {
    const x = tvaDuJugement?.parTaux[i];
    return x ? pourcent(x.taux) : (payload?.lines?.[i]?.tax_code ?? String(i + 1));
  };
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
  /*
   * Le TTC imprimé avant le timbre, quand la pièce imprime aussi un net à payer (12 décembre
   * 2026). Avec une retenue, la ligne « Total TTC » du moteur le dit déjà : pas deux fois.
   */
  const ttcImprimeLisible = dossier.data.retenue ? null : lisible(dossier.data.ttcImprime?.valeur);
  const ttcImprime =
    ttcImprimeLisible && dossier.data.ttcImprime
      ? { valeur: ttcImprimeLisible, prouvee: dossier.data.ttcImprime.prouvee }
      : null;
  /** Les matricules fiscaux lus, émetteur puis client ; montrés au détail, sans crayon. */
  const matriculesLus = [
    dossier.data.matricules?.emetteur
      ? { ...dossier.data.matricules.emetteur, libelle: t("pme.extract.matricule.emetteur") }
      : null,
    dossier.data.matricules?.client
      ? { ...dossier.data.matricules.client, libelle: t("pme.extract.matricule.client") }
      : null,
  ].filter((m) => m !== null);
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
    const taux = TAUX_DU_PIED.exec(champ);
    if (taux)
      return payload?.lines?.[Number(taux[1])]?.[taux[2] as "base_ht" | "vat_amount"] ?? null;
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
    const taux = TAUX_DU_PIED.exec(champ);
    if (taux)
      return t(taux[2] === "base_ht" ? "pme.extract.tauxBase" : "pme.extract.tauxTva", {
        taux: tauxDeLaLigne(Number(taux[1])),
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
  // Le sens, la date et la devise aussi : ceux de l'écriture, quand elle fait foi.
  // Le sens suit la règle du Socle que la liste, le jugement et la proposition suivent
  // (`sensRetenuDeLaPiece`, 12 décembre 2026) : une vente déclarée que la lecture n'a pas
  // tranchée se dit vente, partout. Un type lu qui n'est pas une facture passe tel quel.
  const sensRetenu = sensRetenuDeLaPiece({
    cabinet: duCabinet?.documentKind ?? null,
    type: piece.documentKind,
    statut: piece.documentKindStatut,
    coteDit: dossier.data?.precisions["sens"] ?? null,
    cotePropose: dossier.data?.precisions["sens_propose"] ?? null,
    lu: payload?.document_kind ?? null,
    coteDeclare: piece.coteDeclare ?? null,
  });
  // Un côté proposé au cabinet qui tient les livres, qu'il n'a pas encore tranché.
  const coteAConfirmer = sensRetenu?.source === "propose";
  const sensDeLaPiece = sensRetenu?.sens ?? duCabinet?.documentKind ?? payload?.document_kind;
  const dateDeLaPiece = duCabinet?.dateEcriture ?? payload?.document_date;
  /*
   * QUI LA PIÈCE NOMME (audit du 9 décembre 2026). Sur une vente, l'émetteur est la société
   * elle-même : la tête et la ligne nomment le CLIENT que la lecture a lu (`dossier.client`), ou
   * rien. Le nom de l'émetteur, et son crayon, restent ceux d'un achat.
   */
  const pieceDeVente = sensDeLaPiece === "facture_vente";
  /**
   * L'identifiant fiscal d'un client étranger (25 décembre 2026) : lu ou dit, il se montre ; sur
   * une vente sans matricule tunisien du client, la ligne dit « Pas lu » et garde son crayon, sans
   * alerte ni blocage. Jamais mêlé aux matricules.
   */
  const identifiantEtranger = dossier.data.identifiantEtranger ?? null;
  const ligneDeLIdentifiant =
    identifiantEtranger || (pieceDeVente && !dossier.data.matricules?.client) ? (
      <LigneDeLIdentifiantEtranger
        identifiant={identifiantEtranger}
        onSource={
          identifiantEtranger && byField.has(identifiantEtranger.champ)
            ? () => voirLaSource(identifiantEtranger.champ)
            : undefined
        }
        onCorriger={
          STATUTS_PRECISABLES.has(piece.status)
            ? () => {
                corrigerUnChamp.reset();
                setCrayonEtranger(true);
              }
            : undefined
        }
      />
    ) : null;
  const nomDeLaTete = pieceDeVente ? (dossier.data?.client ?? null) : (payload?.issuer ?? null);
  /** Le champ qui porte ce nom : le client d'une vente, l'émetteur sinon. */
  const champDuNom = pieceDeVente ? "client" : "issuer";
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
    pieceDeVente
      ? { cle: "client", label: t("pme.extract.client"), valeur: nomDeLaTete, champ: "client" }
      : {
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
      valeur: lisible(tvaAffichee),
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
  if (read.isPending || attente !== null || etat.data?.enCours) {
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
          piece: nomDeLaTete ?? t("envoi.piece.sansNom"),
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
      <VisionneuseDeLaPiece
        contenu={contenu}
        zone={zoom}
        label={t("pme.piece.title")}
        fermer={() => setPiece(false)}
      />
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
        montantsRetenus={montantsRetenus(corrigerUnChamp.data?.jugement ?? null, crayon.champ, {
          t,
          lisible,
          libelleDuDroit: (i) => droits[i]?.libelle,
        })}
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
      partie={corrigerNom.partie}
      actuel={(corrigerNom.partie === "client" ? dossier.data?.client : payload?.issuer) ?? ""}
      aConfirmer={
        corrigerNom.partie === "client"
          ? !dossier.data?.precisions["client"]
          : etatDe("issuer").genre !== "corrige"
      }
      zone={
        <ZoneDeLaPhoto
          contenu={contenu}
          citation={byField.get(corrigerNom.partie)}
          onVoirLaPhoto={() => {
            setCorrigerNom(null);
            voirLaSource(corrigerNom.partie);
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
      onEnregistrer={(nom) => corrigerLeNom.mutate({ partie: corrigerNom.partie, nom })}
      onFermer={() => {
        corrigerLeNom.reset();
        setCorrigerNom(null);
      }}
      onTermine={() => {
        const { retour, partie } = corrigerNom;
        corrigerLeNom.reset();
        setCorrigerNom(null);
        signaler(retour, t(partie === "client" ? "pme.retour.client" : "pme.retour.nom"));
      }}
    />
  ) : null;

  /** La feuille de l'identifiant fiscal d'un client étranger : la précision, puis le jugement. */
  const feuilleDeLIdentifiant = crayonEtranger ? (
    <FeuilleDeLIdentifiantEtranger
      actuel={dossier.data?.identifiantEtranger ?? null}
      juridictionDuDossier={pme.jurisdiction}
      enCours={corrigerUnChamp.isPending}
      faitLe={corrigerUnChamp.isSuccess ? corrigerUnChamp.submittedAt : 0}
      erreur={
        corrigerUnChamp.isError
          ? texteDeLErreur(
              corrigerUnChamp.error,
              "routes/_authenticated/pme.piece.$pieceId",
              t("common.error"),
            )
          : null
      }
      onEnregistrer={(valeur) =>
        corrigerUnChamp.mutate({ champ: CHAMP_DE_L_IDENTIFIANT_ETRANGER, valeur })
      }
      onFermer={() => {
        corrigerUnChamp.reset();
        setCrayonEtranger(false);
      }}
      onTermine={() => {
        corrigerUnChamp.reset();
        setCrayonEtranger(false);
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
          {matriculesLus.length > 0 || ligneDeLIdentifiant ? (
            <section aria-label={t("pme.extract.matricules")} className="mt-4">
              {matriculesLus.map((m) => (
                <div
                  key={m.champ}
                  className="flex items-baseline justify-between gap-3 border-b border-border py-2"
                >
                  <span className="text-[13px] text-text-2">{m.libelle}</span>
                  {byField.has(m.champ) ? (
                    <button
                      type="button"
                      onClick={() => voirLaSource(m.champ)}
                      className="num min-h-[44px] text-[13.5px] underline-offset-2 hover:underline"
                    >
                      {m.valeur}
                    </button>
                  ) : (
                    <span className="num text-[13.5px]">{m.valeur}</span>
                  )}
                </div>
              ))}
              {ligneDeLIdentifiant}
            </section>
          ) : null}
          {articles.length === 0 ? (
            <p className="mt-4 rounded-[var(--r-md)] bg-card p-4 text-[13.5px] leading-[1.55] text-text-2">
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
                  valeur: lisible(tvaAffichee),
                  aUneSource: byField.has("totals.vat"),
                  // La somme des taux n'est pas lue : elle se dit telle (le jugement l'a prouvée).
                  ...(tvaParLaSomme
                    ? { etat: { genre: "prouve" } as const, note: t("pme.extract.tva.somme") }
                    : { etat: etatDe("totals.vat"), lue: lueSous("totals.vat") }),
                }}
                taux={
                  (tvaDuJugement?.parTaux.length ?? 0) > 1
                    ? tvaDuJugement!.parTaux.map((x, i) => {
                        const champBase = `lines[${i}].base_ht`;
                        const champTva = `lines[${i}].vat_amount`;
                        return {
                          cle: `taux-${i}`,
                          base: {
                            champ: champBase,
                            libelle: libelleDuChampDuPied(champBase),
                            valeur: lisible(x.base),
                            aUneSource: byField.has(champBase),
                            etat: etatDe(champBase),
                            lue: lueSous(champBase),
                          },
                          tva: {
                            champ: champTva,
                            libelle: libelleDuChampDuPied(champTva),
                            valeur: lisible(x.tva),
                            aUneSource: byField.has(champTva),
                            ...(x.origine === "lue"
                              ? { etat: { genre: "prouve" } as const }
                              : {
                                  note:
                                    x.origine === "ecart"
                                      ? t("pme.extract.tva.imprimee", {
                                          montant: lisible(x.imprimee) ?? "",
                                        })
                                      : t("pme.extract.tva.calculee"),
                                }),
                          },
                        };
                      })
                    : []
                }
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
                  libelle:
                    dossier.data.retenue || ttcImprime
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
                ttcImprime={
                  ttcImprime
                    ? {
                        libelle: t("pme.extract.totalAvantRetenue"),
                        valeur: ttcImprime.valeur,
                        prouvee: ttcImprime.prouvee,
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
        {feuilleDeLIdentifiant}
        {regionDuRetour}
      </div>
    );
  }

  /** À qui je demande, et la demande de suppression quand elle peut l'être (`useGestesDeLaPiece`). */
  const { aQuiJeDemande, demanderLaSuppression } = g;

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

  /*
   * Retournée par la comptabilité : la carte du retour remplace la décision. Une pièce retournée
   * n'est jamais prise en charge (son écriture est contre-passée), et rien ne s'y confirme ; elle
   * est RENDUE au client, qui la supprime ou la garde sans rien demander (`gestesDuCircuit`).
   */
  const {
    seLit: retourSeLit,
    enCours: retourEnCours,
    illisible: retourIllisible,
    lectures: lecturesDuRetour,
  } = retourDuCircuit(g);
  // Le siège envoie au propriétaire : le référentiel le dit, pas un nom de rôle.
  const siege = aLeDroit(acces.data, "envoi.proprietaire");
  /** Où elle en est chez le cabinet. Le siège suit SON passage, au propriétaire. */
  const ouElleEnEst =
    piece.vis === "partage" && !siege ? (
      <OuEnEstLaPiece
        etapes={ouEnEstLaPiece(dossier.data.suivi, retourEnCours?.le ?? null)}
        statut={statut}
        tva={tvaPrise}
        motDuStatut={motDuStatut}
      />
    ) : null;

  if (!extraction) {
    /** Une déclaration que la comptabilité a déposée : elle se consulte, rien à lire ni à reprendre. */
    const deposee = nomDeLaDeclaration(cettePiece);
    /** Le fichier n'est jamais arrivé : lire ne peut qu'échouer, il n'y a qu'à l'envoyer de nouveau. */
    const sansFichier = dossier.data.fichierAbsent;
    /** La page telle qu'elle sera lue : à gauche au bureau, dans la colonne sur téléphone. */
    const apercuAvantLecture =
      pagesScan.length > 0 && !scanIllisible ? (
        <div className="flex flex-col gap-3">
          {pagesScan.map((url, i) => (
            <figure key={url} className="overflow-hidden rounded-[var(--r-md)] bg-card">
              <img
                src={url}
                alt={t("pme.scan.page", { n: i + 1 })}
                className="block w-full"
                // Une image que le navigateur ne sait pas afficher : la visionneuse prend le relais.
                onError={() => setScanIllisible(true)}
              />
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
        <p className="rounded-[var(--r-md)] bg-card p-4 text-xs text-muted-foreground">
          {t(
            !sansFichier
              ? "pme.doc.error"
              : retourEnCours || deposee
                ? "pme.lire.fichierAbsent"
                : "pme.lecture.court.fichierAbsent",
          )}
        </p>
      );
    return (
      // L'écran de la pièce, avant sa lecture : les classes du dessin (gestes, cartes) sont
      // relevées sous `[data-ecran="dossier"]`, comme après la lecture (11 décembre 2026).
      // Le même dessin que l'écran sobre d'une famille (`fam`) : au bureau, la pièce à gauche
      // et une colonne de gestes à mesure humaine à droite, jamais une barre pleine largeur.
      <div data-ecran="dossier" className="fam rg-rise">
        <CoteACote document={bureau ? apercuAvantLecture : null}>
          <div className="f-avant">
            {/* Où elle en est, en un mot : le même que la liste, comme sur une pièce lue. */}
            {vis === "partage" && !cettePiece?.declaration?.recue ? (
              <span className={`f-etat ${TON_PME[statut]} self-start`}>
                <i aria-hidden />
                {motDuStatut(statutComplet)}
              </span>
            ) : null}
            <p className="text-[24px] font-semibold leading-[1.15] tracking-[-0.025em]">
              {cettePiece && (deposee || typeDeLaPiece(cettePiece))
                ? nomDeLaPiece(cettePiece)
                : t("pme.piece.title")}
            </p>
            {cettePiece?.declaration?.recue ? (
              <span className="f-etat ok self-start">
                <i aria-hidden />
                {t("cab.echeances.state.deposee")}
              </span>
            ) : deposee || sansFichier || retourEnCours ? null : (
              <p className="text-[13.5px] leading-[1.55] text-text-2">{t("pme.scan.final")}</p>
            )}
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
            <RefusDuRappel g={g} />
            {motifNonLue === null ? null : (
              <RefusDeLecture
                motif={motifNonLue}
                dateLisible={
                  lectureRefusee
                    ? new Intl.DateTimeFormat(langueDesNombres(locale), {
                        dateStyle: "short",
                      }).format(new Date(lectureRefusee.le))
                    : null
                }
              />
            )}
            {/* Retournée : le motif et ses sorties, comme sur une pièce lue. */}
            <LectureEnEchec lectures={lecturesDuRetour} ou={OU} surface="societe" />
            {retourSeLit ? (
              <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
            ) : retourEnCours ? (
              <CarteDuRetourDuCircuit
                g={g}
                retour={retourEnCours}
                onGeste={null}
                onReprendreLaPhoto={reprendreLaPhoto}
                onVoirLeFait={null}
              />
            ) : null}
            {/* Retournée, la page à côté dit que le fichier manque, et la carte offre le geste. */}
            {sansFichier && !retourEnCours && !deposee ? (
              <div className="echec-lecture" role="alert">
                <p className="tt">{t("pme.lecture.court.fichierAbsent")}</p>
                <p>{t("pme.lire.fichierAbsent")}</p>
                {reprendreEnEchec("pr")}
              </div>
            ) : echecDeLecture ? (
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
            {/* Sans fichier, la carte au-dessus le dit déjà. */}
            {bureau || (sansFichier && !retourEnCours && !deposee) ? null : apercuAvantLecture}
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
              <div className="f-prive flex flex-col gap-3">
                <p className="t-body text-text-2">{t("pme.piece.versLaSociete.sous")}</p>
                {/* Les gestes de l'espace privé, les mêmes que sur l'écran sobre : la classer, ou la
                transmettre après confirmation quand le circuit l'enverrait (10 décembre 2026). */}
                <GestesQuiFinissent
                  gestes={gestesSobres(g, t)}
                  apres={null}
                  sansComptable={g.sansComptable}
                />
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
            {chezLeCabinetNonLue && !deposee && !sansFichier ? (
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
            {echecDeLecture || deposee || sansFichier || retourSeLit || retourIllisible ? null : (
              <div className="f-dec-sobre en-ligne">
                <div className="f-dec-gestes pile">
                  <button
                    type="button"
                    onClick={() => read.mutate()}
                    className={vis === "personnel" || retourEnCours ? undefined : "pr"}
                  >
                    {t("pme.read.run")}
                  </button>
                  {/* Retournée : reprendre et supprimer sont dans la carte du retour. */}
                  {retourEnCours ? null : (
                    <button type="button" onClick={reprendreLaPhoto}>
                      {t("pme.verifie.corriger")}
                    </button>
                  )}
                  {supprimer && !confirmerSuppression && !retourEnCours ? (
                    <button
                      type="button"
                      className="sup"
                      onClick={() => setConfirmerSuppression(true)}
                    >
                      {t("pme.supprimer.action")}
                    </button>
                  ) : null}
                </div>
              </div>
            )}
            {chezLeCabinetNonLue && !deposee && demanderLaSuppression ? (
              <DemandeDeSuppression
                variante="mobile"
                qui={aQuiJeDemande}
                enCours={demanderLaSuppression.isPending}
                onConfirmer={(motif) => demanderLaSuppression.mutate(motif)}
              />
            ) : null}
            {chezLeCabinetNonLue ? <SuiviDeLaSuppression g={g} /> : null}
            {/*
             * Supprimer, tout court (26 octobre 2026) : « Reprendre » efface ET
             * rouvre l'appareil photo ; une photo prise par erreur n'avait aucune
             * sortie sans en reprendre une autre. Offert quand le circuit le
             * permet (`gestesDuCircuit`) : la sienne, ou toutes pour qui en a le
             * droit — pas la pièce que le siège a déjà envoyée au propriétaire.
             */}
            {supprimer && confirmerSuppression ? (
              <ConfirmerLaSuppression
                enCours={supprimer.isPending}
                refus={refusDeSuppression}
                onConfirmer={() => supprimer.mutate()}
                onAnnuler={() => setConfirmerSuppression(false)}
              />
            ) : null}
            {/* Après un échec, « Supprimer » garde sa place sous la carte d'échec. */}
            {supprimer &&
            (echecDeLecture || (sansFichier && !deposee)) &&
            !retourEnCours &&
            !confirmerSuppression ? (
              <div className="f-dec-sobre en-ligne">
                <div className="f-dec-gestes pile">
                  <button
                    type="button"
                    className="sup"
                    onClick={() => setConfirmerSuppression(true)}
                  >
                    {t("pme.supprimer.action")}
                  </button>
                </div>
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-xs text-signal-stop">
                {error}
              </p>
            ) : null}
            {ouElleEnEst}
          </div>
        </CoteACote>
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
    ? new Intl.DateTimeFormat(langueDesNombres(locale), { month: "short", year: "2-digit" }).format(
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
   * Les montants se comparent dans la devise du règlement, aux décimales du référentiel : deux pour
   * l'euro, trois pour le dinar. Celles du paramétrage faisaient dépasser la
   * correction d'un règlement en euros (25 décembre 2026). Sans elles, on ne convertit pas (R4).
   *
   * Une facture étrangère que la comptabilité a écrite en dinars se règle dans SA devise : son
   * total est alors celui de la lecture, pas celui de l'écriture.
   */
  const deviseDuReglement = dossier.data.deviseDuReglement?.code ?? devise;
  const decimalesDuReglement = dossier.data.deviseDuReglement?.decimales ?? null;
  const ttcDuReglement =
    duCabinet && duCabinet.devise !== deviseDuReglement ? payload?.totals?.ttc : totaux?.ttc;
  const payeMineur = paiements.isSuccess
    ? totalDesPaiements(paiements.data, deviseDuReglement)
    : null;
  // En unités exactes de la devise, jamais par un flottant.
  const ttcMineur = (() => {
    if (!ttcDuReglement || decimalesDuReglement === null) return null;
    try {
      return Number(enUnitesExactes(ttcDuReglement, decimalesDuReglement));
    } catch {
      return null;
    }
  })();
  // Avoirs rattachés et retenue imprimée déduits, comme la feuille des règlements.
  const { net: netMineur } = duDeLaPiece(ttcMineur, soldeDeLaPiece.data, deviseDuReglement);
  const resteMineur =
    netMineur !== null && payeMineur !== null && soldeDeLaPiece.isSuccess
      ? netMineur - payeMineur
      : null;
  const resteLisible =
    resteMineur !== null && decimalesDuReglement !== null
      ? lisible(depuisUniteMineure(Math.max(resteMineur, 0), decimalesDuReglement))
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
    nonTranches.length > 0 &&
    nonTranches.every((c) => c === "sens_de_la_piece");
  const bloquee =
    !proposable &&
    !sensAuCabinet &&
    !trancheParUnePersonne &&
    proposalAttempt != null &&
    !proposalAttempt.ok;
  if (bloquee) {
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
  /** La décision d'envoyer, et « Garder » à côté : ceux du circuit (`useGestesDeLaPiece`). */
  const { envoyerIci, auProprietaire, garderIci } = g;
  const resteAPayer = resteMineur !== null && resteMineur > 0;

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
    if (champ === "issuer") setCorrigerNom({ retour: "lecture:issuer", partie: "issuer" });
    else if (champ === CHAMP_DE_LA_DATE && ouvrirLeCrayonDeDate)
      ouvrirLeCrayonDeDate(`lecture:${CHAMP_DE_LA_DATE}`);
    else if (ouvrirLeCrayon && (MONTANT_DU_PIED.test(champ) || ARTICLE.test(champ)))
      ouvrirLeCrayon(champ, libelleDuChampDuPied(champ));
    else allerA("lecture");
  };

  /** Où en est le contrôle : l'envoi l'attend, sur la décision comme sur la carte d'un retour. */
  const jugement: JugementDeLaLecture = {
    // Une pièce déjà engagée ne se vérifie plus : rien à redemander.
    illisible: jugementIllisible && STATUTS_PRECISABLES.has(piece.status),
    enCours: propositionServeur.isLoading,
    titre: t("pme.verif.jugementEchec"),
    reessayer: {
      libelle: t("common.reessayer"),
      action: () => void propositionServeur.refetch(),
      eteint: propositionServeur.isFetching,
    },
  };

  /*
   * La carte du circuit (envoyer au propriétaire, la pièce reçue d'un siège, la transmettre). Des
   * cases à vérifier passent devant la TRANSMISSION, jamais devant l'envoi au propriétaire ni la
   * pièce reçue (même ordre qu'avant).
   */
  const carteDuCircuit = decisionSelonLeJugement(
    decisionDuCircuit(
      g,
      t,
      // Les montants corrigés tombent juste : le moteur l'a dit, la carte le redit.
      montantsCorriges && !enDefaut.includes("coherence_arithmetique")
        ? t("pme.decision.tombeJuste")
        : undefined,
    ),
    jugement,
  );
  const transmissionSeule = !auProprietaire && !(g.recu && g.statut);
  // Sans date, la date se demande d'abord ; un contrôle en échec se dit avec elle, jamais après.
  const decisionDeLaDate = decisionSelonLeJugement(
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
      : null,
    jugement,
  );
  const decision: DecisionDeLaPiece =
    !priseEnCharge && dateAbsente && decisionDeLaDate
      ? decisionDeLaDate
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
          ? {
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
            : ((carteDuCircuit && !transmissionSeule ? carteDuCircuit : null) ??
              (casesAVerifier.length > 0
                ? {
                    /*
                     * Des cases à vérifier passent devant la transmission : un compte, un bouton.
                     * Rien n'est bloqué (« Malica sans blocage ») : transmettre reste offert, le
                     * cabinet tranchera.
                     */
                    ton: "am",
                    titre: t("pme.decision.aVerifier.titre", { count: casesAVerifier.length }),
                    gestes: [
                      {
                        libelle: t("pme.decision.aVerifier.geste"),
                        action: () => ouvrirLaCaseAVerifier(casesAVerifier[0] as string),
                        principal: true,
                      },
                      ...(g.aTransmettre && g.cabinet
                        ? [
                            {
                              libelle: t("pme.transmettre.action"),
                              action: () => g.aTransmettre?.mutate(),
                              envoi: {
                                enCours: g.aTransmettre.isPending,
                                libelle: t("pme.envoi.enCours"),
                              },
                            },
                          ]
                        : []),
                    ],
                  }
                : null) ??
              carteDuCircuit ??
              (resteAPayer
                ? {
                    ton: "az",
                    titre: t(vente ? "pme.piece.decision.resteVente" : "pme.piece.decision.reste", {
                      montant: resteLisible ?? "",
                      devise: deviseDuReglement,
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
                  }));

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

      {/* La pièce déjà lue reste ; ce qui n'a pas pu se relire se dit au-dessus. */}
      <LectureEnEchec lectures={[dossier]} ou={OU} surface="societe" />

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
                <span>{nomDeLaDeclaration(cettePiece) ?? nomDeLaTete ?? t("pme.piece.title")}</span>
                {/*
                 * Le nom se corrige tant que la pièce n'est pas engagée — la
                 * base le redit (`capture_precision_persist`). Sur une vente, le
                 * nom est celui du client, qui se corrige à part (`client`).
                 */}
                {STATUTS_PRECISABLES.has(piece.status) ? (
                  <button
                    type="button"
                    className="f-crayon"
                    onClick={() =>
                      setCorrigerNom(
                        pieceDeVente
                          ? { retour: "issuer", partie: "client" }
                          : { retour: "issuer", partie: "issuer" },
                      )
                    }
                    aria-label={t(
                      pieceDeVente ? "pme.piece.client.modifier" : "pme.piece.nom.modifier",
                    )}
                    title={t(pieceDeVente ? "pme.piece.client.modifier" : "pme.piece.nom.modifier")}
                  >
                    <svg viewBox="0 0 24 24" className="g" aria-hidden>
                      <path d="M4 20h4L19 9l-4-4L4 16z" />
                    </svg>
                  </button>
                ) : null}
              </h1>
              {etatDe(champDuNom).genre === "corrige" ? (
                <MotDuChamp etat={etatDe(champDuNom)} />
              ) : null}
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
                  onClick={ouvrirLeType}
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
            onRepondre={(code, sens, grille) =>
              // Redire le type déjà CONFIRMÉ ne change rien. Redire un type seulement déclaré ou
              // lu le confirme (12 décembre 2026 : rechoisir « Ventes » sur une vente déclarée et
              // non lue ne faisait rien, et la fiche restait du côté des achats).
              !grille &&
              code === piece.documentKind &&
              piece.documentKindStatut === "confirme" &&
              (!sens || sens === sensDeLaPiece)
                ? setCorrigerType(false)
                : preciser.mutate({
                    valeur: code,
                    ...(sens ? { sens } : {}),
                    ...(grille ? { grille } : {}),
                  })
            }
            erreur={error}
            onAnnuler={() => {
              setError(null);
              setCorrigerType(false);
            }}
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
              {devise}{" "}
              {dossier.data.retenue || ttcImprime
                ? t("pme.extract.netAPayer")
                : t("pme.extract.ttc")}
            </u>
          </div>
          <div className="f-puces">
            <span>
              {t("pme.extract.base")} <b>{lisible(totaux?.base_ht) ?? "—"}</b>
            </span>
            <span>
              {t("pme.extract.vat")} <b>{lisible(tvaAffichee) ?? "—"}</b>
            </span>
            {/* Le TTC imprimé avant le timbre : la pièce le porte avant son net à payer. */}
            {ttcImprime ? (
              <span data-entete="ttc">
                {t("pme.extract.ttc")} <b>{ttcImprime.valeur}</b>
              </span>
            ) : null}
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
        <DemandesDuCircuit g={g} />
        {/* La note de la personne, avant le geste ; après, elle se lit au-dessus du résultat. */}
        <NoteDeLaPiece g={g} />
        <LectureEnEchec lectures={lecturesDuRetour} ou={OU} surface="societe" />
        {retourIllisible ? null : retourSeLit ? (
          <div className="f-dec az" role="status">
            <p className="f-dec-titre">{t("common.loading")}</p>
          </div>
        ) : retourEnCours ? (
          <CarteDuRetourDuCircuit
            g={g}
            retour={retourEnCours}
            jugement={jugement}
            onGeste={() => faireLeGesteDuRetour(retourEnCours.geste)}
            onReprendreLaPhoto={reprendreLaPhoto}
            onVoirLeFait={() => allerA("suivi")}
          />
        ) : (
          <CarteDeDecision
            decision={decision}
            aide={
              <Aide
                titre={t("pme.piece.revenir")}
                paragraphes={[
                  ...(decision.sous ? [{ texte: decision.sous }] : []),
                  { texte: t("pme.piece.foot") },
                ]}
              />
            }
          />
        )}

        {error && !corrigerType ? (
          <div className="rev">
            <span className="q lock">
              <i />
              {t("common.error")}
            </span>
            <p>{error}</p>
          </div>
        ) : null}

        {/* ── 3 · où elle en est : envoyée, vue, prise en charge — aucune écriture ── */}
        {ouElleEnEst}

        <RefusDuRappel g={g} />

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
                const partie = l.cle === "issuer" || l.cle === "client" ? l.cle : null;
                const crayonDeLaLigne =
                  partie && STATUTS_PRECISABLES.has(piece.status) ? (
                    <button
                      type="button"
                      className="f-crayon"
                      onClick={() => setCorrigerNom({ retour: cle, partie })}
                      aria-label={t(
                        partie === "client"
                          ? "pme.piece.client.modifier"
                          : "pme.piece.nom.modifier",
                      )}
                      title={t(
                        partie === "client"
                          ? "pme.piece.client.modifier"
                          : "pme.piece.nom.modifier",
                      )}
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
                const valeur = <span className="vl mt">{l.valeur ?? "—"}</span>;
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
                        max={jourLocal(new Date())}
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
                /*
                 * Le nom d'une partie (26 décembre 2026) : son état à côté du libellé, le nom
                 * dessous sur toute la largeur. Trop long, il défile, jamais sous le crayon.
                 */
                if (partie) {
                  const source = byField.get(l.champ);
                  const contenuDuNom = (
                    <>
                      <span className="f-nom-tete">
                        <span className="lb">{l.label}</span>
                        {etat.genre === "corrige" || (source && etat.genre !== "inconnu") ? (
                          <MotDuChamp etat={etat} avecRaison />
                        ) : (
                          <span className="et">
                            {t(source ? "pme.citation.show" : "pme.citation.missing")}
                          </span>
                        )}
                      </span>
                      <TexteQuiDefile className="vl" texte={l.valeur ?? "—"} relancer={!source} />
                    </>
                  );
                  return (
                    <div className="f-ligne" key={l.cle} data-retour-cle={cle}>
                      {source ? (
                        <button
                          type="button"
                          className="f-source f-source-nom"
                          onClick={() => voirLaSource(l.champ)}
                          aria-label={`${l.label} : ${l.valeur ?? "—"} — ${t("pme.citation.show")}`}
                        >
                          {contenuDuNom}
                        </button>
                      ) : (
                        <span className="f-source f-source-nom">{contenuDuNom}</span>
                      )}
                      {crayonDeLaLigne}
                    </div>
                  );
                }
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
              ttcMineur={ttcMineur}
              devise={deviseDuReglement}
              /*
               * Le sens vient du TYPE TRANCHÉ : `null` sinon, et le reçu ne se
               * propose pas — un reçu de dépense posé sur une vente est faux.
               */
              sens={achat ? "depense" : vente ? "revenu" : null}
              tiers={nomDeLaTete}
              reference={reference}
              decimales={decimalesDuReglement}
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

            {/*
             * Le cabinet : transmise, gardée, ou à décider ; le siège suit SON passage. Une pièce
             * comptée et transmise ne se rappelle plus — mais la réponse à un rappel demandé
             * avant reste lisible ici.
             */}
            <CarteDuCircuit
              g={g}
              dejaDemandee={transmissionSeule && !retourEnCours && decision === carteDuCircuit}
              jugement={jugement}
            />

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
              <LectureEnEchec lectures={[joints, rattachees]} ou={OU} surface="societe" />
              {joints.data &&
              rattachees.data &&
              nes.length === 0 &&
              lesRattachees.length === 0 &&
              !piece.remplace ? (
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
              <p role="alert" className="mt-3 text-[13px] leading-snug text-signal-stop">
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
            <SortiesDuCircuit g={g}>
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
                  onClick={ouvrirLeType}
                >
                  <span className="bd">
                    <span className="lb-a">{t("pme.piece.type.modifier")}</span>
                  </span>
                  <svg viewBox="0 0 24 24" className="g ch" aria-hidden>
                    <path d="M9.5 5.5L16 12l-6.5 6.5" />
                  </svg>
                </button>
              ) : null}
            </SortiesDuCircuit>
          </div>
        ) : null}
      </CoteACote>
      {feuilleDuCrayon}
      {feuilleDuNom}
      {feuilleDeLIdentifiant}
      {regionDuRetour}
    </div>
  );
}

/** « Où elle en est » chez le cabinet : chaque étape avec son heure, ou à venir. */
function OuEnEstLaPiece({
  etapes,
  statut,
  tva,
  motDuStatut,
}: {
  etapes: readonly EtapeDuSuivi[];
  statut: StatutPme;
  tva: { mot: string; le: string | null } | null;
  motDuStatut: (s: StatutDuCircuit) => string;
}) {
  const { t, locale } = useI18n();
  const derniereFaite = etapes.map((e) => e.le !== null).lastIndexOf(true);
  return (
    <div className="f-ou">
      <span>{t("pme.piece.ou")}</span>
      <div className="f-carte f-jr">
        {etapes.map((e, i) => (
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
        {tva ? (
          <div className="faite">
            <i />
            <span>{tva.mot}</span>
            <u>{tva.le ? momentDeLEnvoi(tva.le, locale).quand : null}</u>
          </div>
        ) : null}
      </div>
    </div>
  );
}
