/**
 * Où en est la lecture d'une pièce — UNE règle, pour tous les écrans.
 *
 * ================================================================== POURQUOI
 *
 * 24 octobre 2026, Wissem : « rien ne dit que la lecture casse ». L'écran
 * « Je lis » montrait l'état du travail en un mot gris, l'accueil et la
 * bibliothèque ne le montraient pas du tout, et la fiche avait sa propre
 * table de codes. Une pièce dont la lecture avait échoué restait rangée
 * « à lire », comme si de rien n'était.
 *
 * Cette fonction tranche, à partir de ce que la base dit de la pièce
 * (`PieceLue`) et rien d'autre. Chaque écran l'appelle ; aucun ne refait le
 * raisonnement.
 *
 * ========================================= DEUX ÉCHECS, ET ILS NE DEMANDENT PAS LA MÊME CHOSE
 *
 * - `a_reprendre` : la PHOTO ne se lit pas (floue, vide, trop dense). Seule
 *   la personne peut agir — reprendre la photo. Rouge.
 * - `attente` : le LECTEUR n'a pas répondu (panne, délai). La file durable
 *   réessaie seule ; personne n'a rien à faire. Ambre.
 * - `echec` : la file a épuisé ses essais, ou une erreur qu'elle ne sait pas
 *   nommer. On propose de relire. Rouge.
 */

import type { AlerteDeLecture } from "./alerte-de-lecture.ts";
import type { EtatDUnTravail, LectureRefusee } from "./ports/repositories.ts";
import type { SuiviDEnvoi } from "./statut-d-envoi.ts";

/**
 * Les codes de lecture que la chaîne lève elle-même (`read-flow.ts`,
 * `vision.ts`) et que l'écran sait dire. Un motif qui n'en contient aucun
 * n'est JAMAIS montré tel quel : il peut porter un message technique.
 */
const CODES_PHOTO = [
  "lecture.illisible",
  "lecture.vide",
  "lecture.trop_dense",
  // Le fichier ne s'ouvre pas comme une image (abîmé, format inconnu) : seul un autre envoi y fait.
  "lecture.format_illisible",
  // Le PDF ne s'ouvre pas (endommagé, protégé par un mot de passe) : seul un autre fichier y fait.
  "lecture.pdf_illisible",
  // Le PDF dépasse les bornes de temps ou de mémoire de la lecture (`pdf-pages.ts`).
  "lecture.pdf_trop_lourd",
  // La ligne de la pièce existe, ses octets non (`read-flow.ts`) : relire n'y peut rien.
  "lecture.fichier_absent",
] as const;
/**
 * Aucun lecteur n'a pu relever la page (`vision.ts`, `sansLecteur`) : ce n'est pas la photo.
 * `page_muette` — le lecteur de texte n'y a vu aucune ligne et aucun autre ne peut la relire.
 * Reprendre la photo n'y changerait rien de sûr : l'écran propose de relire, pas de reprendre.
 */
const CODES_DU_LECTEUR = ["lecture.lecteur_indisponible", "lecture.page_muette"] as const;
/**
 * `inattendue` : une erreur de NOTRE côté que la chaîne ne sait pas nommer (`nommerLEchec`,
 * `coureur.ts`). Elle n'est ni la photo ni un lecteur absent ; la dire vaut mieux que « la
 * lecture n'a pas abouti », qui laissait croire à la photo (pilote du 8 décembre 2026).
 */
const CODES_CONNUS = [
  ...CODES_PHOTO,
  ...CODES_DU_LECTEUR,
  "lecture.trop_longue",
  "lecture.inattendue",
] as const;
export type CodeDeLecture = (typeof CODES_CONNUS)[number];

/** Le lecteur, et non la photo, a manqué : pour la carte, une indisponibilité (503). */
export function estUnManqueDuLecteur(code: CodeDeLecture | null): boolean {
  return code !== null && (CODES_DU_LECTEUR as readonly string[]).includes(code);
}

/**
 * Le code `lecture.*` porté par un motif d'échec, ou `null`.
 *
 * Le code doit commencer un mot : « reglage.lecture.illisible » (un réglage du
 * cabinet absent) n'est pas une photo illisible. Cherché n'importe où, il
 * l'était — au pilote, une note d'honoraires lisible a été dite « ni texte ni
 * image nette » (21 novembre 2026).
 */
export function codeDeLecture(motif: string | null | undefined): CodeDeLecture | null {
  const trouve = motif?.match(/(?<![\w.])lecture\.[a-z_]+/)?.[0];
  return CODES_CONNUS.find((c) => c === trouve) ?? null;
}

/** Ce que la base dit du DERNIER travail de lecture d'une pièce. */
export interface DerniereLecture {
  etat: EtatDUnTravail;
  /** Quand cette lecture a été demandée : un refus plus ancien ne la cache pas. */
  demandeLe: string;
  /** Le code reconnu dans le motif du dernier échec — jamais le motif brut. */
  code: CodeDeLecture | null;
  /** Quand la file réessaiera d'elle-même, pour une panne. */
  reessaieLe: string | null;
  /**
   * Le motif de la base quand ce travail a été REFUSÉ (`piece_personnelle`, `plafond_atteint`…) :
   * un code, jamais une phrase. Le journal n'inscrit un refus que quand son motif change
   * (`lecture_refusee_inscrire`) : relancée sur une pièce toujours privée, la lecture était
   * refusée APRÈS le refus inscrit, qui ne l'emportait plus — et l'écran disait « la lecture
   * n'a pas abouti » (pilote du 8 décembre 2026).
   */
  refus?: string | null;
}

export type IssueDeLecture =
  | { kind: "lue" }
  | { kind: "en_cours" }
  | { kind: "attente"; reessaieLe: string | null }
  | { kind: "a_reprendre"; code: CodeDeLecture }
  | { kind: "echec"; code: CodeDeLecture | null }
  | { kind: "refusee"; motif: string }
  | { kind: "a_lire" };

export function issueDeLecture(
  p: {
    status: string;
    /** La comptabilité a pris la pièce en charge : sa saisie l'emporte sur une lecture en échec. */
    suivi?: Pick<SuiviDEnvoi, "prise"> | null;
    lectureRefusee?: LectureRefusee | null;
    lecture?: DerniereLecture | null;
    /** Ce que la dernière lecture n'a pas trouvé : une pièce « non lue » peut se relire. */
    alerte?: AlerteDeLecture | null;
  },
  maintenant: number = Date.now(),
): IssueDeLecture {
  const l = p.lecture;
  /*
   * UNE LECTURE VIDE SE RELIT (25 décembre 2026). La pièce a quitté « capturée », mais rien n'y a
   * été lu : tant que sa relecture tourne, ou si elle échoue, c'est cette relecture qui se dit.
   * Terminée, elle retombe sur « lue », et l'alerte dit ce qu'il en est.
   */
  const relecture = p.alerte?.code === "non_lue" && l != null && l.etat !== "termine";
  if (p.suivi?.prise || (p.status !== "capturee" && !relecture)) return { kind: "lue" };
  /*
   * Le refus l'emporte — sauf sur une lecture demandée APRÈS lui : un forfait
   * relevé, puis « Relire », ne doit pas rester affiché « refusée » pendant
   * que la nouvelle lecture tourne.
   */
  const refus = p.lectureRefusee;
  if (refus && (!l || Date.parse(refus.le) >= Date.parse(l.demandeLe))) {
    return { kind: "refusee", motif: refus.motif };
  }
  if (!l) return { kind: "a_lire" };
  switch (l.etat) {
    // « termine » alors que la pièce est encore « capturée » : la liste qui
    // dira « lue » est en route. On ne déclare pas d'échec sur un succès.
    case "a_faire":
    case "en_cours":
    case "termine":
      return { kind: "en_cours" };
    /*
     * ATTENTE N'EST VRAI QUE JUSQU'À L'HEURE DE REPRISE. Le balayage du serveur
     * reprend le travail peu après (`balayage-des-lectures.ts`) ; s'il ne le
     * peut pas (serveur arrêté, demandeur parti), « je réessaie seule »
     * mentirait, et la pièce disparaîtrait de tous les écrans (ni à lire, ni en
     * échec). On propose donc « Relire » passé `reessaieLe` : la même clé
     * retrouve le travail, et l'appel relance la file (revue du 24 octobre).
     */
    case "abandonne":
    case "en_panne":
      return l.reessaieLe && Date.parse(l.reessaieLe) > maintenant
        ? { kind: "attente", reessaieLe: l.reessaieLe }
        : { kind: "echec", code: l.code };
    case "refuse": {
      // Le motif du travail refusé d'abord, puis celui inscrit sur la pièce ; sans aucun des
      // deux, on ne l'invente pas.
      const motif = l.refus ?? refus?.motif;
      return motif ? { kind: "refusee", motif } : { kind: "echec", code: l.code };
    }
    case "epuise":
    case "en_erreur":
      return l.code && (CODES_PHOTO as readonly string[]).includes(l.code)
        ? { kind: "a_reprendre", code: l.code }
        : { kind: "echec", code: l.code };
  }
}

/** Une issue qui demande un geste de la personne : rouge, avec ses boutons. */
export type EchecDeLecture = Extract<IssueDeLecture, { kind: "a_reprendre" | "echec" }>;

export function demandeUnGeste(i: IssueDeLecture): i is EchecDeLecture {
  return i.kind === "a_reprendre" || i.kind === "echec";
}
