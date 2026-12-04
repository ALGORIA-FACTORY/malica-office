/**
 * La file hors ligne — ce qui attend de partir, et où chaque élément en est.
 *
 * ============================================================== POURQUOI
 *
 * Le dirigeant photographie un reçu dans un magasin sans réseau. Sans file,
 * la photo échoue et il recommence plus tard — ou n'y pense plus. Avec une
 * file, la photo est rangée AVANT tout appel réseau, et part toute seule au
 * retour du réseau. Rien n'est perdu, rien n'est à refaire.
 *
 * ============================================================= LES ÉTATS
 *
 *   a_envoyer          rangée sur l'appareil, rien n'est parti
 *   enregistree        l'API a la ligne : `capture.enregistrer` a rendu l'identifiant
 *   deposee            l'API a les octets
 *   lecture_demandee   la lecture est lancée — l'élément est purgé aussitôt
 *   echec_definitif    l'API a refusé (4xx lisible) : on garde, on montre, la personne décide
 *
 * Chaque pas est rejouable, parce que le serveur l'est : `enregistrer` avec
 * la même clé rend le même identifiant, et redéposer les octets remplace.
 * Une application tuée entre deux pas reprend au pas persisté, sans doublon.
 *
 * Ce module est pur : la transition est une fonction, le vidage est ailleurs.
 */
import type { Visibility } from "@malica/socle/ports/repositories";

export type EtatElement =
  "a_envoyer" | "enregistree" | "deposee" | "lecture_demandee" | "echec_definitif";

export interface ElementDeFile {
  /** La clé d'idempotence, générée AVANT la persistance. C'est aussi l'identité locale. */
  cle: string;
  tenantId: string;
  entityId: string | null;
  source: "photo" | "pdf";
  /**
   * Où la pièce va — décidé par l'écran, jamais ici.
   *
   * Et c'est elle qui décide si la lecture part : une pièce `personnel` n'est
   * jamais lue (B6), donc la file ne la demande pas. Voir `vidage.ts`.
   */
  vis: Visibility;
  contentType: string;
  /**
   * Ce que la personne a déclaré à la photo, s'il lui a été demandé.
   *
   * Il voyage avec la pièce dans la file : une photo prise hors ligne doit
   * garder la réponse donnée hors ligne, sans quoi la question se reposerait
   * au retour du réseau — ou pire, ne se reposerait pas.
   */
  documentKind?: string | null;
  /**
   * La facture dont cette pièce est issue — un reçu, un justificatif.
   *
   * Elle voyage dans la file pour la même raison que le type : une preuve
   * photographiée hors ligne doit retrouver sa facture au retour du réseau,
   * et non arriver orpheline.
   */
  sourcePieceId?: string | null;
  /**
   * Pour un reçu : les règlements qu'il atteste. Ils voyagent avec lui pour
   * la même raison que la facture : un reçu produit hors ligne doit savoir,
   * au retour du réseau, ce qu'il atteste.
   */
  paiementsAttestes?: string[] | null;
  /**
   * La pièce que cette photo REMPLACE (« Reprendre la photo »). Elle voyage
   * pour la même raison que la facture d'un reçu : une photo reprise hors
   * ligne doit prendre la place de l'ancienne au retour du réseau, et non
   * arriver comme une pièce de plus.
   */
  remplace?: string | null;
  nomFichier: string;
  /** En octets — pour le plafond, et pour dire « 1,2 Mo » à l'écran. */
  taille: number;
  /** ISO. Décide de l'ordre d'envoi, et du mois affiché. */
  creeLe: string;
  etat: EtatElement;
  pieceId: string | null;
  /**
   * L'API a reçu les octets au moins une fois. Un refus qui suit (la lecture)
   * laisse une pièce pleine ; un refus avant (413, 415) une pièce vide, que
   * l'abandon efface (recette H-20). Absent : un élément rangé avant que la
   * file le retienne — on ne sait pas, et rien ne s'efface.
   */
  octetsDeposes?: boolean;
  /**
   * L'opération née à la capture (`x-malica-trace`) : chaque pas, chaque
   * renvoi, chaque reprise la porte, et l'API rattache tout à cette capture.
   * Absente d'un élément rangé avant qu'elle existe : il part sans suivi.
   */
  trace?: string;
  /** ISO : la première fois que l'élément a attendu le réseau. Absente s'il ne l'a jamais attendu. */
  horsLigneLe?: string | null;
  tentatives: number;
  /** ISO, ou `null` : dès que possible. */
  prochainEssaiLe: string | null;
  derniereErreur: string | null;
}

export type NouvelElement = Pick<
  ElementDeFile,
  | "cle"
  | "tenantId"
  | "entityId"
  | "source"
  | "vis"
  | "contentType"
  | "documentKind"
  | "sourcePieceId"
  | "paiementsAttestes"
  | "remplace"
  | "nomFichier"
  | "taille"
  | "trace"
>;

export type Evenement =
  | { type: "enregistree"; pieceId: string }
  | { type: "deposee" }
  | { type: "lecture_demandee" }
  | { type: "echec"; nature: "reseau" | "serveur" | "refus"; message: string }
  | { type: "reessayer" }
  /** Une reprise refusée repart vers une autre cible : la version actuelle, ou aucune. */
  | { type: "recibler"; remplace: string | null };

/**
 * Une photo qui reprenait une pièce, et que l'API a refusée PARCE QUE la
 * reprise n'est plus possible : l'ancienne a été remplacée, inscrite ou
 * retirée entre-temps. Les codes viennent de `piece_remplacer`.
 *
 * Abandonner serait perdre la photo — contre « rien ne bloque ». Elle se garde
 * alors comme une pièce à part, ou remplace la version actuelle.
 */
export function repriseRefusee(e: ElementDeFile): boolean {
  if (!e.remplace || !estRefuse(e)) return false;
  const code = e.derniereErreur ?? "";
  return code === CODE_DEJA_REMPLACEE || code.startsWith("refus.remplacement.");
}

/** L'ancienne a déjà été remplacée : il y a une version actuelle à remplacer. */
export const CODE_DEJA_REMPLACEE = "refus.piece.remplacee";

/** Cinquante éléments, deux cent cinquante mégaoctets : au-delà, on le dit au lieu de jeter. */
export const PLAFOND_ELEMENTS = 50;
export const PLAFOND_OCTETS = 250 * 1024 * 1024;

/** Le délai avant un nouvel essai : 1 s, 2 s, 4 s… plafonné à cinq minutes. */
export function delaiAvantEssai(tentatives: number): number {
  return Math.min(2 ** Math.max(0, tentatives - 1) * 1000, 5 * 60 * 1000);
}

/**
 * L'effacement de la pièce vide d'un abandon (H-20, H-23) : quatre essais au
 * plus, au rythme de `delaiAvantEssai` (1 s, 2 s, 4 s). Au-delà, l'abandon le
 * dit au lieu d'insister — la personne attend la réponse de son geste.
 */
export const ESSAIS_D_EFFACEMENT = 4;

export function nouvelElement(entree: NouvelElement, maintenant: number): ElementDeFile {
  return {
    ...entree,
    creeLe: new Date(maintenant).toISOString(),
    etat: "a_envoyer",
    pieceId: null,
    octetsDeposes: false,
    tentatives: 0,
    prochainEssaiLe: null,
    derniereErreur: null,
  };
}

/**
 * La transition. Un événement qui ne s'applique pas à l'état rend l'élément
 * tel quel : la machine ne saute pas d'états, et un événement en retard ne
 * fait pas reculer.
 */
export function transition(e: ElementDeFile, evt: Evenement, maintenant: number): ElementDeFile {
  switch (evt.type) {
    case "enregistree":
      if (e.etat !== "a_envoyer") return e;
      return { ...e, etat: "enregistree", pieceId: evt.pieceId, derniereErreur: null };
    case "deposee":
      if (e.etat !== "enregistree") return e;
      return { ...e, etat: "deposee", octetsDeposes: true, derniereErreur: null };
    case "lecture_demandee":
      if (e.etat !== "deposee") return e;
      return { ...e, etat: "lecture_demandee", derniereErreur: null };
    case "echec": {
      if (e.etat === "lecture_demandee" || e.etat === "echec_definitif") return e;
      if (evt.nature === "refus") {
        return {
          ...e,
          etat: "echec_definitif",
          derniereErreur: evt.message,
          prochainEssaiLe: null,
        };
      }
      const tentatives = e.tentatives + 1;
      return {
        ...e,
        tentatives,
        // Le réseau absent : l'élément attend, et on retient depuis quand.
        horsLigneLe:
          evt.nature === "reseau"
            ? (e.horsLigneLe ?? new Date(maintenant).toISOString())
            : (e.horsLigneLe ?? null),
        derniereErreur: evt.message,
        prochainEssaiLe: new Date(maintenant + delaiAvantEssai(tentatives)).toISOString(),
      };
    }
    case "recibler":
      // Seul un échec se recible : on ne détourne pas un envoi en cours.
      if (e.etat !== "echec_definitif") return e;
      return {
        ...e,
        etat: "a_envoyer",
        remplace: evt.remplace,
        tentatives: 0,
        prochainEssaiLe: null,
        derniereErreur: null,
      };
    case "reessayer":
      if (e.etat !== "echec_definitif") return { ...e, tentatives: 0, prochainEssaiLe: null };
      return {
        ...e,
        etat: "a_envoyer",
        tentatives: 0,
        prochainEssaiLe: null,
        derniereErreur: null,
      };
  }
}

/**
 * L'API a refusé l'élément pour de bon (un 4xx lisible : société archivée,
 * pièce trop lourde…). Il n'attend plus le réseau : un écran qui le compte
 * parmi « ce qui partira seul » promet un envoi qui n'aura pas lieu (recette
 * H-16). Il reste sur l'appareil, refus dit, jusqu'à ce que la personne décide.
 */
export function estRefuse(e: ElementDeFile): boolean {
  return e.etat === "echec_definitif";
}

/** Vrai si l'élément a quelque chose à faire maintenant. */
export function estADeclencher(e: ElementDeFile, maintenant: number): boolean {
  if (e.etat === "echec_definitif" || e.etat === "lecture_demandee") return false;
  return e.prochainEssaiLe === null || Date.parse(e.prochainEssaiLe) <= maintenant;
}
