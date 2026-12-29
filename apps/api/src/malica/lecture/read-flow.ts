/**
 * Orchestration de la lecture citée d'une pièce.
 * Le cerveau : télécharge la pièce, appelle l'œil (deux passes), passe la
 * sortie au filtre du plan de tokens, persiste par RPC gouvernée.
 * Aucun montant ne sort d'ici sans son token d'origine.
 *
 * Le transport a changé — l'API au lieu de PostgREST, la route de contenu au
 * lieu du stockage de l'ancien fournisseur — et rien d'autre. Les deux passes,
 * le plan de tokens et la désignation sont exactement ceux d'avant.
 *
 * Un détail qui n'en est pas un : les taux et les charges arrivent de l'API
 * avec le même type qu'ils avaient de PostgREST — des nombres — et sont remis
 * en chaîne ici de la même façon. « 19 » et « 19.0000 » ne sont pas la même
 * invite, et ce fichier compose une invite.
 */

import type { DeviseLue } from "@malica/socle/montant-imprime";
import { codeDeLecture } from "@malica/socle/issue-de-lecture";

import { PieceIntrouvable, type AppelApi } from "../appel-local.ts";

import { traceDOrigineDeLaPiece } from "../../db.ts";
import { qualifierEchec, type CompteRendu } from "../../fabrique/travaux-execution.ts";
import { consigner, tracerUnTravail } from "../../observabilite/journal.ts";
import { noterLObjet } from "../../observabilite/trace.ts";
import { confianceParChamp, NEUTRE_DU_MINIMUM } from "../../scan/confiance.ts";

import {
  raisonDuRattrapage,
  tracerLaPersistance,
  tracerLeRattrapage,
  tracerLeSudoku,
  tracerLaRelectureDesCellules,
  tracerLExtraction,
  tracerLOcr,
  type Passe,
  type RaisonDuRattrapage,
} from "./etapes-de-lecture.ts";
import { Depense, type AppelPaye } from "./depense.ts";
import { porteDEnvoi, RIEN_NE_PART, type PorteDEnvoi } from "./envoi-externe.ts";
import type { ReadFlag } from "@malica/socle/ports/malica";
import { drapeauDesPagesNonLues } from "../../scan/pages-non-lues.ts";
import {
  designerEnChaine,
  erreurAuJournal,
  lireLaChaine,
  ReponseInutilisable,
  type MaillonDeDesignation,
  type ReponseDeDesignation,
} from "./designation.ts";
import { questionDesChamps, SYSTEM_CHAMPS } from "./hors-facture/designer-les-champs.ts";
import { creerRecettesDeLaPiece } from "./par-recette.ts";
import { buildExtractFromTokenPlan } from "./read-piece.ts";
import type { ReglesDeLecture } from "./regles-de-lecture.ts";
import { relireDesCellules, secondLecteurDisponible } from "./paddle.ts";
import { creerLeSudoku } from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";
import { creerLecteurGoogle, type ReglageDuLecteurGoogle } from "./google-docai.ts";
import {
  interroger,
  parseJsonLoose,
  planPourLeModele,
  runVisionRead,
  toRef,
  visionDisponible,
  type InviteDeDesignation,
  type Releve,
  type VisionRead,
} from "./vision.ts";
import { lecteurDeZonesDeLaChaine } from "./zones-par-ia.ts";
import type { LectureDePiece } from "@malica/socle/ports/malica";

interface ContexteLecture {
  piece: {
    id: string;
    tenantId: string;
    source: string;
    contentType: string | null;
    /** Le jour de réception (`AAAA-MM-JJ`). */
    recueLe: string;
    /** Le sens confirmé par la personne (`sensConfirme`), s'il l'est. */
    sens?: "achat" | "vente";
    /** Le sens du type déclaré à l'import (`sensDeclareALImport`) : il ne sert qu'à défaut. */
    sensDeclare?: "achat" | "vente";
    /** Le type de document confirmé par la personne, s'il l'est. */
    typeDeclare?: string;
    /** La grille choisie au crayon parmi celles d'un même type, s'il y en a une. */
    grilleChoisie?: string;
    /** Les pages que la dernière lecture n'a pas lues (`pagesNonLuesDe`). */
    pagesNonLues?: number;
  };
  /** Les mots des formes juridiques du pack (`depots/formes-juridiques.ts`). */
  formesJuridiques: string[];
  /** Ce que la lecture peut envoyer à un fournisseur extérieur (`envoi-externe.ts`). */
  envoi: string;
  /** Le lecteur Google, s'il est en marche (`google-docai.ts`) : il tient la place de Qwen. */
  google?: ReglageDuLecteurGoogle | null;
  packId: string;
  /** La devise du dossier. */
  currency: string;
  /** Toutes les devises du référentiel, pour lire les montants de la pièce. */
  devises: DeviseLue[];
  /** Les règles de lecture du pack au jour de réception (`lireLesReglesDeLecture`). */
  regles: ReglesDeLecture;
  dossier: { raisonSociale: string; identifiantFiscal: string | null };
  taxCodes: Array<{ code: string; label: string; rate: number }>;
  chargeCodes: Array<{ code: string; label: string }>;
  tiers: Array<{
    code: string;
    raisonSociale: string;
    nature: string;
    identifiantFiscal: string | null;
  }>;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return typeof btoa === "function" ? btoa(bin) : Buffer.from(bin, "binary").toString("base64");
}

/**
 * La base a refusé la lecture. Le motif est celui de `lecture_autorisee`, tel
 * quel : ses libellés vivent au référentiel (R4), jamais ici.
 */
export class LectureRefusee extends Error {
  readonly motif: string;
  constructor(motif: string) {
    super(motif);
    this.name = "LectureRefusee";
    this.motif = motif;
  }
}

/**
 * Une lecture de la file qui tombe sur une erreur que la chaîne ne sait pas nommer.
 *
 * ================================================================== POURQUOI
 *
 * Pilote du 8 décembre 2026 : deux pièces, dont un PDF de 22 pages, en erreur avec un code
 * nul. La file inscrit le message de l'exception comme motif, et l'écran n'en lit que les
 * codes `lecture.*` : sans code, il disait « la lecture n'a pas abouti » et proposait de
 * reprendre la photo — qui n'y était pour rien.
 *
 * Ce qui est déjà qualifié passe tel quel : un refus de la base, une panne du fournisseur
 * (la file la rejoue), une erreur qui porte son code. Le reste est une erreur de NOTRE côté,
 * et elle le dit : `lecture.inattendue`, suivi du nom et du message d'origine, que le motif
 * garde pour le diagnostic (l'écran n'en montre que le code). Elle reste technique : la file
 * ne la rejoue pas (`qualifierEchec`).
 */
export function nommerLEchec(erreur: unknown): unknown {
  if (qualifierEchec(erreur) !== "erreur_technique") return erreur;
  const message = erreur instanceof Error ? erreur.message : String(erreur);
  if (codeDeLecture(message)) return erreur;
  const nom = erreur instanceof Error ? erreur.name : typeof erreur;
  return new Error(`lecture.inattendue : ${nom}: ${message}`, { cause: erreur });
}

/**
 * Les deux organes payants. Injectables pour qu'une épreuve prouve que le
 * refus arrête la chaîne AVANT eux ; en service, ce sont toujours les vrais.
 */
interface Lecteurs {
  lire: typeof runVisionRead;
  secondLecteurDisponible: () => boolean;
  /** Le modèle de vision : sa clé posée, et pas refusée depuis peu (`vision.ts`). */
  visionDisponible?: () => boolean;
  /** Un maillon de la chaîne pour les champs d'une pièce hors facture ; absent : le vrai appel. */
  designer?: (
    m: MaillonDeDesignation,
    invite: InviteDeDesignation,
  ) => Promise<ReponseDeDesignation>;
}

const LECTEURS: Lecteurs = { lire: runVisionRead, secondLecteurDisponible, visionDisponible };

/*
 * La qualite d'une lecture, en preuves et non en impression : le contrat
 * rempli vaut 2, des montants qui tiennent valent 1. Trois, c'est une
 * lecture qu'aucun rattrapage ne peut ameliorer.
 */
const QUALITE_PARFAITE = 3;
/**
 * Une relecture de nuit est-elle retenue ? STRICTEMENT meilleure en qualité ; ou, à
 * qualité égale, demandée pour ses lignes et les ayant fait PROUVER par le moteur
 * (5 novembre 2026). Jamais moins bonne, quoi qu'en disent ses lignes.
 */
export function relectureRetenue(avant: number, apres: number, lignesProuvees: boolean): boolean {
  return apres > avant || (apres === avant && lignesProuvees);
}

/**
 * Une seconde lecture remplace-t-elle la première ? Strictement meilleure ; et celle de Google,
 * jamais sans la PREUVE du moteur, qui lui suffit à qualité égale : la première n'en avait pas.
 */
export function secondeRetenue(
  seconde: Pick<VisionRead, "lecteur">,
  prouvee: boolean,
  avant: number,
  apres: number,
): boolean {
  return seconde.lecteur === "google" ? prouvee && apres >= avant : apres > avant;
}

export function qualiteDeLecture(b: {
  contract: string;
  flags: ReadonlyArray<{ code: string }>;
}): number {
  const complet = b.contract === "extract.v1" ? 2 : 0;
  const coherent = b.flags.some((f) => f.code === "ARITHMETIQUE_INCOHERENTE") ? 0 : 1;
  return complet + coherent;
}

/**
 * Le lecteur du rattrapage : toujours un AUTRE que celui qui vient de lire.
 *
 * - la couche de texte d'un PDF → ses images (PDF hybride) ;
 * - PaddleOCR → le modele de vision ;
 * - le modele de vision → PaddleOCR, seulement s'il n'a pas deja ete essaye
 *   sur cette piece (absent, coupe-circuit) et qu'il est la : sinon on
 *   repaierait un appel pour la meme reponse.
 */
export function autreLecteur(
  premiere: Pick<VisionRead, "lecteur" | "paddleTente">,
  paddleDisponible: boolean,
  visionLa = true,
): { sansPaddle?: boolean; sansCoucheTexte?: boolean } | null {
  if (premiere.lecteur === "pdf-text") return { sansCoucheTexte: true };
  // PaddleOCR a lu : l'autre lecteur est le modèle de vision, s'il est là (audit OCR, E-04).
  if (premiere.lecteur === "paddle") return visionLa ? { sansPaddle: true } : null;
  if (premiere.lecteur === "vision" && !premiere.paddleTente && paddleDisponible) return {};
  return null;
}

/**
 * Tout ce qu'une lecture prépare avant d'appeler un lecteur : le contexte de
 * la pièce, ses octets, les paramètres du lecteur, la relecture dans le plan
 * (`construire`) et le sudoku. La première lecture et la relecture de nuit
 * lisent la même pièce, dans le même dossier : elles partagent ceci, à
 * l'instruction près.
 */
/** Le sudoku d'une pièce, sur le contexte que la base rend (`contexteLecture`). */
function sudokuDeLaPiece(
  api: AppelApi,
  pieceId: string,
  contexte: ContexteLecture,
  envoi: PorteDEnvoi,
) {
  return creerLeSudoku(
    api,
    {
      pieceId,
      dossierId: contexte.piece.tenantId,
      packId: contexte.packId,
      recueLe: contexte.piece.recueLe,
      dates: contexte.regles.dates,
      devise: contexte.devises.find((d) => d.code === contexte.currency),
      dossier: {
        matricule: contexte.dossier.identifiantFiscal,
        raisonSociale: contexte.dossier.raisonSociale,
      },
      tiers: contexte.tiers,
      ...(contexte.piece.sens ? { sens: contexte.piece.sens } : {}),
      ...(contexte.piece.sensDeclare ? { sensDeclare: contexte.piece.sensDeclare } : {}),
      ...(contexte.piece.typeDeclare ? { typeDeclare: contexte.piece.typeDeclare } : {}),
      ...(contexte.piece.grilleChoisie ? { grilleChoisie: contexte.piece.grilleChoisie } : {}),
    },
    relireDesCellules,
    lecteurDeZonesDeLaChaine(api, { pieceId, tenantId: contexte.piece.tenantId }, envoi),
  );
}

/**
 * Le relevé d'un plan RELU depuis la base : le lecteur qui l'a relevé n'y est pas gardé, ni ses
 * marques. Ses mots sont donc tenus pour DOUTEUX, comme ceux d'un lecteur génératif : ce que le
 * moteur ne prouve pas se montre signalé, jamais affirmé (`jetonsDuSudoku`). Aucune foi de plus
 * que la première lecture n'en accordait.
 */
const RELEVE_DE_LA_BASE: Pick<VisionRead, "lecteur" | "marques"> = {
  lecteur: "vision",
  marques: [],
};

/**
 * LA PIÈCE SE RELIT SOUS LE TYPE CHOISI AU CRAYON (10 décembre 2026). Une pièce déjà lue ne
 * se relit plus (`piece_deja_lue`, R7) : le crayon change son type, mais l'écran restait vide.
 * Ici, le plan de la dernière lecture se rejoue par le MOTEUR SEUL sous la grille du type
 * choisi (`Sudoku.relireSousLeType`) : aucun lecteur, aucun modèle, aucune lecture décomptée,
 * aucune extraction nouvelle — seuls les champs lus s'inscrivent, et la dernière inscription
 * fait foi pour l'écran.
 */
export async function relireSousLeTypeChoisi(
  api: AppelApi,
  pieceId: string,
): Promise<{ issue: "relue" | "facture" | "sans_type" | "jamais_lue" }> {
  const [contexte, plan] = await Promise.all([
    api.rpc<ContexteLecture>("capture", "contexteLecture", [pieceId]),
    api.rpc<PageToken[]>("capture", "planDeLaPiece", [pieceId]),
  ]);
  noterLObjet({ tenant: contexte.piece.tenantId, piece: pieceId });
  if (plan.length === 0) return { issue: "jamais_lue" };
  const issue = await sudokuDeLaPiece(api, pieceId, contexte, RIEN_NE_PART).relireSousLeType(plan, {
    ...RELEVE_DE_LA_BASE,
    // Une pièce lue à moitié le reste, quel que soit son type.
    pagesNonLues: contexte.piece.pagesNonLues ?? 0,
  });
  return { issue };
}

async function preparer(api: AppelApi, pieceId: string, lecteurs: Lecteurs) {
  // La pièce, son organisation, le pack en vigueur, les taux et les charges :
  // un appel là où il en fallait cinq, mêmes requêtes côté base.
  const contexte = await api.rpc<ContexteLecture>("capture", "contexteLecture", [pieceId]);
  noterLObjet({ tenant: contexte.piece.tenantId, piece: pieceId });
  // Ce que l'organisation laisse partir, lu une fois : toute la lecture passe par cette porte.
  const envoi = porteDEnvoi(contexte.envoi);
  const google = contexte.google ? creerLecteurGoogle(api, contexte.google) : null;

  // Le contexte vient d'être lu sous la même identité : la pièce est visible, c'est son fichier
  // qui n'est jamais arrivé. « Introuvable, ou vous n'y avez pas accès » serait faux.
  const fichier = await api.contenu(pieceId).catch((erreur: unknown) => {
    if (erreur instanceof PieceIntrouvable)
      throw new Error("lecture.fichier_absent", { cause: erreur });
    throw erreur;
  });
  const bytes = fichier.octets;
  // Le type vient de la base. L'ancien flux le tenait du Blob rendu par le
  // stockage, avec le même repli lorsqu'il était vide.
  const mime = contexte.piece.contentType || fichier.type || "image/jpeg";
  const dataUrl = `data:${mime};base64,${toBase64(bytes)}`;

  const chargeCodes = Array.from(
    new Map(contexte.chargeCodes.map((c) => [c.code, { code: c.code, label: c.label }])).values(),
  );

  /*
   * ======================================= LA FABRIQUE DE LECTEURS, BRANCHÉE
   *
   * Un seul point d'insertion, et il est dans `vision.ts` : entre le plan de
   * jetons et la désignation. Ce fichier ne fournit que ce que la fabrique ne
   * peut pas deviner — la pièce, son organisation, la devise du dossier — et
   * ce qu'elle rend est un `VisionSelection`. Tout ce qui suit, ici, est donc
   * inchangé à l'instruction près.
   *
   * Sans recette applicable, le désignateur rend `null` et la passe 2 part
   * comme avant. La non-régression est structurelle : il n'y a rien à
   * désactiver.
   */
  const recettes = creerRecettesDeLaPiece(api, {
    pieceId,
    tenantId: contexte.piece.tenantId,
  });

  // Les paramètres de lecture ne s'écrivent qu'une fois : la première lecture
  // et le rattrapage lisent la même pièce, dans le même dossier.
  const parametres = {
    /*
     * LE SUDOKU D'ABORD (8 novembre 2026, « minimiser au maximum le GPU et
     * l'IA ») : le moteur seul, avant toute désignation. Prouvée pour tout ce
     * que l'écriture exige (`ref.lecture_sans_ia`), la pièce n'appelle aucun
     * modèle ; sinon la recette puis la chaîne partent, et le Sudoku revérifie.
     * `sudoku` est créé plus bas : la fermeture ne l'appelle qu'à la lecture.
     */
    sudokuDAbord: (plan: readonly PageToken[], releve: Pick<Releve, "lecteur" | "marques">) =>
      sudoku.sansIa(plan, releve),
    /*
     * La relecture des cellules (24 novembre 2026) : sur le relevé de PaddleOCR, avant le
     * Sudoku d'abord. Le plan rendu est celui que tout l'aval lit et que la base garde.
     */
    relireLesCellules: async (plan: readonly PageToken[], releve: Releve) => {
      const r = await sudoku.relireLesCellules(plan, releve);
      tracerLaRelectureDesCellules(pieceId, r);
      return r.tokens;
    },
    parRecette: recettes.designer,
    /*
     * La grille hors facture (16 décembre 2026) : un relevé, un procès-verbal ne partent pas
     * à l'invite de désignation de FACTURE. Le moteur les lit sous leur grille (`sudoku.lire`).
     */
    grilleHorsFacture: (plan: readonly PageToken[]) => sudoku.grilleHorsFacture(plan),
    /*
     * Les bornes de la grille hors facture (19 décembre 2026) : un relevé se relit à sa cote
     * (2400 px), feuille cadrée, jusqu'à ses vingt pages, une fois son type connu.
     */
    bornesDeLaGrille: (grille: string) => sudoku.bornesDeLaGrille(grille),
    relireLesCasesDuType: (grille: string, plan: readonly PageToken[], releve: Releve) =>
      sudoku.relireLesCasesDuType(grille, plan, releve),
    /*
     * La chaîne de désignation (Claude, puis DeepSeek, puis l'arrêt), relue
     * en base à CHAQUE désignation : un budget atteint par une autre pièce
     * entre-temps fait basculer celle-ci. La base décide, ce fichier appelle.
     */
    designation: {
      chaine: async () =>
        lireLaChaine(await api.rpc<unknown>("capture", "chaineDeDesignation", [])),
    },
    envoi,
    ...(google ? { google } : {}),
    dataUrl,
    mime,
    // Les octets bruts servent au PDF : sa couche de texte se lit sans modèle.
    bytes,
    // Ce que la couche de texte peut avoir perdu et se croire, par mot (audit OCR, E-16).
    pertesAdmises: contexte.regles.couche,
    // Les premières pages d'un PDF relues en image : la borne du pack (`lecture.pages_max`).
    pagesMax: contexte.regles.pagesMax,
    // Le délai, la mémoire et les mots d'un PDF, et ce qui fait regarder une page.
    reglagesDuPdf: contexte.regles.pdf,
    // La borne de l'image lue (`lecture.cote_de_lecture`) : le type n'est connu qu'après.
    cote: contexte.regles.cotes.lecture,
    chargeCodes,
    // Les tiers du dossier : l'œil doit reconnaître un fournisseur déjà
    // enregistré au lieu de le relire comme un inconnu à chaque facture.
    tiers: contexte.tiers,
    formesJuridiques: new Set(contexte.formesJuridiques),
    dossier: contexte.dossier,
    taxCodes: contexte.taxCodes.map((r) => ({
      code: r.code,
      label: r.label,
      // `String(nombre)` : exactement ce que faisait `String(r.rate)` sur la
      // valeur JSON rendue par PostgREST.
      rate: String(r.rate),
    })),
  };
  const construire = (lecture: VisionRead, reperesDuClient: readonly string[]) =>
    buildExtractFromTokenPlan({
      tokens: lecture.tokens,
      selection: lecture.selection,
      // Les devises du référentiel (`lireLesDevises`) et celle du dossier :
      // la relecture décide de celle de la PIÈCE (`deviseDeLaPiece`), comme
      // le jugement, et lit ses montants avec son exposant et son séparateur.
      devises: contexte.devises,
      deviseDuDossier: contexte.currency,
      // Le matricule de la fiche : c'est lui qui DÉDUIT le sens de la pièce, au
      // lieu de croire ce que le modèle en dit.
      matriculeDossier: contexte.dossier.identifiantFiscal,
      // La convention de date et la forme du matricule : celles du pack (R4).
      regles: contexte.regles,
      // Le lecteur décide des chiffres orientaux (`litLesChiffresOrientaux`).
      lecteur: lecture.lecteur,
      // Les repères du client, de la grille du pack : le nom imprimé dessous n'est pas un émetteur.
      reperesDuClient,
    });

  /*
   * ================================================== LE SUDOKU, APRÈS LA DÉSIGNATION
   *
   * Chaque lecture — la première comme le rattrapage — passe par le sudoku.
   * Par défaut il OBSERVE : il inscrit ce qu'il a lu, et la lecture de la
   * chaîne ressort à l'identique. Branché par le réglage du dossier
   * (`lecture.sudoku` = `designe`, « Réglages comptabilité »), la désignation
   * PROUVÉE remplace celle de la chaîne pour les totaux, les lignes de TVA et
   * les droits. Il rend un `VisionRead` : tout l'aval — relecture dans le
   * plan, contrôles, persistance — est celui d'avant. Voir `sudoku.ts`.
   */
  const sudoku = sudokuDeLaPiece(api, pieceId, contexte, envoi);
  const decimalesDe = (lu: Construite) =>
    (
      contexte.devises.find((d) => d.code === lu.extract["currency"]) ??
      contexte.devises.find((d) => d.code === contexte.currency)
    )?.decimales ?? 0;

  /*
   * Une passe de lecture, et ses trois étapes au journal (`etapes-de-lecture.ts`) :
   * l'appel au lecteur, ce que sa désignation PROPOSE une fois relue dans le
   * plan, puis le verdict du sudoku et son écart. Ce qui sort est la lecture
   * rendue par le sudoku — désignée par la preuve, ou telle quelle — et sa
   * relecture dans le plan, qui fait foi pour la suite.
   */
  const passes: Array<{ depense: Depense; lecture: VisionRead | null }> = [];
  type Lue = { lecture: VisionRead; construite: Construite; depense: Depense };
  /*
   * ============================== LES IA DE SECOURS, DANS L'ORDRE DE LA TOUR (27 décembre 2026)
   *
   * Le dirigeant : « je veux que google participe en tout », et que Google, Claude et DeepSeek
   * passent dans l'ordre qu'il règle. Notre lecteur lit d'abord, le moteur juge. Sans preuve,
   * chacun prend son tour (`designerEnChaine`) : Google relit la photo, un modèle désigne sur le
   * texte lu. Une pièce se relit par Google UNE fois.
   */
  let googleEssaye = false;
  /**
   * La seconde lecture prend-elle la place de la première ? `premiere` a passé le moteur, comme la
   * seconde. Un type hors facture reconnu ne cède à Google qu'à la même grille, sans rien perdre
   * de sûr (`secondeTypeeRetenue`) : la preuve d'une facture n'y change rien.
   */
  const garderLaSeconde = (
    premiere: VisionRead,
    seconde: VisionRead,
    avant: number,
    apres: number,
  ): boolean => {
    const deGoogle = seconde.lecteur === "google";
    const prouvee = sudoku.prouvee(seconde) || seconde.prouveeSansIa === true;
    return (
      (!(deGoogle && sudoku.estTypee(premiere)) &&
        secondeRetenue(seconde, prouvee, avant, apres)) ||
      (deGoogle && sudoku.retenirLaSecondeTypee(premiere, seconde))
    );
  };
  const googlePret = () =>
    google !== null && !googleEssaye && google.disponible() && envoi.permet("image");
  const relireParGoogle = async (
    premiere: VisionRead,
    raison: "grille_incomplete" | "sans_preuve_du_moteur",
  ): Promise<Lue | null> => {
    googleEssaye = true;
    const rattrapage = {
      declenche: true,
      raison,
      differe: false,
      qualiteAvant: null as number | null,
    };
    try {
      // La première passe par les mêmes étapes que la seconde, avant toute comparaison : jamais une
      // lecture brute contre une lecture que le moteur a relue.
      const premiereRelue = raison === "grille_incomplete" ? premiere : await sudoku.lire(premiere);
      const avant = qualiteDeLecture(construire(premiereRelue, await sudoku.reperesDuClient()));
      rattrapage.qualiteAvant = avant;
      const seconde = await lire(
        {
          ...parametres,
          sansPaddle: true,
          appui: premiere,
          // Ce que le moteur ne prouve pas chez Google ne sera pas retenu : aucun modèle ne se
          // paie pour le désigner. Prouvé, un modèle complète l'émetteur et le sens.
          designerSi: async (sansModele) => sudoku.prouvee(await sudoku.lire(sansModele)),
        },
        "rattrapage",
        false,
      );
      const apres = qualiteDeLecture(seconde.construite);
      const retenue = garderLaSeconde(premiereRelue, seconde.lecture, avant, apres);
      tracerLeRattrapage(pieceId, "rattrapage", rattrapage, {
        qualiteApres: apres,
        retenue,
        lecteur: seconde.lecture.lecteur,
      });
      return retenue ? seconde : null;
    } catch (e: unknown) {
      tracerLeRattrapage(pieceId, "rattrapage", rattrapage, { erreur: e });
      console.error(
        `[lecture] Google n'a pas relu — pièce ${pieceId} : ${
          e instanceof Error ? e.message : String(e)
        } ; la première lecture est conservée`,
      );
      return null;
    }
  };
  /**
   * Une pièce HORS FACTURE dont la grille reste incomplète : Google relit, un modèle désigne les
   * champs qui manquent. Aucun ne fait mieux, ou tous sont en panne : la lecture reçue.
   */
  const secourirLaTypee = async (premiere: Lue): Promise<Lue> => {
    const { lecture, depense } = premiere;
    if (!sudoku.typeeEchouee(lecture)) return premiere;
    const parGoogle = google && lecture.lecteur === "paddle" && googlePret() ? google : null;
    const demande = sudoku.champsADesigner(lecture);
    const aDesigner = demande && demande.champs.length > 0 && envoi.permet("texte");
    if (!parGoogle && !aDesigner) return premiere;
    const debut = Date.now();
    try {
      const issue = await designerEnChaine({
        chaine: aDesigner ? await parametres.designation.chaine() : [],
        appeler: interroger({
          envoi,
          depense,
          appeler: lecteurs.designer,
          invite: {
            system: SYSTEM_CHAMPS,
            user: demande
              ? questionDesChamps(demande.grille, demande.champs, planPourLeModele(lecture.tokens))
              : "",
          },
          lire: (r) => {
            const brut = parseJsonLoose(r.answer);
            const refs = Object.fromEntries(
              Object.entries(typeof brut === "object" && brut !== null ? brut : {}).map(
                ([code, v]) => [code, toRef(v)],
              ),
            );
            // Aucun champ rempli : ce maillon a échoué, le suivant prend le relais.
            if (sudoku.remplirLesChamps(lecture, refs) === 0)
              throw new ReponseInutilisable("aucun champ désigné");
            return r;
          },
        }),
        ...(parGoogle
          ? {
              lecteur: {
                rang: parGoogle.rang,
                relire: () => relireParGoogle(lecture, "grille_incomplete"),
              },
            }
          : {}),
      });
      if (issue.issue === "relue") {
        lecture.bascules = issue.bascules;
        return await secourirLaTypee(issue.lecture);
      }
      lecture.bascules = issue.bascules;
      if (issue.issue === "designee") {
        const { reponse, maillon } = issue;
        // La même lecture, complétée : son identité ne change pas, le moteur la suit par elle.
        Object.assign(lecture, {
          selectModel: maillon.modele,
          selectRole: maillon.role,
          model: `${lecture.readModel}+${maillon.modele}`,
          designation: {
            latencyMs: Date.now() - debut,
            tokensIn: reponse.tokensIn,
            tokensOut: reponse.tokensOut,
            ...(reponse.cache ? { cache: reponse.cache } : {}),
          },
          champsDesignes: true,
          tokensIn: (lecture.tokensIn ?? 0) + (reponse.tokensIn ?? 0) || null,
          tokensOut: (lecture.tokensOut ?? 0) + (reponse.tokensOut ?? 0) || null,
        } satisfies Partial<VisionRead>);
      }
    } catch (e: unknown) {
      console.error(
        `[lecture] champs manquants non désignés — pièce ${pieceId} : ${
          e instanceof Error ? e.message : String(e)
        } ; la lecture du moteur est conservée`,
      );
    }
    return premiere;
  };
  const lire = async (
    p: Parameters<Lecteurs["lire"]>[0],
    passe: Passe,
    secours = true,
  ): Promise<Lue> => {
    const depense = new Depense();
    const faite: (typeof passes)[number] = { depense, lecture: null };
    passes.push(faite);
    let relue: Lue | null = null;
    const brute = await tracerLOcr(pieceId, passe, () =>
      lecteurs.lire({
        ...p,
        depense,
        ...(secours && google && googlePret()
          ? {
              autreLecteur: {
                rang: google.rang,
                relire: async (premiere) => {
                  relue = await relireParGoogle(premiere, "sans_preuve_du_moteur");
                  return relue !== null;
                },
              },
            }
          : {}),
      }),
    );
    faite.lecture = brute;
    // Google a mieux lu : sa lecture sort, celle-ci n'est plus qu'une dépense. Reconnue d'un autre
    // type par Google, la pièce peut encore attendre des champs.
    if (relue) return secourirLaTypee(relue);
    const lecture = await sudoku.lire(brute);
    faite.lecture = lecture;
    const reperes = await sudoku.reperesDuClient();
    const proposee = construire(brute, reperes);
    const decimales = decimalesDe(proposee);
    tracerLExtraction(pieceId, passe, proposee, qualiteDeLecture(proposee), decimales);
    tracerLeSudoku(pieceId, passe, sudoku.verdict(lecture), proposee, decimales);
    const lue: Lue = {
      lecture,
      construite: lecture === brute ? proposee : construire(lecture, reperes),
      depense,
    };
    return secours ? secourirLaTypee(lue) : lue;
  };
  /**
   * Inscrire au journal TOUT ce que les passes ont payé, une seule fois : la lecture retenue sous
   * ses noms, les autres sous un nom à elles. Rend les lignes de la lecture retenue. Sans lecture
   * retenue — elle a échoué —, la dépense s'inscrit quand même : les plafonds la lisent.
   * La facturation n'en sait rien : elle compte des pièces rendues (`consommerLecture`).
   */
  const inscrireLaDepense = async (retenue: VisionRead | null) => {
    const aInscrire = passes.splice(0);
    const autres = aInscrire.flatMap(({ depense, lecture }) => {
      if (!lecture) return lignesDesAppels(depense.tous);
      const perdus = lignesDesAppels(depense.perdus);
      return lecture === retenue ? perdus : [...lignesEcartees(lecture), ...perdus];
    });
    const noter = (l: readonly EntreeDuJournal[]) =>
      journaliser(api, contexte.piece.tenantId, pieceId, l);
    await noter(autres);
    return noter(retenue ? entreesDuJournal(retenue) : []);
  };
  /** Exécuter la suite d'une lecture : si elle échoue, sa dépense s'inscrit avant l'erreur. */
  const enComptant = async <T>(suite: () => Promise<T>): Promise<T> => {
    try {
      return await suite();
    } catch (e) {
      await inscrireLaDepense(null);
      throw e;
    }
  };
  /** Le modèle de vision peut-il relire : là, et l'organisation laisse partir une image. */
  const visionLa = () =>
    (google ? googlePret() : (lecteurs.visionDisponible?.() ?? true)) && envoi.permet("image");
  return {
    contexte,
    parametres,
    sudoku,
    recettes,
    lire,
    decimalesDe,
    visionLa,
    parGoogle: google !== null,
    garderLaSeconde,
    googleARelu: () => googleEssaye,
    inscrireLaDepense,
    enComptant,
  };
}

export async function readPieceFlow(
  api: AppelApi,
  pieceId: string,
  lecteurs: Lecteurs = LECTEURS,
): Promise<LectureDePiece> {
  /*
   * ================================ LE COMPTEUR : DEUX TEMPS, ET L'ORDRE EST LA RÈGLE
   *
   * 1. ICI, avant tout appel payant : la base dit si cette lecture est permise.
   *    Faux, on s'arrête avec le motif de la base. Le plafond se vérifie UNE
   *    fois : une pièce commencée se termine, rattrapage compris.
   * 2. TOUT EN BAS, juste avant de rendre : `lecture_consommer`. Une lecture qui
   *    lève — modèle indisponible, citation refusée, persistance refusée — ne
   *    se facture pas, parce que la personne n'a rien reçu.
   *
   * Ce fichier ne porte ni seuil, ni compteur, ni libellé : il appelle, la base
   * décide (R3, R4). Une pièce lue compte UNE lecture, rattrapage compris.
   */
  noterLObjet({ piece: pieceId });
  const verdict = await api.rpc<{ autorisee: boolean; motif: string }>(
    "capture",
    "lectureAutorisee",
    [pieceId],
  );
  if (!verdict.autorisee) {
    // Refusée AVANT tout appel payant : l'étape du lecteur le dit, avec le motif de la base.
    consigner("ocr", "refus", {
      cle: `${pieceId}:premiere`,
      piece: pieceId,
      detail: { passe: "premiere", motif: verdict.motif },
    });
    /*
     * Le refus s'INSCRIT : la lecture d'arrière-plan lancée par la file hors
     * ligne n'a personne à qui répondre, et un refus qui ne s'écrit nulle part
     * est un silence — indistinguable d'une panne. La base rejoue le verdict et
     * inscrit son propre motif (code). Si l'inscription échoue, on le crie :
     * la lecture reste refusée, mais l'échec ne se tait pas.
     */
    await api.rpc("capture", "inscrireRefusDeLecture", [pieceId]).catch((e: unknown) => {
      console.error(
        `refus de lecture NON inscrit — pièce ${pieceId}, motif ${verdict.motif} : ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    });
    throw new LectureRefusee(verdict.motif);
  }

  const prete = await preparer(api, pieceId, lecteurs);
  return prete.enComptant(() => lireEtRendre(api, pieceId, lecteurs, prete));
}

/** La lecture permise et préparée, jusqu'à ce qu'elle soit rendue et comptée. */
async function lireEtRendre(
  api: AppelApi,
  pieceId: string,
  lecteurs: Lecteurs,
  prete: Awaited<ReturnType<typeof preparer>>,
): Promise<LectureDePiece> {
  const {
    contexte,
    parametres,
    sudoku,
    recettes,
    lire,
    decimalesDe,
    visionLa,
    parGoogle,
    garderLaSeconde,
    googleARelu,
    inscrireLaDepense,
  } = prete;

  const premiere = await lire(parametres, "premiere");
  const premiereLecture = premiere.lecture;
  let read = premiereLecture;
  let built = premiere.construite;

  /*
   * ================================= DEUX LECTEURS, ET LE SECOND RATTRAPE LE PREMIER
   *
   * 14 octobre 2026, a la demande du dirigeant : « garder les deux, Paddle en
   * premiere couche et l'OCR en seconde ». L'ordre : la couche de texte d'un
   * PDF (exacte, gratuite), puis PaddleOCR, puis le modele de vision.
   *
   * LE DECLENCHEUR EST UNE PREUVE, PAS UN SEUIL. Deux preuves, depuis le
   * 24 octobre 2026 : le contrat sort partiel (le schema n'est pas rempli),
   * OU les montants ne tiennent pas (`ARITHMETIQUE_INCOHERENTE` : HT + TVA +
   * droits ne donnent pas le TTC imprime). La seconde n'en declenchait aucun :
   * une lecture complete mais fausse restait telle quelle, avec un drapeau.
   *
   * ON NE GARDE LA SECONDE QUE SI ELLE FAIT STRICTEMENT MIEUX. A egalite, la
   * premiere gagne : on ne remplace pas un defaut connu par un defaut inconnu.
   *
   * ON NE RELIT JAMAIS AVEC LE LECTEUR QUI VIENT DE LIRE (`autreLecteur`).
   */
  /*
   * ====================================== UNE PIÈCE PROUVÉE NE SE RATTRAPE PAS
   *
   * Mesuré sur le staging le 1er novembre 2026 : 4,6 s de lecture, puis 17 s
   * de rattrapage par le modèle de vision, déclenché parce que le contrat sort
   * « partiel » (des prix TTC unitaires qu'aucune facture n'imprime), et dont
   * la lecture était écartée. Quand le sudoku a DÉSIGNÉ la pièce (réglage
   * `lecture.sudoku` = `designe`, pièce prouvée), ses totaux tiennent par
   * preuve : un second lecteur ne peut pas faire mieux sur eux. En
   * observation, rien ne change.
   */
  const autre = autreLecteur(premiereLecture, lecteurs.secondLecteurDisponible(), visionLa());
  const qualiteAvant = qualiteDeLecture(built);
  const raison = raisonDuRattrapage(
    built,
    qualiteAvant >= QUALITE_PARFAITE,
    autre !== null,
    sudoku.prouvee(premiereLecture),
  );
  /*
   * Une lecture ARRÊTÉE faute de budget ne se rattrape pas : un second lecteur
   * se paierait, et sa désignation s'arrêterait au même endroit.
   */
  const aRattraper =
    qualiteAvant < QUALITE_PARFAITE &&
    autre !== null &&
    !sudoku.prouvee(premiereLecture) &&
    premiereLecture.sansModele === undefined;
  /*
   * ======================================== LA RELECTURE DE NUIT (17 novembre 2026)
   *
   * Mesuré sur le staging le 1er novembre 2026 : 19,4 s médianes par lecture,
   * dont 13 à 15 s de rattrapage, le plus souvent écarté. Le dirigeant a
   * décidé que la lecture lourde passe en différé : « la nuit, si ni le client
   * ni le cabinet n'a corrigé ». Réglage du dossier, `lecture.relecture_nuit` :
   *
   *   coupee           le rattrapage part ici, tout de suite ;
   *   active (défaut)  la première lecture est persistée et rendue ; la même
   *                    relecture — même déclencheur, même autre lecteur — est
   *                    INSCRITE dans la file, pas avant la lecture + le délai
   *                    (`relirePiece`, que le coureur exécute).
   *
   * La base répond (`app.relecture_de_nuit`), et on ne la questionne que si le
   * rattrapage partirait : une lecture parfaite ne coûte pas un appel de plus.
   * Si elle ne peut pas répondre, on le crie et on rattrape comme avant —
   * c'est le comportement du réglage coupé, pas une valeur devinée.
   */
  /*
   * ========================================= LES LIGNES À VÉRIFIER (5 novembre 2026)
   *
   * Décision du dirigeant : les lignes qu'aucune somme ne prouve se montrent « lu, non
   * vérifié » le jour ; la NUIT les reprend, avec l'autre lecteur, et le moteur les prouve
   * au matin. Jamais en journée : ce n'est pas un rattrapage synchrone.
   */
  /*
   * ============================ UNE PIÈCE QUE RIEN N'A RECONNUE (27 décembre 2026)
   *
   * Ni facture, ni type connu, et Google n'a pas encore eu son tour (un modèle passait avant lui et
   * a répondu) : il relit tout de suite. Jamais la nuit, qui n'a plus la première lecture à comparer.
   */
  const sansTypeARelire =
    parGoogle &&
    autre?.sansPaddle === true &&
    !sudoku.prouvee(premiereLecture) &&
    sudoku.sansType(premiereLecture);
  const lignesARelire = autre !== null && sudoku.lignes(premiereLecture) === "a_verifier";
  const differee =
    !sansTypeARelire && (aRattraper || lignesARelire)
      ? await relectureDeNuitActive(api, pieceId)
      : false;
  const rattrapage = {
    declenche: (aRattraper || sansTypeARelire) && !differee,
    raison: sansTypeARelire ? ("grille_incomplete" as const) : raison,
    differe: differee,
    qualiteAvant,
  };
  // Google a déjà relu dans la file : sa relecture est au journal.
  if (!rattrapage.declenche && !googleARelu())
    tracerLeRattrapage(pieceId, "rattrapage", rattrapage);
  if (rattrapage.declenche) {
    /*
     * ============== UN ECHEC AU RATTRAPAGE NE DETRUIT PAS CE QU'ON TIENT DEJA
     *
     * Quelle que soit l'erreur : cle absente, quota, reponse tronquee, PDF
     * sans image. Seules les pannes de fournisseur etaient epargnees ; une
     * erreur du modele de vision au rattrapage faisait donc echouer TOUTE la
     * lecture, et la premiere — partielle mais reelle — etait perdue (audit
     * du 24 octobre 2026). La premiere lecture existe : c'est elle qui sort.
     */
    try {
      const seconde = await lire({ ...parametres, ...autre, appui: premiereLecture }, "rattrapage");
      const qualiteApres = qualiteDeLecture(seconde.construite);
      const retenue = garderLaSeconde(premiereLecture, seconde.lecture, qualiteAvant, qualiteApres);
      tracerLeRattrapage(pieceId, "rattrapage", rattrapage, {
        qualiteApres,
        retenue,
        lecteur: seconde.lecture.lecteur,
      });
      if (retenue) {
        read = seconde.lecture;
        built = seconde.construite;
      }
    } catch (e: unknown) {
      tracerLeRattrapage(pieceId, "rattrapage", rattrapage, { erreur: e });
      console.error(
        `[lecture] rattrapage impossible — pièce ${pieceId} : ${
          e instanceof Error ? e.message : String(e)
        } ; la première lecture est conservée`,
      );
    }
  }

  const { lecture: aPersister, flags } = lectureAPersister(
    pieceId,
    contexte.packId,
    read,
    built,
    sudoku.constats(read),
  );
  // Les champs du sudoku, pour la lecture RETENUE seulement, dans la même transaction que
  // son plan de jetons : tout s'inscrit, ou rien, et la lecture se rejoue ou dit son échec.
  await tracerLaPersistance(pieceId, "premiere", built, decimalesDe(built), () =>
    api.rpc<{ extractionId: string | null }>("capture", "persisterLecture", [
      { ...aPersister, champsLus: sudoku.champsAInscrire(read) },
    ]),
  );

  // Les recettes en observation se comparent à la lecture retenue. Elles n'y changent rien.
  await recettes.observer(read.tokens, read.selection);

  /*
   * La relecture s'inscrit APRÈS la lecture qu'elle relit : la base en tire
   * l'heure (la lecture + le délai) et l'identité de la lecture à relire. Un
   * échec ne prive pas la personne de sa lecture — elle est persistée — mais
   * il se crie : une relecture promise et jamais inscrite est un silence.
   */
  if (differee) {
    await api
      .rpc("capture", "inscrireRelecture", [
        pieceId,
        {
          lecteur: premiereLecture.lecteur,
          paddleTente: premiereLecture.paddleTente,
          ...(lignesARelire ? { lignes: true } : {}),
        },
      ])
      .catch((e: unknown) => {
        console.error(
          `[lecture] relecture de nuit NON inscrite — pièce ${pieceId} : ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      });
  }

  const journal = await inscrireLaDepense(read);

  // La pièce se juge sur ce que la base porte désormais.
  const analyse = await api.rpc<{ verdict: string }>("capture", "analyser", [pieceId]);
  await controlerLesRegles(api, pieceId);

  /*
   * Le deuxième temps du compteur, et le dernier geste avant de rendre : la
   * base porte le résultat, l'analyse a abouti, rien ne peut plus lever que
   * le comptage lui-même. Ni plus tôt (une lecture qui échoue ne se facture
   * pas), ni plus d'une fois (la base ne compte jamais deux fois une pièce).
   *
   * ============================== UN DÉPASSEMENT À LA FRONTIÈRE EST ACCEPTÉ
   *
   * Le contrôle (en tête) et le comptage (ici) ne sont pas atomiques : deux
   * pièces lues en parallèle à 64/65 passent toutes deux la porte ; deux
   * instances du serveur peuvent lire la même pièce deux fois (le registre
   * des lectures en cours est en mémoire de processus) ; un processus qui
   * meurt entre la persistance et le comptage offre la lecture.
   *
   * Les fermer exigerait de RÉSERVER la lecture avant d'en connaître le
   * résultat — donc de facturer un échec, ce que la règle de ce fichier
   * interdit. Arbitrage : un dépassement d'une ou deux lectures à la
   * frontière du forfait plutôt qu'un client facturé pour une lecture qu'il
   * n'a pas reçue. C'est un arbitrage de prix, écrit au dossier de la
   * livraison. Ne pas « corriger » ce trou en réservant en tête.
   *
   * Si ce comptage échoue — plafond atteint entre-temps par une AUTRE pièce lue
   * en parallèle —, l'erreur remonte : on ne rend pas gratuitement ce que la
   * base a refusé de compter. Ce n'est pas silencieux, et c'est à la base de
   * dire non.
   */
  await api.rpc("capture", "consommerLecture", [pieceId]);

  return {
    pieceId,
    contract: built.contract,
    citations: built.citations.length,
    flags,
    valid: built.valid,
    model: read.model,
    latencyMs: read.latencyMs,
    tokensIn: read.tokensIn,
    tokensOut: read.tokensOut,
    verdict: analyse.verdict,
    journal,
  };
}

/** Ce que `readPieceFlow` construit d'une lecture (`buildExtractFromTokenPlan`). */
type Construite = ReturnType<typeof buildExtractFromTokenPlan>;

/**
 * La confiance de la DÉSIGNATION, que chaque champ lu prend au minimum avec celle de ses
 * jetons (`confianceParChamp`) — et le contrôle `confiance_lecture` dit « à vérifier »
 * tout champ sous la réserve du pack.
 *
 * Une pièce que le Sudoku a prouvée SEUL pour tout ce que l'écriture exige
 * (`prouveeSansIa`, `ref.lecture_sans_ia`) n'a été désignée par aucun modèle : sa
 * sélection porte le score par défaut d'une sélection vide (0,5), qui n'est la mesure de
 * rien. Il passait pour une confiance, sous la réserve, et chaque champ d'un PDF propre
 * sortait « à vérifier » (recette du 11 novembre 2026, point 6.2). Le moteur désigne ou
 * s'abstient : sa désignation prend le NEUTRE du minimum, comme une recette, et la
 * confiance d'un champ est celle de son relevé — exacte pour la couche de texte d'un
 * PDF, celle de l'OCR pour une photo.
 *
 * Le score GLOBAL de la sélection (`field_confidence.overall`, la file du cabinet) n'est
 * pas touché : une pièce lue sans IA ne se range pas pour autant parmi les validables
 * d'un geste.
 */
export function confianceDeLaDesignation(
  read: Pick<VisionRead, "prouveeSansIa" | "selection">,
): number {
  return read.prouveeSansIa === true ? NEUTRE_DU_MINIMUM : read.selection.overall_confidence;
}

/**
 * La lecture telle que la base la persiste, et ses drapeaux — la première
 * comme une relecture retenue : un seul endroit pour le dire.
 */
function lectureAPersister(
  pieceId: string,
  packId: string,
  read: VisionRead,
  built: Construite,
  constats: readonly ReadFlag[],
) {
  // Projection des articles cités pour l'analyse par famille (PME).
  // La famille est résolue par le pack (compte, puis motif de désignation) —
  // aucune famille en dur ici, et aucun article sans citation persistée.
  const extract = built.extract as {
    document_kind?: string | null;
    document_date?: string | null;
    articles?: Array<Record<string, string | null>>;
  };

  // La lecture et ses articles partent ensemble : côté API, une seule
  // transaction. Une lecture persistée sans ses articles n'existe plus.
  // Un sens indéterminé n'est pas une lecture ratée : c'est une question
  // posée à la personne. On la marque pour que l'écran la pose.
  // Des pages non lues se gardent avec la lecture : le jugement et la relecture sous un autre
  // type les y retrouvent (`pagesNonLuesDe`).
  const flags = [
    ...built.flags,
    ...(extract.document_kind
      ? []
      : [{ field: "document_kind", code: "direction.incertaine" as const }]),
    ...(read.pagesNonLues ? [drapeauDesPagesNonLues(read.pagesNonLues)] : []),
    ...constats,
  ];

  return {
    flags,
    lecture: {
      pieceId,
      packId,
      tokens: read.tokens,
      contract: built.contract,
      extract: built.extract,
      citations: built.citations,
      flags,
      articles: extract.articles ?? [],
      documentKind: extract.document_kind ?? null,
      /*
       * Une date NON LUE vaut `null`, jamais la chaîne vide.
       *
       * `??` ne retient que `null` et `undefined` : une chaîne vide passait au
       * travers et arrivait à Postgres en `''::date`, qui refuse. Toute la
       * persistance de la lecture échouait alors — pour un champ absent.
       */
      documentDate: extract.document_date?.trim() ? extract.document_date : null,
      // Comment la pièce a été relevée, et la confiance de chaque champ lu :
      // posées avec la lecture, qui est immuable (R7).
      mode: read.readModel,
      confianceParChamp: confianceParChamp(
        built.citations,
        read.tokens,
        confianceDeLaDesignation(read),
      ),
    },
  };
}

/*
 * Le journal des exécutions : une ligne par organe, chacune à son tarif.
 *
 * Un organe sans tarif en vigueur ne se journalise pas : `agents_run_log`
 * refuse d'écrire un coût sans origine, et c'est juste.
 *
 * ================================================= CE QUI A ÉTÉ CORRIGÉ ICI
 *
 * Le commentaire précédent affirmait que le prix de Qwen-VL-OCR « n'a pas été
 * relevé ». Il était périmé : le tarif est en base depuis le 4 octobre 2026.
 *
 * Et surtout, l'échec ne partait QUE dans le champ `journal` de la réponse,
 * que rien ne lit. Résultat, mesuré le 5 octobre : zéro ligne de relevé dans
 * `agents.agent_runs`, et personne ne le savait. La cause était banale — les
 * deux pièces d'essai ont été lues à 14:47:40, et la migration du tarif
 * appliquée à 15:00:22, treize minutes trop tard — mais c'est l'INVISIBILITÉ
 * qui a coûté : sans coût journalisé, le plafond de `agents.budgets` ne mord
 * sur rien.
 *
 * Un échec de journalisation crie donc maintenant dans le journal du serveur.
 * Il ne fait toujours pas échouer la lecture : la pièce est lue, et une
 * dépense non mesurée ne doit pas priver la personne de son résultat.
 */
/** Une ligne du journal des exécutions (`agents_run_log`), avant son envoi. */
interface EntreeDuJournal {
  agent: string;
  model: string;
  role: string;
  passe: { latencyMs: number; tokensIn: number | null; tokensOut: number | null };
  status: "ok" | "degraded" | "error";
  erreur: string | null;
  /** Coupé en route : la base estime ses jetons. */
  coupe?: boolean;
}

/** Les lignes du cache d'un appel à Claude, chacune à son tarif. */
function lignesDuCache(
  agent: string,
  model: string,
  cache: { lus: number | null; ecrits: number | null } | undefined,
): EntreeDuJournal[] {
  return (
    [
      ["cache", cache?.lus ?? 0],
      ["cache_ecriture", cache?.ecrits ?? 0],
    ] as const
  )
    .filter(([, n]) => n > 0)
    .map(([role, n]) => ({
      // Un agent à part : la dépense compte (par modèle), mais une ligne de
      // cache n'est pas une pièce désignée de plus au compteur de la tour.
      agent: `${agent}.cache`,
      model,
      role,
      passe: { latencyMs: 0, tokensIn: n, tokensOut: null },
      status: "ok",
      erreur: null,
    }));
}

/**
 * Les appels payés que la lecture rendue ne compte pas (`depense.ts`). Sous un nom d'agent à eux :
 * la dépense se somme par modèle, et le journal ne les prend pas
 * pour des pièces désignées de plus.
 */
function lignesDesAppels(appels: readonly AppelPaye[]): EntreeDuJournal[] {
  return appels.flatMap((a) => {
    const agent = `malica.lecture.${a.organe}.perdu`;
    return [
      {
        agent,
        model: a.modele,
        role: a.role,
        passe: a,
        status: "error" as const,
        erreur: `appel.perdu: ${a.perdu ?? "lecture_non_rendue"}`,
        coupe: a.coupe ?? false,
      },
      ...lignesDuCache(agent, a.modele, a.cache),
    ];
  });
}

/** Une lecture payée puis écartée : ses seules lignes qui ont coûté, sous un nom d'agent à elles. */
function lignesEcartees(read: VisionRead): EntreeDuJournal[] {
  return entreesDuJournal(read)
    .filter((l) => l.passe.tokensIn !== null || l.passe.tokensOut !== null)
    .map((l) => ({ ...l, agent: `${l.agent}.ecartee` }));
}

/** Un modèle a-t-il désigné : la pièce entière, ou les champs manquants d'un autre type ? */
const unModeleADesigne = (read: VisionRead): boolean =>
  read.sansModele === undefined || read.champsDesignes === true;

/** Ce qu'une lecture inscrit au journal : le relevé, la désignation, chaque bascule. */
export function entreesDuJournal(read: VisionRead): EntreeDuJournal[] {
  const [releve, designation] = (
    [
      ["malica.lecture.releve", read.readModel, "vision", read.releve],
      // Le role vient de la MEME source que le modele : voir `selectRole`.
      ["malica.lecture.designation", read.selectModel, read.selectRole, read.designation],
    ] as const
  ).map(([agent, model, role, passe]) => ({
    agent,
    model,
    role,
    passe,
    status: "ok" as EntreeDuJournal["status"],
    erreur: null as string | null,
  }));
  /*
   * ======================================= LA CHAÎNE DE DÉSIGNATION AU JOURNAL
   *
   * Un repli a désigné : sa ligne dit `degraded`, et le motif de la première
   * bascule. Chaque maillon sauté a SA ligne, sous son propre couple (modèle,
   * rôle), sans jetons — donc à coût nul —, avec son motif. Un arrêt n'a pas
   * de ligne de désignation (aucun modèle n'a désigné) : ses maillons disent
   * `arret.budgets_epuises`.
   */
  const bascules = read.bascules ?? [];
  const premiere = bascules[0];
  if (premiere && designation) {
    designation.status = "degraded";
    designation.erreur = `repli.${premiere.motif}`;
  }
  /*
   * Le cache du prompt système de Claude se facture à part : sa lecture et
   * son écriture ont chacune leur ligne, sous leur rôle tarifé (`cache`,
   * `cache_ecriture`), pour que le plafond morde sur la facture exacte.
   */
  const cache =
    designation && unModeleADesigne(read)
      ? lignesDuCache(designation.agent, read.selectModel, read.designation.cache)
      : [];
  return [
    ...(releve ? [releve] : []),
    ...(designation && unModeleADesigne(read) ? [designation] : []),
    ...cache,
    ...bascules.map((b) => ({
      agent: designation?.agent ?? "",
      model: b.modele,
      role: b.role,
      passe: { latencyMs: 0, tokensIn: null, tokensOut: null },
      status: "error" as const,
      erreur: erreurAuJournal(b, read.sansModele ?? null),
    })),
  ];
}

async function journaliser(
  api: AppelApi,
  tenantId: string,
  pieceId: string,
  entrees: readonly EntreeDuJournal[],
) {
  return Promise.all(
    entrees.map(({ agent, model, role, passe, status, erreur, coupe }) =>
      api
        .rpc<string | null>("capture", "journaliserAgent", [
          {
            tenantId,
            agent,
            model,
            role,
            status,
            latencyMs: passe.latencyMs,
            tokensIn: passe.tokensIn,
            tokensOut: passe.tokensOut,
            pieceId,
            erreur,
            coupe: coupe ?? false,
          },
        ])
        .then(
          () => ({ agent, model, journalise: true as const }),
          (e: unknown) => {
            const raison = e instanceof Error ? e.message.slice(0, 200) : String(e);
            // Fort, et non dans un champ que personne ne lit : une dépense non
            // mesurée est une dépense sans plafond.
            console.error(
              `coût NON journalisé — agent ${agent}, modèle ${model}, rôle ${role} : ${raison}`,
            );
            return { agent, model, journalise: false as const, raison };
          },
        ),
    ),
  );
}

/**
 * Relire la lecture avec les règles de sa grille. Le contrôle signale à la tour et ne décide rien : son
 * échec ne prive pas la personne de sa lecture, mais il se crie.
 */
async function controlerLesRegles(api: AppelApi, pieceId: string): Promise<void> {
  await api.rpc<unknown>("capture", "controlerLesRegles", [pieceId]).catch((e: unknown) => {
    console.error(
      `[lecture] règles de la grille NON contrôlées — pièce ${pieceId} : ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  });
}

/** La lecture porte-t-elle que le moteur n'y a rien contrôlé (deux essais tombés) ? */
const nonControlee = (flags: ReadonlyArray<{ code: string }>): boolean =>
  flags.some((f) => f.code === "moteur.non_execute");

/** La base dit si la relecture de nuit est active ; une réponse impossible se crie. */
async function relectureDeNuitActive(api: AppelApi, pieceId: string): Promise<boolean> {
  try {
    return await api.rpc<boolean>("capture", "relectureDeNuit", [pieceId]);
  } catch (e: unknown) {
    console.error(
      `[lecture] réglage de la relecture de nuit illisible — pièce ${pieceId} : ${
        e instanceof Error ? e.message : String(e)
      } ; le rattrapage part tout de suite`,
    );
    return false;
  }
}

/** Ce que `fabrique.relecture_a_faire` rend (dépôt `capture`, `relectureAFaire`). */
interface RelectureAFaire {
  pieceId: string;
  contract: string;
  flags: ReadonlyArray<{ code: string }>;
  /** `lignes` : la première lecture laissait des lignes à vérifier (5 novembre 2026). */
  consigne: Pick<VisionRead, "lecteur" | "paddleTente"> & { lignes?: boolean };
  abstention: string | null;
  trace: string | null;
}

/**
 * La relecture de nuit d'une pièce — un travail `relecture_piece` de la file,
 * exécuté par le coureur quand son heure est venue.
 *
 * ================================================================ L'ORDRE
 *
 * 1. AVANT tout appel payant, la base dit s'il faut s'abstenir : la pièce a
 *    été remplacée, une lecture plus récente fait foi, une PERSONNE l'a
 *    corrigée ou validée depuis (le client ou le cabinet : une précision, une
 *    écriture, une décision, un retour…), ou la relecture de nuit a été coupée
 *    entre-temps. S'abstenir n'est pas échouer : le travail se termine, et son
 *    motif le dit.
 * 2. L'AUTRE lecteur relit, et le sudoku repasse — exactement comme le
 *    rattrapage synchrone (`lire` = `sudoku.lire(lecteurs.lire(p))`).
 * 3. Le coût se journalise, que la relecture soit retenue ou non : le modèle a
 *    été payé, et une dépense non mesurée est une dépense sans plafond.
 * 4. Elle n'est retenue que si elle fait STRICTEMENT mieux (même règle qu'au
 *    rattrapage) — à qualité égale, si le moteur n'avait pas contrôlé la première. Retenue, elle est persistée comme une lecture NOUVELLE, par
 *    sa porte (`capture_relecture_persist`), qui revérifie qu'aucune personne
 *    n'a corrigé la pièce pendant qu'on lisait ; puis la pièce se rejuge.
 *
 * Elle ne se décompte pas : « une pièce lue compte UNE lecture, rattrapage
 * compris », et la relecture est ce rattrapage, différé.
 */
export async function relirePiece(
  api: AppelApi,
  travail: { travailId: string; pieceId: string; tentative?: number },
  lecteurs: Lecteurs = LECTEURS,
): Promise<CompteRendu> {
  /*
   * Une trace ENFANT de l'opération qui a fait naître la pièce (sa capture) :
   * la chronologie de la pièce suit la relecture de nuit jusqu'à elle. La même
   * tentative rejouée retombe sur la même trace (`travailId`), sans doubler une
   * étape. Sans journal joignable, la relecture se fait quand même, sans parente.
   */
  const parente = await traceDOrigineDeLaPiece(travail.pieceId).catch(() => null);
  return tracerUnTravail("relecture_piece", parente, () => relire(api, travail, lecteurs), {
    travailId: travail.travailId,
    ...(travail.tentative === undefined ? {} : { tentative: travail.tentative }),
  });
}

async function relire(
  api: AppelApi,
  travail: { travailId: string; pieceId: string },
  lecteurs: Lecteurs,
): Promise<CompteRendu> {
  const { travailId, pieceId } = travail;
  noterLObjet({ piece: pieceId });
  const aFaire = await api.rpc<RelectureAFaire>("capture", "relectureAFaire", [travailId]);
  if (aFaire.pieceId !== pieceId) {
    throw new Error(`relecture : le travail ${travailId} ne vise pas la pièce ${pieceId}`);
  }
  const avant = qualiteDeLecture(aFaire);
  /*
   * Le rattrapage différé, au journal : relu ou non, et pourquoi. Une
   * abstention est une raison nommée (`abstention_<motif>`), jamais un silence.
   */
  const rattrapage = (raison: RaisonDuRattrapage, declenche: boolean) => ({
    declenche,
    raison,
    differe: true,
    qualiteAvant: avant,
  });
  const abstention = (raison: string, detail: Record<string, unknown> = {}): CompteRendu => {
    tracerLeRattrapage(pieceId, "relecture", rattrapage(`abstention_${raison}`, false));
    return { motif: `relecture.abstention.${raison}`, detail };
  };
  if (aFaire.abstention) return abstention(aFaire.abstention, { trace: aFaire.trace });

  if (avant >= QUALITE_PARFAITE) return abstention("deja_parfaite");
  const prete = await preparer(api, pieceId, lecteurs);
  const { contexte, parametres, sudoku, lire, decimalesDe, visionLa, inscrireLaDepense } = prete;
  // L'autre lecteur se choisit une fois la porte d'envoi lue : une image qui ne doit pas partir
  // n'a que les lecteurs de nos machines.
  const autre = autreLecteur(aFaire.consigne, lecteurs.secondLecteurDisponible(), visionLa());
  if (!autre) return abstention("sans_autre_lecteur");
  const declenchee = rattrapage(raisonDuRattrapage(aFaire, false, true, false), true);
  const { lecture: seconde, construite } = await prete.enComptant(() =>
    lire({ ...parametres, ...autre }, "relecture"),
  );
  await inscrireLaDepense(seconde);
  // Une relecture que le moteur n'a pas contrôlée ne remplace rien : le travail finit en erreur, et
  // la tour la compte avec les pannes de la nuit.
  const constats = sudoku.constats(seconde);
  if (nonControlee(constats))
    throw new Error(`relecture : le moteur est tombé deux fois sur la pièce ${pieceId}`);

  const apres = qualiteDeLecture(construite);
  /*
   * Une relecture demandée pour ses LIGNES (`consigne.lignes`) est retenue, à qualité
   * égale, quand le moteur PROUVE ses lignes : la somme des lignes, taux par taux, ferme
   * sur le total. C'est le calcul qui tranche, jamais le lecteur (l'IA ne rend aucun
   * verdict).
   */
  const lignesProuvees = aFaire.consigne.lignes === true && sudoku.lignes(seconde) === "prouvees";
  const retenue =
    aFaire.consigne.lignes === true
      ? relectureRetenue(avant, apres, lignesProuvees) &&
        (seconde.lecteur !== "google" || sudoku.prouvee(seconde))
      : secondeRetenue(seconde, sudoku.prouvee(seconde), avant, apres) ||
        (nonControlee(aFaire.flags) && apres >= avant);
  const detail = { avant, apres, lecteur: seconde.lecteur, lignesProuvees };
  tracerLeRattrapage(pieceId, "relecture", declenchee, {
    qualiteApres: apres,
    retenue,
    lecteur: seconde.lecteur,
  });
  if (!retenue) return { motif: "relecture.ecartee", detail };

  const { lecture } = lectureAPersister(pieceId, contexte.packId, seconde, construite, constats);
  try {
    await tracerLaPersistance(pieceId, "relecture", construite, decimalesDe(construite), () =>
      api.rpc<{ extractionId: string | null }>("capture", "persisterRelecture", [
        { ...lecture, travailId, champsLus: sudoku.champsAInscrire(seconde) },
      ]),
    );
  } catch (e: unknown) {
    // Une personne a corrigé la pièce PENDANT la relecture : la base refuse,
    // et la relecture s'abstient — la correction humaine l'emporte.
    if (e instanceof Error && e.message.includes("refus.relecture.corrigee")) {
      return abstention("correction_humaine", { ...detail, pendant: true });
    }
    throw e;
  }
  await api.rpc<{ verdict: string }>("capture", "analyser", [pieceId]);
  await controlerLesRegles(api, pieceId);
  return { motif: "relecture.retenue", detail };
}
