import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import portraitMalica from "@/assets/malica.webp";
import { DetailDeLaPiece } from "@/components/malica/detail-de-la-piece";
import { GardeDuBon } from "@/components/malica/garde-du-bon";
import { QuestionDuType } from "@/components/malica/question-du-type";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { poserLeType } from "@/lib/type-au-crayon";
import { LectureEnCours, ValeursTrouvees } from "@/components/malica/pendant-la-lecture";
import { CLE_DU_TYPE } from "@/lib/cle-du-type";
import { seRegleAuCrayon } from "@/lib/garde-de-verification";
import { PourQuiSociete } from "@/components/malica/pour-qui";
import { RayonsPrives } from "@/components/malica/rayons-prives";
import { useRangementsPrives } from "@/hooks/use-rangements-prives";
import { RAYON_PAR_DEFAUT, rayonsASoi } from "@/lib/rayons-prives";
import { Aide } from "@/components/malica/aide";
import { ApercuDePiece } from "@/components/malica/apercu-de-piece";
import { HorsDeLArchive } from "@/components/malica/bandeau-societe-archivee";
import { usePme, type PieceARemplacer } from "@/components/malica/pme-context";
import { useDossiers } from "@/hooks/use-dossiers";
import { useNomDeLaPiece } from "@/hooks/use-nom-de-la-piece";
import { SocietesALaLigne } from "@/components/malica/societes-a-la-ligne";
import { BandeauDEtapes } from "@/components/malica/etapes-du-depart";
import { SourcesDeCapture } from "@/components/malica/sources-de-capture";
import { useI18n, type MessageKey } from "@/i18n";
import { libelleDuRefus } from "@/lib/champ-lisible";
import { direUnRefus, texteDeLErreur, vientDeNous } from "@/lib/erreur-lisible";
import { estAbandonne, estRefuse, repriseRefusee } from "@/lib/hors-ligne/file";
import { EffacementReporte } from "@/lib/hors-ligne/vidage";
import { nombre } from "@/lib/forfait";
import { jourDeLaPiece, jourEtMois, momentDeLEnvoi, montant } from "@/lib/lisible";
import {
  lectureEnSuspens,
  presentation,
  seDitLue,
  SUIVI_DE_LECTURE_MS,
  typeDeLaPiece,
} from "@/lib/lecture";
import {
  ecarterLesRefusees,
  identifiantsDuLot,
  lireLotDeCapture,
  type LotDeCapture,
  piecesDuLot,
  piecesTenuesParLaFile,
  retirerDuLot,
  urlDeLaReprise,
} from "@/lib/lot-de-capture";
import { etapesVisibles, rangDeLEtape } from "@/lib/etapes-de-capture";
import { office } from "@/verticals/malica-office/composition";
import { issueDeLecture } from "@malica/socle/issue-de-lecture";
import { clePiecesLues, usePiecesLues } from "@/hooks/use-pieces-lues";
import { useDestinationDeLEnvoi } from "@/hooks/use-destination-de-l-envoi";
import { useEnvoyerUneAUne, useMettreDeCote, useSupprimer } from "@/hooks/use-gestes-du-circuit";
import { EcranEnvoye, PasEncoreParti } from "@/components/malica/envoye";
import { fusionnerLEnvoi, partieLeVers, type EtatDeLEnvoi } from "@/lib/envoi";

/**
 * Capturer — de la photo à la pièce, une question par écran.
 *
 * ============================================================= CE QUE CE N'EST PAS
 *
 * Ce n'est pas un second chemin de capture. Le geste — obturateur, cadrage,
 * question du type, clé d'idempotence une par pièce, file hors ligne — vit
 * dans le layout `pme.tsx` et nulle part ailleurs. Cet écran l'APPELLE par le
 * contexte (`ouvrirScanner`, `capture`, `capturing`, `captureError`) et
 * n'ouvre jamais `capabilities/files` lui-même. Le réimplémenter aurait
 * recréé, à côté, les trois corrections que le layout porte déjà : la clé par
 * pièce (sans quoi neuf factures sur dix disparaissent en doublons), le type
 * demandé AVANT la lecture, et le fichier jamais reperdu si l'on ferme la
 * question.
 *
 * ================================================================== L'ORDRE
 *
 * Il ne se réarrange pas, et une seule raison le gouverne : **une pièce
 * personnelle n'est jamais lue** (B6). La destination se demande donc en 1,
 * avant la lecture. Poser la question après, c'était débiter le quota de la
 * société pour un papier qui ne la regarde pas.
 *
 *   0 · capturer            le contexte (`ouvrirScanner`, `capture`)
 *   1 · la destination      `collab.garderPiece` si c'est pour vous
 *   2 · les lectures        ce qu'on lit, et ce que ça coûte
 *   3 · la lecture          `malica.demanderLaLecture` sur clic explicite
 *   4 · ce que j'ai lu      `capture.listAvecLecture`
 *   5 · les questions       `charges.questions` / `charges.answer`
 *   6 · les dates           `charges.enAttenteDeDate`
 *   7 · le règlement        `referentiel.moyensDePaiement` / `capture.enregistrerPaiement`
 *   8 · la fin              `collab.setPieceVis(id,'partage')`
 *   8bis · la fin, chez vous   rien : non lue, quota intact, invisible
 *
 * ============================================= LE COMPTEUR DE LECTURES
 *
 * « Lire les 6 — 6 lectures sur 23 » : le 23 est `lectures_restantes`, et il
 * vient de `facturation.monForfait`, entré au contrat (vingt-deux dépôts).
 * C'est lui qui donne son sens au geste — sans lui, on déclenche une lecture
 * sans savoir ce qu'elle coûte.
 *
 * Mais il s'écrit en ce moment, et un compteur qui plante empêcherait de
 * capturer : bien pire que de ne pas savoir. D'où `retry: false`, et UNE
 * règle — **valeur absente → « — », jamais « 0 »**. Un tiret dit « je ne sais
 * pas encore » ; un zéro aurait dit « il ne vous en reste plus », ce qui est
 * un fait, et un fait faux.
 *
 * Le plafond, lui, mord dans la base. L'écran le dit quand il le voit venir,
 * et ne barre jamais le bouton : la capture ne s'arrête jamais, même plafond
 * atteint — les pièces s'empilent, non lues.
 *
 * ===================================== LA RANGÉE DES FORFAITS NE SE PORTE PAS
 *
 * `basic · solo · team · premium` est une affordance de maquette : elle sert à
 * montrer les quatre dégradations dans un seul fichier. L'abonnement se voit
 * au compteur de lectures et aux cartes verrouillées, visibles et jamais
 * masquées. Rien ici ne bascule de forfait.
 */
export const Route = createFileRoute("/_authenticated/pme/capturer")({
  head: () => ({
    meta: [
      { title: "Capturer — Malica Office" },
      {
        name: "description",
        content:
          "Photographiez vos pièces, dites à qui elles sont, et faites-les lire quand vous le demandez.",
      },
      { property: "og:title", content: "Capturer — Malica Office" },
      {
        property: "og:description",
        content: "Une question par écran. Rien n'est lu tant que vous ne le demandez pas.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): LotDeCapture => lireLotDeCapture(search),
  /*
   * Une société archivée ne reçoit plus de pièce : la base refuse
   * (`refus.societe.archivee`). Ouverte par son adresse, la capture ramène à
   * l'accueil, qui porte le bandeau — comme le parcours d'arrivée (re-test H-16).
   */
  component: () => (
    <HorsDeLArchive>
      <PmeCapturer />
    </HorsDeLArchive>
  ),
});

/**
 * Le nom de chaque étape, en tête d'écran (planche 9, 7 novembre 2026) : les
 * neuf traits ont disparu — « un pas sur neuf ne se compte pas » se lisait
 * mal. Le haut dit désormais l'étape et « n sur m ». Des CLÉS : la tête se
 * lit dans les trois langues. L'étape 0 est « Ajouter des pièces ».
 */
const PAS: Record<number, MessageKey> = {
  1: "pme.capture.pas.destination",
  2: "pme.capture.pas.lectures",
  3: "pme.capture.pas.lecture",
  4: "pme.capture.pas.verifier",
  5: "pme.capture.pas.questions",
  6: "pme.capture.pas.dates",
  7: "pme.capture.pas.reglement",
  8: "pme.capture.pas.fait",
};

/* Les tracés viennent du dessin, à l'identique : l'écran n'a pas de
 * bibliothèque d'icônes à lui, et `.g` porte déjà le trait. */
const G = {
  back: "M14.5 5.5L8 12l6.5 6.5",
  x: "M6 6l12 12M18 6L6 18",
  cab: "M9 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6M16.5 7.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8M3.5 19.5a5.5 5.5 0 0 1 11 0M14.5 19.5a4.5 4.5 0 0 1 6.5-3.4",
  bib: "M5 4.5h5v15H5zM12 4.5h3.2l3.8 15H16z",
  prive: "M5 10.5h14v10H5zM8 10.5V7.5a4 4 0 0 1 8 0v3",
  ok: "M4.5 12.5l4.5 4.5 10-10",
  horl: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 7v5.2l3.2 2",
  pay: "M2.5 6.5h19v11h-19zM12 9.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2",
} as const;

function Icone({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** Malica demande. Le portrait est l'image de loin, cadrée par la feuille à
 *  `50% 34%` : `MalicaAvatar` recadre autrement et la coupe au menton. */
/*
 * `s?: string | undefined`, et le `| undefined` n'est pas une redondance.
 *
 * Le dépôt active `exactOptionalPropertyTypes`, qui distingue « la propriété
 * est absente » de « la propriété vaut `undefined` ». Une seconde ligne
 * calculée par un ternaire rend l'un ou l'autre selon l'étape ; sans cette
 * union, TypeScript refuse l'appel et l'on serait tenté de contourner par un
 * `??  ""` — c'est-à-dire d'afficher une ligne vide là où il ne doit y en
 * avoir aucune.
 */
function Dit({ q, s }: { q: string; s?: string | undefined }) {
  return (
    <>
      <div className="sig">
        <span className="ph">
          <img src={portraitMalica} alt="Malica" width={620} height={620} />
        </span>
        <b>Malica</b>
      </div>
      <div className="dit">
        {q}
        {s ? <em>{s}</em> : null}
      </div>
    </>
  );
}

function Opt({
  ic,
  titre,
  sous,
  on,
  vl,
  off,
  onClick,
}: {
  ic: string;
  titre: string;
  sous: string;
  on?: boolean;
  vl?: string;
  off?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={[on ? "on" : "", off ? "off" : ""].filter(Boolean).join(" ")}
      disabled={off}
      onClick={onClick}
    >
      <i>
        <Icone d={ic} />
      </i>
      <span className="bd">
        <b>{titre}</b>
        <span>{sous}</span>
      </span>
      {vl ? <span className="vl">{vl}</span> : null}
    </button>
  );
}

function Fin({ am, children }: { am?: boolean; children: ReactNode }) {
  return (
    <div className={am ? "l am" : "l"}>
      <Icone d={am ? G.horl : G.ok} />
      <span>{children}</span>
    </div>
  );
}

/**
 * Ce qu'on montre pendant qu'un résumé (questions, dates) se charge — et, s'il
 * échoue, de quoi ne pas rester bloqué (revue Codex de #85) : réessayer, ou
 * continuer sans lui. Le résumé n'est qu'une aide ; le règlement et l'envoi ne
 * doivent pas l'attendre.
 */
function Attente({
  echec,
  reessayer,
  continuer,
}: {
  echec: boolean;
  reessayer: () => void;
  continuer: () => void;
}) {
  const { t } = useI18n();
  if (!echec) {
    return (
      <p className="c-sous" role="status">
        {t("pme.capture.q.jeRegarde")}
      </p>
    );
  }
  return (
    <>
      <p className="c-sous" role="alert">
        {t("common.error")}
      </p>
      <div className="go">
        <button type="button" className="pr" onClick={continuer}>
          {t("pme.capture.continuer")}
        </button>
        <button type="button" className="sc" onClick={reessayer}>
          {t("common.reessayer")}
        </button>
      </div>
    </>
  );
}

/**
 * Deux destinations, et pas trois.
 *
 * `entite` n'en est pas une : c'est le LIEU où « La société » met la pièce
 * pour qu'elle soit lisible (voir la mutation `lire`). Ce qui se décide
 * ensuite — transmettre ou garder — se décide à l'étape 8, quand le verdict
 * de la lecture existe.
 */
type Destination = "societe" | "prive";

/**
 * ===================================== L'ÉCHAFAUDAGE DU FORFAIT EST PARTI
 *
 * Trente lignes vivaient ici : l'interface `MonForfait`, un
 * `DepotFacturation` local, un `creerDepotHttp("facturation")` à côté du point
 * de composition, et `nombre()`. Les réglages et l'accueil en avaient chacun
 * leur copie — trois interfaces pour une donnée, deux clés de cache, deux
 * règles de dégradation qui ne jugeaient pas le même fait.
 *
 * Le port existe maintenant (`FacturationRepository`), il est monté dans
 * `composition.ts` — donc couvert par le test qui confronte les ports au
 * contrat — et le layout le lit UNE fois. Cet écran le reçoit par le
 * contexte, comme la règle du câblage le demande depuis le début.
 */

function PmeCapturer() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const lotDemande = Route.useSearch();
  const { parCode: dossierParCode, types: typesDeDocument } = useDossiers();
  const nomDeLaPiece = useNomDeLaPiece();
  /** La ligne « d'où l'on vient » (planche 9) ; `null` depuis la barre du bas. */
  const contexte = (() => {
    const d = dossierParCode(lotDemande.dossier);
    if (d)
      return {
        initiale: d.libelle.slice(0, 1),
        titre: t("pme.capture.contexte.dossier", { dossier: d.libelle }),
        sous: t("pme.capture.contexte.dossier.sous"),
      };
    if (lotDemande.depuis === "echeance")
      return {
        initiale: "!",
        titre: t("pme.capture.contexte.echeance"),
        sous: t("pme.capture.contexte.echeance.sous"),
      };
    return null;
  })();

  /*
   * La progression survit au rechargement (G6b) : l'étape et le lot sont dans
   * l'URL (`etape`, `pieces`), reprise ici une fois. Un lot sans étape (la
   * photo qu'on vient de prendre) commence à l'étape 0.
   */
  const [etape, setEtape] = useState(lotDemande.etape ?? 0);
  // Reprise après l'étape « Pour qui ? » : la destination répondue est la société
  // (la fin privée, étape 8, ne se reprend pas).
  const [dest, setDest] = useState<Destination | null>(
    lotDemande.etape !== undefined && lotDemande.etape >= 2 ? "societe" : null,
  );
  /** « Où la ranger », à l'étape « Pour qui ? » : la société, sauf choix contraire. */
  /*
   * « Dans quel rayon ? » (planche 10) : un papier gardé pour soi se range
   * avant d'être gardé. Venu de Privé, la question se pose tout de suite.
   */
  const [rayonner, setRayonner] = useState(lotDemande.pour === "moi");
  const rangements = useRangementsPrives(pme.tenantId);
  const [ou, setOu] = useState<"societe" | "prive">(
    lotDemande.pour === "moi" ? "prive" : "societe",
  );
  /** Les pièces décochées à l'étape 2 : gardées pour soi, non lues. */
  const [exclues, setExclues] = useState<readonly string[]>([]);
  /** La vignette ouverte dans la bande, et son petit menu. */
  const [choisie, setChoisie] = useState<string | null>(null);
  /*
   * ================================ LAQUELLE EST PARTIE, AU FAIT ?
   *
   * Supprimer une vignette la faisait disparaître à l'instant où la requête
   * revenait : trois vignettes devenaient deux, sans que rien ne dise
   * laquelle des trois. Ici elle garde sa place pendant 220 ms, rétrécit
   * sur elle-même en s'effaçant, et la bande se referme sur le trou — on
   * VOIT laquelle s'en va.
   *
   * Un état local et non une liste : une seule pièce part à la fois, le
   * menu de la vignette n'en ouvre qu'une.
   *
   * Le mouvement ne RETIENT rien : la mutation part dans le même geste, et
   * la suppression n'attend pas la fin de l'animation. Si le serveur répond
   * en moins de 220 ms, le mouvement est coupé court — c'est le bon sens de
   * la priorité, pas un défaut. Et `prefers-reduced-motion` l'éteint
   * (`styles-pme.css`) : la vignette reste alors visible jusqu'au retour de
   * la requête, ce qui est l'ancien comportement, exactement.
   */
  const [partante, setPartante] = useState<string | null>(null);
  const [question, setQuestion] = useState(0);
  /** La pièce montrée à « Vérifier » : on les passe une à une. */
  const [verifiee, setVerifiee] = useState(0);
  /**
   * « Reprendre la photo » à la vérification : la pièce que la nouvelle photo
   * remplace. Revue Codex de #85 : le scanner déposait une pièce NEUVE, hors
   * du lot figé — la vérification montrait toujours l'ancienne, et le
   * règlement comme l'envoi la visaient encore. La neuve prend donc sa place
   * dans le lot, et la neuve se lit. L'ancienne n'est plus supprimée : la
   * base l'a remplacée (`piece_remplacer`, « Malica sans blocage ») — version
   * précédente, jamais effacée, hors des listes.
   */
  const [aRemplacer, setARemplacer] = useState<string | null>(null);
  /** « Oui, déjà payées » : ouvre le choix du moyen. */
  const [payeOui, setPayeOui] = useState(false);
  /** « Plus tard » : un écran de fin, les pièces restent non lues. */
  const [plusTard, setPlusTard] = useState(false);
  const [moyen, setMoyen] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [paye, setPaye] = useState(false);
  /** Les pièces du lot dont le total n'est pas prouvé : elles se règlent sur leur fiche. */
  const [aReglerSurLaFiche, setAReglerSurLaFiche] = useState(0);
  const [transmis, setTransmis] = useState<boolean | null>(null);
  /**
   * Ce qui est parti, et ce qui est resté — l'écran « Envoyé » les dit
   * (maquette du 27 octobre 2026). Chaque pièce part par son propre appel :
   * une panne au milieu laisse les premières parties, et l'écran ne dit
   * jamais « tout est parti » à tort.
   */
  const [envoiDuLot, setEnvoiDuLot] = useState<EtatDeLEnvoi | null>(null);
  // Le siège envoie au propriétaire, qui transmet au comptable (lot 4) : la
  // destination et son nom viennent d'un seul endroit.
  const envoiVers = useDestinationDeLEnvoi(pme.tenantId);
  const destination = envoiVers.destination;
  const [erreur, setErreur] = useState<string | null>(null);

  const echoue = (e: unknown) =>
    setErreur(texteDeLErreur(e, "routes/_authenticated/pme.capturer", t("common.error")));

  /*
   * UNE FENÊTRE DE DONNÉES POUR TOUT L'ÉCRAN.
   *
   * `listAvecLecture` rend, pour chaque pièce, ce que la lecture a produit :
   * émetteur, date, type, total. C'est exactement ce que l'étape 4 montre, et
   * ça évite `capture.dossier`, qui descend AUSSI les octets du PDF — six
   * pièces, six fichiers, sur un téléphone d'entrée de gamme, pour quatre
   * lignes de texte.
   */
  const pieces = usePiecesLues();

  /*
   * LE FORFAIT — lu par le layout, reçu par le contexte.
   *
   * La règle du câblage est tenue : « un écran lit `facturation.monForfait`
   * une fois, au niveau du layout `pme.tsx`, et le passe par contexte. Aucun
   * écran n'appelle deux fois. »
   *
   * Et aucune branche de cet écran ne lit `illisible` pour bloquer quoi que
   * ce soit : un compteur muet laisse capturer, un compteur qui barre la
   * route ne laisse rien faire.
   */
  const restantes = nombre(pme.forfait.ligne?.lectures_restantes);
  /** Ce qu'on écrit à l'écran : le nombre, ou l'aveu. Jamais zéro par défaut. */
  const resteDit = restantes === null ? "—" : String(restantes);

  /*
   * Le lot : ce qui est capturé et pas encore lu. C'est le seul endroit d'où
   * cet écran peut le tenir — le layout ne dit pas quelles pièces viennent
   * d'entrer (voir la note en bas de fichier).
   *
   * Les pièces déjà gardées pour soi n'en sont pas : la question leur a été
   * posée, et un écran qui redemande ce qu'on vient de lui dire apprend à ne
   * plus répondre.
   */
  /*
   * ================================= CELLES DE CE PASSAGE, SINON CELLES QUI TRAÎNENT
   *
   * L'obturateur passe les identifiants qu'il vient d'obtenir : on répond
   * alors pour la photo qu'on vient de prendre, et pour elle seule. Sans
   * eux — on ouvre l'écran pour reprendre ce qui traîne — le lot est tout ce
   * que le dossier n'a pas lu.
   *
   * Sans ce filtre, une seule photo prise sur le dossier d'atelier demandait
   * la destination de trente et une pièces d'un coup.
   */
  /** Ce qui attend encore de partir, sur l'appareil. La capture ne s'arrête
   *  jamais, même sans réseau : ces pièces existent avant toute API. */
  const enFile = pme.file.elements;
  /*
   * Un refus définitif de l'API n'attend pas le réseau (re-test H-16) : « 1 pièce attend le
   * réseau, elle partira seule » s'affichait sur une pièce que la base avait refusée
   * (`refus.societe.archivee`). Le bandeau ne compte que ce qui partira ; un refus se dit,
   * traduit, avec le geste d'abandonner. Une reprise refusée garde ses choix dans la liste.
   */
  const enAttente = enFile.filter((e) => !estRefuse(e) && !estAbandonne(e));
  const refusees = enFile.filter(estRefuse);
  /* Abandonnées, leur pièce vide attend son effacement (H-24) : elles se disent, sans compter. */
  const abandons = enFile.filter(estAbandonne);
  const duPassage = useMemo(() => identifiantsDuLot(lotDemande.pieces), [lotDemande.pieces]);
  // Les pièces demandées peuvent n'être pas encore visibles de la liste (la
  // requête est antérieure au dépôt) : on ne retombe alors pas sur tout le
  // dossier, on attend. Un écran qui élargit tout seul la question est pire
  // qu'un écran qui patiente. Une pièce déjà gardée pour soi n'en est pas
  // (G2) : `piecesDuLot` la laisse là où la personne l'a rangée.
  // Une pièce que la file tient refusée n'en est pas (H-23) : le refus se tranche d'abord.
  // Abandonnée, elle n'en est pas non plus tant que son effacement n'a pas abouti (H-24).
  const cleDesRefus = piecesTenuesParLaFile(enFile);
  const candidats = useMemo(
    () =>
      ecarterLesRefusees(piecesDuLot(pieces.data ?? [], duPassage), identifiantsDuLot(cleDesRefus)),
    [pieces.data, duPassage, cleDesRefus],
  );

  /*
   * ================================== LE LOT SE FIGE QUAND ON RÉPOND POUR LUI
   *
   * Il se déduisait de `status === "capturee"` à chaque rendu. Or la lecture
   * fait passer la pièce à `lue` : à l'étape 3, le lot se vidait au fur et à
   * mesure que les lectures aboutissaient, et les étapes 4 à 8 — ce que j'ai
   * lu, les dates, le règlement, la transmission — n'avaient plus une seule
   * ligne à montrer. Le défaut ne s'était jamais vu parce qu'aucune pièce
   * n'était jamais lue.
   *
   * Dès qu'on quitte l'étape 0, le lot est donc une LISTE D'IDENTIFIANTS, et
   * elle ne bouge plus jusqu'à « la suivante ».
   */
  const [fige, setFige] = useState<readonly string[] | null>(
    lotDemande.etape !== undefined && lotDemande.etape >= 1 ? duPassage : null,
  );
  const lot = useMemo(() => {
    if (fige === null) return candidats;
    const parId = new Map((pieces.data ?? []).map((p) => [p.id, p]));
    return fige.flatMap((id) => {
      const p = parId.get(id);
      return p ? [p] : [];
    });
  }, [fige, candidats, pieces.data]);

  const retenues = useMemo(() => lot.filter((p) => !exclues.includes(p.id)), [lot, exclues]);
  /*
   * Reprise après rechargement (G6b) : les pièces décochées à l'étape 2 sont
   * gardées en base, mais l'état local est perdu. Une fois, quand le lot est
   * là, celles que la personne a gardées pour soi redeviennent « décochées » —
   * sinon l'étape 3 les montrerait « à lire ».
   */
  const exclusesRetrouvees = useRef(lotDemande.etape === undefined || lotDemande.etape < 3);
  useEffect(() => {
    if (exclusesRetrouvees.current || fige === null || pieces.data === undefined) return;
    exclusesRetrouvees.current = true;
    const gardees = lot.filter((p) => p.gardeeLe).map((p) => p.id);
    if (gardees.length > 0) setExclues(gardees);
  }, [fige, pieces.data, lot]);
  const ids = useMemo(() => retenues.map((p) => p.id), [retenues]);
  /**
   * Les pièces du lot que la base a LUES. Vérifier, régler et envoyer ne
   * portent que sur elles : une pièce dont la lecture a échoué reste à
   * l'étape 3, avec sa raison et son geste, et ne se règle pas à l'aveugle.
   */
  const lues = useMemo(() => retenues.filter((p) => issueDeLecture(p).kind === "lue"), [retenues]);
  /*
   * Ce qui peut partir : une pièce lue SANS alerte, ou dont l'alerte a été confirmée d'un geste
   * explicite à « Vérifier » (`GardeDuBon`). Un total absent, une pièce où rien n'a été lu ne
   * partent jamais d'ici : ils restent chez la société, à corriger (audit du 1er décembre 2026,
   * OCR-34). La confirmation est locale : un rechargement la perd, et la pièce attend sa fiche.
   */
  const [confirmees, setConfirmees] = useState<ReadonlySet<string>>(() => new Set());
  const aEnvoyer = useMemo(
    () =>
      lues.filter((p) => !p.alerte || (p.alerte.niveau === "confirmer" && confirmees.has(p.id))),
    [lues, confirmees],
  );
  /*
   * « Déjà payée ? » ne se pose qu'aux pièces dont le type se règle
   * (`ref.document_types.se_regle_a_la_capture`) : un relevé, un reçu, une déclaration
   * n'ont pas de règlement à inscrire ici (24 décembre 2026, maquette validée par le
   * dirigeant). Un lot sans aucune pièce à régler passe l'étape.
   */
  const aRegler = useMemo(() => {
    const seReglent = new Set(
      typesDeDocument.filter((x) => x.seRegleALaCapture).map((x) => x.code),
    );
    return aEnvoyer.filter((p) => seReglent.has(typeDeLaPiece(p) ?? ""));
  }, [aEnvoyer, typesDeDocument]);

  /*
   * ======================================= L'ÉTAT DE LA LECTURE VIENT DE LA LISTE
   *
   * Il venait d'une requête à part, pièce par pièce, qui demandait l'état du
   * travail durable quand l'écran en tenait le numéro — et la mémoire du
   * processus sinon, qui ne sait dire que « en cours ou pas ». Depuis le
   * 24 octobre 2026, `listAvecLecture` porte le dernier travail de chaque
   * pièce : une seule source, la même que l'accueil et la fiche, et un échec
   * qui se voit (`issueDeLecture`).
   *
   * Tant qu'une pièce du lot se lit ou attend sa reprise, l'étape 3 redemande
   * la liste ; à l'entrée de l'étape 4, elle la redemande une fois — ce que
   * l'écran dit avoir lu est ce que la base a enregistré (ANO-LIVE-008).
   */
  const suivre = etape === 3 && retenues.some(lectureEnSuspens);
  const relirePieces = pieces.refetch;
  /*
   * L'heure fait partie de l'état : une attente dont l'heure de reprise est
   * passée devient un échec qu'on peut relire (`issueDeLecture`). La liste
   * peut revenir identique — sans ce battement, l'écran ne se redessinerait
   * pas, et le suivi ne s'arrêterait jamais.
   */
  const [, battre] = useState(0);
  useEffect(() => {
    if (!suivre) return;
    const h = setInterval(() => {
      void relirePieces();
      battre(Date.now());
    }, SUIVI_DE_LECTURE_MS);
    return () => clearInterval(h);
  }, [suivre, relirePieces]);
  useEffect(() => {
    if (etape === 4) void qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
    /*
     * Le compteur se relit après la lecture. Recette du 7 novembre 2026 : la
     * fin disait « Il vous reste 541 lectures », le chiffre d'AVANT, alors que
     * la base avait décompté la lecture (540). Le forfait est gardé cinq
     * minutes en cache ; une lecture le rend faux tout de suite.
     */
    if (etape >= 4) void qc.invalidateQueries({ queryKey: ["mon-forfait"] });
  }, [etape, qc, pme.tenantId]);

  const questions = useQuery({
    queryKey: ["charge-questions", pme.tenantId],
    enabled: etape >= 4,
    queryFn: () => office().charges.questions(pme.tenantId),
  });

  const familles = useQuery({
    queryKey: ["charges-familles", pme.packId, locale],
    enabled: etape >= 5 && !!pme.packId,
    queryFn: () => office().charges.familles(pme.packId!, locale),
  });

  const sansDate = useQuery({
    queryKey: ["charges-sans-date", pme.tenantId],
    enabled: etape >= 4,
    queryFn: () => office().charges.enAttenteDeDate(pme.tenantId),
  });

  /*
   * Les moyens de paiement du pack, AU JOUR. Le référentiel est versionné :
   * un moyen retiré hier ne doit pas être proposé aujourd'hui, et un moyen
   * ajouté demain ne doit pas l'être non plus.
   *
   * `exigeJustificatif` est ce qui décide de l'étape « preuve » : les espèces
   * et « pas encore payé » ne laissent rien à rapprocher, donc ne demandent
   * rien. C'est le référentiel qui le dit, pas une liste écrite ici.
   */
  const moyens = useQuery({
    queryKey: ["moyens-de-paiement", pme.packId, locale],
    enabled: etape >= 7 && !!pme.packId,
    queryFn: () =>
      office().referential.moyensDePaiement(
        pme.packId!,
        locale,
        new Date().toISOString().slice(0, 10),
      ),
  });

  const aRepondre = (questions.data ?? []).filter((q) => q.answer === null);
  /*
   * L'index suit la liste, qui RÉTRÉCIT après chaque réponse (revue Codex de
   * #85) : « Continuer » sur la première, réponse à la seconde — la liste n'a
   * plus qu'une question, l'index vaut 1, et l'écran restait sans question ni
   * bouton. On le ramène dans la liste.
   */
  const rang = Math.min(question, Math.max(aRepondre.length - 1, 0));
  const courante = aRepondre[rang] ?? null;
  const libelleFamille = (code: string) =>
    (familles.data ?? []).find((f) => f.code === code)?.label ?? code;

  const moyenChoisi = (moyens.data ?? []).find((m) => m.code === moyen) ?? null;
  const exigeTalon = moyenChoisi?.exigeJustificatif === true;

  /* ── les gestes ──────────────────────────────────────────────────────── */

  /**
   * « C'est pour vous. »
   *
   * `garderPiece` inscrit la DÉCISION, et c'est pour cela qu'on l'appelle
   * plutôt que de ne rien faire : sans elle, rien ne distinguerait « j'ai
   * décidé de la garder » de « je n'ai pas encore répondu », et la question
   * reviendrait à chaque visite.
   */
  /*
   * Par la porte du circuit (`useMettreDeCote`) : seules les pièces que le
   * Socle permet de garder le sont. Le siège n'a pas « Garder » — la base le
   * lui refuse (`refus.garder.reserve_au_proprietaire`) — : ses pièces restent
   * dans Mon espace sans décision, au lieu d'un refus qui arrêtait le lot.
   */
  const garder = useMettreDeCote(pme.tenantId, {
    onSuccess: async () => {
      setErreur(null);
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
      await qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] });
    },
    onError: echoue,
  });

  /**
   * La lecture, sur clic explicite. Jamais au dépôt, jamais à la minuterie :
   * le quota ne se dépense pas tout seul.
   *
   * ============================= ET LA PIÈCE ENTRE DANS LA SOCIÉTÉ D'ABORD
   *
   * Une pièce naît `personnel` — c'est la décision du 7 octobre, et elle est
   * juste : rien ne part avant d'être connu. Mais `public.lecture_autorisee`
   * refuse toute pièce `personnel` (B6) : demander la lecture sans avoir
   * déplacé la pièce, c'était demander un refus. Mesuré le 18 octobre :
   * trente pièces, zéro lue, trente refus au journal.
   *
   * La destination répondue à l'étape 1 s'INSCRIT donc ici, avant la
   * lecture : `entite`, la bibliothèque de la société — lue, rangée, PAS
   * transmise. La transmission reste une décision de l'étape 8, quand le
   * verdict de la lecture existe.
   *
   * Les décochées, elles, ne bougent pas : elles restent `personnel`, non
   * lues, et ne coûtent rien. `garderPiece` inscrit la décision sans toucher
   * à la visibilité.
   */
  const lire = useMutation({
    mutationFn: async () => {
      // Les décochées sont gardées d'abord : elles ne doivent pas rester en
      // suspens pendant que les autres se lisent.
      await garder.mutateAsync(lot.filter((p) => exclues.includes(p.id)));
      for (const id of ids) {
        await office().collab.setPieceVis(id, "entite");
        await office().malica.demanderLaLecture(id);
      }
    },
    onSuccess: async () => {
      setErreur(null);
      setEtape(3);
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
    },
    onError: echoue,
  });

  const repondre = useMutation({
    mutationFn: async (reponse: "exceptionnel" | "a_verifier") => {
      if (!courante || !pme.packId) throw new Error(t("common.error"));
      return office().charges.answer({
        tenantId: pme.tenantId,
        period: courante.period,
        familleCode: courante.familleCode,
        observed: courante.observed,
        baseline: courante.baseline,
        deviationRatio: courante.deviationRatio,
        thresholdCode: courante.thresholdCode,
        packVersionId: pme.packId,
        answer: reponse,
      });
    },
    onSuccess: async () => {
      setErreur(null);
      await qc.invalidateQueries({ queryKey: ["charge-questions", pme.tenantId] });
    },
    onError: echoue,
  });

  /**
   * Le règlement groupé : une réponse pour tout le lot.
   *
   * C'est le seul gain que la lecture en masse rend possible — un mois
   * d'achats au comptoir est presque toujours d'un seul moyen. Le montant
   * n'est pas passé : le Socle prend celui de la pièce, et un montant retapé
   * est un montant qui se trompe.
   */
  const payer = useMutation({
    mutationFn: async () => {
      if (!pme.packId || !moyen) throw new Error(t("common.error"));
      /*
       * Sans total lu, la base refuse un règlement sans montant
       * (`refus.paiement.montant_requis`) : on ne devine pas. Ces pièces se règlent
       * sur leur fiche, où le montant se dit.
       */
      /*
       * Chaque règlement est sa propre transaction : si le lot échoue en
       * route, les premiers restent inscrits. Rejouer le lot doit finir le
       * travail — une pièce déjà soldée (`refus.paiement.deja_solde`) est sautée,
       * pas une raison de s'arrêter avant les suivantes.
       */
      /*
       * 21 novembre 2026, au pilote : l'écran voyait un total, la base n'en
       * retient que de PROUVÉS (`capture.ttc_mineur`) — la note d'honoraires
       * dont la retenue à la source ne tombait pas juste n'en avait pas. Son
       * refus (`refus.paiement.montant_requis`) arrêtait tout le lot. « Rien ne
       * bloque » : elle est mise de côté, les autres passent, et l'écran dit
       * combien restent à régler sur leur fiche.
       */
      let surLaFiche = 0;
      for (const p of aRegler.filter((x) => x.total !== null)) {
        try {
          await office().capture.enregistrerPaiement({
            pieceId: p.id,
            packId: pme.packId,
            moyenCode: moyen,
            devise: p.devise ?? pme.currency,
            reference: reference.trim() === "" ? null : reference.trim(),
          });
        } catch (e) {
          if (vientDeNous(e) && e.message === "refus.paiement.deja_solde") continue;
          if (vientDeNous(e) && e.message === "refus.paiement.montant_requis") {
            surLaFiche += 1;
            continue;
          }
          throw e;
        }
      }
      return surLaFiche + aRegler.filter((x) => x.total === null).length;
    },
    onSuccess: async (surLaFiche) => {
      setErreur(null);
      setAReglerSurLaFiche(surLaFiche);
      setPaye(true);
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
      setEtape(8);
    },
    onError: echoue,
  });

  /** Transmettre, ou garder. Deux boutons de même poids, et la décision se
   *  prend ici — à la fin de la lecture, quand le verdict existe. */
  const terminer = useMutation({
    mutationFn: async (partager: boolean) => {
      // « Garder » est la décision de qui transmet au comptable ; le siège
      // termine sans rien décider pour le propriétaire (`useMettreDeCote`).
      await garder.mutateAsync(aEnvoyer);
      return partager;
    },
    onSuccess: async (partager) => {
      setErreur(null);
      setTransmis(partager);
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
      await qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] });
    },
    onError: echoue,
  });
  /**
   * Envoyer — au propriétaire pour le siège, au comptable pour qui transmet :
   * la porte de l'envoi (`piece_envoyer`) choisit, comme sur la fiche. Ou
   * renvoyer ce qui n'était pas parti.
   */
  const envoyer = useEnvoyerUneAUne(
    pme.tenantId,
    // Une panne va au journal ; un refus rédigé (licence impayée…) dit quoi
    // faire, et se lit sur la pièce restée (revue Codex de #125).
    (e) => texteDeLErreur(e, "routes/_authenticated/pme.capturer", "") || null,
    {
      onSuccess: async (r, pieces) => {
        setErreur(r.restees.find((x) => x.refus)?.refus ?? null);
        // Relire d'abord : l'heure dite est celle que la base a posée.
        await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
        await qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] });
        const tentees = pieces.map((p) => p.id);
        setEnvoiDuLot((avant) => fusionnerLEnvoi(avant, tentees, r));
        if (r.parties.length > 0 || (envoiDuLot?.parties.length ?? 0) > 0) setTransmis(true);
      },
      onError: echoue,
    },
  );
  /** Une pièce du lot, par son identifiant : ses faits, pour les gestes. */
  const duLot = (ids: readonly string[]) => lot.filter((p) => ids.includes(p.id));

  // Supprimer la pièce choisie : offert seulement si le Socle le permet.
  const supprimer = useSupprimer(pme.tenantId, choisie ? (duLot([choisie])[0] ?? null) : null, {
    onSuccess: async () => {
      setErreur(null);
      setChoisie(null);
      setPartante(null);
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
    },
    onError: (raison: unknown) => {
      // La pièce reste : elle n'est pas partie. Sans ce retour, elle serait
      // figée à zéro largeur par le `both` de l'animation — invisible, et
      // pourtant toujours là.
      setPartante(null);
      echoue(raison);
    },
  });

  /*
   * « Abandonner » un envoi refusé (recette H-23) : sa pièce vide, effacée du
   * serveur, sort aussi du lot — de l'URL (`?pieces=`) et du lot figé. Sans
   * cela, « Suivant (1) » menait à « Lire la pièce », et la base répondait
   * « Pièce introuvable ».
   *
   * Recette H-24 : si l'effacement est en panne, l'abandon est retenu quand
   * même — la file garde l'élément, marqué, et reprendra seule. La pièce sort
   * donc du lot pareil, et le bandeau de l'abandon dit ce qui se passe : pas
   * d'alerte qui promettrait un geste à refaire. Un refus de la base, lui, se dit.
   */
  const sortirDuLot = (effacee: string | null) => {
    if (!effacee) return;
    setFige((f) => (f === null ? f : f.filter((id) => id !== effacee)));
    const search = retirerDuLot(lotDemande, effacee);
    if (search !== lotDemande) void navigate({ to: "/pme/capturer", search, replace: true });
  };
  const abandonner = (cle: string) => {
    setErreur(null);
    void pme.file
      .abandonner(cle)
      .then(sortirDuLot, (raison: unknown) =>
        raison instanceof EffacementReporte ? sortirDuLot(raison.pieceId) : echoue(raison),
      );
  };

  const [aRelire, setARelire] = useState<readonly string[]>([]);
  /*
   * Demander la lecture de quelques pièces du lot : la photo reprise, et
   * aussi « Relire » sur une pièce dont la lecture a échoué — la base ouvre
   * alors un nouveau travail (`fabrique.enregistrerLecture`).
   */
  const lireNeuves = useMutation({
    mutationFn: async (neuves: readonly string[]) => {
      for (const id of neuves) {
        await office().collab.setPieceVis(id, "entite");
        await office().malica.demanderLaLecture(id);
      }
    },
    onSuccess: async () => {
      setARelire([]);
      setErreur(null);
      setEtape(3);
      await qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
    },
    onError: (raison: unknown, neuves) => {
      setARelire(neuves);
      echoue(raison);
    },
  });
  /** « Reprendre la photo » d'une pièce de l'étape 3, en geste principal ou second. */
  const reprendre = (p: Omit<PieceARemplacer, "ensuite">, classe: "pr" | "sc") => (
    <button
      type="button"
      className={classe}
      disabled={pme.capturing || lireNeuves.isPending}
      onClick={() => {
        setARemplacer(p.id);
        pme.reprendreLaPhoto({ id: p.id, vis: p.vis, ensuite: "lot" });
      }}
    >
      {t("pme.verifie.corriger")}
    </button>
  );
  /*
   * La photo reprise : dès que le scanner rend la pièce neuve (elle arrive par
   * l'URL, comme toute capture), elle prend la place de l'ancienne dans le lot
   * figé. La base a déjà fait le remplacement à l'enregistrement, et la neuve,
   * née là où était l'ancienne, part en lecture par la file : il reste à la
   * suivre (étape 3).
   */
  useEffect(() => {
    if (aRemplacer === null || fige === null) return;
    const neuves = duPassage.filter((id) => !fige.includes(id));
    if (neuves.length === 0) return;
    setARemplacer(null);
    setFige((f) => (f ?? []).flatMap((id) => (id === aRemplacer ? neuves : [id])));
    setEtape(3);
    void qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) });
  }, [aRemplacer, fige, duPassage, qc, pme.tenantId]);

  /* ── la navigation ───────────────────────────────────────────────────── */

  /** 8bis : l'espace privé a sa propre fin, et il n'y a rien à lire. */
  const finPrivee = dest === "prive";

  /*
   * ============================================ LES ÉTAPES SANS RIEN À FAIRE PASSENT
   *
   * 24 octobre 2026, parcours validé par Wissem : « Aucune question » et « Tout
   * est daté » étaient deux écrans où l'on ne pouvait que toucher « Continuer ».
   * Ils passent seuls quand la réponse est connue — et le retour les saute
   * aussi, sinon « ‹ » depuis le règlement retomberait sur un écran qui
   * repartirait aussitôt en avant.
   */
  const vide5 = questions.isSuccess && aRepondre.length === 0;
  const vide6 =
    sansDate.isSuccess &&
    (sansDate.data?.pieces ?? 0) === 0 &&
    aEnvoyer.every((p) => p.dateDocument !== null);
  const vide7 = typesDeDocument.length > 0 && aRegler.length === 0;
  useEffect(() => {
    if (etape === 5 && vide5) setEtape(6);
    else if (etape === 6 && vide6) setEtape(7);
    else if (etape === 7 && vide7) setEtape(8);
  }, [etape, vide5, vide6, vide7]);

  /*
   * « À lire » (accueil, bibliothèque) rouvre un lot déjà pris : on part de
   * « Pour qui ? », une fois, dès que le lot est là.
   */
  useEffect(() => {
    if (
      lotDemande.depart === "destination" &&
      etape === 0 &&
      fige === null &&
      candidats.length > 0
    ) {
      setFige(candidats.map((p) => p.id));
      setEtape(1);
    }
  }, [lotDemande.depart, etape, fige, candidats]);

  /*
   * ============================== « POUR MOI » S'INSCRIT DÈS QU'ON LE CHOISIT
   *
   * Recette du 13 novembre 2026 (G2) : une pièce « Pour moi », abandonnée à
   * « Dans quel rayon ? », n'avait rien décidé en base (elle naît `personnel`
   * sans `gardeeLe`) : elle revenait « à lire », la lecture la rangeait dans
   * Achats de la société, et le comptable interne la voyait. La décision
   * s'inscrit donc à l'arrivée sur le rayon — rangée dans « autres » par défaut
   * (le choix d'un autre rayon la reclasse), puis gardée. Une fois par lot.
   */
  const rangeeParDefaut = useRef<string>("");
  useEffect(() => {
    if (!(etape === 1 && rayonner) || plusTard || lot.length === 0) return;
    const cle = lot.map((p) => p.id).join(",");
    if (rangeeParDefaut.current === cle) return;
    rangeeParDefaut.current = cle;
    rangements.ranger.mutate(
      { ids: lot.map((p) => p.id), rayon: RAYON_PAR_DEFAUT, nom: null },
      {
        onSuccess: () => garder.mutate(lot),
        // Un échec reste verrouillé : sans cela, l'état d'erreur de la mutation
        // relancerait l'effet, et la requête, sans fin. Il se dit, et le choix
        // d'un rayon (qui range lui-même) reste le geste de reprise.
        onError: echoue,
      },
    );
    // `echoue` change à chaque rendu : le verrou (`rangeeParDefaut`) suffit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etape, rayonner, plusTard, lot, rangements.ranger, garder]);

  function reculer() {
    setARemplacer(null);
    if (plusTard) {
      setPlusTard(false);
      return;
    }
    if (etape === 0) {
      void navigate({ to: "/pme" });
      return;
    }
    if (etape === 1 && rayonner && lotDemande.pour !== "moi") {
      setRayonner(false);
      return;
    }
    // La fin privée vient de la destination, pas du règlement.
    if (finPrivee && etape === 8) {
      setEtape(1);
      return;
    }
    if (etape === 4 && verifiee > 0) {
      setVerifiee(verifiee - 1);
      return;
    }
    let e = etape - 1;
    while ((e === 7 && vide7) || (e === 6 && vide6) || (e === 5 && vide5)) e -= 1;
    setEtape(Math.max(0, e));
  }

  function recommencer() {
    /*
     * Le lot de ce passage a fini sa course : on le retire de l'URL, sinon
     * « capturer la suivante » rouvrirait l'étape 0 sur une liste de pièces
     * désormais lues — c'est-à-dire sur rien, sans dire pourquoi.
     */
    urlEcrite.current = false;
    urlCourante.current = "";
    void navigate({ to: "/pme/capturer", search: {}, replace: true });
    setEtape(0);
    setFige(null);
    setDest(null);
    setExclues([]);
    setChoisie(null);
    setQuestion(0);
    setVerifiee(0);
    setARemplacer(null);
    setARelire([]);
    setMoyen(null);
    setReference("");
    setPaye(false);
    setAReglerSurLaFiche(0);
    setPayeOui(false);
    setTransmis(null);
    setEnvoiDuLot(null);
    setPlusTard(false);
    // Le passage suivant repart de « Pour qui ? » : l'URL n'a plus « pour moi »
    // (revue de #281).
    setRayonner(false);
    setOu("societe");
  }

  const jour = (iso: string | null) => (iso === null ? null : jourDeLaPiece(iso, locale));
  /** Le nom, dans la langue de la personne, du type que la lecture a reconnu hors facture. */
  const libelleDuTypeLu = (code: string | null | undefined) =>
    code ? (typesDeDocument.find((x) => x.code === code)?.libelle ?? null) : null;

  /** La pièce montrée à « Vérifier » : une à la fois. */
  const enVerification = lues[Math.min(verifiee, Math.max(0, lues.length - 1))] ?? null;
  /*
   * Les cases que le jugement dit « à vérifier » sur la pièce regardée (9 décembre 2026, « un
   * geste ») : la même lecture que la fiche (`propositionDePiece`). Une case corrigée ou confirmée
   * (« C'est juste ») en sort ; au retour de la fiche, la requête se relit.
   */
  const jugementEnVerification = useQuery({
    queryKey: ["proposition", enVerification?.id ?? null, "verifier-la-lecture"],
    queryFn: () => office().office.propositionDePiece(enVerification!.id),
    enabled: etape === 4 && enVerification !== null,
    refetchOnMount: "always",
  });
  const casesAVerifier = useMemo(() => {
    const regles = new Set((jugementEnVerification.data?.champsCorriges ?? []).map((c) => c.champ));
    return new Set(
      (jugementEnVerification.data?.champsAVerifier ?? []).filter(
        (c) => !regles.has(c) && seRegleAuCrayon(c),
      ),
    );
  }, [jugementEnVerification.data]);
  /*
   * LE TYPE NON RECONNU se dit ici, sans quitter la vérification (24 décembre 2026, maquette
   * validée, « jamais une pièce non reconnue ») : la même feuille que la fiche (`QuestionDuType`),
   * puis la pièce se relit sous ce type par le moteur seul (`poserLeType`) et le jugement suit.
   * Pas de base HT ni de TVA à vérifier sur une pièce dont on ne sait pas encore ce qu'elle est.
   */
  const typeAPreciser = enVerification?.alerte?.code === "type_non_reconnu";
  const [choisirLeType, setChoisirLeType] = useState(false);
  const monCabinet = useMonCabinet(pme.tenantId);
  const retyper = useMutation({
    mutationFn: async (choix: {
      code: string;
      grille?: string;
      sens?: "facture_achat" | "facture_vente";
    }) => {
      const piece = enVerification!;
      await poserLeType(piece.id, choix, {
        type: piece.typeDeDocument,
        sens: piece.kind,
        confirme: false,
        rangeSelonLeCote: Boolean(
          typesDeDocument.find((x) => x.code === choix.code)?.dossierSiVente,
        ),
      });
      await office().capture.analyser(piece.id);
    },
    onSuccess: async () => {
      setErreur(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) }),
        qc.invalidateQueries({ queryKey: ["proposition", enVerification?.id ?? null] }),
      ]);
    },
    onError: echoue,
  });
  const moyensPayes = (moyens.data ?? []).filter((m) => m.code !== "non_paye");
  /** « Plus tard » se propose tant que rien n'a été lu ni décidé. */
  const plusTardPossible =
    !plusTard && (etape === 1 || etape === 2 || (etape === 0 && lot.length > 0));

  const visibles = etapesVisibles(finPrivee);
  const rangVisible = rangDeLEtape(etape, finPrivee);

  /*
   * La progression dans l'URL (G6b) : l'étape et le lot, remplacés sur place
   * (pas d'entrée d'historique par étape). Rechargé, l'écran reprend là.
   * Choix de l'URL plutôt que d'un stockage : elle se rejoue au rechargement
   * et au retour, déjà portée par `pieces`, et ne dépend d'aucun stockage qui
   * peut manquer (navigation privée, données effacées). À l'étape 0 ou à la fin
   * (8), rien n'est à reprendre : l'étape sort de l'URL.
   */
  // Ce que l'URL porte déjà : une reprise ne la réécrit pas (sinon un nouvel
  // ajout, qui remonte l'écran sur l'ancienne URL, la retrouverait en place).
  const urlCourante = useRef(
    lotDemande.etape !== undefined && fige !== null
      ? JSON.stringify(urlDeLaReprise(lotDemande.etape, fige, lotDemande))
      : "",
  );
  const urlEcrite = useRef(lotDemande.etape !== undefined);
  useEffect(() => {
    if (fige === null || plusTard) return;
    const search = urlDeLaReprise(etape, fige, lotDemande);
    const cle = JSON.stringify(search);
    if (cle === urlCourante.current) return;
    urlCourante.current = cle;
    urlEcrite.current = true;
    void navigate({ to: "/pme/capturer", search, replace: true });
    // `lotDemande` n'est lu que pour le contexte (dossier, « pour moi »).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etape, fige, plusTard, navigate]);
  // L'URL perd son lot (un nouvel ajout, un lien vers l'écran nu) : le passage
  // est fini, l'écran repart de l'étape 0 — comme avant la reprise par l'URL.
  useEffect(() => {
    if (urlEcrite.current && fige !== null && lotDemande.pieces === undefined) recommencer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lotDemande.pieces]);

  /* ── l'écran ─────────────────────────────────────────────────────────── */

  return (
    <div data-ecran="capture" className="rg-rise">
      {/* Sous « Toutes les sociétés » : la pièce va à UNE société, la personne la choisit. */}
      {pme.societeAffichee === null && etape === 0 && !plusTard ? (
        <SocietesALaLigne note="pme.toutes.pourQuelleSociete" mode="choisir" />
      ) : null}
      {/*
       * Le haut de l'écran (planche 9) : à l'ouverture, une croix et le titre ;
       * ensuite, le retour, le nom de l'étape, « n sur m » et un trait qui
       * avance. Le retour est TOUJOURS là, à gauche.
       */}
      <div className="prog">
        <button type="button" className="x" onClick={reculer} aria-label={t("pme.capture.revenir")}>
          <Icone d={etape === 0 && !plusTard ? G.x : G.back} />
        </button>
        <span className="ttl">
          {plusTard
            ? t("pme.capture.plusTardCourt")
            : etape === 0
              ? lotDemande.dossier || lotDemande.depuis
                ? t("pme.capture.contexte.titre")
                : t("pme.capture.ajouter.titre")
              : t(PAS[etape] ?? "pme.capture.pas.fait")}
        </span>
        {!plusTard && etape > 0 ? (
          <BandeauDEtapes
            nom="pme.capture.etapes"
            etapes={visibles.map((e) => PAS[e] ?? "pme.capture.pas.fait")}
            rang={rangVisible - 1}
          />
        ) : null}
        {!plusTard && etape > 0 ? (
          <span className="rang">
            {t("pme.capture.rang", { n: rangVisible, m: visibles.length })}
          </span>
        ) : null}
        {plusTardPossible ? (
          <button type="button" className="tard" onClick={() => setPlusTard(true)}>
            {t("pme.capture.plusTardCourt")}
          </button>
        ) : null}
      </div>
      {!plusTard && etape > 0 ? (
        <div className="avance" aria-hidden>
          <i style={{ width: `${Math.round((rangVisible / visibles.length) * 100)}%` }} />
        </div>
      ) : null}

      <div className="pad">
        {(erreur ?? pme.captureError) ? (
          <div className="flag" role="alert">
            <i />
            <span>{erreur ?? pme.captureError}</span>
          </div>
        ) : null}

        {/* ═══════════════════════════════════════════ PLUS TARD : une vraie fin
            Les pièces restent telles quelles, non lues, et « À lire » les
            retrouve — sur l'accueil et dans la bibliothèque. On ne revient
            plus au début pour reposer la question. */}
        {plusTard ? (
          <>
            <div className="c-ok am">
              <span className="rond">
                <Icone d={G.horl} />
              </span>
              <h1>{t("pme.capture.plusTard.titre")}</h1>
              <p>{t("pme.capture.plusTard.sous")}</p>
            </div>
            <div className="go">
              <button type="button" className="pr" onClick={() => void navigate({ to: "/pme" })}>
                {t("pme.capture.plusTard.accueil")}
              </button>
              <button type="button" className="sc" onClick={recommencer}>
                {t("pme.capture.fin.suivante")}
              </button>
            </div>
          </>
        ) : null}

        {/* ══════════════════════════════════ 0 · AJOUTER : on photographie,
            on ne lit pas. Le geste appartient au layout ; cet écran l'appelle. */}
        {!plusTard && etape === 0 ? (
          <>
            {/*
             * D'où l'on vient (planche 9) : une ligne, puis le même écran. Sans
             * contexte, la tête porte déjà « Ajouter des pièces ».
             */}
            {contexte ? (
              <>
                <div className="c-ctx">
                  <span className="ini" aria-hidden>
                    {contexte.initiale}
                  </span>
                  <span className="bd">
                    <b>{contexte.titre}</b>
                    <span>{contexte.sous}</span>
                  </span>
                </div>
                <h1 className="c-titre">{t("pme.capture.ajouter.titre")}</h1>
              </>
            ) : null}
            {/* Sur poste de bureau : les sources à gauche, le lot à droite. */}
            <div className="bp-deux bp-ajouter">
              <div className="bp-colonne">
                {/* Les trois sources : le même dessin que la carte fiscale (`pme.fiche`). */}
                <SourcesDeCapture
                  occupe={pme.capturing}
                  onPhotographier={pme.ouvrirScanner}
                  onImporter={pme.capture}
                />
                {pme.capturing ? <p className="c-sous">{t("pme.capture.preparation")}</p> : null}
              </div>

              <div className="bp-colonne">
                {/* La bande : ce qui est entré, avec sa vraie page, et le petit menu
                de la vignette ouverte. */}
                {lot.length > 0 ? (
                  <>
                    <p className="c-sous">{t("pme.capture.lot.nonLues", { count: lot.length })}</p>
                    <div className="bande">
                      {lot.map((p) => (
                        <button
                          type="button"
                          key={p.id}
                          className={[
                            "vg",
                            exclues.includes(p.id) ? "pv" : "",
                            choisie === p.id ? "sel" : "",
                            partante === p.id ? "part" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          aria-label={nomDeLaPiece(p)}
                          onClick={() => setChoisie(choisie === p.id ? null : p.id)}
                        >
                          <ApercuDePiece pieceId={p.id} className="mini" />
                          {exclues.includes(p.id) ? (
                            <span className="bg">
                              <Icone d={G.prive} />
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                    {choisie ? (
                      <div className="menu">
                        <button
                          type="button"
                          onClick={() =>
                            setExclues((e) =>
                              e.includes(choisie)
                                ? e.filter((x) => x !== choisie)
                                : [...e, choisie],
                            )
                          }
                        >
                          {exclues.includes(choisie)
                            ? t("pme.capture.menu.societe")
                            : t("pme.capture.menu.vous")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void navigate({
                              to: "/pme/piece/$pieceId",
                              params: { pieceId: choisie },
                            })
                          }
                        >
                          {t("pme.capture.menu.ouvrir")}
                        </button>
                        {supprimer ? (
                          <button
                            type="button"
                            className="sup"
                            disabled={supprimer.isPending}
                            onClick={() => {
                              setPartante(choisie);
                              supprimer.mutate();
                            }}
                          >
                            {t("pme.capture.menu.supprimer")}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : null}

                {enAttente.length > 0 ? (
                  <div className="flag">
                    <i />
                    <span>{t("pme.capture.file.attente", { count: enAttente.length })}</span>
                  </div>
                ) : null}
                {abandons.map((e) => (
                  <div key={e.cle} className="flag" role="status" data-abandon-en-attente>
                    <i />
                    <span>{t("pme.file.etat.abandon")}</span>
                    <button
                      type="button"
                      onClick={() => abandonner(e.cle)}
                      className="min-h-[44px] shrink-0 px-2 text-[11px] font-medium uppercase tracking-wider"
                    >
                      {t("pme.file.abandonner")}
                    </button>
                  </div>
                ))}
                {refusees.map((e) => (
                  <div key={e.cle} className="flag" role="alert" data-refusee>
                    <i />
                    <span>
                      {t("pme.file.etat.echec_definitif", {
                        raison: direUnRefus(e.derniereErreur ?? ""),
                      })}
                    </span>
                    {repriseRefusee(e) ? null : (
                      <button
                        type="button"
                        onClick={() => abandonner(e.cle)}
                        className="min-h-[44px] shrink-0 px-2 text-[11px] font-medium uppercase tracking-wider"
                      >
                        {t("pme.file.abandonner")}
                      </button>
                    )}
                  </div>
                ))}

                {lot.length > 0 ? (
                  <div className="go">
                    <button
                      type="button"
                      className="pr"
                      onClick={() => {
                        setFige(lot.map((p) => p.id));
                        setEtape(1);
                      }}
                    >
                      {t("pme.capture.repondre", { count: lot.length })}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </>
        ) : null}

        {/* ═════════════════════════════════ 1 · POUR QUI ? — avant la lecture
            B6 : une pièce personnelle n'est jamais lue. La question se pose donc
            avant : la poser après, c'était débiter le quota de la société pour
            un papier qui ne la regarde pas. Un toucher répond et avance. */}
        {!plusTard && etape === 1 && rayonner ? (
          <RayonsPrives
            aSoi={rayonsASoi(
              (rangements.lecture.data ?? []).map((r) => r.rayon),
              locale,
            )}
            occupe={garder.isPending || rangements.ranger.isPending}
            onChoisir={(rayon, nom) => {
              setDest("prive");
              rangements.ranger.mutate(
                { ids: lot.map((p) => p.id), rayon, nom },
                {
                  onSuccess: () => garder.mutate(lot, { onSuccess: () => setEtape(8) }),
                  onError: (e) =>
                    setErreur(
                      texteDeLErreur(e, "routes/_authenticated/pme.capturer", t("common.error")),
                    ),
                },
              );
            }}
            onSociete={() => {
              setRayonner(false);
              setOu("societe");
            }}
          />
        ) : null}

        {!plusTard && etape === 1 && !rayonner ? (
          <>
            <div className="c-tete">
              <h1 className="c-titre">{t("pme.capture.dest.titre")}</h1>
              <Aide
                titre={t("pme.capture.dest.titre")}
                paragraphes={[
                  { texte: t("pme.capture.dest.s") },
                  { texte: t("pme.capture.dest.prive.flag") },
                ]}
              />
            </div>
            <p className="c-sous">{t("pme.capture.lot.nonLues", { count: lot.length })}</p>

            {/*
             * Planche 5 (7 novembre 2026) : avec plusieurs sociétés, la société
             * ouverte est déjà choisie, les autres se cherchent (nom ou
             * matricule) ou se reprennent dans les récentes ; puis « Où la
             * ranger » et « Continuer ». Avec une seule société, rien ne
             * change : les deux grandes cartes, un toucher.
             */}
            {pme.dossiers.length > 1 ? (
              <>
                <PourQuiSociete
                  societes={pme.dossiers}
                  ouverte={pme.tenantId}
                  onChoisir={(id) => pme.choisirDossier(id)}
                />
                <p className="pq-grp">{t("pme.capture.dest.ou")}</p>
                <div className="pq-ou" role="radiogroup" aria-label={t("pme.capture.dest.ou")}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={ou === "societe"}
                    onClick={() => setOu("societe")}
                  >
                    <b>{t("pme.capture.dest.societe")}</b>
                    <span>{t("pme.capture.dest.societe.court")}</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={ou === "prive"}
                    onClick={() => setOu("prive")}
                  >
                    <b>{t("pme.capture.dest.prive")}</b>
                    <span>{t("pme.capture.dest.prive.court")}</span>
                  </button>
                </div>
                <div className="go">
                  <button
                    type="button"
                    className="pr"
                    disabled={garder.isPending}
                    onClick={() => {
                      if (ou === "societe") {
                        setDest("societe");
                        setEtape(2);
                      } else {
                        setRayonner(true);
                      }
                    }}
                  >
                    {t("pme.capture.continuer")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={lotDemande.pour === "moi" ? "c-carte" : "c-carte acc"}
                  onClick={() => {
                    setDest("societe");
                    setEtape(2);
                  }}
                >
                  <svg viewBox="0 0 24 24" className="g" aria-hidden>
                    <path d="M4 21V7l8-4 8 4v14M9 21v-5h6v5M8 10h1M15 10h1M8 13.5h1M15 13.5h1" />
                  </svg>
                  <b>{t("pme.capture.dest.societe")}</b>
                  <span>{t("pme.capture.dest.societe.court")}</span>
                </button>
                <button
                  type="button"
                  className={lotDemande.pour === "moi" ? "c-carte acc" : "c-carte"}
                  disabled={garder.isPending}
                  onClick={() => setRayonner(true)}
                >
                  <Icone d={G.prive} />
                  <b>{t("pme.capture.dest.prive")}</b>
                  <span>{t("pme.capture.dest.prive.court")}</span>
                </button>
              </>
            )}
          </>
        ) : null}

        {/* ══════════════════════════════════════ 2 · LIRE MAINTENANT ?
            Tout est coché : décocher est plus court que cocher, et ce qu'on
            décoche reste chez soi, non lu, sans rien coûter. Le compte dit ce
            que le geste coûte, avant de le faire. */}
        {!plusTard && etape === 2 ? (
          <>
            <h1 className="c-titre">{t("pme.capture.choix.titre")}</h1>
            <p className="c-sous">{t("pme.capture.choix.retirer")}</p>
            <div className="c-grille">
              {lot.map((p) => {
                const gardee = exclues.includes(p.id);
                return (
                  <button
                    type="button"
                    key={p.id}
                    className={gardee ? "c-vg off" : "c-vg"}
                    aria-pressed={!gardee}
                    aria-label={nomDeLaPiece(p)}
                    onClick={() =>
                      setExclues((e) => (gardee ? e.filter((x) => x !== p.id) : [...e, p.id]))
                    }
                  >
                    <ApercuDePiece pieceId={p.id} />
                    <span className="coche" aria-hidden>
                      <Icone d={G.ok} />
                    </span>
                  </button>
                );
              })}
            </div>

            {/*
             * Le bouton n'est jamais barré par le plafond : c'est la base qui
             * refuse la lecture de trop, et une pièce refusée reste là,
             * intacte, non lue.
             */}
            {restantes !== null && restantes < retenues.length ? (
              <div className="flag">
                <i />
                <span>
                  {t("pme.capture.choix.plafond", {
                    count: restantes,
                    cochees: retenues.length,
                  })}
                </span>
              </div>
            ) : null}

            <p className="c-compte">
              {t("pme.capture.choix.compte", { count: retenues.length, reste: resteDit })}
            </p>
            <div className="go">
              <button
                type="button"
                className="pr"
                disabled={retenues.length === 0 || lire.isPending}
                onClick={() => lire.mutate()}
              >
                {lire.isPending
                  ? t("common.loading")
                  : t("pme.capture.choix.lireCourt", { count: retenues.length })}
              </button>
              <button type="button" className="sc" onClick={() => setPlusTard(true)}>
                {t("pme.capture.plusTardCourt")}
              </button>
            </div>
          </>
        ) : null}

        {/* ══════════════════════════════════════════════════ 3 · JE LIS
            Ce qui s'affiche est l'état réel de chaque pièce, redemandé tant
            qu'une tourne. On peut vérifier la première sans attendre les
            autres, ou revenir à l'accueil : la lecture continue. */}
        {!plusTard && etape === 3 ? (
          <>
            {/* Planche 11 : l'anneau tourne tant qu'elle lit, se pose quand c'est lu. */}
            <div className="c-malica" data-lit={retenues.some(lectureEnSuspens) || undefined}>
              <span className="anneau">
                <img src={portraitMalica} alt="Malica" width={620} height={620} />
              </span>
              <h1>
                {retenues.some(lectureEnSuspens)
                  ? t("pme.capture.lire.q", { count: retenues.length })
                  : t("pme.lecture.bilan", {
                      lues: retenues.filter((p) => seDitLue(issueDeLecture(p), p.alerte)).length,
                      total: retenues.length,
                    })}
              </h1>
            </div>
            <div className="c-liste">
              {retenues.map((p) => {
                /*
                 * L'issue de chaque pièce vient de la base, par la règle du
                 * Socle : lue, en cours, en attente de reprise (ambre, rien à
                 * faire), ou en échec (rouge, avec la raison et le geste).
                 * Aucune information ne se dit par la seule couleur : le mot
                 * est toujours écrit.
                 */
                const issue = issueDeLecture(p);
                const vue = presentation(issue, p.alerte);
                const raison =
                  issue.kind === "refusee"
                    ? libelleDuRefus(issue.motif, t)
                    : vue.raison
                      ? t(vue.raison)
                      : null;
                return (
                  <div key={p.id} className={vue.ton}>
                    <div className="ligne">
                      <span className="vg-lit" data-lit={issue.kind === "en_cours" || undefined}>
                        <ApercuDePiece pieceId={p.id} className="vignette" />
                      </span>
                      <span className="nom">
                        {issue.kind === "en_cours" ? (
                          // Planche 11 : ce qu'elle fait, au lieu de « non lue · en cours ».
                          <LectureEnCours
                            demandeLe={p.lecture?.demandeLe ?? p.createdAt}
                            // Le type LU par le serveur (une relecture) d'abord, sinon le déclaré.
                            typeDeDocument={p.typeLuDocument ?? p.typeDeDocument}
                          />
                        ) : (
                          <>
                            <b>{nomDeLaPiece(p)}</b>
                            {raison ? <small>{raison}</small> : null}
                          </>
                        )}
                      </span>
                      {issue.kind === "en_cours" ? null : <span className="et">{t(vue.mot)}</span>}
                    </div>
                    {issue.kind === "lue" ? (
                      <ValeursTrouvees
                        valeurs={[
                          ...(p.dateDocument
                            ? [
                                {
                                  cle: t("pme.lecture.trouve.date"),
                                  // L'année se dit : « 01/02 » ne dit pas laquelle (OCR-38).
                                  v: jourDeLaPiece(p.dateDocument, locale),
                                },
                              ]
                            : []),
                          ...(p.total !== null
                            ? [
                                {
                                  cle: t("pme.lecture.trouve.total"),
                                  v: `${montant(p.total, locale)} ${p.devise ?? pme.currency}`,
                                },
                              ]
                            : []),
                        ]}
                      />
                    ) : null}
                    {vue.geste ? (
                      /*
                       * Le geste principal suit la cause, et vient en premier : la photo en
                       * cause, la reprendre ; le lecteur en cause (ou une cause inconnue),
                       * relire. L'autre geste reste offert, en second.
                       */
                      <div className="gestes">
                        {vue.geste === "reprendre" ? reprendre(p, "pr") : null}
                        <button
                          type="button"
                          className={vue.geste === "reprendre" ? "sc" : "pr"}
                          disabled={lireNeuves.isPending}
                          onClick={() => lireNeuves.mutate([p.id])}
                        >
                          {t(vue.geste === "lire" ? "pme.read.run" : "pme.lecture.relire")}
                        </button>
                        {vue.geste === "relire" ? reprendre(p, "sc") : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <div className="go">
              {lues.length > 0 ? (
                <button type="button" className="pr" onClick={() => setEtape(4)}>
                  {t("pme.capture.lire.verifier")}
                </button>
              ) : null}
              <button type="button" className="sc" onClick={() => void navigate({ to: "/pme" })}>
                {t("pme.capture.lire.accueil")}
              </button>
            </div>
          </>
        ) : null}

        {/* ═══════════════════════════════════════════ 4 · VÉRIFIER, UNE À UNE
            La vraie page, le montant, quatre lignes. Chaque ligne se corrige sur
            le dossier de la pièce, où `capture.preciser` vit (R7 : une précision
            s'ajoute, elle n'écrase jamais). */}
        {!plusTard && etape === 4 && enVerification ? (
          <div className="bp-verifier">
            <div className="c-piece">
              <button
                type="button"
                className="c-grande"
                aria-label={t("pme.piece.voir")}
                onClick={() =>
                  void navigate({
                    to: "/pme/piece/$pieceId",
                    params: { pieceId: enVerification.id },
                  })
                }
              >
                <ApercuDePiece pieceId={enVerification.id} />
              </button>
              <div className="qui">
                {enVerification.typeLu ? (
                  // Un type lu hors facture se nomme (procès-verbal, relevé…) : jamais achat ni vente.
                  <span className="k">
                    {libelleDuTypeLu(enVerification.typeLuDocument) ?? enVerification.typeLu}
                  </span>
                ) : enVerification.kind ? (
                  <span className="k">{t(CLE_DU_TYPE[enVerification.kind])}</span>
                ) : null}
                <h1>{nomDeLaPiece(enVerification)}</h1>
                {enVerification.total !== null ? (
                  <span className="mt">
                    {montant(enVerification.total, locale)}{" "}
                    <u>{enVerification.devise ?? pme.currency}</u>
                  </span>
                ) : null}
              </div>
            </div>
            {typeAPreciser ? (
              <div className="go">
                <button
                  type="button"
                  className="pr"
                  disabled={retyper.isPending}
                  onClick={() => setChoisirLeType(true)}
                >
                  {retyper.isPending ? t("common.loading") : t("pme.verif.direLeType")}
                </button>
              </div>
            ) : (
              <DetailDeLaPiece
                pieceId={enVerification.id}
                piece={enVerification}
                devise={pme.currency}
                jour={jour}
                libelleDuType={libelleDuTypeLu(enVerification.typeLuDocument)}
                aVerifier={casesAVerifier}
                onCorriger={() =>
                  void navigate({
                    to: "/pme/piece/$pieceId",
                    params: { pieceId: enVerification.id },
                  })
                }
              />
            )}
            {choisirLeType ? (
              <QuestionDuType
                documents={[nomDeLaPiece(enVerification)]}
                actuel={{
                  typeDeDocument: enVerification.typeDeDocument,
                  kind: enVerification.kind,
                }}
                sensAuCabinet={monCabinet.data?.tientLesLivres ?? false}
                mode="correction"
                onRepondre={(code, sens, grille) => {
                  setChoisirLeType(false);
                  retyper.mutate({
                    code,
                    ...(grille ? { grille } : {}),
                    ...(sens ? { sens } : {}),
                  });
                }}
                onAnnuler={() => setChoisirLeType(false)}
              />
            ) : null}
            <div className="go">
              {/*
               * « C'est bon » ne s'offre pas sur un total absent ni sur une pièce où rien n'a
               * été lu ; sur une valeur que rien ne prouve, seulement après confirmation.
               */}
              <GardeDuBon
                pieceId={enVerification.id}
                alerte={enVerification.alerte}
                derniere={verifiee + 1 >= lues.length}
                casesAVerifier={casesAVerifier.size}
                jugement={
                  jugementEnVerification.isSuccess
                    ? "connu"
                    : jugementEnVerification.isError
                      ? "echec"
                      : "en_cours"
                }
                onReessayer={() => void jugementEnVerification.refetch()}
                onBon={() => {
                  setConfirmees((avant) => new Set(avant).add(enVerification.id));
                  if (verifiee + 1 < lues.length) setVerifiee(verifiee + 1);
                  else setEtape(5);
                }}
                onPasser={() =>
                  verifiee + 1 < lues.length ? setVerifiee(verifiee + 1) : setEtape(5)
                }
              />
              {aRelire.length > 0 ? (
                <button
                  type="button"
                  className="sc"
                  disabled={lireNeuves.isPending}
                  onClick={() => lireNeuves.mutate(aRelire)}
                >
                  {t("common.reessayer")}
                </button>
              ) : null}
              <button
                type="button"
                className="sc"
                disabled={pme.capturing || lireNeuves.isPending}
                onClick={() => {
                  setARemplacer(enVerification.id);
                  pme.reprendreLaPhoto({
                    id: enVerification.id,
                    vis: enVerification.vis,
                    ensuite: "lot",
                  });
                }}
              >
                {t("pme.verifie.corriger")}
              </button>
            </div>
          </div>
        ) : null}

        {/* ═══════════════════════════════ 5 · LES QUESTIONS, UNE PAR ÉCRAN
            Seulement s'il y en a : sinon l'étape passe seule. Le seuil est une
            politique de l'entreprise : la question se pose, elle ne se tranche
            pas toute seule. */}
        {!plusTard && etape === 5 ? (
          courante ? (
            <>
              <Dit
                q={t("pme.capture.q.q", {
                  famille: libelleFamille(courante.familleCode),
                  montant: montant(courante.observed, locale),
                  devise: pme.currency,
                })}
                s={t("pme.capture.q.s", {
                  base: montant(courante.baseline, locale),
                  devise: pme.currency,
                })}
              />
              <div className="opt">
                <Opt
                  ic={G.ok}
                  titre={t("pme.capture.q.exceptionnel")}
                  sous={t("pme.capture.q.exceptionnel.sous")}
                  onClick={() => repondre.mutate("exceptionnel")}
                  off={repondre.isPending}
                />
                <Opt
                  ic={G.horl}
                  titre={t("pme.capture.q.aVerifier")}
                  sous={t("pme.capture.q.aVerifier.sous")}
                  onClick={() => repondre.mutate("a_verifier")}
                  off={repondre.isPending}
                />
              </div>
              <p className="foot">
                {t("pme.capture.q.position", { n: rang + 1, total: aRepondre.length })}
              </p>
              <div className="go">
                <button
                  type="button"
                  className="pr"
                  onClick={() =>
                    rang + 1 < aRepondre.length ? setQuestion(rang + 1) : setEtape(6)
                  }
                >
                  {t("pme.capture.continuer")}
                </button>
                <button type="button" className="sc" onClick={() => setEtape(6)}>
                  {t("pme.capture.plusTardCourt")}
                </button>
              </div>
            </>
          ) : (
            <Attente
              echec={questions.isError}
              reessayer={() => void questions.refetch()}
              continuer={() => setEtape(6)}
            />
          )
        ) : null}

        {/* ══════════════════════════════════════════ 6 · CE QUI ATTEND SA DATE
            Seulement s'il y en a. C'est la date qui décide de la TVA, et elle
            ne se choisit pas à la place de quelqu'un : le geste est sur le
            dossier de la pièce. */}
        {!plusTard && etape === 6 ? (
          vide6 || !sansDate.isSuccess ? (
            <Attente
              echec={sansDate.isError}
              reessayer={() => void sansDate.refetch()}
              continuer={() => setEtape(7)}
            />
          ) : (
            <>
              <Dit
                q={t("pme.capture.dates.q", { count: sansDate.data?.pieces ?? 0 })}
                s={t("pme.capture.dates.s")}
              />
              {(sansDate.data?.totalHt ?? null) !== null ? (
                <div className="flag">
                  <i />
                  <span>
                    {t("pme.capture.dates.flag", {
                      montant: montant(sansDate.data!.totalHt, locale),
                      devise: pme.currency,
                    })}
                    {sansDate.data!.piecesSansCours > 0
                      ? ` ${t("pme.charges.sansDate.horsDuTotal", { count: sansDate.data!.piecesSansCours })}`
                      : null}
                  </span>
                </div>
              ) : null}
              {aEnvoyer.filter((p) => p.dateDocument === null).length > 0 ? (
                <div className="lu">
                  {aEnvoyer
                    .filter((p) => p.dateDocument === null)
                    .map((p) => (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() =>
                          void navigate({ to: "/pme/piece/$pieceId", params: { pieceId: p.id } })
                        }
                      >
                        <span className="k">{t("pme.capture.dates.sansDate")}</span>
                        <span className="v am">{nomDeLaPiece(p)}</span>
                        <span className="ed">{t("pme.capture.dates.dater")}</span>
                      </button>
                    ))}
                </div>
              ) : null}
              <div className="go">
                <button type="button" className="pr" onClick={() => setEtape(7)}>
                  {t("pme.capture.continuer")}
                </button>
              </div>
            </>
          )
        ) : null}

        {/* ═══════════════════════════════════════════ 7 · DÉJÀ PAYÉES ?
            Une réponse pour tout le lot : un mois d'achats au comptoir est
            presque toujours d'un seul moyen. Le montant n'est pas retapé — le
            Socle prend celui de chaque pièce. « Pas encore » passe à la fin :
            chaque pièce garde son règlement ouvert, sur sa fiche. */}
        {!plusTard && etape === 7 ? (
          <>
            <h1 className="c-titre">{t("pme.capture.pay.titre", { count: aRegler.length })}</h1>
            <p className="c-sous">
              {t("pme.capture.pay.seReglent", { count: aRegler.length, total: aEnvoyer.length })}
            </p>
            {aRegler.length < aEnvoyer.length ? (
              <div className="lu">
                {aEnvoyer.map((p) => (
                  <div key={p.id}>
                    <span className="k">
                      {typesDeDocument.find((x) => x.code === typeDeLaPiece(p))?.libelle ?? null}
                    </span>
                    <span className="v">
                      {aRegler.includes(p)
                        ? nomDeLaPiece(p)
                        : `${nomDeLaPiece(p)} · ${t("pme.capture.pay.rienARegler")}`}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="c-seg">
              <button
                type="button"
                aria-pressed={payeOui}
                className={payeOui ? "on" : undefined}
                onClick={() => setPayeOui(true)}
              >
                {t("pme.capture.pay.oui")}
              </button>
              <button type="button" onClick={() => setEtape(8)}>
                {t("pme.capture.pay.pasEncore")}
              </button>
            </div>

            {payeOui ? (
              <>
                <div className="c-puces" role="group" aria-label={t("pme.paiement.moyen")}>
                  {moyensPayes.map((m) => (
                    <button
                      type="button"
                      key={m.code}
                      aria-pressed={moyen === m.code}
                      className={moyen === m.code ? "on" : undefined}
                      onClick={() => {
                        setMoyen(m.code);
                        setReference("");
                      }}
                    >
                      {m.libelle}
                    </button>
                  ))}
                </div>
                {/* La référence n'est demandée que si le référentiel l'exige. */}
                {moyenChoisi?.exigeReference === true ? (
                  <div className="ch">
                    <span className="t">{t("pme.capture.pay.referenceLabel")}</span>
                    <input
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                      aria-label={t("pme.capture.pay.reference.aria")}
                    />
                  </div>
                ) : null}
                {exigeTalon ? <p className="c-sous">{t("pme.capture.pay.talon")}</p> : null}
                <div className="go">
                  <button
                    type="button"
                    className="pr"
                    disabled={moyen === null || payer.isPending}
                    onClick={() => payer.mutate()}
                  >
                    {payer.isPending ? t("common.loading") : t("pme.capture.pay.enregistrer")}
                  </button>
                </div>
              </>
            ) : null}
          </>
        ) : null}

        {/* ══════════════════════════════════════════════════════ 8 · LA FIN
            Deux boutons de même poids. La transmission est une DÉCISION, prise
            ici, quand le verdict de la lecture existe — et pas à la photo. */}
        {/* ════════════════════════════════════════════ 8 · ENVOYÉ
            Plein écran, comme sur la fiche : qui les a reçues, depuis quand,
            et ce qui est resté — nommé (maquette du 27 octobre 2026). */}
        {!plusTard &&
        etape === 8 &&
        !finPrivee &&
        destination &&
        envoiDuLot &&
        envoiDuLot.parties.length > 0
          ? (() => {
              const qui = envoiVers.quiPour(destination);
              const parties = retenues.filter((p) => envoiDuLot.parties.includes(p.id));
              const restees = envoiDuLot.restees.flatMap((r) => {
                const p = retenues.find((x) => x.id === r.id);
                return p ? [{ ...p, refus: r.refus }] : [];
              });
              const derniere = parties
                .map((p) => partieLeVers(p, destination))
                .filter((d): d is string => Boolean(d))
                .sort()
                .at(-1);
              const quand = derniere ? momentDeLEnvoi(derniere, locale).quand : null;
              const seule = parties.length === 1 && restees.length === 0 ? parties[0]! : null;
              return (
                <EcranEnvoye
                  titre={
                    seule
                      ? t("envoi.titre")
                      : restees.length > 0
                        ? t("envoi.lot.titre", {
                            count: parties.length,
                            total: parties.length + restees.length,
                          })
                        : t("envoi.lot.tout", { count: parties.length })
                  }
                  quoi={
                    !quand
                      ? t("pme.capture.fin.transmises", { count: parties.length })
                      : seule
                        ? t("envoi.piece.chez", {
                            piece: seule.emetteur ?? t("envoi.piece.sansNom"),
                            qui,
                            quand,
                          })
                        : envoiVers.quoiDuLot(destination, parties.length, quand)
                  }
                  suite={
                    aRepondre.length > 0
                      ? t("pme.capture.fin.questions", { count: aRepondre.length })
                      : seule
                        ? envoiVers.suite(destination)
                        : null
                  }
                  trace={
                    derniere ? envoiVers.trace(destination, jourEtMois(derniere, locale)) : null
                  }
                  restees={{
                    titre: t("envoi.lot.restee", { count: restees.length }),
                    ouvrir: t("envoi.reessayer"),
                    liste: restees.map((p) => ({
                      id: p.id,
                      nom: p.emetteur ?? t("envoi.piece.sansNom"),
                      raison: p.refus ?? t("envoi.lot.restee.raison"),
                      ouvrir: () => envoyer.mutate(duLot([p.id])),
                    })),
                  }}
                  principale={{ libelle: t("envoi.suivante"), action: recommencer }}
                  secondaire={
                    seule
                      ? {
                          libelle: t("envoi.voir"),
                          action: () =>
                            void navigate({
                              to: "/pme/piece/$pieceId",
                              params: { pieceId: seule.id },
                              search: { onglet: "suivi" },
                            }),
                        }
                      : {
                          libelle: t("envoi.lot.voir", { count: parties.length }),
                          action: () => void navigate({ to: "/pme/list" }),
                        }
                  }
                />
              );
            })()
          : null}

        {!plusTard && etape === 8 && !finPrivee ? (
          <>
            <div className="c-ok">
              <span className="rond">
                <Icone d={G.ok} />
              </span>
              <h1>{t("pme.capture.fin.lues", { count: aEnvoyer.length })}</h1>
              {restantes !== null ? (
                <p>{t("pme.capture.fin.reste", { count: restantes })}</p>
              ) : null}
            </div>
            <div className="fin">
              {exclues.length > 0 ? (
                <Fin>{t("pme.capture.fin.gardees", { count: exclues.length })}</Fin>
              ) : null}
              {lues.length > aEnvoyer.length ? (
                <Fin am>
                  {t("pme.capture.fin.aRevoir", { count: lues.length - aEnvoyer.length })}
                </Fin>
              ) : null}
              {paye && moyenChoisi ? (
                <Fin>
                  {exigeTalon
                    ? t("pme.capture.fin.reglePar.talon", { moyen: moyenChoisi.libelle })
                    : t("pme.capture.fin.reglePar", { moyen: moyenChoisi.libelle })}
                </Fin>
              ) : (
                <Fin am>{t("pme.capture.fin.moyenADire")}</Fin>
              )}
              {paye && aReglerSurLaFiche > 0 ? (
                <Fin am>{t("pme.capture.fin.surSaFiche", { count: aReglerSurLaFiche })}</Fin>
              ) : null}
              {aRepondre.length > 0 ? (
                <Fin am>{t("pme.capture.fin.questions", { count: aRepondre.length })}</Fin>
              ) : null}
              {transmis === true ? (
                <Fin>{t("pme.capture.fin.transmises", { count: aEnvoyer.length })}</Fin>
              ) : transmis === false ? (
                <Fin>{t("pme.capture.fin.conservees", { count: aEnvoyer.length })}</Fin>
              ) : null}
            </div>

            {transmis === null ? (
              destination && aEnvoyer.some(envoyer.reste) ? (
                <div className="c-envoi">
                  <b>
                    {destination === "proprietaire"
                      ? t("pme.capture.fin.envoyer.q.proprietaire", { count: aEnvoyer.length })
                      : t("pme.capture.fin.envoyer.q", { count: aEnvoyer.length })}
                  </b>
                  {envoiDuLot && envoiDuLot.parties.length === 0 ? (
                    /* Rien n'est parti : une phrase, et réessayer. */
                    <PasEncoreParti
                      qui={envoiVers.quiPour(destination)}
                      reessayer={() => envoyer.mutate(duLot(envoiDuLot.restees.map((r) => r.id)))}
                      enCours={envoyer.isPending}
                    />
                  ) : (
                    <div className="deux">
                      <button
                        type="button"
                        disabled={terminer.isPending || envoyer.isPending}
                        onClick={() => terminer.mutate(false)}
                      >
                        {aEnvoyer.some(garder.peut)
                          ? t("pme.capture.fin.garder")
                          : t("pme.capture.fin.terminer")}
                      </button>
                      <button
                        type="button"
                        className="pr"
                        disabled={terminer.isPending || envoyer.isPending}
                        onClick={() => envoyer.mutate(aEnvoyer)}
                      >
                        {envoyer.isPending ? t("common.loading") : t("pme.capture.fin.envoyer")}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="go">
                  <button
                    type="button"
                    className="pr"
                    disabled={terminer.isPending}
                    onClick={() => terminer.mutate(false)}
                  >
                    {t("pme.capture.fin.terminer")}
                  </button>
                </div>
              )
            ) : (
              <div className="go">
                <button type="button" className="pr" onClick={recommencer}>
                  {t("pme.capture.fin.suivante")}
                </button>
                <button
                  type="button"
                  className="sc"
                  onClick={() => void navigate({ to: "/pme/list" })}
                >
                  {t("pme.capture.fin.voirPieces")}
                </button>
              </div>
            )}
          </>
        ) : null}

        {/* ═══════════════════════════════════════ 8bis · LA FIN, CHEZ VOUS
            Rien n'a été lu, et c'est le propos : quota intact, invisible. */}
        {!plusTard && etape === 8 && finPrivee ? (
          <>
            <div className="c-ok">
              <span className="rond">
                <Icone d={G.prive} />
              </span>
              <h1>{t("pme.capture.prive.q")}</h1>
              <p>
                {restantes === null
                  ? t("pme.capture.prive.intactes", { count: lot.length })
                  : t("pme.capture.prive.intactes.reste", {
                      count: lot.length,
                      reste: restantes,
                    })}
              </p>
            </div>
            <div className="go">
              <button type="button" className="pr" onClick={recommencer}>
                {t("pme.capture.fin.suivante")}
              </button>
              <button
                type="button"
                className="sc"
                onClick={() => void navigate({ to: "/pme/coffre" })}
              >
                {t("pme.capture.prive.voirPapiers")}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
