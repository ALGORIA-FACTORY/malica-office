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
 * Et, à côté de l'état, une marque : `abandonneLe`. La personne a abandonné
 * l'élément, mais sa pièce, née vide sur le serveur, n'est pas encore effacée
 * (réseau coupé, 5xx). L'élément reste dans la file jusqu'à l'effacement —
 * sans plus jamais rien envoyer — pour que sa pièce reste hors du lot et des
 * compteurs, et que l'effacement se reprenne (recette H-24).
 *
 * Chaque pas est rejouable, parce que le serveur l'est : `enregistrer` avec
 * la même clé rend le même identifiant, et redéposer les octets remplace.
 * Une application tuée entre deux pas reprend au pas persisté, sans doublon.
 *
 * Ce module est pur : la transition est une fonction, le vidage est ailleurs.
 */
import type { DefautDePhoto } from "@/capabilities/scanner";
import type { Visibility } from "@malica/socle/ports/repositories";

export type EtatElement =
  "a_envoyer" | "enregistree" | "deposee" | "lecture_demandee" | "echec_definitif";

export interface ElementDeFile {
  /** La clé d'idempotence, générée AVANT la persistance. C'est aussi l'identité locale. */
  cle: string;
  /**
   * Le compte qui l'a rangé : la file n'envoie, ne montre et ne touche que les
   * éléments du compte ouvert. Absent d'un élément rangé avant qu'elle le retienne.
   */
  compteId?: string | null;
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
  /** Le côté déclaré avec un type rangé des deux côtés (« Ventes → Avoir ») : il voyage avec lui. */
  coteDeclare?: "facture_achat" | "facture_vente" | null;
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
  /** Les défauts d'une photo importée, tant que sa question attend (`photos-en-attente.ts`). */
  defauts?: readonly DefautDePhoto[];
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
  /**
   * ISO : la personne a abandonné l'élément, et l'effacement de sa pièce vide
   * attend son issue (recette H-24). Absente : l'élément n'est pas abandonné.
   * Un élément marqué n'envoie plus rien ; `tentatives` et `prochainEssaiLe`
   * comptent alors les essais d'effacement.
   */
  abandonneLe?: string | null;
  tentatives: number;
  /** ISO, ou `null` : dès que possible. */
  prochainEssaiLe: string | null;
  derniereErreur: string | null;
}

export type NouvelElement = Pick<
  ElementDeFile,
  | "cle"
  | "compteId"
  | "tenantId"
  | "entityId"
  | "source"
  | "vis"
  | "contentType"
  | "documentKind"
  | "coteDeclare"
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
  /** `attenteMs` : le délai que le serveur a demandé, s'il l'a dit. */
  | {
      type: "echec";
      nature: "reseau" | "serveur" | "refus";
      message: string;
      attenteMs?: number | undefined;
    }
  | { type: "reessayer" }
  /** La personne abandonne l'élément ; reste à effacer sa pièce vide (H-24). */
  | { type: "abandonner" }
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

/** Cinquante éléments par compte, deux cent cinquante mégaoctets en tout : au-delà, on le dit au lieu de jeter. */
export const PLAFOND_ELEMENTS = 50;
export const PLAFOND_OCTETS = 250 * 1024 * 1024;

/** Le délai avant un nouvel essai : 1 s, 2 s, 4 s… plafonné à cinq minutes. */
export function delaiAvantEssai(tentatives: number): number {
  return Math.min(2 ** Math.max(0, tentatives - 1) * 1000, 5 * 60 * 1000);
}

/** Le serveur peut demander plus que notre rythme ; au-delà d'une heure, on redemande. */
const ATTENTE_MAX_MS = 60 * 60 * 1000;

/** L'heure du prochain essai : notre rythme, ou le délai demandé par le serveur s'il est plus long. */
function prochainEssai(tentatives: number, attenteMs: number | undefined, maintenant: number) {
  const attente = Math.min(attenteMs ?? 0, ATTENTE_MAX_MS);
  return new Date(maintenant + Math.max(delaiAvantEssai(tentatives), attente)).toISOString();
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
  if (estAbandonne(e)) return transitionDeLAbandon(e, evt, maintenant);
  switch (evt.type) {
    case "abandonner":
      return {
        ...e,
        abandonneLe: new Date(maintenant).toISOString(),
        tentatives: 0,
        prochainEssaiLe: null,
      };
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
        prochainEssaiLe: prochainEssai(tentatives, evt.attenteMs, maintenant),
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
 * Un élément abandonné n'avance plus : il n'a plus qu'un pas, l'effacement de
 * sa pièce vide. Une panne passagère le recule (1 s, 2 s, 4 s… cinq minutes
 * au plus) ; « réessayer » le relance tout de suite ; rien d'autre ne le
 * fait repartir vers l'envoi. Un refus de la base, lui, n'est pas repris :
 * le vidage retire l'élément.
 */
function transitionDeLAbandon(e: ElementDeFile, evt: Evenement, maintenant: number): ElementDeFile {
  switch (evt.type) {
    case "abandonner":
    case "reessayer":
      return { ...e, prochainEssaiLe: null };
    case "echec": {
      if (evt.nature === "refus") return e;
      const tentatives = e.tentatives + 1;
      return {
        ...e,
        tentatives,
        prochainEssaiLe: prochainEssai(tentatives, evt.attenteMs, maintenant),
      };
    }
    default:
      return e;
  }
}

/** L'élément est abandonné ; il attend l'effacement de sa pièce vide (H-24). */
export function estAbandonne(e: ElementDeFile): boolean {
  return Boolean(e.abandonneLe);
}

/**
 * L'API a refusé l'élément pour de bon (un 4xx lisible : société archivée,
 * pièce trop lourde…). Il n'attend plus le réseau : un écran qui le compte
 * parmi « ce qui partira seul » promet un envoi qui n'aura pas lieu (recette
 * H-16). Il reste sur l'appareil, refus dit, jusqu'à ce que la personne décide.
 * Abandonné, il n'est plus un refus à trancher : il attend son effacement.
 */
export function estRefuse(e: ElementDeFile): boolean {
  return e.etat === "echec_definitif" && !estAbandonne(e);
}

/** L'élément est-il à ce compte ? Rangé sans compte, il se montre à tous, comme avant. */
export function estAuCompte(e: ElementDeFile, compteId: string | null): boolean {
  return !e.compteId || e.compteId === compteId;
}

/**
 * Une pièce privée rangée sans son compte : on ne sait pas de qui elle est.
 * Elle ne part pas seule ; « Réessayer » la confie à la personne qui la relance.
 */
export function attendSonCompte(e: ElementDeFile): boolean {
  return !e.compteId && e.vis === "personnel" && !estAbandonne(e);
}

/**
 * Vrai si l'élément partira de lui-même, l'application ouverte avec du réseau :
 * ni abandonné, ni refusé, ni en attente du compte qui l'a pris.
 */
export function partiraSeul(e: ElementDeFile): boolean {
  if (e.etat === "echec_definitif" || e.etat === "lecture_demandee") return false;
  return !estAbandonne(e) && !attendSonCompte(e);
}

/** Vrai si l'élément a quelque chose à faire maintenant. */
export function estADeclencher(e: ElementDeFile, maintenant: number): boolean {
  if (estAbandonne(e)) {
    return e.prochainEssaiLe === null || Date.parse(e.prochainEssaiLe) <= maintenant;
  }
  if (!partiraSeul(e)) return false;
  return e.prochainEssaiLe === null || Date.parse(e.prochainEssaiLe) <= maintenant;
}

/**
 * Dans combien de temps la file a de nouveau quelque chose à faire : l'heure du
 * prochain essai le plus proche. `null` : aucun essai n'est programmé.
 */
export function prochainPassageDans(
  elements: readonly ElementDeFile[],
  maintenant: number,
): number | null {
  const heures = elements
    .filter((e) => estAbandonne(e) || partiraSeul(e))
    .flatMap((e) => (e.prochainEssaiLe === null ? [] : [Date.parse(e.prochainEssaiLe)]));
  return heures.length === 0 ? null : Math.max(0, Math.min(...heures) - maintenant);
}

/** Où l'appareil en est d'un élément, l'application fermée. */
export interface Avance {
  etat: "enregistree" | "deposee" | "lecture_demandee";
  pieceId: string;
}

const ORDRE: readonly EtatElement[] = ["a_envoyer", "enregistree", "deposee", "lecture_demandee"];

/** L'élément, avancé jusqu'où l'appareil l'a mené. Une avance en retard ne le fait pas reculer. */
export function avancePar(e: ElementDeFile, avance: Avance | null): ElementDeFile {
  if (!avance?.pieceId || estAbandonne(e) || e.etat === "echec_definitif") return e;
  if (ORDRE.indexOf(avance.etat) <= ORDRE.indexOf(e.etat)) return e;
  return {
    ...e,
    etat: avance.etat,
    pieceId: avance.pieceId,
    octetsDeposes: avance.etat !== "enregistree" || e.octetsDeposes === true,
    tentatives: 0,
    prochainEssaiLe: null,
    derniereErreur: null,
  };
}
