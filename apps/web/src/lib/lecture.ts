/**
 * La lecture des pièces, vue des écrans — un seul endroit.
 *
 * 24 octobre 2026, parcours validé par Wissem : la lecture se fait tout de
 * suite ou plus tard, pour plusieurs pièces choisies, et « rien ne dit que la
 * lecture casse » ne doit plus être vrai. L'accueil, la bibliothèque, l'écran
 * « À lire », la capture et la fiche lisent tous l'issue d'une pièce par
 * `issueDeLecture` (Socle) et ses mots par les tables ci-dessous — trois
 * copies d'une règle divergent au premier changement.
 */
import type { AlerteDeLecture } from "@malica/socle/alerte-de-lecture";
import {
  demandeUnGeste,
  issueDeLecture,
  type CodeDeLecture,
  type IssueDeLecture,
} from "@malica/socle/issue-de-lecture";
import type { MessageKey } from "@malica/socle/messages";
import type { PieceLue } from "@malica/socle/ports/repositories";
import { statutPme, TON_PME, type StatutPme } from "@malica/socle/statut-d-envoi";

import { CLE_DE_L_ALERTE } from "./garde-de-verification";

/**
 * Le rythme auquel un écran redemande l'état d'une lecture qui tourne.
 * Réglage d'affichage, pas règle métier (R4) : un seul, pour tous les écrans.
 */
export const SUIVI_DE_LECTURE_MS = 3_000;

const plusRecenteDAbord = (x: PieceLue, y: PieceLue) => y.createdAt.localeCompare(x.createdAt);

/**
 * À lire = capturée, jamais demandée (ou rien en cours), pas gardée pour soi
 * (la question a été tranchée) et pas refusée (un refus a son motif, ailleurs).
 * Une pièce dont la lecture a ÉCHOUÉ n'est pas « à lire » : elle attend un
 * geste précis, et `piecesEnEchec` la porte. La plus récente d'abord.
 */
type LigneDeLaListe = Pick<
  PieceLue,
  "vis" | "status" | "gardeeLe" | "suivi" | "circuit" | "comptabilite"
>;

/**
 * Une pièce, au sens qu'on compte : ni un reçu ou un justificatif qui
 * accompagne, ni un document joint à sa pièce (G8, 13 novembre 2026). La
 * comptabilité les écarte par la même règle (`EST_JOINTE`) : un seul critère.
 */
export const estUnePiece = (p: {
  readonly accompagne?: boolean | undefined;
  readonly jointe?: boolean | undefined;
}): boolean => !p.accompagne && !p.jointe;

/**
 * Ce qui se compte d'une liste : les pièces, pas leurs documents. La même règle pour la société
 * et pour la bibliothèque du cabinet (23 décembre 2026).
 */
export function piecesCompteesDe<
  T extends { readonly accompagne?: boolean | undefined; readonly jointe?: boolean | undefined },
>(liste: readonly T[]): T[] {
  return liste.filter(estUnePiece);
}

/**
 * Les pièces qu'une société sans comptabilité n'a jamais remises : les siennes
 * (jamais l'espace privé), les pièces et non leurs documents joints, que
 * aucun export n'a encore remises (G5, « À exporter »).
 */
export function piecesAExporter<
  T extends Pick<PieceLue, "accompagne" | "jointe" | "vis" | "remiseLe">,
>(liste: readonly T[]): T[] {
  return piecesCompteesDe(liste.filter((p) => p.vis !== "personnel" && !p.remiseLe));
}

/** Le jour du dernier export qui a remis une de ces pièces (« Remis le … ») ; `null` : aucun. */
export function derniereRemise(liste: ReadonlyArray<Pick<PieceLue, "remiseLe">>): string | null {
  let dernier: string | null = null;
  for (const p of liste)
    if (p.remiseLe && (dernier === null || p.remiseLe > dernier)) dernier = p.remiseLe;
  return dernier;
}

/** Le statut d'une pièce de la liste, côté PME (« Malica sans blocage », §2). */
export function statutDeLaPieceLue(p: LigneDeLaListe): StatutPme {
  return statutPme({
    vis: p.vis,
    status: p.status,
    gardeeLe: p.gardeeLe ?? null,
    suivi: p.suivi ?? null,
    circuit: p.circuit ?? null,
    comptabilite: p.comptabilite ?? null,
  });
}

/**
 * Ce qui attend la personne — l'ambre de son statut : une pièce lue à
 * envoyer, ou revenue du cabinet. Jamais une pièce à « confirmer » : la PME
 * ne confirme plus rien (« Malica sans blocage », 28 octobre 2026). La
 * rangée « Ce que j'ai préparé » de l'accueil et le filtre « À vous » de la
 * bibliothèque, où mène son « Tout voir », lisent cette seule règle.
 */
export function attendLaPersonne(p: LigneDeLaListe): boolean {
  return p.status !== "capturee" && TON_PME[statutDeLaPieceLue(p)] === "am";
}

export function piecesALire(pieces: readonly PieceLue[]): PieceLue[] {
  return (
    pieces
      // Un reçu ou un justificatif accompagne une pièce : la lecture le refuse,
      // l'écran ne le propose donc pas (25 octobre 2026).
      // Un document joint part avec sa pièce, sans lecture (planche 3).
      // Une déclaration déposée par la comptabilité se consulte (27 décembre 2026).
      .filter(
        (p) =>
          !p.gardeeLe &&
          !p.accompagne &&
          !p.jointe &&
          !p.declaration &&
          issueDeLecture(p).kind === "a_lire",
      )
      .sort(plusRecenteDAbord)
  );
}

/** Les pièces dont la lecture a échoué et qui attendent un geste. */
export function piecesEnEchec(pieces: readonly PieceLue[]): PieceLue[] {
  return pieces
    .filter((p) => !p.gardeeLe && demandeUnGeste(issueDeLecture(p)))
    .sort(plusRecenteDAbord);
}

/** Une lecture tourne encore, ou attend sa reprise : l'écran redemande. */
export function lectureEnSuspens(p: PieceLue): boolean {
  const k = issueDeLecture(p).kind;
  return k === "en_cours" || k === "attente";
}

/** La raison, en une ligne : sous le nom de la pièce, dans une liste. */
const RAISON_COURTE: Record<CodeDeLecture, MessageKey> = {
  "lecture.illisible": "pme.lecture.court.illisible",
  "lecture.vide": "pme.lecture.court.vide",
  "lecture.trop_dense": "pme.lecture.court.tropDense",
  "lecture.trop_longue": "pme.lecture.court.tropLongue",
  "lecture.format_illisible": "pme.lecture.court.formatIllisible",
  "lecture.lecteur_indisponible": "pme.lecture.court.lecteurIndisponible",
  "lecture.page_muette": "pme.lecture.court.pageMuette",
  "lecture.pdf_illisible": "pme.lecture.court.pdfIllisible",
  "lecture.pdf_trop_lourd": "pme.lecture.court.pdfTropLourd",
  "lecture.fichier_absent": "pme.lecture.court.fichierAbsent",
  "lecture.inattendue": "pme.lecture.court.inattendue",
};

/** La raison, en entier, avec le geste à faire : sur la fiche. */
export const RAISON_LONGUE: Record<CodeDeLecture, MessageKey> = {
  "lecture.illisible": "pme.lire.illisible",
  "lecture.vide": "pme.lire.vide",
  "lecture.trop_dense": "pme.lire.tropDense",
  "lecture.trop_longue": "pme.lire.tropLongue",
  "lecture.format_illisible": "pme.lire.formatIllisible",
  "lecture.lecteur_indisponible": "pme.lire.lecteurIndisponible",
  "lecture.page_muette": "pme.lire.pageMuette",
  "lecture.pdf_illisible": "pme.lire.pdfIllisible",
  "lecture.pdf_trop_lourd": "pme.lire.pdfTropLourd",
  "lecture.fichier_absent": "pme.lire.fichierAbsent",
  "lecture.inattendue": "pme.lire.inattendue",
};

/**
 * Comment une issue se montre dans une ligne : son ton (la couleur, toujours
 * doublée d'un mot), son mot, sa raison courte, et le geste proposé.
 *
 * Le `switch` est exhaustif : un état ajouté au Socle sans présentation ne
 * compile pas — c'est ainsi qu'un refus s'affichait « en cours » (revue du
 * 24 octobre 2026). Le refus porte sa raison par `libelleDuRefus`, à part :
 * ce n'est pas une clé, c'est une phrase qui dépend du motif.
 */
export interface PresentationDeLecture {
  ton: "ok" | "ko" | "att" | "neutre";
  mot: MessageKey;
  raison: MessageKey | null;
  /**
   * « reprendre » : la photo est en cause — la reprendre est le geste principal, relire le second.
   * « relire » : la cause n'est pas la photo (ou n'est pas connue) — relire d'abord ; reprendre
   * la photo reste offert, en second (revue du 8 décembre 2026 : « Reprendre la photo » était
   * proposé en premier pour un lecteur tombé).
   */
  geste: "reprendre" | "relire" | "lire" | null;
}

/** Le mot que la fiche d'un type hors facture porte déjà en tête (`etatDeLaTete`) : le même ici. */
const MOT_DE_L_ALERTE: Partial<Record<AlerteDeLecture["code"], MessageKey>> = {
  lue_en_partie: "pme.famille.etat.partielle",
  valeur_a_verifier: "pme.famille.etat.aVerifier",
};

export function presentation(
  i: IssueDeLecture,
  alerte?: AlerteDeLecture | null,
): PresentationDeLecture {
  switch (i.kind) {
    case "lue":
      /*
       * « Lue » ne se dit pas d'une pièce où rien n'a été lu (OCR-26, audit du 1er décembre
       * 2026) : un procès-verbal ou un relevé que la lecture ne prend pas en charge portait
       * le mot « Lue » en vert. Une valeur à vérifier se dit à côté du mot, en ambre.
       */
      if (alerte?.code === "non_lue")
        return {
          ton: "ko",
          mot: "pme.lecture.pasLue",
          raison: CLE_DE_L_ALERTE[alerte.code],
          geste: "relire",
        };
      // Le type reste à dire (aucun choisi à l'import, aucun titre reconnu) : jamais « Lue » à
      // côté de « rien n'a été lu », jamais « non reconnue » (24 décembre 2026, le dirigeant :
      // « jamais une pièce non reconnue »). La personne dit ce que c'est, la pièce se relit.
      if (alerte?.code === "type_non_reconnu")
        return {
          ton: "att",
          mot: "pme.lecture.aPreciser",
          raison: CLE_DE_L_ALERTE[alerte.code],
          geste: null,
        };
      if (alerte)
        return {
          ton: "att",
          mot: MOT_DE_L_ALERTE[alerte.code] ?? "pme.capture.lire.lue",
          raison: CLE_DE_L_ALERTE[alerte.code],
          geste: null,
        };
      return { ton: "ok", mot: "pme.capture.lire.lue", raison: null, geste: null };
    case "en_cours":
      return { ton: "neutre", mot: "pme.capture.travail.en_cours", raison: null, geste: null };
    case "attente":
      return { ton: "att", mot: "pme.lecture.enAttente", raison: raisonCourte(i), geste: null };
    case "a_reprendre":
      return { ton: "ko", mot: "pme.lecture.pasLue", raison: raisonCourte(i), geste: "reprendre" };
    case "echec":
      return { ton: "ko", mot: "pme.lecture.pasLue", raison: raisonCourte(i), geste: "relire" };
    case "refusee":
      return { ton: "ko", mot: "pme.refus.titre", raison: null, geste: null };
    case "a_lire":
      return { ton: "neutre", mot: "pme.refus.attente", raison: null, geste: "lire" };
    default: {
      const jamais: never = i;
      return jamais;
    }
  }
}

/** La ligne d'état d'une pièce non lue : sa raison courte, ou `null`. */
export function raisonCourte(i: IssueDeLecture): MessageKey | null {
  switch (i.kind) {
    case "a_reprendre":
      return RAISON_COURTE[i.code];
    case "echec":
      return i.code ? RAISON_COURTE[i.code] : "pme.lecture.court.echec";
    case "attente":
      return "pme.lecture.court.attente";
    default:
      return null;
  }
}

/**
 * Ce que l'accueil compte de la liste, par la même règle qu'elle
 * (`statutDeLaPieceLue`) : une pièce inscrite avant « Malica sans blocage »,
 * encore `comptabilisee` mais prise en charge, est close ici comme elle est
 * « Prise en charge » dans la liste.
 */
export function avancementDeLaListe(liste: ReadonlyArray<LigneDeLaListe>) {
  const lues = liste.filter((p) => p.status !== "capturee");
  const closes = liste.filter((p) => statutDeLaPieceLue(p) === "prise_en_charge").length;
  return {
    /** Part des pièces prises en charge, de 0 à 1 ; `null` sans pièce. */
    avancement: liste.length === 0 ? null : closes / liste.length,
    enAttente: lues.filter((p) => statutDeLaPieceLue(p) === "a_envoyer").length,
    documentsLus: lues.length,
    documentsNonLus: liste.length - lues.length,
    jamaisRienDepose: liste.length === 0,
    retournees: liste.filter((p) => statutDeLaPieceLue(p) === "retour").length,
    /** Les pièces envoyées ou vues que le cabinet n'a pas encore prises en charge : le mois n'est pas bouclé (UX-18). */
    chezLeCabinet: lues.filter((p) => {
      const statut = statutDeLaPieceLue(p);
      return statut === "envoyee" || statut === "vue";
    }).length,
  };
}

/**
 * L'état que dit l'accueil, UN seul, dont ses deux phrases se dérivent : un
 * retour du cabinet passe avant tout ; puis ce qui reste à envoyer ; « en
 * ordre » seulement quand rien n'attend la personne.
 */
export function etatDeLAccueil(a: {
  /** Faux : la liste des pièces n'est pas lue, et rien ne se dit d'elle (ni « rien encore »). */
  piecesLues?: boolean;
  avancement: number | null;
  enAttente: number;
  retournees: number;
  /**
   * Les échéances passées et non faites (22 novembre 2026). `null` : pas encore lues, ou
   * leur lecture a échoué — on ne sait pas, et « en ordre » ne se dit pas sur ce qu'on ignore.
   */
  enRetard?: number | null;
  /** Les pièces d'une société sans comptabilité qu'aucun export n'a remises. */
  aExporter?: number;
  /** Les pièces chez le cabinet, pas encore prises en charge (recette du 27 novembre 2026, UX-18). */
  chezLeCabinet?: number;
  /** Les pièces déposées que Malica n'a pas encore lues (recette Play du 7 décembre 2026). */
  documentsNonLus?: number;
}):
  | "pieces_a_lire"
  | "vide"
  | "a_regler"
  | "a_envoyer"
  | "en_retard"
  | "a_exporter"
  | "chez_le_cabinet"
  | "en_lecture"
  | "echeances_a_lire"
  | "en_ordre" {
  if (a.piecesLues === false) return "pieces_a_lire";
  if (a.avancement === null) return "vide";
  if (a.retournees > 0) return "a_regler";
  if (a.enAttente > 0) return "a_envoyer";
  // « En ordre » ne se dit pas par-dessus une échéance dépassée ni des pièces à remettre.
  if ((a.enRetard ?? 0) > 0) return "en_retard";
  if ((a.aExporter ?? 0) > 0) return "a_exporter";
  // Recette du 27 novembre 2026 : « novembre est bouclé » avec 2 pièces encore chez le cabinet.
  if ((a.chezLeCabinet ?? 0) > 0) return "chez_le_cabinet";
  // Recette Play, 7 décembre 2026 : « décembre est bouclé » au-dessus de « À lire · 4 ».
  if ((a.documentsNonLus ?? 0) > 0) return "en_lecture";
  // Local, 24 novembre 2026 : « novembre est bouclé » au-dessus d'échéances encore « — ».
  if (a.enRetard === null) return "echeances_a_lire";
  return "en_ordre";
}

/**
 * La pièce est-elle LUE, au sens où l'écran le dit ? Le même état que `presentation` : le bilan
 * « J'ai lu n sur m » compte exactement les pièces dont l'étiquette dit « Lue » (24 décembre
 * 2026 : « J'ai lu 1 sur 1 » au-dessus d'une pièce où rien n'avait été lu).
 */
export function seDitLue(i: IssueDeLecture, alerte?: AlerteDeLecture | null): boolean {
  return presentation(i, alerte).mot === "pme.capture.lire.lue";
}

/**
 * Le type d'une pièce : celui que la lecture a lu sur son titre, sinon celui qui la range
 * (déclaré à l'import ou confirmé). Une seule règle pour le nom, la question du règlement et
 * l'étiquette de type.
 */
export function typeDeLaPiece(p: {
  readonly typeDeDocument?: string | null;
  readonly typeLuDocument?: string | null;
}): string | null {
  return p.typeLuDocument ?? p.typeDeDocument ?? null;
}
