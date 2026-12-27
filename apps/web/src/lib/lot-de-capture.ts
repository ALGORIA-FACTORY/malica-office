/**
 * Les pièces qu'on vient de photographier, passées dans l'URL.
 *
 * ================================================================== POURQUOI
 *
 * L'écran de capture tient son lot de `capture.listAvecLecture`, filtré sur
 * `status === "capturee"` : toutes les pièces non lues du dossier. Pour un
 * dossier neuf, c'est exactement le lot qu'on vient de prendre. Pour le
 * dossier d'atelier — trente pièces jamais lues — c'est trente lignes, et
 * l'écran demanderait la destination de trente papiers pour une seule photo.
 *
 * L'obturateur passe donc les identifiants qu'il vient d'obtenir. Sans eux
 * (on ouvre l'écran pour reprendre ce qui traîne), le lot reste celui du
 * dossier : les deux usages existent, et aucun des deux n'est deviné.
 *
 * ============================================ CE QUI EST VÉRIFIÉ, ET POURQUOI
 *
 * Un paramètre d'URL vient de l'extérieur. On n'y lit donc que des
 * identifiants de la forme attendue, et au plus le plafond de la file : une
 * liste de dix mille jetons bricolée à la main ne doit pas devenir dix mille
 * comparaisons à chaque rendu. Ce qui ne ressemble pas à un identifiant est
 * JETÉ, pas corrigé — et un lot vide se comporte comme un lot absent, c'est-
 * à-dire comme « montre-moi ce qui traîne ».
 */
import type { PieceLue } from "@malica/socle/ports/repositories";

import {
  estAbandonne,
  estRefuse,
  PLAFOND_ELEMENTS,
  type ElementDeFile,
} from "@/lib/hors-ligne/file";
import { estUnIdentifiant } from "@/lib/identifiant";

export interface LotDeCapture {
  /** Les pièces de ce passage, ou `undefined` : tout ce qui n'est pas lu. */
  pieces?: string;
  /**
   * Partir de « Pour qui ? » plutôt que de l'appareil.
   *
   * 24 octobre 2026 : « À lire » (accueil, bibliothèque) rouvre des pièces DÉJÀ
   * prises. Leur reproposer l'appareil, c'était un écran de trop. Le seul
   * départ admis est celui-là, et seulement avec un lot : sans lot, il n'y a
   * rien à destiner, et le paramètre est jeté.
   */
  depart?: "destination";
  /*
   * ====================================== D'OÙ L'ON VIENT (planche 9, 7 novembre 2026)
   *
   * « Ajouter des pièces », tel qu'il existe, derrière chaque bouton — avec une
   * ligne qui dit d'où l'on vient. Trois contextes, et rien d'autre :
   *   - `dossier` : le code d'un des sept dossiers (tuile vide de l'accueil,
   *     « + » d'un dossier). La pièce y entre sans qu'on repose la question
   *     du type ; le code n'est retenu que s'il a la forme d'un code, et
   *     l'écran ne s'en sert que s'il est au référentiel ;
   *   - `pour=moi` : on vient de Privé, « Pour moi » est pré-choisi ;
   *   - `depuis=echeance` : on vient d'une échéance en retard (l'avis).
   */
  dossier?: string;
  pour?: "moi";
  depuis?: "echeance";
  /**
   * L'étape où l'on en est (G6b, 13 novembre 2026) : la progression survit au
   * rechargement. Dans l'URL, avec le lot (`pieces`), et non dans un stockage :
   * l'URL se rejoue au rechargement, au retour et à la reprise, et ne peut pas
   * manquer (navigation privée, stockage vidé). Seul un lot l'accompagne. Le
   * bilan (8) se reprend aussi (25 décembre 2026) : on y revient de la fiche
   * d'une pièce, et ce qu'il montre se relit dans la base.
   */
  etape?: number;
  /** La pièce regardée à « Vérifier » (étape 4) : le retour de sa fiche retombe sur elle. */
  vue?: string;
}

/** Le bilan : la dernière étape du parcours. */
export const DERNIERE_ETAPE = 8;

/** Un code de dossier du référentiel : des minuscules et des soulignés. */
const CODE_DE_DOSSIER = /^[a-z][a-z_]{0,39}$/;

export function lireLotDeCapture(search: Record<string, unknown>): LotDeCapture {
  const lot: LotDeCapture = {};
  const brut = search["pieces"];
  if (typeof brut === "string") {
    const retenus = identifiantsDuLot(brut);
    if (retenus.length > 0) {
      lot.pieces = retenus.join(",");
      if (search["depart"] === "destination") lot.depart = "destination";
    }
  }
  const dossier = search["dossier"];
  if (typeof dossier === "string" && CODE_DE_DOSSIER.test(dossier)) lot.dossier = dossier;
  if (lot.pieces) {
    const brut = search["etape"];
    const n =
      typeof brut === "number"
        ? brut
        : typeof brut === "string" && /^[1-8]$/.test(brut)
          ? Number(brut)
          : NaN;
    if (Number.isInteger(n) && n >= 1 && n <= DERNIERE_ETAPE) lot.etape = n;
    const vue = search["vue"];
    if (lot.etape === 4 && typeof vue === "string" && identifiantsDuLot(lot.pieces).includes(vue))
      lot.vue = vue;
  }
  if (search["pour"] === "moi") lot.pour = "moi";
  if (search["depuis"] === "echeance") lot.depuis = "echeance";
  return lot;
}

/**
 * L'URL après un dépôt : les pièces qu'on vient de prendre, et le contexte
 * d'où l'on vient (dossier, « pour moi »), gardé pour la photo suivante.
 * L'échéance n'est qu'une ligne d'en-tête : elle ne suit pas.
 */
export function suiteDuPassage(
  identifiants: readonly string[],
  contexte: LotDeCapture | null,
): LotDeCapture {
  return {
    ...(identifiants.length > 0 ? { pieces: identifiants.join(",") } : {}),
    ...(contexte?.dossier ? { dossier: contexte.dossier } : {}),
    ...(contexte?.pour ? { pour: contexte.pour } : {}),
  };
}

/** Les identifiants d'un lot, dans l'ordre reçu, sans doublon ni intrus. */
export function identifiantsDuLot(brut: string | undefined): string[] {
  if (!brut) return [];
  const vus = new Set<string>();
  for (const morceau of brut.split(",")) {
    const jeton = morceau.trim().toLowerCase();
    if (estUnIdentifiant(jeton)) vus.add(jeton);
    if (vus.size >= PLAFOND_ELEMENTS) break;
  }
  return [...vus];
}

/**
 * Le lot que l'écran de capture propose : les pièces capturées dont rien n'a
 * été décidé. Une pièce gardée pour soi (« Pour moi ») a répondu : elle n'est
 * plus à destiner, ni à lire — sans quoi un papier privé abandonné au rayon
 * revenait « à lire », et la lecture le rangeait dans la société (G2). Ni une
 * pièce lue, ni un document joint, ni un reçu, ni une déclaration que la
 * comptabilité a déposée. Un passage ne retient que ce
 * qu'il nomme.
 */
export function piecesDuLot(pieces: readonly PieceLue[], passage: readonly string[]): PieceLue[] {
  const nonLues = pieces.filter(
    (p) => p.status === "capturee" && !p.gardeeLe && !p.accompagne && !p.jointe && !p.declaration,
  );
  return passage.length === 0 ? nonLues : nonLues.filter((p) => passage.includes(p.id));
}

/**
 * L'URL de la reprise : le lot et l'étape où l'on en est, avec le contexte
 * d'où l'on vient. Sans lot ou à l'étape 0, rien n'est à reprendre.
 */
export function urlDeLaReprise(
  etape: number,
  identifiants: readonly string[],
  contexte: LotDeCapture | null,
  vue: string | null = null,
): LotDeCapture {
  return {
    ...suiteDuPassage(identifiants, contexte),
    ...(identifiants.length > 0 && etape >= 1 && etape <= DERNIERE_ETAPE ? { etape } : {}),
    ...(etape === 4 && vue !== null && identifiants.includes(vue) ? { vue } : {}),
  };
}

/**
 * Le lot sans les pièces que la file tient REFUSÉES (recette H-23). Un envoi
 * refusé (trop lourd, mauvais type) a déjà sa pièce sur le serveur, vide : elle
 * n'est pas à destiner ni à lire tant que le refus n'est pas tranché — et,
 * abandonnée, elle est effacée. « Suivant (1) » ne la compte pas.
 */
export function ecarterLesRefusees<P extends { id: string }>(
  pieces: P[],
  refusees: readonly string[],
): P[] {
  if (refusees.length === 0) return pieces;
  const ecartees = new Set(refusees);
  return pieces.filter((p) => !ecartees.has(p.id));
}

/**
 * Les pièces des éléments refusés de la file, en une clé d'URL : stable d'un
 * rendu à l'autre (la file publie un tableau neuf à chaque fois), et relue par
 * `identifiantsDuLot`.
 */
export function piecesDesRefus(refusees: readonly { pieceId: string | null }[]): string {
  return refusees.flatMap((e) => (e.pieceId ? [e.pieceId] : [])).join(",");
}

/**
 * Les pièces que la file TIENT : celles d'un envoi refusé, pas encore tranché,
 * et celles d'un abandon dont l'effacement n'a pas encore abouti (recette
 * H-24). Aucune n'est à destiner ni à lire — ni le lot, ni « À lire » ne les
 * comptent. Même forme que `piecesDesRefus`.
 */
export function piecesTenuesParLaFile(elements: readonly ElementDeFile[]): string {
  return piecesDesRefus(elements.filter((e) => estRefuse(e) || estAbandonne(e)));
}

/** Les pièces à lire, sans celles que la file tient (`piecesTenuesParLaFile`). */
export function aLireHorsDeLaFile<P extends { id: string }>(
  aLire: P[],
  elements: readonly ElementDeFile[],
): P[] {
  return ecarterLesRefusees(aLire, identifiantsDuLot(piecesTenuesParLaFile(elements)));
}

/**
 * L'URL du lot sans une pièce — celle qu'un abandon vient d'effacer (recette
 * H-23 : l'URL gardait son identifiant, et « Lire la pièce » tombait sur
 * « Pièce introuvable »). Le dernier parti, l'écran revient à ce qu'il était
 * avant la photo : le contexte reste, l'étape et le départ s'en vont avec le
 * lot (`lireLotDeCapture` ne les garde qu'avec lui).
 */
export function retirerDuLot(lot: LotDeCapture, pieceId: string): LotDeCapture {
  const avant = identifiantsDuLot(lot.pieces);
  if (!avant.includes(pieceId)) return lot;
  const reste = avant.filter((id) => id !== pieceId);
  if (reste.length > 0) return { ...lot, pieces: reste.join(",") };
  const { pieces: _p, depart: _d, etape: _e, vue: _v, ...contexte } = lot;
  return contexte;
}
