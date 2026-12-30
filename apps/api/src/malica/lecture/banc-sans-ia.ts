/**
 * Le banc sans IA ni GPU : chaque pièce d'un corpus, par la chaîne de
 * production, sans aucun modèle — et chaque concept imprimé compté.
 *
 * ================================================================= LA CHAÎNE
 *
 *   relevé    `relever()` (vision.ts) : la couche de texte d'un PDF, sinon
 *             l'OCR rapide sur CPU (`OCR_URL`, le service ONNX du dépôt),
 *             gardé par pièce dans `--cache` ; ou le plan déjà relevé que le
 *             corpus porte (les jeux du dirigeant) ;
 *   jetons    `jetonsDuSudoku` : montants, dates, identifiants, lettres ;
 *   preuve    `resoudreLaPiece` + le moteur WASM : centre (sommes, lettres),
 *             rangées middle-out, parties, experts nommés ;
 *   contexte  la grille du TYPE de la pièce et le pack, lus en base
 *             (`lireLeContexteDuSudoku`) ; le dossier connu.
 *
 * Aucun désignateur, aucun modèle : ce banc mesure ce que le moteur lit SEUL.
 *
 * ================================================================= LA MESURE
 *
 * Pour chaque champ mesuré :
 *   juste      imprimé, lu, égal à la vérité ;
 *   faux       imprimé, lu, différent — interdit ;
 *   silence    imprimé, non lu (« inconnu ») — honnête, à gagner ;
 *   invente    non imprimé, et pourtant lu — interdit comme le faux.
 * Les champs mesurés sont ceux de la grille quand la vérité du corpus est
 * complète (le jeu d'ALGORIA) ; sinon ceux que la vérité connaît, et « inventé »
 * ne se compte pas. Les rangées du tableau se comptent cellule par cellule.
 * Par pièce, le SENS (achat / vente) des parties : un échange est compté.
 *
 *   OCR_URL=http://127.0.0.1:8095 DATABASE_URL_ADMIN=… \
 *   node --experimental-strip-types apps/api/src/malica/lecture/banc-sans-ia.ts \
 *     --corpus algoria:outils/jeu-algoria --cache <dossier> [--cas 001,002] [--sortie r.json]
 *
 * Corpus : `algoria:<dossier>`, `synthetique:<dossier>`, `dirigeant:<fichier json>`,
 * `photo:<image>:<vérité json>` (une pièce réelle, lue sur place, jamais copiée ; ou la photo
 * d'une pièce fictive d'`outils/photos-de-test`).
 *
 * Le banc échoue (code 1) dès qu'une valeur affirmée est fausse, qu'une valeur est
 * inventée ou que les parties sont échangées : zéro est la seule mesure acceptée.
 *
 * `--verrou <fichier json>` : la CI, à chaque PR. Le banc échoue alors sur tout ÉCART à l'état
 * verrouillé (`verrou-du-banc.ts`) : les fautes déjà connues y sont nommées, une de plus bloque.
 * `--ecrire-verrou` l'écrit au lieu de le comparer.
 *
 * ============================================================ LE LECTEUR
 *
 * `--lecteur paddle` (le défaut) : le relevé de production, PaddleOCR sur CPU, aucun
 * modèle. `--lecteur qwen` : le second lecteur des cas difficiles, Alibaba
 * `qwen-vl-ocr` (le millésime de `modeles.ts`), À LA PLACE de PaddleOCR — pour mesurer
 * ce qu'il ferait prouver au Sudoku. C'est un choix explicite, jamais un repli :
 * sans `QWEN_API_KEY` et `QWEN_BASE_URL`, le banc refuse de partir ; un relevé qui
 * reviendrait d'un autre lecteur est une panne de la pièce. La couche de texte d'un PDF
 * reste première, comme en production : elle ne part jamais chez Alibaba. Chaque appel
 * réseau est compté, et `--plafond-appels` (300 par défaut) les borne : au-delà, la
 * pièce est en panne, dite. Le coût s'estime au tarif de `agents.model_pricing`.
 *
 * ============================================================ L'OMBRE PROMUE
 *
 * `--ombre-promue <passe>` (15 décembre 2026) : la sortie d'une passe d'ombre tient lieu de
 * la sortie active, à chaque appel du moteur où elle existe. Le bulletin compte alors ses
 * valeurs fausses et inventées comme celles de l'actif : ce que l'activation donnerait.
 * L'interrupteur `lecture.ombre_<passe>` doit être allumé dans la base du banc.
 *
 * Plusieurs passes (`--ombre-promue a,b,c`, Lot 8) : leur effet combiné. Chaque passe rejoue
 * la pièce d'origine, indépendamment des autres. Les sorties qui se prouvent doivent dire la
 * même chose (mêmes champs, mêmes valeurs, mêmes statuts) : alors cette sortie tient lieu de
 * l'actif. Deux sorties prouvées qui diffèrent sont un doute : l'actif reste. Aucune ne se
 * prouve : la première passe qui rejoue, dans l'ordre donné, tient lieu de l'actif.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import pg from "pg";
import { normaliserMatricule } from "@malica/socle/matricule";
import type { DeviseLue } from "@malica/socle/montant-imprime";

import {
  resoudre,
  type ChampDeGrille,
  type ChampLu,
  type EntreeDuSudoku,
  type SortieDuSudoku,
} from "@malica/sudoku";

import { ClientEnFile } from "../../client-en-file.ts";
import { DEVISES_LUES_D_ESSAI } from "../../scan/devise-d-essai.ts";

import {
  GRILLE_DE_LA_LECTURE_CITEE,
  champsDeLaGrille,
  jetonsDuSudoku,
  lireLeContexteDuSudoku,
  exigencesAConfirmer,
  exigencesNonTenues,
  selectionSansIa,
  prouveePourLEcriture,
  relectureRetenue,
  resoudreLaPiece,
  type ContexteDuSudoku,
} from "./sudoku.ts";
import type { MarqueDeLaPage } from "@malica/socle/ports/malica";

import { resolveFromTokenPlan } from "./token-plan.ts";
import { grilleDuTitre } from "./hors-facture/le-titre-designe-la-grille.ts";
import {
  jetonsDuReleveARelire,
  lireLaPieceTypee,
  releveMieuxLu,
  type PieceTypee,
} from "./hors-facture/lecture-typee.ts";
import { relireDesCellules } from "./paddle.ts";
import { lireLePdf, type ReglagesDuPdf } from "./pdf-pages.ts";
import {
  arabeSurLaRangee,
  avecLesConfirmations,
  avecLesRelectures,
  cellulesContredites,
  jetonsDEnTeteARelire,
  type LectureDeCellule,
} from "./relecture.ts";
import type { PertesAdmises } from "./pdf-text.ts";
import { lireLesReglesDeLecture } from "./regles-de-lecture.ts";
import type { PageToken } from "./token-plan.ts";
import { relever } from "./vision.ts";
import { promouvoirLOmbre } from "./ombre-promue.ts";
import { jetonsDeLaZone, type DemandeHauteDefinition } from "./relecture-haute-definition.ts";
import { ecartsAuVerrou, etatDuBanc, type VerrouDuBanc } from "./verrou-du-banc.ts";

export { promouvoirLOmbre };
import { modeleOcr } from "../modeles.ts";

/* ============================================================ LES DONNÉES == */

type Concepts = Readonly<Record<string, unknown>>;

/** Une rangée de la vérité, en décimal. */
interface RangeeVraie {
  readonly designation?: string | undefined;
  readonly quantite?: string | undefined;
  readonly prix_unitaire_ht?: string | undefined;
  readonly prix_unitaire_ttc?: string | undefined;
  readonly remise_ligne?: string | undefined;
  readonly montant_ligne_ht?: string | undefined;
  readonly taux_tva_ligne?: string | undefined;
}

interface ReleveGarde {
  readonly tokens: PageToken[];
  /** Les cachets vus sans modèle (le second lecteur) ; absents d'un relevé gardé avant eux. */
  readonly marques?: MarqueDeLaPage[];
  readonly lecteur: string;
  /**
   * Le grand côté auquel l'image a été lue (`?cote=N`) : les boîtes des jetons sont celles de
   * cette lecture, et la relecture des cellules en part. Absent d'un relevé gardé avant elle.
   */
  readonly cote?: number;
  readonly millisecondes: number;
  /** Le premier temps d'une image (le tableau) : quand il est arrivé, et s'il a prouvé. */
  readonly tableau?: { readonly millisecondes: number; readonly prouve: boolean };
  /** Les appels réseau du relevé (`--lecteur qwen`) : une page, ou une bande. */
  readonly appels?: number;
  /** Les jetons facturés du relevé (`--lecteur qwen`). */
  readonly jetons?: { readonly entree: number; readonly sortie: number };
}

/** Une pièce du banc, quel que soit son corpus. */
export interface PieceDuBanc {
  readonly corpus: string;
  readonly id: string;
  readonly type: string;
  readonly grille: string | null;
  readonly rendu: string;
  readonly langue: string;
  readonly gabarit: string | null;
  readonly devise: string;
  readonly jour: string;
  readonly sens: "achat" | "vente" | null;
  readonly dossier: { readonly matricule: string; readonly raison: string } | null;
  /**
   * La fiche de la contrepartie dans le dossier, telle que la première facture confirmée de
   * ce tiers l'a créée (son matricule, son nom imprimé). Le banc ne la donne au moteur
   * qu'avec `--tiers-connus` : il mesure alors une facture SUIVANTE de ce tiers.
   */
  readonly tiersConnu?: {
    readonly code: string;
    readonly matricule: string;
    readonly raison: string;
  };
  /** La devise du dossier (celle du pack) : celle d'une pièce qui n'en imprime aucune. */
  readonly deviseDuDossier: string;
  /**
   * La vraie valeur d'un champ que la pièce n'imprime PAS, quand la vérité la connaît (la
   * devise réelle d'une pièce du jeu d'ALGORIA). Un champ que le moteur DÉDUIT du dossier
   * (`ref.concepts.defaut_du_dossier`) se juge contre elle : juste si la pièce est bien
   * dans la devise du dossier, faux sinon. Sans elle, une valeur déduite est inventée.
   */
  readonly nonImprimes?: Readonly<Record<string, string>>;
  readonly concepts: Concepts;
  readonly confondus: Readonly<Record<string, string>>;
  /** `grille` : la vérité couvre toute la grille ; sinon les seuls champs connus. */
  readonly verite: "complete" | "partielle";
  /**
   * Les champs que la pièce rend faux exprès (un total faux, un montant
   * illisible, une date absente) : la seule lecture juste est de ne rien en
   * dire. Lus, ils sont faux ; tus, ils sont justes.
   */
  readonly interdits?: readonly string[];
  /** `prouve` : la preuve des jetons du tableau, jouée dès leur arrivée (`surLeTableau`). */
  readonly releve: (prouve?: (tokens: PageToken[]) => boolean) => Promise<ReleveGarde>;
  /** Relire des cellules seules (une image d'une page) ; gardé en cache comme le relevé. */
  readonly relire?: (
    boites: readonly (readonly [number, number, number, number])[],
    /** La page des boîtes ; la première à défaut. */
    page?: number,
    /** Relire aussi avec le modèle arabe, comme la production pour une rangée arabe. */
    arabe?: boolean,
  ) => Promise<LectureDeCellule[] | null>;
}

/**
 * `signale` : le moteur rend une valeur SIGNALÉE (`statut: "signale"`) — une piste à
 * vérifier, qu'il n'affirme pas. Elle n'est ni juste ni fausse : comptée à part, avec,
 * pour la transparence, combien de ces pistes la vérité aurait données fausses
 * (`signaleFaux`).
 */
type Issue = "juste" | "faux" | "silence" | "invente" | "signale";

export interface MesureDuChamp {
  readonly champ: string;
  readonly expert: string;
  /** Le type du champ de la grille (`ligne` pour une cellule du tableau). */
  readonly type?: string;
  readonly issue: Issue;
  readonly attendu: unknown;
  readonly lu: string | null;
  /** Une piste signalée que la vérité dit fausse (ou présente quand rien n'est imprimé). */
  readonly signaleFaux?: boolean;
  /**
   * Un silence NORMAL : la valeur attendue n'est nulle part dans la lecture de la pièce
   * (`absenteDeLaLecture`) — perdue par l'OCR, illisible, ou non imprimée telle que la
   * vérité la dit. Aucun moteur ne la prouverait sur ce relevé.
   */
  readonly normal?: boolean;
}

export interface MesureDeLaPiece {
  readonly corpus: string;
  readonly id: string;
  readonly type: string;
  readonly grille: string | null;
  readonly rendu: string;
  readonly langue: string;
  readonly gabarit: string | null;
  readonly lecteur: string | null;
  readonly releveMs: number | null;
  /** Les appels réseau du relevé et ses jetons (`--lecteur qwen`). */
  readonly appels?: number | null;
  readonly jetons?: ReleveGarde["jetons"] | null;
  /** Le premier temps de l'image : ses millisecondes, et s'il prouvait déjà la pièce. */
  readonly tableau?: ReleveGarde["tableau"] | null;
  readonly sudokuMs: number | null;
  readonly issue: SortieDuSudoku["issue"] | "sans_grille" | "panne";
  readonly raison: string | null;
  readonly sens: {
    readonly attendu: string | null;
    readonly lu: string | null;
    readonly juste: boolean | null;
    readonly raison: string | null;
  };
  readonly champs: readonly MesureDuChamp[];
  /**
   * La grille que le TITRE imprimé désigne (`grilleDuTitre`), contre la grille du vrai type de
   * la pièce : la classification que la production fait avant de lire un type hors facture.
   */
  readonly classification?: { readonly attendue: string | null; readonly lue: string | null };
  /** La fermeture du relevé par son solveur (statut, preuves jouées, écarts), quand il en a une. */
  readonly fermeture?: PieceTypee["releve"] | null;
  /**
   * La pièce telle que la PRODUCTION la lit (24 novembre 2026) : la grille de la lecture
   * citée (`facture`) quel que soit le type, la relecture des cellules dans les conditions
   * de la production (`relectureRetenue`), et la règle du Sudoku d'abord — prouvée pour
   * tout ce que l'écriture exige (`prouveePourLEcriture`). `sansIa` : aucun modèle ne serait
   * appelé. Le reste du bulletin mesure le PLAFOND : la grille du vrai type de la pièce.
   */
  readonly production?: {
    readonly sansIa: boolean;
    /** Sans IA AVANT la relecture des cellules : ce que la production lisait jusqu'ici. */
    readonly sansIaAvantRelecture: boolean;
    readonly relue: boolean;
    /** Les exigences de l'écriture que la pièce ne tient pas : pourquoi elle appelle un modèle. */
    readonly manque: readonly string[];
    /**
     * Le nom de l'émetteur que la production AFFIRMERAIT sans IA (la sélection du Sudoku
     * d'abord), jugé contre la vérité : `juste` nul sans vérité. Le banc ne jugeait que le
     * champ du centre ; la production prend aussi le nom des parties (anneau 2).
     */
    readonly emetteur?: { readonly lu: string | null; readonly juste: boolean | null };
    /**
     * Parmi elles, celles dont une valeur est PROPOSÉE (à vérifier) : une confirmation de la
     * personne suffit. Absent : mesure d'avant le 3 décembre 2026.
     */
    readonly aConfirmer?: readonly string[];
    readonly erreur?: string;
  } | null;
  readonly erreur?: string;
}

/* ===================================================== LA NORMALISATION === */

/**
 * Un texte comparé sans casse, voyelles courtes, ponctuation ni espaces doublés. Les
 * ligatures « œ » et « æ » valent leurs deux lettres : NFKC ne les décompose pas, et la
 * vérité du jeu du dirigeant écrit « Main d'oeuvre » là où la pièce imprime « d'œuvre »
 * (50/31, diagnostic du 8 novembre 2026 — le seul « faux » du treillis 1 ↔ 7 venait de là).
 */
function texteNormal(v: unknown): string {
  return latins(String(v))
    .normalize("NFKC")
    .toLocaleLowerCase("fr")
    .replace(/œ/gu, "oe")
    .replace(/æ/gu, "ae")
    .replace(/[ً-ْـ]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Les chiffres orientaux en chiffres latins. */
function latins(s: string): string {
  return s.replace(/[٠-٩]/gu, (c) => String(c.charCodeAt(0) - 0x0660));
}

/**
 * Un identifiant : lettres et chiffres seuls, en majuscules. Les lettres arabes restent : un mot
 * voisin collé au numéro (« 001827فاتورة ») est une faute, et se comptait juste.
 */
const identifiantNormal = (v: unknown) =>
  latins(String(v))
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/**
 * La vérité d'un identifiant sans le libellé que sa saisie a gardé en tête (« N° 1547 ») :
 * un repère du champ, ou sa fin (« Facture N° » → « N° »), suivi d'un blanc ou d'un
 * deux-points. Le libellé n'est pas la valeur : le moteur rend « 1547 », que la pièce
 * imprime derrière « N° ». Les repères viennent de la grille, en base.
 */
function sansSonLibelle(attendu: unknown, champ: ChampDeGrille): string {
  const v = String(attendu).trim();
  const libelles = [...champ.reperes_fr, ...champ.reperes_ar].flatMap((r) => {
    const mots = r.trim().split(/\s+/u);
    return mots.map((_, i) => mots.slice(i).join(" "));
  });
  const pris = libelles
    .filter(
      (l) => l && v.toLowerCase().startsWith(l.toLowerCase()) && /^[\s:]/u.test(v.slice(l.length)),
    )
    .sort((a, b) => b.length - a.length)[0];
  return pris ? v.slice(pris.length).replace(/^[\s:]+/u, "") : v;
}

/** Un nombre décimal de la vérité (« 841.849 », 385) en unités de l'exposant. */
export function enUnites(v: unknown, exposant: number): bigint | null {
  if (v === null || v === undefined) return null;
  const s = latins(String(v)).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/u.exec(s);
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(exposant, "0");
  if (frac.length > exposant) return null;
  const n = BigInt(m[2]! + frac);
  return m[1] ? -n : n;
}

/** Une date de la vérité en ISO (« 08/08/2026 » → « 2026-08-08 »). */
export function dateIso(v: unknown): string {
  const s = latins(String(v)).trim();
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/u.exec(s);
  return m ? `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : s;
}

const entier = (v: string | null | undefined): bigint | null =>
  v !== null && v !== undefined && /^-?\d+$/u.test(v) ? BigInt(v) : null;

/** Le pourcentage d'un code de taux du barème (`TVA19` → « 19 », `EXO` → « 0 »). */
function pourcentDuTaux(contexte: ContexteDuSudoku, code: string): string {
  for (const bareme of Object.values(contexte.pack.baremes)) {
    const t = bareme.find((x) => x.code === code);
    if (t) return String(t.ppm / 10_000);
  }
  if (Object.values(contexte.pack.taux_nuls ?? {}).some((t) => t.includes(code))) return "0";
  return code;
}

/* ============================================================ LA MESURE ==== */

interface Lecture {
  readonly lu: string | null;
  readonly juste: boolean;
}

/**
 * Une vérité qui s'imprime de plusieurs façons sur la même pièce : le nom d'une partie en
 * français ET en arabe (un en-tête bilingue, un carnet pré-imprimé). La lecture est juste si
 * elle est l'une d'elles.
 */
interface UneDe {
  readonly uneDe: readonly unknown[];
}
const estUneDe = (v: unknown): v is UneDe =>
  v !== null && typeof v === "object" && Array.isArray((v as UneDe).uneDe);

function comparer(
  champ: ChampDeGrille,
  attendu: unknown,
  sortie: SortieDuSudoku,
  contexte: ContexteDuSudoku,
  exposant: number,
): Lecture {
  if (estUneDe(attendu)) {
    const lectures = attendu.uneDe.map((a) => comparer(champ, a, sortie, contexte, exposant));
    return lectures.find((l) => l.juste) ?? lectures[0] ?? { lu: null, juste: false };
  }
  // La remise globale que les lignes ont fermée, quand le centre ne l'a pas lue : la production
  // l'inscrit sous son champ (`champsLusAInscrire`), le banc la juge donc aussi.
  const remiseDesLignes: ChampLu | undefined =
    sortie.lignes?.remise_globale &&
    champsDeLaGrille(contexte.grille).lignes["remise_globale"] === champ.code
      ? {
          valeur: sortie.lignes.remise_globale.valeur,
          refs: sortie.lignes.remise_globale.refs,
          statut: sortie.lignes.statut,
        }
      : undefined;
  const c =
    sortie.champs[champ.code]?.statut === "absent" || !sortie.champs[champ.code]
      ? (remiseDesLignes ?? sortie.champs[champ.code])
      : sortie.champs[champ.code];
  // Un champ par taux : la vérité est { "19": "159.951" }, la lecture ses instances.
  if (
    c?.instances !== undefined ||
    (attendu !== null && typeof attendu === "object" && champ.type === "montant")
  ) {
    const lu: Record<string, string> = {};
    for (const i of c?.instances ?? [])
      if (i.valeur !== null) lu[pourcentDuTaux(contexte, i.taux)] = i.valeur;
    if (Object.keys(lu).length === 0) return { lu: null, juste: false };
    const att = (attendu ?? {}) as Record<string, unknown>;
    const juste =
      Object.keys(att).length === Object.keys(lu).length &&
      Object.entries(att).every(([t, v]) => {
        const l = entier(lu[String(Number(t))]);
        return l !== null && enUnites(v, exposant) === l;
      });
    return { lu: JSON.stringify(lu), juste };
  }
  const v = c && c.statut !== "absent" ? c.valeur : null;
  if (v === null || v === undefined) return { lu: null, juste: false };
  if (attendu === null || attendu === undefined) return { lu: v, juste: false };
  switch (champ.type) {
    case "date":
      // Une date-heure de la vérité : le moteur lit la date ; l'heure n'est pas un champ à lui.
      return { lu: v, juste: v === dateIso(attendu).slice(0, 10) };
    case "montant": {
      // Un montant que la preuve dit imprimé en négatif (une retenue, un acompte : « -43,199 »)
      // vaut son montant, comme l'écriture le prend (`normaliser-montants.ts`, en valeur
      // absolue) : le moteur rend le signe imprimé, le banc juge le montant.
      const lu = entier(v);
      const montant =
        lu !== null && lu < 0 && imprimesNegatifs(contexte.grille).has(champ.code) ? -lu : lu;
      return { lu: v, juste: montant !== null && enUnites(attendu, exposant) === montant };
    }
    case "identifiant":
      return {
        lu: v,
        juste: identifiantNormal(v) === identifiantNormal(sansSonLibelle(attendu, champ)),
      };
    case "booleen":
      return { lu: v, juste: (String(attendu) === "true") === (v !== "false") };
    case "nombre":
    case "taux":
      return { lu: v, juste: Number(latins(v).replace(",", ".")) === Number(attendu) };
    default: {
      // Une coordonnée composite (téléphone, e-mail…) : chaque partie imprimée doit y être.
      if (typeof attendu === "object") {
        const lu = texteNormal(v);
        const parts = Object.values(attendu as Record<string, unknown>).filter(Boolean);
        return { lu: v, juste: parts.every((p) => lu.includes(texteNormal(p))) };
      }
      // Un champ liste à domaine rend un CODE : la vérité (un code, ou le texte imprimé)
      // se ramène au même domaine.
      if (champ.valeurs && champ.valeurs.length > 0) {
        const cle = (x: unknown) => texteNormal(x).replace(/ /gu, "");
        const vrai =
          champ.valeurs.find(
            (d) => cle(d.code) === cle(attendu) || d.formes.some((f) => cle(f) === cle(attendu)),
          )?.code ?? String(attendu);
        // Un titre double (« Bon de Livraison/Facture ») : juste si l'une de ses formes est
        // celle du code lu.
        const formesLues = champ.valeurs.find((d) => d.code === v)?.formes ?? [];
        return {
          lu: v,
          juste: v === vrai || formesLues.some((f) => cle(attendu).includes(cle(f))),
        };
      }
      if (champ.expert === "tiers")
        return { lu: v, juste: nomNormal(v, contexte) === nomNormal(attendu, contexte) };
      return { lu: v, juste: texteNormal(v) === texteNormal(attendu) };
    }
  }
}

/** Les champs que les preuves de la grille disent imprimés en négatif (`imprimes_negatifs`). */
function imprimesNegatifs(grille: ContexteDuSudoku["grille"]): ReadonlySet<string> {
  const codes = new Set<string>();
  for (const p of grille.preuves) {
    const e = p.expression as { imprimes_negatifs?: unknown } | null;
    if (Array.isArray(e?.imprimes_negatifs))
      for (const c of e.imprimes_negatifs) if (typeof c === "string") codes.add(c);
  }
  return codes;
}

/** Une raison sociale sans sa forme juridique (le pack les nomme) ni ses espaces. */
function nomNormal(v: unknown, contexte: ContexteDuSudoku): string {
  const formes = new Set(contexte.formesJuridiques.map((f) => texteNormal(f).replace(/ /gu, "")));
  return texteNormal(v)
    .split(" ")
    .filter((m) => !formes.has(m))
    .join("");
}

/**
 * Le montant en lettres : la vérité est le texte imprimé, le moteur rend le
 * montant qu'il dit. Juste s'il est l'un des totaux à payer de la vérité.
 */
function montantDesLettres(
  sortie: SortieDuSudoku,
  code: string,
  concepts: Concepts,
  exposant: number,
): Lecture {
  const c = sortie.champs[code];
  const v = c && c.statut !== "absent" ? c.valeur : null;
  if (v === null || v === undefined) return { lu: null, juste: false };
  const totaux = ["total_ttc", "net_a_payer", "montant_net_a_payer", "montant_total"]
    .filter((k) => Object.hasOwn(concepts, k))
    .map((k) => enUnites(concepts[k], exposant));
  return { lu: v, juste: totaux.includes(entier(v)) };
}

/** Les cellules du tableau, rangée par rangée, dans l'ordre de la page. */
function mesurerLesRangees(
  sortie: SortieDuSudoku,
  vraies: readonly RangeeVraie[] | undefined,
  contexte: ContexteDuSudoku,
  exposant: number,
): MesureDuChamp[] {
  if (!vraies) return [];
  const lues = sortie.lignes?.instances ?? [];
  const out: MesureDuChamp[] = [];
  const n = Math.max(lues.length, vraies.length);
  // Des lignes lues sans preuve se montrent « lu, non vérifié » : signalées, comme une
  // désignation incertaine. Le banc dit si elles étaient justes (`signaleFaux`).
  const sansPreuve = sortie.lignes?.statut === "signale";
  const cellule = (
    champ: string,
    attendu: unknown,
    lu: string | null,
    juste: boolean,
    signalee = sansPreuve,
  ) => {
    const imprime = attendu !== undefined && attendu !== null;
    if (signalee && lu !== null) {
      out.push({
        champ: `lignes.${champ}`,
        expert: "lignes",
        type: "ligne",
        issue: "signale",
        attendu,
        lu,
        signaleFaux: !imprime || !juste,
      });
      return;
    }
    const issue: Issue | null = imprime
      ? lu === null
        ? "silence"
        : juste
          ? "juste"
          : "faux"
      : lu === null
        ? null
        : "invente";
    if (issue)
      out.push({ champ: `lignes.${champ}`, expert: "lignes", type: "ligne", issue, attendu, lu });
  };
  for (let i = 0; i < n; i++) {
    const v = vraies[i] ?? {};
    const l = lues[i];
    const prixVrai = l?.prix_ttc
      ? v.prix_unitaire_ttc
      : (v.prix_unitaire_ht ?? v.prix_unitaire_ttc);
    const num = (att: unknown, lu: string | undefined) => ({
      lu: lu ?? null,
      juste: lu !== undefined && enUnites(att, exposant) === entier(lu),
    });
    const q = num(v.quantite, l?.quantite?.valeur);
    cellule("quantite", v.quantite, q.lu, q.juste);
    const p = num(prixVrai, l?.prix?.valeur);
    cellule("prix", prixVrai, p.lu, p.juste);
    const m = num(v.montant_ligne_ht, l?.montant.valeur);
    cellule("montant", v.montant_ligne_ht, m.lu, m.juste);
    // Une remise de la vérité en fraction (0.08) se lit en pourcentage imprimé (8 %).
    const remiseVraie =
      v.remise_ligne !== undefined && Number(v.remise_ligne) < 1
        ? String(Math.round(Number(v.remise_ligne) * 100_000) / 1000)
        : v.remise_ligne;
    // Une ligne PROUVÉE sans remise affirme une remise nulle : q × PU = montant. La vérité
    // « remise : 0 » d'une ligne qui n'en imprime pas est cette valeur-là. Une ligne
    // partielle (quantité ou prix tus) n'affirme rien de sa remise.
    const sansRemise = l?.quantite && l.prix && !l.remise && Number(remiseVraie) === 0;
    const r = sansRemise ? { lu: "0", juste: true } : num(remiseVraie, l?.remise?.valeur);
    cellule("remise", remiseVraie, r.lu, r.juste);
    const t = l?.taux ? pourcentDuTaux(contexte, l.taux.code) : null;
    cellule("taux", v.taux_tva_ligne, t, t !== null && Number(t) === Number(v.taux_tva_ligne));
    const d = l?.designation?.valeur ?? null;
    // L'espace qu'un OCR perd ou ajoute n'est pas un mot : la désignation se compare sans lui.
    // Ni l'accent qu'il perd (« boite » pour « boîte ») : la lettre reste la même.
    // Le signe de multiplication et la lettre x se valent dans une dimension (« 160 × 80 »
    // imprimé, « 160 x 80 » dans la vérité) : c'est la même désignation.
    const sansEspace = (x: unknown) =>
      texteNormal(String(x).replace(/×/gu, "x"))
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/gu, "")
        .replace(/ /gu, "");
    // Une vérité arabe saisie dans l'ordre VISUEL (les lettres de droite à gauche rendues de
    // gauche à droite : « ﺓﺩﺭﻮﺘﺴﻣ », 100/D-14 de la couche de texte) est le même texte que sa
    // lecture dans l'ordre logique : elle se compare aussi retournée.
    const vraie = sansEspace(v.designation);
    // (retournée AVANT la normalisation : la ligature « ﻼ » se décompose en lam puis alif)
    const visuelle = /\p{Script=Arabic}/u.test(vraie)
      ? sansEspace([...String(v.designation)].reverse().join(""))
      : null;
    cellule(
      "designation",
      v.designation,
      d,
      d !== null && (sansEspace(d) === vraie || sansEspace(d) === visuelle),
      // une désignation est LUE, jamais affirmée (décision du 6 décembre 2026) : elle se
      // montre, elle ne compte ni juste ni fausse
      true,
    );
  }
  return out;
}

/* ========================================================= UNE PIÈCE ====== */

/** Le contexte de la grille de production, par pack, devise et jour : lu une fois. */
const contextesDeProduction = new Map<string, Promise<ContexteDuSudoku>>();

function contexteDeProduction(
  db: pg.Pool,
  packId: string,
  devise: string,
  jour: string,
): Promise<ContexteDuSudoku> {
  const cle = `${packId}|${devise}|${jour}`;
  let c = contextesDeProduction.get(cle);
  if (!c) {
    c = (async () => {
      const client = await db.connect();
      try {
        return await lireLeContexteDuSudoku(
          client,
          packId,
          GRILLE_DE_LA_LECTURE_CITEE,
          devise,
          jour,
        );
      } finally {
        client.release();
      }
    })();
    contextesDeProduction.set(cle, c);
  }
  return c;
}

/**
 * La relecture zoomée du banc : les jetons d'identifiant et de date restés signalés, relus
 * seuls par le second lecteur ; rendus `relu` quand la relecture concorde (`relecture.ts`).
 * Les mêmes jetons, ou les jetons confirmés.
 */
async function confirmerLEnTete(
  piece: PieceDuBanc,
  tokens: PageToken[],
  sortie: SortieDuSudoku,
  contexte: ContexteDuSudoku,
): Promise<PageToken[]> {
  const seuil = contexte.pack.confiance_du_texte;
  if (!piece.relire || typeof seuil !== "number") return tokens;
  const genres = new Map(contexte.grille.champs.map((c) => [c.code, c.type] as const));
  const aRelire = jetonsDEnTeteARelire(tokens, sortie, genres);
  if (aRelire.length === 0) return tokens;
  const page = tokens[aRelire[0]!]!.page;
  const surLaPage = aRelire.filter((i) => tokens[i]!.page === page);
  const lues = await piece.relire(
    surLaPage.map((i) => [tokens[i]!.x0, tokens[i]!.y0, tokens[i]!.x1, tokens[i]!.y1] as const),
    page,
  );
  if (!lues) return tokens;
  const confirmes = avecLesConfirmations(tokens, surLaPage, lues, seuil);
  return confirmes.some((t, i) => t !== tokens[i]) ? confirmes : tokens;
}

/**
 * La zone que le moteur demande de relire en grand, relue par le second lecteur quand
 * `lecture.relecture_haute_definition` vaut 1, et gardée aux conditions de la production
 * (`relectureRetenue`). `null` : éteinte, sans demande, ou rien gardé.
 */
async function relireLaZoneSignalee(
  piece: PieceDuBanc,
  tokens: PageToken[],
  avant: SortieDuSudoku,
  contexte: ContexteDuSudoku,
  demande: DemandeHauteDefinition | undefined,
  resoudreLePlan: (plan: PageToken[]) => SortieDuSudoku,
): Promise<{ tokens: PageToken[]; sortie: SortieDuSudoku } | null> {
  if (!piece.relire || !demande || !contexte.relectureHauteDefinition) return null;
  const zone = jetonsDeLaZone(tokens, demande, contexte.regles.relectureCasesMax);
  if (zone.length === 0) return null;
  // Le second lecteur en panne ne coupe pas le banc : la pièce reste telle que lue.
  const lues = await piece
    .relire(
      zone.map((i) => [tokens[i]!.x0, tokens[i]!.y0, tokens[i]!.x1, tokens[i]!.y1] as const),
      tokens[zone[0]!]!.page,
      zone.some((i) => arabeSurLaRangee(tokens, tokens[i]!)),
    )
    .catch((e: unknown) => {
      console.error(`relecture en grand : second lecteur en panne — ${piece.id} : ${String(e)}`);
      return null;
    });
  if (!lues) return null;
  const relus = avecLesRelectures(tokens, zone, lues);
  const sortie = resoudreLePlan(relus);
  const garde = relectureRetenue(avant, sortie);
  console.error(
    `relecture en grand ${piece.id} : ${zone
      .map((i) => `${JSON.stringify(tokens[i]!.text)} → ${JSON.stringify(relus[i]!.text)}`)
      .join(", ")} — ${garde ? "gardée" : "écartée"}`,
  );
  return garde ? { tokens: relus, sortie } : null;
}

/** Les tiers que le dossier connaît pour cette pièce : sa fiche, si le banc la donne. */
function tiersDuBanc(
  piece: PieceDuBanc,
  tiersConnus: boolean,
): { code: string; matricule: string; raison_sociale: string }[] {
  const t = tiersConnus ? piece.tiersConnu : undefined;
  return t ? [{ code: t.code, matricule: t.matricule, raison_sociale: t.raison }] : [];
}

export async function mesurerLaPiece(
  db: pg.Pool,
  packId: string,
  piece: PieceDuBanc,
  /** Un dossier où garder la sortie brute du moteur et le plan, pour le diagnostic. */
  brut?: string,
  moteur: (entree: EntreeDuSudoku) => SortieDuSudoku = resoudre,
  /**
   * La personne a déclaré le sens de la pièce (la question posée à la capture, ou sa
   * correction après la lecture) : le banc le donne au moteur, comme la production.
   */
  sensDeclare = false,
  /**
   * Ce que la pièce a donné au moteur, rendu à l'appelant : le banc avec désignateur
   * (`tests/real/banc-designation.ts`) rejoue le moteur sur les montants qu'un modèle a
   * désignés, sur le MÊME relevé, dans le MÊME contexte.
   */
  garder?: (etat: EtatDeLaPiece) => void,
  /** La fiche de la contrepartie est connue du dossier (`--tiers-connus`) : une facture suivante. */
  tiersConnus = false,
): Promise<MesureDeLaPiece> {
  const base = {
    corpus: piece.corpus,
    id: piece.id,
    type: piece.type,
    grille: piece.grille,
    rendu: piece.rendu,
    langue: piece.langue,
    gabarit: piece.gabarit,
  };
  const sansSens = { attendu: piece.sens, lu: null, juste: null, raison: null };
  const panne = (commun: object, erreur: string): MesureDeLaPiece =>
    ({
      lecteur: null,
      releveMs: null,
      ...base,
      ...commun,
      sudokuMs: null,
      issue: "panne",
      raison: null,
      sens: sansSens,
      champs: [],
      erreur,
    }) as MesureDeLaPiece;
  const devise = DEVISES_LUES_D_ESSAI.find((d) => d.code === piece.devise);
  let contexte: ContexteDuSudoku | null = null;
  if (piece.grille && devise) {
    const client = await db.connect();
    try {
      contexte = await lireLeContexteDuSudoku(
        client,
        packId,
        piece.grille,
        piece.devise,
        piece.jour,
      );
    } catch (e) {
      return panne({}, `contexte : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      client.release();
    }
  }
  const resoudreSur = (
    tokens: PageToken[],
    c: ContexteDuSudoku,
    d: DeviseLue,
    marques: readonly MarqueDeLaPage[] = [],
    texteExact = false,
    // Le lecteur par vision : connu seulement une fois le relevé rendu. La preuve
    // anticipée du tableau (`surLeTableau`) part avant, et n'existe que pour
    // PaddleOCR : elle ne passe donc rien.
    parVision = false,
    moteurDuPlan = moteur,
  ) =>
    resoudreLaPiece(
      jetonsDuSudoku(tokens, d, c, parVision, texteExact),
      c,
      moteurDuPlan,
      {
        dossier: piece.dossier
          ? { matricule: piece.dossier.matricule, raison_sociale: piece.dossier.raison }
          : null,
        tiers: tiersDuBanc(piece, tiersConnus),
        formes_juridiques: c.formesJuridiques,
        ...(sensDeclare && piece.sens ? { sens: piece.sens } : {}),
        // La devise du DOSSIER (celle du pack), jamais celle de la vérité de la pièce.
        devise: piece.deviseDuDossier,
      },
      marques,
      texteExact,
      parVision,
    );
  // Comme la production (`sudoku.ts`, `relireLesCasesEtLesDuels`) : la première demande du
  // moteur, tant que les lignes ne sont pas prouvées.
  const relireEnGrand = (
    tokens: PageToken[],
    avant: SortieDuSudoku,
    c: ContexteDuSudoku,
    d: DeviseLue,
    marques: readonly MarqueDeLaPage[] | undefined,
  ) => {
    const demandes: DemandeHauteDefinition[] = [];
    const noter = (entree: EntreeDuSudoku) => {
      const s = moteur(entree);
      if (s.ombre?.demande_relecture_fhd) demandes.push(s.ombre.demande_relecture_fhd);
      return s;
    };
    if (c.relectureHauteDefinition && avant.lignes?.statut !== "prouve")
      resoudreSur(tokens, c, d, marques, false, false, noter);
    return relireLaZoneSignalee(piece, tokens, avant, c, demandes[0], (plan) =>
      resoudreSur(plan, c, d, marques),
    );
  };
  let releve: ReleveGarde;
  try {
    releve = await piece.releve(
      contexte && devise
        ? (tokens) => resoudreSur(tokens, contexte, devise).issue === "prouvee"
        : undefined,
    );
  } catch (e) {
    return panne({}, `relevé : ${e instanceof Error ? e.message : String(e)}`);
  }
  // La production : la grille de la lecture citée, la relecture des cellules à ses
  // conditions, la règle du Sudoku d'abord. Mesurée pour CHAQUE pièce, sans grille comprise :
  // la production lit toute pièce avec cette grille.
  let production: MesureDeLaPiece["production"] = null;
  if (devise) {
    try {
      const cf = await contexteDeProduction(db, packId, piece.devise, piece.jour);
      const exact = releve.lecteur === "pdf-text";
      const vision = releve.lecteur === "vision";
      let t = releve.tokens;
      let s = resoudreSur(t, cf, devise, releve.marques, exact, vision);
      let relue = false;
      const exigences = cf.exigencesSansIa ?? [];
      const sansIaAvantRelecture = prouveePourLEcriture(s, exigences);
      // la relecture zoomée de l'en-tête d'abord, comme la production (`sudoku.ts`)
      if (releve.lecteur === "paddle") {
        const confirmes = await confirmerLEnTete(piece, t, s, cf);
        if (confirmes !== t) {
          t = confirmes;
          s = resoudreSur(t, cf, devise, releve.marques, exact, vision);
          relue = true;
        }
      }
      const ht = champsDeLaGrille(cf.grille).ht;
      const indices =
        piece.relire && ht && releve.lecteur === "paddle" ? cellulesContredites(t, s, ht) : [];
      if (indices.length > 0) {
        const lues = await piece.relire!(
          indices.map((i) => [t[i]!.x0, t[i]!.y0, t[i]!.x1, t[i]!.y1] as const),
        );
        if (lues) {
          const t2 = avecLesRelectures(t, indices, lues);
          const s2 = resoudreSur(t2, cf, devise, releve.marques, exact, vision);
          if (relectureRetenue(s, s2)) {
            t = t2;
            s = s2;
            relue = true;
          }
        }
      }
      if (releve.lecteur === "paddle") {
        const enGrand = await relireEnGrand(t, s, cf, devise, releve.marques);
        if (enGrand) {
          t = enGrand.tokens;
          s = enGrand.sortie;
          relue = true;
        }
      }
      // Comme la production (`sudoku.ts`) : un titre qui désigne une AUTRE grille que la facture
      // fait lire la pièce par celle-ci ; elle ne se prouve jamais comme une facture.
      const autreGrille = grilleDuTitre(t, cf.titresDeGrille ?? [], cf.reglesDuTitre ?? null);
      const typee = autreGrille !== null && autreGrille !== GRILLE_DE_LA_LECTURE_CITEE;
      const sansIa = !typee && prouveePourLEcriture(s, exigences);
      let emetteur: { lu: string | null; juste: boolean | null } | undefined;
      if (sansIa) {
        const sel = selectionSansIa(
          s,
          cf.grille,
          cf.pack.charges.map((ch) => ch.code),
          exigences,
        );
        const lu = resolveFromTokenPlan(t, "issuer", sel.issuer, "text").value;
        const vrai = piece.concepts["raison_sociale_emetteur"];
        emetteur = {
          lu: lu ?? null,
          juste:
            vrai === undefined || vrai === null || lu === null || lu === undefined
              ? null
              : (estUneDe(vrai) ? vrai.uneDe : [vrai]).some(
                  (v) => nomNormal(lu, cf) === nomNormal(v, cf),
                ),
        };
      }
      production = {
        ...(emetteur ? { emetteur } : {}),
        sansIa,
        sansIaAvantRelecture: !typee && sansIaAvantRelecture,
        relue,
        manque: exigencesNonTenues(s, exigences),
        aConfirmer: exigencesAConfirmer(s, exigences),
      };
    } catch (e) {
      production = {
        sansIa: false,
        sansIaAvantRelecture: false,
        relue: false,
        manque: [],
        erreur: e instanceof Error ? e.message : String(e),
      };
    }
  }
  const commun = {
    lecteur: releve.lecteur,
    releveMs: releve.millisecondes,
    tableau: releve.tableau ?? null,
    appels: releve.appels ?? null,
    jetons: releve.jetons ?? null,
    production,
  };
  if (!piece.grille) {
    return {
      ...base,
      ...commun,
      sudokuMs: null,
      issue: "sans_grille",
      raison: null,
      sens: sansSens,
      champs: [],
    };
  }
  if (!devise) return panne(commun, `devise inconnue : ${piece.devise}`);
  if (!contexte) return panne(commun, "contexte absent");
  const t0 = performance.now();
  let tokens = releve.tokens;
  const exact = releve.lecteur === "pdf-text";
  let sortie = resoudreSur(
    tokens,
    contexte,
    devise,
    releve.marques,
    exact,
    releve.lecteur === "vision",
  );
  // La relecture guidée par la contradiction : les cellules du tableau, seules, quand le
  // centre est prouvé et que les lignes ne le sont pas (`relecture.ts`).
  const total = champsDeLaGrille(contexte.grille).ht;
  const contredites = piece.relire && total ? cellulesContredites(tokens, sortie, total) : [];
  if (contredites.length > 0) {
    const lues = await piece.relire!(
      contredites.map((i) => [tokens[i]!.x0, tokens[i]!.y0, tokens[i]!.x1, tokens[i]!.y1] as const),
    );
    if (lues) {
      tokens = avecLesRelectures(tokens, contredites, lues);
      sortie = resoudreSur(
        tokens,
        contexte,
        devise,
        releve.marques,
        exact,
        releve.lecteur === "vision",
      );
    }
  }
  // La relecture zoomée : un numéro, une date, un matricule restés signalés, relus seuls.
  {
    const confirmes = await confirmerLEnTete(piece, tokens, sortie, contexte);
    if (confirmes !== tokens) {
      tokens = confirmes;
      sortie = resoudreSur(
        tokens,
        contexte,
        devise,
        releve.marques,
        exact,
        releve.lecteur === "vision",
      );
    }
  }
  // La zone signalée, relue en grand, dans la grille de la pièce.
  if (releve.lecteur === "paddle") {
    const relue = await relireEnGrand(tokens, sortie, contexte, devise, releve.marques);
    if (relue) ({ tokens, sortie } = relue);
  }
  // Un relevé dont l'en-tête ne se lit pas : ses seuls jetons d'en-tête, relus en grand, comme
  // la production (`sudoku.ts`, `relireLEnTeteDuReleve`).
  if (piece.relire && contexte.grille.code !== GRILLE_DE_LA_LECTURE_CITEE) {
    const lireTypee = (plan: PageToken[], s: SortieDuSudoku) =>
      lireLaPieceTypee(
        s,
        jetonsDuSudoku(plan, devise, contexte, releve.lecteur === "vision"),
        contexte,
        devise.decimales,
      );
    const avant = lireTypee(tokens, sortie);
    const aRelire = jetonsDuReleveARelire(tokens, avant, contexte.regles.relectureCasesMax);
    // Le second lecteur en panne ne coupe pas le banc : la pièce reste telle que lue, comme en
    // production.
    const lues = aRelire
      ? await piece
          .relire(
            aRelire.indices.map((i) => {
              const t = tokens[i]!;
              return [t.x0, t.y0, t.x1, t.y1] as const;
            }),
            aRelire.page,
            aRelire.indices.some((i) => arabeSurLaRangee(tokens, tokens[i]!)),
          )
          .catch((e: unknown) => {
            console.error(
              `relecture de l'en-tête du relevé : second lecteur en panne — ${piece.id} : ${String(e)}`,
            );
            return null;
          })
      : null;
    if (aRelire && lues) {
      const relus = avecLesRelectures(tokens, aRelire.indices, lues);
      const apres = resoudreSur(
        relus,
        contexte,
        devise,
        releve.marques,
        exact,
        releve.lecteur === "vision",
      );
      const garde = releveMieuxLu(avant, lireTypee(relus, apres));
      // Le journal du banc dit ce qui a été relu, et si la relecture est gardée.
      console.error(
        `relecture du relevé ${piece.id} : ${aRelire.indices
          .map((i) => `${JSON.stringify(tokens[i]!.text)} → ${JSON.stringify(relus[i]!.text)}`)
          .join(", ")} — ${garde ? "gardée" : "écartée"}`,
      );
      if (garde) {
        tokens = relus;
        sortie = apres;
      }
    }
  }
  const sudokuMs = Math.round(performance.now() - t0);
  if (brut)
    writeFileSync(
      join(brut, `${piece.corpus}-${piece.id.replace(/\W+/gu, "_")}.json`),
      JSON.stringify({ sortie, tokens }),
    );

  // Un type hors facture : le moteur, les phrases de la grille et les lignes (`lecture-typee.ts`).
  // La facture se lit comme avant, à l'octet près.
  const typee =
    contexte.grille.code !== GRILLE_DE_LA_LECTURE_CITEE
      ? lireLaPieceTypee(
          sortie,
          jetonsDuSudoku(
            tokens,
            devise,
            contexte,
            releve.lecteur === "vision",
            releve.lecteur === "pdf-text",
          ),
          contexte,
          devise.decimales,
        )
      : null;
  const mesuree: SortieDuSudoku = typee
    ? {
        ...sortie,
        champs: {
          ...sortie.champs,
          ...Object.fromEntries(
            Object.entries(typee.champs).map(([code, c]) => [
              code,
              { valeur: c.valeur, refs: c.refs, statut: c.statut },
            ]),
          ),
        },
      }
    : sortie;
  const champs = [
    ...mesurerLesChamps(piece, contexte, devise.decimales, mesuree),
    ...(typee ? mesurerLesRangeesTypees(piece, contexte, devise.decimales, typee) : []),
  ];
  garder?.({
    contexte,
    devise,
    tokens,
    sortie,
    resoudre: (jetons) =>
      resoudreLaPiece(
        jetons,
        contexte,
        moteur,
        {
          dossier: piece.dossier
            ? { matricule: piece.dossier.matricule, raison_sociale: piece.dossier.raison }
            : null,
          tiers: tiersDuBanc(piece, tiersConnus),
          formes_juridiques: contexte.formesJuridiques,
          ...(sensDeclare && piece.sens ? { sens: piece.sens } : {}),
          devise: piece.deviseDuDossier,
        },
        releve.marques ?? [],
        exact,
      ),
  });
  const sensLu = sortie.parties?.sens ?? null;
  return {
    ...base,
    ...commun,
    sudokuMs,
    // Un relevé se juge par son solveur (sa fermeture), pas par la grille de la facture.
    issue: typee?.releve
      ? typee.releve.statut === "prouve"
        ? "prouvee"
        : typee.releve.statut === "signale"
          ? "signalee"
          : "aucune"
      : sortie.issue,
    raison: typee?.releve ? (typee.releve.raison ?? null) : (sortie.raison ?? null),
    sens: {
      attendu: piece.sens,
      lu: sensLu,
      juste: piece.sens === null || sensLu === null ? null : piece.sens === sensLu,
      raison: sortie.parties?.raison ?? null,
    },
    classification: {
      attendue: piece.grille,
      lue: grilleDuTitre(tokens, contexte.titresDeGrille ?? [], contexte.reglesDuTitre ?? null),
    },
    fermeture: typee?.releve ?? null,
    champs: champs.map((c) =>
      c.issue === "silence"
        ? { ...c, normal: absenteDeLaLecture(c.attendu, c.type ?? "", tokens) }
        : c,
    ),
  };
}

/**
 * Les rangées d'un type hors facture (mouvements d'un relevé, résolutions d'un PV), jugées contre
 * la vérité de la pièce (`concepts.lignes`), champ par champ : `rangee.<champ>`.
 */
function mesurerLesRangeesTypees(
  piece: PieceDuBanc,
  contexte: ContexteDuSudoku,
  exposant: number,
  typee: PieceTypee,
): MesureDuChamp[] {
  const vraies = (piece.concepts["lignes"] ?? []) as readonly Record<string, unknown>[];
  const codes = new Map(contexte.grille.champs.map((c) => [c.code, c]));
  const out: MesureDuChamp[] = [];
  const n = Math.max(vraies.length, typee.rangees.length);
  for (let i = 0; i < n; i++) {
    const v = vraies[i] ?? {};
    const l = typee.rangees[i] ?? {};
    for (const code of new Set([...Object.keys(v), ...Object.keys(l)])) {
      const champ = codes.get(code);
      if (!champ) continue;
      const lu = l[code];
      const attendu = v[code];
      const pseudo = {
        champs: lu ? { [code]: { valeur: lu.valeur, refs: lu.refs, statut: lu.statut } } : {},
      } as unknown as SortieDuSudoku;
      const r = comparer(champ, attendu ?? null, pseudo, contexte, exposant);
      const imprime = attendu !== undefined && attendu !== null;
      const signalee = r.lu !== null && lu?.statut === "signale";
      const issue: Issue | null = signalee
        ? "signale"
        : imprime
          ? r.lu === null
            ? "silence"
            : r.juste
              ? "juste"
              : "faux"
          : r.lu === null
            ? null
            : "invente";
      if (issue)
        out.push({
          champ: `rangee.${code}`,
          expert: champ.expert ?? "?",
          type: champ.type,
          issue,
          attendu: attendu ?? null,
          lu: r.lu,
          ...(signalee ? { signaleFaux: !imprime || !r.juste } : {}),
        });
    }
  }
  return out;
}

/** Ce que la pièce a donné au moteur : de quoi le rejouer sur d'autres jetons. */
export interface EtatDeLaPiece {
  readonly contexte: ContexteDuSudoku;
  readonly devise: DeviseLue;
  readonly tokens: readonly PageToken[];
  readonly sortie: SortieDuSudoku;
  readonly resoudre: (jetons: ReturnType<typeof jetonsDuSudoku>) => SortieDuSudoku;
}

/**
 * Chaque champ de la grille d'une sortie du moteur, jugé contre la vérité de la pièce
 * (sans le silence « normal », qui se juge sur le relevé). Une seule mesure, quel que
 * soit le chemin qui a produit la sortie : le moteur seul, ou le moteur rejoué sur ce
 * qu'un désignateur a choisi.
 */
export function mesurerLesChamps(
  piece: PieceDuBanc,
  contexte: ContexteDuSudoku,
  decimales: number,
  sortie: SortieDuSudoku,
): MesureDuChamp[] {
  const { concepts, confondus } = piece;
  const lettres = champsDeLaGrille(contexte.grille).lettres;
  const champs: MesureDuChamp[] = [];
  const interdits = new Set(piece.interdits ?? []);
  for (const champ of contexte.grille.champs) {
    if (champ.code === "lignes") continue;
    if (interdits.has(champ.code)) {
      const r = comparer(champ, null, sortie, contexte, decimales);
      champs.push({
        champ: champ.code,
        expert: champ.expert ?? "?",
        type: champ.type,
        issue: r.lu === null ? "juste" : "faux",
        attendu: "(rien : la pièce le rend faux exprès)",
        lu: r.lu,
      });
      continue;
    }
    const source = Object.hasOwn(concepts, champ.code) ? champ.code : confondus[champ.code];
    const imprime = source !== undefined && Object.hasOwn(concepts, source);
    if (!imprime && piece.verite === "partielle") continue;
    // Un champ non imprimé que le moteur DÉDUIT du dossier se juge contre sa vraie valeur.
    const vraiDuDeduit =
      !imprime && sortie.champs[champ.code]?.statut === "deduit"
        ? piece.nonImprimes?.[champ.code]
        : undefined;
    const juge = imprime || vraiDuDeduit !== undefined;
    const attendu = imprime ? concepts[source] : (vraiDuDeduit ?? null);
    let r: Lecture;
    if (champ.code === lettres && imprime)
      r = montantDesLettres(sortie, champ.code, concepts, decimales);
    else {
      r = comparer(champ, attendu, sortie, contexte, decimales);
      // Un champ confondu dont la valeur est une partie de son jumeau (le code TVA dans le matricule).
      if (source !== champ.code && !r.juste && r.lu !== null && champ.type !== "date")
        r = { lu: r.lu, juste: identifiantNormal(attendu).includes(identifiantNormal(r.lu)) };
    }
    // Un matricule FAUX que la pièce imprime exprès (décision du 4 décembre 2026 : le jeu
    // éprouve le moteur, pas les documents) : le bon verdict est de ne PAS le prouver. Lu
    // « à vérifier » ou laissé muet, c'est juste ; affirmé prouvé, c'est faux.
    if (
      juge &&
      attendu !== null &&
      champ.format_code === contexte.regles.codeDuMatricule &&
      matriculePiege(String(attendu), contexte)
    ) {
      const prouve = r.lu !== null && sortie.champs[champ.code]?.statut === "prouve";
      champs.push({
        champ: champ.code,
        expert: champ.expert ?? "?",
        type: champ.type,
        issue: prouve ? "faux" : "juste",
        attendu: `(piège : ${String(attendu)}, matricule invalide, à ne pas prouver)`,
        lu: r.lu,
      });
      continue;
    }
    const signalee = r.lu !== null && sortie.champs[champ.code]?.statut === "signale";
    const issue: Issue | null = signalee
      ? "signale"
      : juge
        ? r.lu === null
          ? "silence"
          : r.juste
            ? "juste"
            : "faux"
        : r.lu === null
          ? null
          : "invente";
    if (issue)
      champs.push({
        champ: champ.code,
        expert: champ.expert ?? "?",
        type: champ.type,
        issue,
        attendu,
        lu: r.lu,
        ...(signalee ? { signaleFaux: !imprime || !r.juste } : {}),
      });
  }
  champs.push(
    ...mesurerLesRangees(
      sortie,
      concepts["lignes"] as RangeeVraie[] | undefined,
      contexte,
      decimales,
    ).filter((c) => piece.verite === "complete" || c.issue !== "invente"),
  );
  return champs;
}

/**
 * Le matricule imprimé est-il INVALIDE selon le pack ? Une forme qui n'est pas celle du pays
 * (un identifiant étranger), ou des codes que le motif du pack refuse (« 1176339/K/T/000 » : ni K ni T n'est un code TVA ou une catégorie). Une forme
 * sans lettre se juge avec la lettre calculée, comme la lecture la reconstitue.
 */
export function matriculePiege(
  vrai: string,
  contexte: Pick<ContexteDuSudoku, "regles" | "pack">,
): boolean {
  const format = contexte.regles.matricule;
  const lu = normaliserMatricule(vrai, format);
  if (lu.chiffres === null || lu.cle === null) return true;
  // La lettre de contrôle ne fait pas un piège : l'algorithme n'est pas publié par la DGI
  // (DEC-SOC-06, elle avertit seulement), et un matricule réel peut la contredire.
  const motif = contexte.pack.formats[contexte.regles.codeDuMatricule];
  if (!motif) return false;
  const compact = vrai.replace(/\s/gu, "").toUpperCase();
  const suite = compact.slice(compact.indexOf(lu.chiffres) + lu.chiffres.length);
  const reconstitue = lu.forme === "partielle" ? lu.cle + suite : compact;
  return !new RegExp(`^(?:${motif})$`, "iu").test(reconstitue);
}

/**
 * La valeur attendue est-elle ABSENTE de la lecture ? On la cherche dans le texte relu de
 * la pièce, débarrassé de ses espaces, de sa ponctuation et de ses accents, les confusions
 * classiques de l'OCR repliées (O/0, I/l/1) : ses chiffres (« 1203.360 » → « 1203360 »,
 * une date dans ses deux ordres) ou ses lettres et chiffres (un nom, un matricule). Le
 * doute compte contre le moteur : une valeur trop courte pour être cherchée (moins de 3
 * signes), une valeur de liste (« TND » s'imprime « DT ») et une marque (un cachet, une
 * signature) ne sont jamais « normales » — leur silence reste à travailler.
 */
function absenteDeLaLecture(attendu: unknown, type: string, tokens: readonly PageToken[]): boolean {
  if (estUneDe(attendu)) return attendu.uneDe.every((a) => absenteDeLaLecture(a, type, tokens));
  if (type === "liste" || type === "booleen") return false;
  const replie = (t: string) =>
    texteNormal(t)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/gu, "")
      .toUpperCase()
      .replace(/O/gu, "0")
      .replace(/[IL]/gu, "1")
      .replace(/[^\p{L}\p{N}]/gu, "");
  const texte = tokens.map((t) => t.text).join(" ");
  const signes = replie(texte);
  const chiffres = latins(texte).replace(/\D/gu, "");
  const valeurs = (v: unknown): string[] =>
    v !== null && typeof v === "object" ? Object.values(v).flatMap(valeurs) : [String(v)];
  const cherchables = valeurs(attendu).filter((v) => v !== "true" && v !== "false");
  if (cherchables.length === 0) return false;
  return cherchables.some((v) => {
    const iso = /^(\d{4})-(\d{2})-(\d{2})/u.exec(v);
    if (iso) {
      const [, a, m, j] = iso;
      return ![`${j}${m}${a}`, `${a}${m}${j}`, `${Number(j)}${m}${a}`].some((f) =>
        chiffres.includes(f),
      );
    }
    if (/^-?\d+([.,]\d+)?$/u.test(v.trim())) {
      const d = v.replace(/\D/gu, "");
      return d.length >= 3 && !chiffres.includes(d);
    }
    const n = replie(v);
    return n.length >= 3 && !signes.includes(n);
  });
}

/* ========================================================== LES CORPUS ==== */

export const JOUR_PAR_DEFAUT = "2026-10-01";
const jourDe = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(v) ? v : JOUR_PAR_DEFAUT;

/** Les relectures de cellules d'une image, gardées en cache par leurs boîtes. */
function relireDuFichier(chemin: string, garde: string): NonNullable<PieceDuBanc["relire"]> {
  return async (boites, page = 1, arabe = false) => {
    const bornes = { ...bornesDuBanc(), ...(arabe ? { arabe } : {}) };
    // la borne de relecture entre dans la clé : une relecture à 1600 px n'en vaut pas une à 3200
    const cle = JSON.stringify(
      page === 1 && bornes.cote === bornes.coteLue && !arabe
        ? boites
        : { page, boites, cote: bornes.cote, ...(arabe ? { arabe } : {}) },
    );
    const deja = existsSync(garde)
      ? (JSON.parse(readFileSync(garde, "utf8")) as Record<string, LectureDeCellule[]>)
      : {};
    if (deja[cle]) return deja[cle];
    // un PDF se relit sur l'image de sa page (un scan : son image, telle que l'OCR l'a lue)
    let image = new Uint8Array(readFileSync(chemin));
    if (chemin.endsWith(".pdf")) {
      if (!reglagesDuPdf)
        throw new Error("banc : réglages du PDF non posés (lecture.pdf_delai_ms)");
      const { images } = await lireLePdf(image, {
        reglages: reglagesDuPdf,
        pagesMax: page,
        ...(pertesAdmises ? { pertesAdmises } : {}),
      });
      const p = images.find((x) => x.page === page);
      if (!p) return null;
      image = new Uint8Array(Buffer.from(p.dataUrl.slice(p.dataUrl.indexOf(",") + 1), "base64"));
    }
    const lues = await relireDesCellules(image, boites, bornes);
    if (lues) writeFileSync(garde, JSON.stringify({ ...deja, [cle]: lues }));
    return lues;
  };
}

/* ============================================================ LE LECTEUR == */

/** Qui relève les images du banc : PaddleOCR (la production), ou Qwen à sa place. */
export type LecteurDuBanc = "paddle" | "qwen";

/**
 * Le lecteur demandé, ou une erreur : jamais un repli. Qwen sans ses clés ne retombe pas
 * sur PaddleOCR — il refuse, et le dit.
 */
export function lecteurDuBanc(
  valeur: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): LecteurDuBanc {
  if (valeur === undefined || valeur === "paddle") return "paddle";
  if (valeur !== "qwen") throw new Error(`lecteur inconnu : ${valeur} (paddle ou qwen)`);
  const manquantes = ["QWEN_API_KEY", "QWEN_BASE_URL"].filter((k) => !env[k]?.trim());
  if (manquantes.length > 0)
    throw new Error(`--lecteur qwen sans ${manquantes.join(", ")} : le banc ne part pas`);
  return "qwen";
}

/** Les lecteurs dont un relevé est accepté quand le banc lit avec `lecteur`. */
export function releveAccepte(lecteurDuReleve: string, lecteur: LecteurDuBanc): boolean {
  // La couche de texte d'un PDF passe devant les deux, comme en production.
  if (lecteurDuReleve === "pdf-text") return true;
  return lecteur === "qwen" ? lecteurDuReleve === "vision" : lecteurDuReleve !== "vision";
}

/** Le fichier où un relevé se garde : ceux de Qwen ne se mêlent pas à ceux de PaddleOCR. */
export const gardeDuReleve = (cache: string, nom: string, lecteur: LecteurDuBanc) =>
  join(cache, lecteur === "qwen" ? `${nom}.qwen.json` : `${nom}.json`);

/**
 * Le fichier d'un relevé lu à `cote` px : la borne entre dans son nom. Un relevé à 1600 px
 * n'en vaut pas un à 2339, et ses boîtes ne portent pas la relecture d'une autre borne.
 */
export const releveALaCote = (garde: string, cote: number) =>
  garde.replace(/\.json$/u, `.${cote}px.json`);

/**
 * Le compteur d'appels réseau, et sa borne : au-delà de `plafond`, l'appel n'est PAS
 * émis, il lève. En `--lecteur qwen`, le seul réseau du banc est Alibaba (la base parle
 * par son socket, pas par `fetch`) : chaque appel compté est un appel payé.
 */
export function plafonnerLesAppels(
  plafond: number,
  origine: typeof fetch,
): { readonly fetch: typeof fetch; readonly appels: () => number } {
  let n = 0;
  const borne: typeof fetch = (entree, init) => {
    if (n >= plafond)
      return Promise.reject(new Error(`plafond d'appels atteint (${plafond}) : appel non émis`));
    n += 1;
    return origine(entree, init);
  };
  return { fetch: borne, appels: () => n };
}

/** Le compteur du passage (posé par `principal` en `--lecteur qwen`). */
let appelsEmis: () => number = () => 0;
/** Ce que la couche de texte peut avoir perdu et se croire : les règles du pack, comme la production. */
let pertesAdmises: PertesAdmises | undefined;
/** Les premières pages d'un PDF relues en image : la borne du pack, comme la production. */
let pagesMax: number | undefined;
/** Les réglages de la lecture d'un PDF : ceux du pack, comme la production. */
let reglagesDuPdf: ReglagesDuPdf | undefined;
/**
 * Les bornes de lecture et de relecture d'une image : celles du pack, comme la production
 * (`lecture.cote_de_lecture`, `lecture.cote_de_relecture`), ou celles que le banc mesure
 * (`--cote`, `--cote-relue`).
 */
let cotes: { lecture: number; relecture: number } | undefined;

/**
 * Pose les bornes de lecture et de relecture du banc : celles du pack (`ReglesDeLecture.cotes`),
 * sauf celles que la mesure demande. Tout banc qui relève une image (`principal`, le banc de la
 * désignation) les pose avant sa première lecture.
 */
export function poserLesBornesDuBanc(
  duPack: { readonly lecture: number; readonly relecture: number },
  demandees: { readonly lecture?: number; readonly relecture?: number } = {},
): void {
  cotes = {
    lecture: demandees.lecture ?? duPack.lecture,
    relecture: demandees.relecture ?? duPack.relecture,
  };
}

/** Les bornes du banc ; posées par `poserLesBornesDuBanc` avant toute lecture. */
function bornesDuBanc(): { coteLue: number; cote: number } {
  if (!cotes) throw new Error("banc : bornes de lecture non posées (lecture.cote_de_lecture)");
  return { coteLue: cotes.lecture, cote: cotes.relecture };
}

/** Le relevé de production d'un fichier, gardé en cache. */
function releveDuFichier(
  chemin: string,
  garde: string,
  lecteur: LecteurDuBanc = "paddle",
): PieceDuBanc["releve"] {
  return async (prouve) => {
    const cote = bornesDuBanc().coteLue;
    const fichier = releveALaCote(garde, cote);
    if (existsSync(fichier)) {
      const g = JSON.parse(readFileSync(fichier, "utf8")) as ReleveGarde;
      if (!releveAccepte(g.lecteur, lecteur))
        throw new Error(`relevé gardé par ${g.lecteur}, le banc lit avec ${lecteur} : ${fichier}`);
      if (g.cote !== undefined && g.cote !== cote)
        throw new Error(`relevé gardé à ${g.cote} px, le banc lit à ${cote} px : ${fichier}`);
      return g;
    }
    const mime = chemin.endsWith(".pdf")
      ? "application/pdf"
      : chemin.endsWith(".png")
        ? "image/png"
        : "image/jpeg";
    const octets = new Uint8Array(readFileSync(chemin));
    const avant = appelsEmis();
    const t0 = performance.now();
    let tableau: ReleveGarde["tableau"];
    const r = await relever({
      dataUrl: `data:${mime};base64,${Buffer.from(octets).toString("base64")}`,
      mime,
      bytes: octets,
      cote,
      ...(pertesAdmises ? { pertesAdmises } : {}),
      ...(pagesMax === undefined ? {} : { pagesMax }),
      ...(reglagesDuPdf ? { reglagesDuPdf } : {}),
      ...(lecteur === "qwen" ? { sansPaddle: true } : {}),
      ...(prouve && lecteur === "paddle"
        ? {
            surLeTableau: (tokens: PageToken[]) => {
              const prouveAuTableau = prouve(tokens);
              tableau = {
                millisecondes: Math.round(performance.now() - t0),
                prouve: prouveAuTableau,
              };
            },
          }
        : {}),
    });
    if (!releveAccepte(r.lecteur, lecteur))
      throw new Error(`relevé rendu par ${r.lecteur}, le banc lit avec ${lecteur}`);
    const g: ReleveGarde = {
      tokens: r.tokens,
      marques: r.marques,
      lecteur: r.lecteur,
      cote,
      millisecondes: Math.round(performance.now() - t0),
      ...(tableau ? { tableau } : {}),
      ...(lecteur === "qwen"
        ? {
            appels: appelsEmis() - avant,
            jetons: { entree: r.tokensIn ?? 0, sortie: r.tokensOut ?? 0 },
          }
        : {}),
    };
    writeFileSync(fichier, JSON.stringify(g));
    return g;
  };
}

function rendu(dossier: string, id: string): string | null {
  for (const ext of ["pdf", "jpg", "png"]) {
    const f = join(dossier, "rendus", `${id}.${ext}`);
    if (existsSync(f)) return f;
  }
  return null;
}

const lireJson = <T>(f: string): T => JSON.parse(readFileSync(f, "utf8")) as T;

/**
 * Le jeu des 100 factures tunisiennes (décembre 2026, `outils/jeu-factures-tunisie`) : un PDF
 * par facture (une image de scan, de photo ou de carnet manuscrit) et sa vérité terrain. La
 * pièce se lit du côté de son CLIENT quand il a un matricule tunisien (un achat du dossier
 * client), sinon du côté de son émetteur (une vente : client passager, export). Les noms se
 * jugent dans l'écriture imprimée : l'arabe pour les pièces arabes. La vérité est partielle :
 * seuls les champs qu'elle nomme se mesurent.
 */
function corpusFacturesTunisie(
  dossier: string,
  cache: string,
  deviseDuPack: string,
  lecteur: LecteurDuBanc,
): PieceDuBanc[] {
  interface Partie {
    raison_sociale?: string;
    raison_sociale_ar?: string;
    nom?: string;
    nom_ar?: string;
    matricule_fiscal: string | null;
  }
  interface Ligne {
    designation: string;
    designation_ar?: string;
    quantite: number;
    pu_ht: string;
    remise_pct: number;
    total_ht: string;
    taux_tva: number;
  }
  interface Verite {
    fichier: string;
    style: string;
    langue: string;
    degradation: number;
    manuscrit: boolean;
    type_document: "facture" | "note_honoraires" | "avoir";
    numero: string;
    /** Le numéro d'un carnet, imprimé en rouge : le seul numéro que porte la pièce. */
    numero_carnet_imprime?: string | null;
    date: string;
    facture_origine: string | null;
    emetteur: Partie;
    client: Partie;
    lignes: Ligne[];
    totaux: Record<string, string | number | Record<string, string>>;
    attestation_suspension: string | null;
  }
  const nonNul = (v: unknown) => v != null && Number(v) !== 0;
  return readdirSync(join(dossier, "verite_terrain"))
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const v = lireJson<Verite>(join(dossier, "verite_terrain", f));
      const id = f.replace(/\.json$/u, "");
      const arabe = v.style.endsWith("_ar") || v.style === "ar_typed";
      // Le nom imprimé : l'arabe d'une pièce arabe, le français d'une pièce française, l'un
      // ou l'autre quand les deux s'impriment (bilingue, en-tête pré-imprimé d'un carnet,
      // en-tête arabe et cachet en français).
      const nom = (p: Partie): unknown => {
        const fr = p.raison_sociale ?? p.nom ?? null;
        const ar = p.raison_sociale_ar ?? p.nom_ar ?? null;
        if (fr && ar && (arabe || v.style === "bilingue" || v.manuscrit))
          return { uneDe: [ar, fr] };
        return (arabe ? ar : fr) ?? ar;
      };
      const achat = v.client.matricule_fiscal !== null && /^\d{7}/u.test(v.client.matricule_fiscal);
      const dossierDeLaPiece = achat ? v.client : v.emetteur;
      const contrepartie = achat ? v.emetteur : v.client;
      const t = v.totaux;
      const avoir = v.type_document === "avoir";
      const concepts: Record<string, unknown> = {
        // Un carnet manuscrit ne porte que son numéro pré-imprimé (« N° 002941 ») : le numéro
        // de la vérité n'y est écrit nulle part (FACT_011, vérifié sur l'image).
        [avoir ? "numero_avoir" : "numero_facture"]: v.numero_carnet_imprime ?? v.numero,
        [avoir ? "date_avoir" : "date_operation"]: v.date,
        raison_sociale_emetteur: nom(v.emetteur),
        matricule_fiscal_emetteur: v.emetteur.matricule_fiscal,
        nom_client: nom(v.client),
        ...(v.client.matricule_fiscal
          ? { matricule_fiscal_client: v.client.matricule_fiscal }
          : {}),
        total_ht: t["total_ht_net"],
        total_ttc: t["total_ttc"],
        ...(nonNul(t["droit_timbre"]) ? { droit_timbre: t["droit_timbre"] } : {}),
        ...(Object.keys((t["tva"] as Record<string, string>) ?? {}).length
          ? {
              [avoir ? "montant_tva" : "montant_tva_par_taux"]: avoir ? t["tva_due"] : t["tva"],
              ...(avoir ? {} : { base_tva_par_taux: t["bases_tva"] }),
            }
          : {}),
        ...(nonNul(t["fodec"]) ? { montant_fodec: t["fodec"] } : {}),
        ...(avoir
          ? { ...(v.facture_origine ? { ref_facture_origine: v.facture_origine } : {}) }
          : {
              ...(nonNul(t["remise_globale"]) ? { remise_globale: t["remise_globale"] } : {}),
              ...(nonNul(t["retenue_source"])
                ? { montant_retenue_source: t["retenue_source"] }
                : {}),
              ...(nonNul(t["acompte"]) ? { acomptes_deduits: t["acompte"] } : {}),
              ...(nonNul(t["tva_suspendue"]) ? { montant_tva_suspendue: t["tva_suspendue"] } : {}),
              ...(v.attestation_suspension
                ? { ref_attestation_suspension: v.attestation_suspension }
                : {}),
              ...(nonNul(t["retenue_source"]) || nonNul(t["acompte"]) || nonNul(t["retenue_tva"])
                ? { net_a_payer: t["net_a_payer"] }
                : {}),
            }),
        lignes: v.lignes.map((l) => ({
          designation: arabe ? (l.designation_ar ?? l.designation) : l.designation,
          quantite: String(l.quantite),
          prix_unitaire_ht: l.pu_ht,
          montant_ligne_ht: l.total_ht,
          taux_tva_ligne: String(l.taux_tva),
        })),
      };
      const fichier = join(dossier, "pdf", v.fichier);
      return {
        corpus: "factures-tunisie",
        id,
        type: avoir ? "avoir" : achat ? "facture_achat" : "facture_vente",
        grille: avoir ? "avoir" : "facture",
        rendu: v.degradation >= 3 ? "photo" : "scan",
        langue: v.langue === "arabe" ? "ar" : v.langue === "bilingue" ? "hybride" : "fr",
        gabarit: v.style,
        devise: deviseDuPack,
        deviseDuDossier: deviseDuPack,
        jour: jourDe(v.date),
        sens: achat ? "achat" : "vente",
        dossier: dossierDeLaPiece.matricule_fiscal
          ? {
              matricule: dossierDeLaPiece.matricule_fiscal,
              raison: dossierDeLaPiece.raison_sociale ?? dossierDeLaPiece.nom ?? "",
            }
          : null,
        // La fiche de la contrepartie : son nom tel que la pièce l'imprime (arabe sur une
        // pièce arabe, français ailleurs), celui que la personne a confirmé une fois.
        ...(contrepartie.matricule_fiscal
          ? {
              tiersConnu: {
                code: contrepartie.matricule_fiscal,
                matricule: contrepartie.matricule_fiscal,
                raison:
                  (arabe
                    ? (contrepartie.raison_sociale_ar ?? contrepartie.nom_ar)
                    : (contrepartie.raison_sociale ?? contrepartie.nom)) ??
                  contrepartie.raison_sociale ??
                  contrepartie.nom ??
                  "",
              },
            }
          : {}),
        concepts,
        confondus: { date_emission: "date_operation" },
        verite: "partielle",
        ...(existsSync(fichier) && lecteur === "paddle"
          ? { relire: relireDuFichier(fichier, join(cache, `factures-tunisie-${id}.relu.json`)) }
          : {}),
        releve: existsSync(fichier)
          ? releveDuFichier(
              fichier,
              gardeDuReleve(cache, `factures-tunisie-${id}`, lecteur),
              lecteur,
            )
          : () => Promise.reject(new Error("PDF absent")),
      } satisfies PieceDuBanc;
    });
}

/** Le jeu d'ALGORIA : la vérité couvre toute la grille de chaque pièce. */
function corpusAlgoria(
  dossier: string,
  cache: string,
  deviseDuPack: string,
  lecteur: LecteurDuBanc,
): PieceDuBanc[] {
  interface Cas {
    id: string;
    type: string;
    grille: string | null;
    rendu: string;
    langue: string;
    gabarit?: string;
    piece: { devise?: string; client?: { nom?: string } };
    dossier: { nom: string; identifiantFiscal: string };
    attendu: { concepts: Concepts; confondus?: Record<string, string> };
  }
  return readdirSync(join(dossier, "cas"))
    .filter((f) => /^\d+\.json$/u.test(f))
    .sort()
    .map((f) => {
      const cas = lireJson<Cas>(join(dossier, "cas", f));
      const c = cas.attendu.concepts;
      const algoriaCliente = /ALGORIA/iu.test(cas.piece.client?.nom ?? "");
      const sens =
        cas.type === "facture_achat"
          ? "achat"
          : cas.type === "facture_vente"
            ? "vente"
            : cas.type === "avoir"
              ? algoriaCliente
                ? "achat"
                : "vente"
              : null;
      const fichier = rendu(dossier, cas.id);
      return {
        corpus: "algoria",
        id: cas.id,
        type: cas.type,
        grille: cas.grille,
        rendu: cas.rendu,
        langue: cas.langue,
        gabarit: cas.gabarit ?? null,
        devise: cas.piece.devise ?? deviseDuPack,
        deviseDuDossier: deviseDuPack,
        nonImprimes: { devise: cas.piece.devise ?? deviseDuPack },
        jour: jourDe(c["date_operation"] ?? c["date_emission"] ?? c["date_document"]),
        sens,
        dossier: { matricule: cas.dossier.identifiantFiscal, raison: cas.dossier.nom },
        concepts: c,
        confondus: cas.attendu.confondus ?? {},
        verite: "complete",
        releve: fichier
          ? releveDuFichier(fichier, gardeDuReleve(cache, `algoria-${cas.id}`, lecteur), lecteur)
          : () => Promise.reject(new Error("rendu absent")),
        // La relecture des cellules est un appel à PaddleOCR : pas en `--lecteur qwen`.
        ...(fichier && !fichier.endsWith(".pdf") && lecteur === "paddle"
          ? { relire: relireDuFichier(fichier, join(cache, `algoria-${cas.id}.relu.json`)) }
          : {}),
      } satisfies PieceDuBanc;
    });
}

/** Le pourcentage d'un code de taxe du jeu synthétique (`TVA19` → « 19 »). */
const pourcentDuCode = (code: string) => /(\d+)$/u.exec(code)?.[1] ?? code;

/** Ce qu'un défaut voulu du jeu synthétique rend faux : le moteur doit s'en taire. */
const TOTAUX = ["total_ht", "total_ttc", "montant_tva_par_taux", "base_tva_par_taux"];
const INTERDITS_DU_DEFAUT: Readonly<Record<string, readonly string[]>> = {
  total_faux: TOTAUX,
  tva_fausse: TOTAUX,
  montant_illisible: TOTAUX,
  date_absente: ["date_operation", "date_emission"],
};

/** Le jeu synthétique : sa vérité nomme les chemins de la lecture, traduits en champs. */
function corpusSynthetique(
  dossier: string,
  cache: string,
  deviseDuPack: string,
  lecteur: LecteurDuBanc,
): PieceDuBanc[] {
  interface Cas {
    id: string;
    rendu: string;
    langue: string;
    scenario?: string;
    defaut?: string | null;
    dossier: { nom: string; identifiantFiscal: string };
    piece: { sens: string; devise?: string };
    attendu: { champs: Record<string, string> };
  }
  return readdirSync(join(dossier, "cas"))
    .filter((f) => /^\d+\.json$/u.test(f))
    .sort()
    .map((f) => {
      const cas = lireJson<Cas>(join(dossier, "cas", f));
      const a = cas.attendu.champs;
      const c: Record<string, unknown> = {};
      const poser = (champ: string, chemin: string) => {
        if (a[chemin] !== undefined) c[champ] = a[chemin];
      };
      poser("raison_sociale_emetteur", "issuer");
      poser("date_operation", "document_date");
      poser("numero_facture", "references.numero");
      poser("matricule_fiscal_emetteur", "references.matricule_fiscal");
      poser("matricule_fiscal_client", "references.matricule_fiscal_client");
      poser("total_ht", "totals.base_ht");
      poser("total_ttc", "totals.ttc");
      const bases: Record<string, string> = {};
      const tva: Record<string, string> = {};
      const rangees: RangeeVraie[] = [];
      for (const [k, v] of Object.entries(a)) {
        const l = /^lines\[(\d+)\]\.tax_code$/u.exec(k);
        if (l) {
          const t = pourcentDuCode(v);
          if (a[`lines[${l[1]}].base_ht`]) bases[t] = a[`lines[${l[1]}].base_ht`]!;
          if (a[`lines[${l[1]}].vat_amount`]) tva[t] = a[`lines[${l[1]}].vat_amount`]!;
        }
        const o = /^other_charges\[(\d+)\]\.code$/u.exec(k);
        if (o) {
          const champ =
            v === "DROIT_TIMBRE" ? "droit_timbre" : v === "FODEC" ? "montant_fodec" : null;
          if (champ && a[`other_charges[${o[1]}].amount`])
            c[champ] = a[`other_charges[${o[1]}].amount`];
        }
        const r = /^articles\[(\d+)\]\.quantity$/u.exec(k);
        if (r) {
          const i = Number(r[1]);
          rangees[i] = {
            quantite: v,
            prix_unitaire_ht: a[`articles[${i}].unit_price_ht`],
            montant_ligne_ht: a[`articles[${i}].total_ht`],
          };
        }
      }
      if (Object.keys(bases).length) c["base_tva_par_taux"] = bases;
      if (Object.keys(tva).length) c["montant_tva_par_taux"] = tva;
      if (rangees.length) c["lignes"] = rangees;
      const sens =
        cas.piece.sens === "facture_achat"
          ? "achat"
          : cas.piece.sens === "facture_vente"
            ? "vente"
            : null;
      const fichier = rendu(dossier, cas.id);
      return {
        corpus: "synthetique",
        id: cas.id,
        type: cas.piece.sens,
        grille: "facture",
        rendu: cas.rendu,
        langue: cas.langue,
        gabarit: cas.scenario ?? null,
        devise: cas.piece.devise ?? a["currency"] ?? deviseDuPack,
        deviseDuDossier: deviseDuPack,
        jour: jourDe(a["document_date"]),
        sens,
        dossier: { matricule: cas.dossier.identifiantFiscal, raison: cas.dossier.nom },
        concepts: c,
        confondus: { date_emission: "date_operation" },
        verite: "partielle",
        ...(cas.defaut ? { interdits: INTERDITS_DU_DEFAUT[cas.defaut] ?? [] } : {}),
        releve: fichier
          ? releveDuFichier(
              fichier,
              gardeDuReleve(cache, `synthetique-${cas.id}`, lecteur),
              lecteur,
            )
          : () => Promise.reject(new Error("rendu absent")),
        ...(fichier && !fichier.endsWith(".pdf") && lecteur === "paddle"
          ? { relire: relireDuFichier(fichier, join(cache, `synthetique-${cas.id}.relu.json`)) }
          : {}),
      } satisfies PieceDuBanc;
    });
}

/** La grille qui lit un type des jeux du dirigeant. */
const GRILLE_DU_DIRIGEANT: Readonly<Record<string, string>> = {
  facture: "facture",
  honoraires: "facture",
  "facture d'acompte": "facture",
  avoir: "avoir",
  proforma: "devis_proforma",
  devis: "devis_proforma",
  "devis / pro forma": "devis_proforma",
  bon_livraison: "bon_livraison",
  "bon de livraison": "bon_livraison",
  ticket: "ticket_caisse",
  "ticket de caisse": "ticket_caisse",
  recu: "recu_quittance",
  bon_commande: "bon_commande",
  "quittance d'assurance": "avis_echeance_assurance",
  "avis de débit bancaire": "avis_debit",
};

/**
 * Les jeux du dirigeant (100 et 50) : le plan relevé sur le staging, et leur vérité.
 * `exact` : le plan est la couche de texte des PDF (`dirigeant-texte`), pas une lecture
 * de l'image — un identifiant y est imprimé tel quel.
 */
function corpusDuDirigeant(fichier: string, deviseDuPack: string, exact = false): PieceDuBanc[] {
  interface Rangee {
    qte: number | null;
    pu_ht: number | null;
    montant_ht: number | null;
    taux_tva: number | null;
    remise: number | null;
    designation: string | null;
  }
  interface Jeu {
    id: string;
    verite: {
      entete: Record<string, string | null>;
      lignes: Rangee[] | null;
    };
    jetons: [number, number, string, number, number, number, number, ...unknown[]][];
  }
  return lireJson<Jeu[]>(fichier).map((j) => {
    const e = j.verite.entete;
    const type = (e["type"] ?? "facture").toLowerCase();
    const c: Record<string, unknown> = {};
    const poser = (champ: string, v: string | null | undefined) => {
      if (v) c[champ] = v;
    };
    poser("numero_facture", e["numero"]);
    poser("date_operation", e["date"]);
    poser("date_echeance", e["echeance"]);
    poser("matricule_fiscal_emetteur", e["mf_fournisseur"]);
    poser("matricule_fiscal_client", e["mf_client"]);
    poser("raison_sociale_emetteur", e["fournisseur"]);
    poser("nom_client", e["client"]);
    const dec = (x: number | null) => (x === null ? undefined : String(x));
    if (j.verite.lignes)
      c["lignes"] = j.verite.lignes.map((l) => ({
        designation: l.designation ?? undefined,
        quantite: dec(l.qte),
        prix_unitaire_ht: dec(l.pu_ht),
        montant_ligne_ht: dec(l.montant_ht),
        remise_ligne: dec(l.remise),
        // Le taux de la rangée n'est pas imprimé sur ces tableaux : la vérité le déduit.
      }));
    const algoria = /ALGORI/iu.test(e["client"] ?? "");
    return {
      corpus: "dirigeant",
      id: j.id,
      type,
      grille: GRILLE_DU_DIRIGEANT[type] ?? "facture",
      rendu: "photo",
      langue: "fr",
      gabarit: j.id.split("-")[0] ?? null,
      devise: deviseDuPack,
      deviseDuDossier: deviseDuPack,
      jour: jourDe(e["date"]),
      sens: algoria && GRILLE_DU_DIRIGEANT[type] === "facture" ? "achat" : null,
      dossier:
        e["mf_client"] && algoria ? { matricule: e["mf_client"], raison: e["client"] ?? "" } : null,
      concepts: c,
      confondus: { date_emission: "date_operation" },
      verite: "partielle",
      releve: () =>
        Promise.resolve({
          tokens: j.jetons.map(([page, ordinal, text, x0, y0, x1, y1]) => ({
            page,
            ordinal,
            text,
            x0,
            y0,
            x1,
            y1,
          })),
          lecteur: exact ? "pdf-text" : "plan du staging",
          millisecondes: 0,
        }),
    } satisfies PieceDuBanc;
  });
}

/**
 * Une pièce réelle, lue sur place (jamais copiée dans le dépôt), ou la photo d'une pièce fictive
 * (`outils/photos-de-test`) : l'image, et une
 * vérité JSON `{ type, grille, sens, dossier, concepts }` tenue à côté d'elle.
 */
function corpusPhoto(
  image: string,
  verite: string,
  cache: string,
  deviseDuPack: string,
  lecteur: LecteurDuBanc,
): PieceDuBanc[] {
  const v = lireJson<{
    type: string;
    grille: string;
    sens: "achat" | "vente" | null;
    dossier: { matricule: string; raison: string } | null;
    concepts: Concepts;
  }>(verite);
  return [
    {
      corpus: "reel",
      id: basename(image),
      type: v.type,
      grille: v.grille,
      rendu: "photo",
      langue: "fr",
      gabarit: null,
      devise: deviseDuPack,
      deviseDuDossier: deviseDuPack,
      jour: jourDe(v.concepts["date_operation"]),
      sens: v.sens,
      dossier: v.dossier,
      concepts: v.concepts,
      confondus: { date_emission: "date_operation" },
      verite: "partielle",
      releve: releveDuFichier(
        image,
        gardeDuReleve(cache, `reel-${basename(image)}`, lecteur),
        lecteur,
      ),
      ...(lecteur === "paddle"
        ? { relire: relireDuFichier(image, join(cache, `reel-${basename(image)}.relu.json`)) }
        : {}),
    },
  ];
}

export function chargerLeCorpus(
  spec: string,
  cache: string,
  deviseDuPack: string,
  lecteur: LecteurDuBanc,
): PieceDuBanc[] {
  const [genre, ...reste] = spec.split(":");
  const chemin = resolve(reste[0] ?? "");
  // Les jeux du dirigeant portent un plan déjà relevé : aucun lecteur ne s'y substitue.
  if (lecteur === "qwen" && genre?.startsWith("dirigeant"))
    throw new Error(`--lecteur qwen : le corpus ${genre} porte déjà son relevé`);
  switch (genre) {
    case "algoria":
      return corpusAlgoria(chemin, cache, deviseDuPack, lecteur);
    case "synthetique":
      return corpusSynthetique(chemin, cache, deviseDuPack, lecteur);
    case "dirigeant":
      return corpusDuDirigeant(chemin, deviseDuPack);
    case "dirigeant-texte":
      return corpusDuDirigeant(chemin, deviseDuPack, true);
    case "factures-tunisie":
      return corpusFacturesTunisie(chemin, cache, deviseDuPack, lecteur);
    case "photo":
      return corpusPhoto(chemin, resolve(reste[1] ?? ""), cache, deviseDuPack, lecteur);
    default:
      throw new Error(`corpus inconnu : ${spec}`);
  }
}

/* ============================================================ LE RAPPORT == */

type Compte = Record<Issue | "normal", number>;
const zero = (): Compte => ({ juste: 0, faux: 0, silence: 0, normal: 0, invente: 0, signale: 0 });
const compter = (x: Compte, c: MesureDuChamp) => {
  x[c.issue]++;
  if (c.normal) x.normal++;
};

/**
 * Les pièces qu'UNE seule exigence sépare de la lecture sans modèle, avec ce que le moteur
 * a lu du champ en cause et ce que la vérité attend : la liste de travail la plus courte.
 */
function seulesManquantes(mesurees: readonly MesureDeLaPiece[]): string {
  const lignes = mesurees
    .filter((m) => m.production!.manque.length === 1)
    .map((m) => {
      const e = m.production!.manque[0]!;
      const c = m.champs.find((x) =>
        e === "numero"
          ? x.champ === "numero_facture"
          : e === "date"
            ? x.champ === "date_emission"
            : false,
      );
      const detail = c
        ? ` — ${c.issue}, lu ${JSON.stringify(c.lu)}, attendu ${JSON.stringify(c.attendu)}`
        : "";
      return `  - ${e} : ${m.corpus}/${m.id} (${m.rendu}, ${m.langue})${detail}`;
    })
    .sort();
  return lignes.length ? `\n- Une seule exigence manque :\n${lignes.join("\n")}` : "";
}

/**
 * La ligne de la PRODUCTION : combien de pièces se liraient sans aucun modèle, telles que la
 * production les lit (grille de la lecture citée, relecture des cellules, exigences de
 * l'écriture). C'est le chiffre à comparer au « prouvee » des issues, qui est le plafond.
 */
/** Le nom de l'émetteur que les pièces lues sans IA affirment : juste, faux, ou sans vérité. */
function lEmetteurAffirme(sansIa: readonly MesureDeLaPiece[]): string {
  const e = sansIa.map((m) => ({ m, x: m.production!.emetteur }));
  const faux = e.filter(({ x }) => x?.juste === false);
  return (
    `\n- Émetteur affirmé par les pièces lues sans IA : ${e.filter(({ x }) => x?.juste).length} juste(s), ` +
    `${faux.length} faux` +
    (faux.length
      ? ` (${faux.map(({ m, x }) => `${m.corpus}/${m.id} « ${x!.lu} »`).join(", ")})`
      : "") +
    `, ${e.filter(({ x }) => x?.juste === null || !x).length} sans vérité ou sans nom`
  );
}

/**
 * Les champs du banc qui portent chaque exigence de l'écriture (`ref.lecture_sans_ia`), pour
 * juger la valeur que la pièce propose à confirmer. Les montants et le sens ne se proposent
 * pas : ils sont prouvés ou corrigés au crayon.
 */
const CHAMPS_DE_L_EXIGENCE: Readonly<Record<string, readonly string[]>> = {
  emetteur_nom: ["raison_sociale_emetteur"],
  emetteur_matricule: ["matricule_fiscal_emetteur"],
  numero: ["numero_facture"],
  date: ["date_operation", "date_emission"],
};

/**
 * La valeur proposée pour une exigence est juste : un de ses champs la propose (prouvée ou à
 * vérifier) et aucun ne propose une valeur que la vérité dit fausse. Sans vérité, rien n'est
 * jugé juste.
 */
function propositionJuste(m: MesureDeLaPiece, exigence: string): boolean {
  const champs = m.champs.filter(
    (c) => (CHAMPS_DE_L_EXIGENCE[exigence] ?? []).includes(c.champ) && c.attendu != null,
  );
  return (
    champs.some((c) => c.issue === "juste" || (c.issue === "signale" && !c.signaleFaux)) &&
    !champs.some((c) => c.issue === "faux" || c.signaleFaux)
  );
}

/**
 * Pourquoi une exigence manque, jugé contre la vérité : `piege` (un matricule invalide imprimé
 * exprès, refusé à juste titre), `crayon` (une valeur proposée, juste, qu'une confirmation
 * valide), `piece` (la valeur n'est pas sur la pièce, ou n'est nulle part dans sa lecture :
 * non imprimée, illisible ou perdue par l'OCR — aucun moteur ne la prouverait sur ce relevé),
 * ou `moteur` (imprimée et lue, mais non attribuée, ou proposée fausse). Les montants se jugent
 * `moteur` : le banc ne sait pas encore dire qu'un total manque à la pièce.
 */
function pourquoiElleManque(
  m: MesureDeLaPiece,
  exigence: string,
): "piege" | "crayon" | "piece" | "moteur" {
  const piege = m.champs.some(
    (c) => c.champ === "matricule_fiscal_emetteur" && String(c.attendu).startsWith("(piège"),
  );
  if (piege && exigence === "emetteur_matricule") return "piege";
  if ((m.production?.aConfirmer ?? []).includes(exigence) && propositionJuste(m, exigence))
    return "crayon";
  const noms =
    exigence === "sens"
      ? [m.sens.attendu === "achat" ? "matricule_fiscal_emetteur" : "matricule_fiscal_client"]
      : (CHAMPS_DE_L_EXIGENCE[exigence] ?? []);
  const champs = m.champs.filter((c) => noms.includes(c.champ));
  if (champs.length === 0) return "moteur";
  const absente = (c: MesureDuChamp) => c.attendu == null || (c.issue === "silence" && c.normal);
  return champs.every(absente) ? "piece" : "moteur";
}

/**
 * La SÉPARATION des pièces (décision du 5 décembre 2026 : le jeu éprouve le moteur) :
 * `seule` (le moteur tient chaque exigence), `piege` et `crayon` (ce qui manque est refusé à
 * juste titre, ou proposé juste et validé d'une confirmation : la pièce est PROUVÉE),
 * `piece` (ce qui manque n'est pas lisible sur la pièce : le refus est juste, c'est la pièce
 * qu'il faut compléter), `moteur` (au moins une valeur imprimée et lue que le moteur n'a pas
 * prouvée : la liste de travail).
 */
export function separation(
  m: MesureDeLaPiece,
): "seule" | "piege" | "crayon" | "piece" | "moteur" | null {
  if (!m.production) return null;
  if (m.production.sansIa) return "seule";
  const manque = m.production.manque;
  if (manque.length === 0) return "moteur";
  const pourquoi = manque.map((e) => pourquoiElleManque(m, e));
  if (pourquoi.includes("moteur")) return "moteur";
  if (pourquoi.includes("piece")) return "piece";
  return pourquoi.includes("crayon") ? "crayon" : "piege";
}

function leVerdict(mesurees: readonly MesureDeLaPiece[]): string {
  const sep = mesurees.map(separation);
  const n = (k: string) => sep.filter((c) => c === k).length;
  const prouvees = n("seule") + n("piege") + n("crayon");
  const parExigence = new Map<string, number>();
  for (const m of mesurees)
    if (separation(m) === "moteur")
      for (const e of m.production!.manque)
        if (pourquoiElleManque(m, e) === "moteur")
          parExigence.set(e, (parExigence.get(e) ?? 0) + 1);
  return (
    `\n- Séparation des ${mesurees.length} pièces : PROUVÉES ${prouvees} (moteur seul ${n("seule")} · ` +
    `piège refusé ${n("piege")} · proposition juste validée au crayon ${n("crayon")}) · ` +
    `PIÈCE DÉFAILLANTE ${n("piece")} (ce qui manque n'est pas lisible sur la pièce) · ` +
    `MOTEUR À AMÉLIORER ${n("moteur")}` +
    `\n- Moteur à améliorer, par exigence (pièces) : ${
      [...parExigence]
        .sort((a, b) => b[1] - a[1])
        .map(([e, k]) => `${e} ${k}`)
        .join(" · ") || "aucune"
    }`
  );
}

function enProduction(mesures: readonly MesureDeLaPiece[]): string {
  const mesurees = mesures.filter((m) => m.production);
  if (mesurees.length === 0) return "";
  const sansIa = mesurees.filter((m) => m.production!.sansIa);
  const avant = mesurees.filter((m) => m.production!.sansIaAvantRelecture);
  const relues = mesurees.filter((m) => m.production!.relue);
  const pannes = mesurees.filter((m) => m.production!.erreur);
  const manques = new Map<string, number>();
  for (const m of mesurees)
    for (const e of m.production!.manque) manques.set(e, (manques.get(e) ?? 0) + 1);
  const seule = new Map<string, number>();
  for (const m of mesurees)
    if (m.production!.manque.length === 1)
      seule.set(m.production!.manque[0]!, (seule.get(m.production!.manque[0]!) ?? 0) + 1);
  const parCorpus = [...new Set(mesurees.map((m) => m.corpus))]
    .map((c) => {
      const du = mesurees.filter((m) => m.corpus === c);
      return `${c} ${du.filter((m) => m.production!.sansIa).length}/${du.length}`;
    })
    .join(" · ");
  return (
    `- En production (grille « ${GRILLE_DE_LA_LECTURE_CITEE} », relecture des cellules, exigences de l'écriture) : ` +
    `${sansIa.length} / ${mesurees.length} pièces sans aucun modèle (${parCorpus}), ` +
    `${avant.length} sans la relecture des cellules ; ` +
    `${relues.length} relue(s) aux cellules` +
    (pannes.length ? ` ; ${pannes.length} en panne` : "") +
    lEmetteurAffirme(sansIa) +
    leVerdict(mesurees) +
    leCrayon(mesurees, sansIa.length) +
    `\n- Exigences non tenues en production (pièces) : ${
      [...manques]
        .sort((a, b) => b[1] - a[1])
        .map(([e, n]) => `${e} ${n}${seule.get(e) ? ` (seule manquante : ${seule.get(e)})` : ""}`)
        .join(" · ") || "aucune"
    }` +
    seulesManquantes(mesurees)
  );
}

/**
 * Ce que la correction au crayon ajoute (décision du 3 décembre 2026) : les pièces dont CHAQUE
 * exigence manquante a une valeur proposée, à vérifier, se valident d'une confirmation par
 * exigence ; les autres ont au moins une valeur à saisir. Prouvées seules + après confirmation +
 * à compléter = toutes les pièces mesurées.
 */
function leCrayon(mesurees: readonly MesureDeLaPiece[], seules: number): string {
  const avecLaMesure = mesurees.filter((m) => m.production!.aConfirmer !== undefined);
  if (avecLaMesure.length === 0) return "";
  const aConfirmer = avecLaMesure.filter(
    (m) =>
      m.production!.manque.length > 0 &&
      m.production!.aConfirmer!.length === m.production!.manque.length,
  );
  const confirmations = aConfirmer.reduce((n, m) => n + m.production!.manque.length, 0);
  const aCompleter = avecLaMesure.filter(
    (m) => m.production!.aConfirmer!.length < m.production!.manque.length,
  );
  return (
    `\n- Avec le crayon : ${seules} prouvées seules · ${aConfirmer.length} après confirmation ` +
    `(${confirmations} valeur(s) proposée(s) à confirmer) · ${aCompleter.length} à compléter ` +
    `(au moins une valeur à saisir)`
  );
}

/**
 * Pourquoi le sens n'est pas dit, et où est passé le matricule de l'AUTRE partie (le
 * fournisseur d'un achat, le client d'une vente) : absent de la lecture (l'OCR l'a perdu,
 * ou il n'est pas imprimé), présent mais non attribué (le moteur), lu, ou sans vérité. C'est
 * ce qui sépare un chantier de lecture d'un chantier du moteur (anneau 2).
 */
function sensNonDit(mesures: readonly MesureDeLaPiece[]): string {
  const non = mesures.filter((m) => m.sens.attendu !== null && m.sens.lu === null);
  if (non.length === 0) return "";
  const parRaison = new Map<string, MesureDeLaPiece[]>();
  for (const m of non) {
    const r = m.sens.raison ?? "?";
    parRaison.set(r, [...(parRaison.get(r) ?? []), m]);
  }
  const contrepartie = (m: MesureDeLaPiece): string => {
    const champ =
      m.sens.attendu === "achat" ? "matricule_fiscal_emetteur" : "matricule_fiscal_client";
    const c = m.champs.find((x) => x.champ === champ);
    if (!c) return "sans vérité";
    if (c.issue === "juste") return "lue";
    if (c.issue === "silence")
      return c.normal ? "absente de la lecture" : "présente, non attribuée";
    return c.issue;
  };
  const lignes = [...parRaison]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([raison, ms]) => {
      const compte = new Map<string, number>();
      for (const m of ms) compte.set(contrepartie(m), (compte.get(contrepartie(m)) ?? 0) + 1);
      const presentes = ms
        .filter((m) => contrepartie(m) === "présente, non attribuée")
        .map((m) => `${m.corpus}/${m.id}`)
        .slice(0, 12);
      return (
        `  - ${raison} : ${ms.length} — matricule de l'autre partie : ${[...compte]
          .map(([k, n]) => `${k} ${n}`)
          .join(", ")}` + (presentes.length ? ` (présentes : ${presentes.join(", ")})` : "")
      );
    });
  return `- Sens non dit (${non.length} pièces), par raison :\n${lignes.join("\n")}`;
}

/**
 * La classification par le titre imprimé (`grilleDuTitre`), contre la grille du vrai type : par
 * grille attendue, les pièces désignées juste, celles lues par la grille « facture » (aucun titre
 * connu), et celles désignées À TORT — une faute de classement, qui doit rester à zéro.
 */
function laClassification(mesures: readonly MesureDeLaPiece[]): string {
  const classees = mesures.filter((m) => m.classification?.attendue);
  if (classees.length === 0) return "";
  const parGrille = new Map<string, { justes: number; facture: number; total: number }>();
  const aTort: string[] = [];
  const muettes: string[] = [];
  for (const m of classees) {
    const { attendue, lue } = m.classification!;
    const x = parGrille.get(attendue!) ?? { justes: 0, facture: 0, total: 0 };
    x.total += 1;
    // Une facture sans titre désigné se lit, comme il se doit, par la grille de la facture.
    if (lue === attendue || (lue === null && attendue === GRILLE_DE_LA_LECTURE_CITEE))
      x.justes += 1;
    else if (lue === null) {
      x.facture += 1;
      muettes.push(`${m.corpus}/${m.id} (${attendue})`);
    } else aTort.push(`${m.corpus}/${m.id} (${attendue} → ${lue})`);
    parGrille.set(attendue!, x);
  }
  const justes = [...parGrille.values()].reduce((n, x) => n + x.justes, 0);
  const designees = [...parGrille]
    .filter(([, x]) => x.justes > 0)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([g, x]) => `${g} ${x.justes}/${x.total}`)
    .join(" · ");
  return (
    `- Classification par le titre : ${justes} / ${classees.length} pièces désignées juste` +
    (designees ? ` (${designees})` : "") +
    ` ; désignées à tort : ${aTort.length ? `${aTort.length} — ${aTort.join(", ")}` : "aucune"}` +
    (muettes.length
      ? `\n- Hors facture, lues par la grille « facture » : ${muettes.join(", ")}`
      : "")
  );
}

export function rapport(mesures: readonly MesureDeLaPiece[]): string {
  const par = (cle: (m: MesureDeLaPiece, c: MesureDuChamp) => string) => {
    const t = new Map<string, Compte>();
    for (const m of mesures)
      for (const c of m.champs) {
        const k = cle(m, c);
        const x = t.get(k) ?? zero();
        compter(x, c);
        t.set(k, x);
      }
    return [...t.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  };
  const ligne = (k: string, x: Compte) => {
    const imprimes = x.juste + x.faux + x.silence + x.signale;
    const pct = imprimes ? ((100 * x.juste) / imprimes).toFixed(1) : "—";
    return `| ${k} | ${x.juste} | ${x.faux} | ${x.silence} | ${x.normal} | ${x.silence - x.normal} | ${x.invente} | ${x.signale} | ${pct} % |`;
  };
  const tete = (t: string) => [
    `\n### ${t}\n`,
    "| | juste | faux | silence | dont normal (absent de la lecture) | dont à travailler | inventé | signalé (à vérifier) | juste / imprimés |",
    "|---|--:|--:|--:|--:|--:|--:|--:|--:|",
  ];
  const total = zero();
  for (const m of mesures) for (const c of m.champs) compter(total, c);
  const sens = mesures.filter((m) => m.sens.attendu !== null);
  const issues = new Map<string, number>();
  for (const m of mesures) issues.set(m.issue, (issues.get(m.issue) ?? 0) + 1);
  const raisons = new Map<string, number>();
  for (const m of sens)
    if (m.sens.lu === null)
      raisons.set(m.sens.raison ?? "?", (raisons.get(m.sens.raison ?? "?") ?? 0) + 1);
  const ocr = mesures
    .filter((m) => m.releveMs && m.lecteur !== "pdf-text")
    .map((m) => m.releveMs!)
    .sort((a, b) => a - b);
  const auTableau = mesures
    .filter((m) => m.tableau?.prouve)
    .map((m) => m.tableau!.millisecondes)
    .sort((a, b) => a - b);
  return [
    `## Banc sans IA — ${mesures.length} pièces (${[...new Set(mesures.map((m) => m.corpus))].join(", ")})`,
    "",
    `- Issues du Sudoku : ${[...issues].map(([k, n]) => `${k} ${n}`).join(" · ")}`,
    `- Sens des parties : ${sens.filter((m) => m.sens.juste).length} justes / ${sens.length} attendus ; échangés : ${
      sens
        .filter((m) => m.sens.juste === false)
        .map((m) => m.id)
        .join(", ") || "aucun"
    } ; non dits : ${[...raisons].map(([k, n]) => `${k} (${n})`).join(", ") || "aucun"}`,
    ocr.length
      ? `- OCR CPU : médiane ${ocr[Math.floor(ocr.length / 2)]} ms, max ${ocr.at(-1)} ms (${ocr.length} images)`
      : "",
    auTableau.length
      ? `- Pièces prouvées dès le tableau (premier temps) : ${auTableau.length}, en ${auTableau[Math.floor(auTableau.length / 2)]} ms médians`
      : "",
    enProduction(mesures),
    laClassification(mesures),
    sensNonDit(mesures),
    ...tete("Total"),
    ligne("tous les champs", total),
    "",
    `Pistes signalées (non affirmées) : ${total.signale}, dont ${
      mesures.flatMap((m) => m.champs).filter((c) => c.signaleFaux).length
    } que la vérité dit fausses.`,
    ...tete("Par corpus"),
    ...par((m) => m.corpus).map(([k, x]) => ligne(k, x)),
    ...tete("Par famille d'experts"),
    ...par((_, c) => c.expert).map(([k, x]) => ligne(k, x)),
    ...tete("Par grille"),
    ...par((m) => m.grille ?? "—").map(([k, x]) => ligne(k, x)),
    ...tete("Par rendu"),
    ...par((m) => m.rendu).map(([k, x]) => ligne(k, x)),
    ...tete("Par langue"),
    ...par((m) => m.langue).map(([k, x]) => ligne(k, x)),
    ...tete("Par champ"),
    ...par((_, c) => c.champ).map(([k, x]) => ligne(k, x)),
  ].join("\n");
}

/**
 * Ce que le relevé de Qwen a coûté et pris : appels, jetons, secondes par appel, et le
 * prix au tarif en vigueur de `agents.model_pricing` (R8 : le modèle et son prix sont la
 * même lecture), celui en vigueur le jour du passage. Sans tarif, le coût n'est pas estimé, et le rapport le dit.
 */
async function lePrixDuLecteur(
  db: pg.Pool,
  mesures: readonly MesureDeLaPiece[],
  appels: number,
): Promise<string> {
  const lues = mesures.filter((m) => m.lecteur === "vision" && m.appels);
  const entree = lues.reduce((s, m) => s + (m.jetons?.entree ?? 0), 0);
  const sortie = lues.reduce((s, m) => s + (m.jetons?.sortie ?? 0), 0);
  const parAppel = lues.map((m) => m.releveMs! / m.appels! / 1000).sort((a, b) => a - b);
  const quantile = (q: number) =>
    parAppel.length ? parAppel[Math.min(parAppel.length - 1, Math.floor(q * parAppel.length))]! : 0;
  const modele = modeleOcr();
  const { rows } = await db.query<{ e: string; s: string; currency: string }>(
    `select price_in_per_mtok::text e, price_out_per_mtok::text s, currency
       from agents.model_pricing where model = $1 and role = 'vision'
        and effective_from <= current_date order by effective_from desc limit 1`,
    [modele],
  );
  const tarif = rows[0];
  const cout = tarif
    ? `${((entree * Number(tarif.e) + sortie * Number(tarif.s)) / 1e6).toFixed(4)} ${tarif.currency} (tarif ${tarif.e} / ${tarif.s} par million de jetons)`
    : `non estimé : aucun tarif en vigueur pour ${modele}`;
  return [
    "",
    `### Le lecteur Qwen — ${modele}`,
    "",
    `- Appels émis : ${appels} ; pièces relues par Qwen : ${lues.length} ; pannes : ${mesures.filter((m) => m.issue === "panne").length}`,
    `- Jetons : ${entree} en entrée, ${sortie} en sortie`,
    `- Secondes par appel (page ou bande) : médiane ${quantile(0.5).toFixed(2)}, p95 ${quantile(0.95).toFixed(2)}`,
    `- Coût estimé : ${cout}`,
  ].join("\n");
}

/* ============================================================== L'ENTRÉE == */

async function principal(): Promise<void> {
  const { values } = parseArgs({
    options: {
      corpus: { type: "string", multiple: true },
      cache: { type: "string" },
      cas: { type: "string" },
      sortie: { type: "string" },
      brut: { type: "string" },
      "moteur-natif": { type: "string" },
      // Garder l'entrée du moteur de chaque pièce : de quoi en faire une épreuve du moteur.
      entrees: { type: "string" },
      // Le sens de chaque pièce déclaré par la personne, comme à la capture.
      "sens-declare": { type: "boolean" },
      "tiers-connus": { type: "boolean" },
      juridiction: { type: "string" },
      // `paddle` (défaut) ou `qwen` : voir l'en-tête.
      lecteur: { type: "string" },
      "plafond-appels": { type: "string" },
      // Les bornes à mesurer, en pixels ; sans elles, celles du pack (comme la production).
      cote: { type: "string" },
      "cote-relue": { type: "string" },
      // Mesurer une passe d'ombre comme si elle était active : voir `promouvoirLOmbre`.
      "ombre-promue": { type: "string" },
      // L'état exact attendu du banc, ou à écrire : voir `verrou-du-banc.ts`.
      verrou: { type: "string" },
      "ecrire-verrou": { type: "boolean" },
    },
  });
  const lecteur = lecteurDuBanc(values.lecteur, process.env);
  /*
   * No model, ever: `relever()` falls back to the vision model when its key is set and the
   * OCR is absent, fails or returns nothing. With a full `.env`, the bench would have
   * called it without failing nor saying so. The keys are removed, as in
   * `jeu-synthetique.ts`: without the OCR, a page fails instead of reaching a model.
   */
  for (const cle of lecteur === "qwen"
    ? ["DEEPSEEK_API_KEY"]
    : ["QWEN_API_KEY", "DEEPSEEK_API_KEY"])
    Reflect.deleteProperty(process.env, cle);
  if (lecteur === "qwen") {
    const plafond = Number(values["plafond-appels"] ?? "300");
    if (!Number.isInteger(plafond) || plafond < 1)
      throw new Error(`--plafond-appels invalide : ${values["plafond-appels"]}`);
    const p = plafonnerLesAppels(plafond, globalThis.fetch.bind(globalThis));
    globalThis.fetch = p.fetch;
    appelsEmis = p.appels;
  }
  const base = process.env["DATABASE_URL_ADMIN"];
  if (!base) throw new Error("DATABASE_URL_ADMIN absente");
  const cache = resolve(values.cache ?? ".releves");
  mkdirSync(cache, { recursive: true });
  if (values.brut) mkdirSync(values.brut, { recursive: true });
  const voulus = values.cas ? new Set(values.cas.split(",")) : null;
  // Le moteur natif (`cargo build --release --example resoudre`) : le même code que
  // le WebAssembly, là où la cible wasm32 ne s'installe pas.
  const natif = values["moteur-natif"];
  const moteur = natif
    ? (entree: EntreeDuSudoku) =>
        JSON.parse(
          execFileSync(resolve(natif), {
            input: JSON.stringify(entree),
            maxBuffer: 64 << 20,
          }).toString(),
        ) as SortieDuSudoku
    : resoudre;
  const promue = values["ombre-promue"];
  const moteurMesure = promue ? promouvoirLOmbre(promue, moteur) : moteur;
  const entrees = values.entrees;
  if (entrees) mkdirSync(entrees, { recursive: true });
  const db = new pg.Pool({ Client: ClientEnFile, connectionString: base, max: 2 });
  try {
    // Le pack de la juridiction (`--juridiction`, celle des corpus du dépôt par défaut) : sa
    // devise est celle d'une pièce qui ne dit pas la sienne.
    const juridiction = values.juridiction ?? "TN";
    const { rows } = await db.query<{ id: string; currency: string }>(
      `select id, currency from ref_packs_v where jurisdiction = $2 and effective_from <= $1::date
        order by effective_from desc limit 1`,
      [JOUR_PAR_DEFAUT, juridiction],
    );
    if (rows.length !== 1) throw new Error(`aucun pack ${juridiction} en vigueur`);
    {
      const client = await db.connect();
      try {
        const regles = await lireLesReglesDeLecture(client, rows[0]!.id, JOUR_PAR_DEFAUT);
        pertesAdmises = regles.couche;
        pagesMax = regles.pagesMax;
        reglagesDuPdf = regles.pdf;
        const borne = (v: string | undefined, du: number, nom: string) => {
          if (v === undefined) return du;
          const n = Number(v);
          if (!Number.isInteger(n) || n <= 0) throw new Error(`--${nom} invalide : ${v}`);
          return n;
        };
        poserLesBornesDuBanc(regles.cotes, {
          lecture: borne(values.cote, regles.cotes.lecture, "cote"),
          relecture: borne(values["cote-relue"], regles.cotes.relecture, "cote-relue"),
        });
      } finally {
        client.release();
      }
    }
    const pieces = (values.corpus ?? [])
      .flatMap((s) => chargerLeCorpus(s, cache, rows[0]!.currency, lecteur))
      .filter((p) => !voulus || voulus.has(p.id));
    const mesures: MesureDeLaPiece[] = [];
    for (const p of pieces) {
      let appel = 0;
      const garde = (entree: EntreeDuSudoku) => {
        if (entrees)
          writeFileSync(
            join(entrees, `${p.corpus}-${p.id.replace(/\W+/gu, "_")}-${appel++}.json`),
            JSON.stringify(entree),
          );
        return moteurMesure(entree);
      };
      const m = await mesurerLaPiece(
        db,
        rows[0]!.id,
        p,
        values.brut,
        garde,
        values["sens-declare"],
        undefined,
        values["tiers-connus"],
      );
      mesures.push(m);
      const n = (i: Issue) => m.champs.filter((c) => c.issue === i).length;
      console.error(
        `${m.corpus} ${m.id} ${m.type} ${m.issue} — juste ${n("juste")} faux ${n("faux")} silence ${n("silence")} inventé ${n("invente")} signalé ${n("signale")}` +
          `${m.sens.juste === false ? " ÉCHANGE" : ""} ${m.releveMs ?? "-"} ms ${m.erreur ?? ""}`,
      );
    }
    if (values.sortie) writeFileSync(values.sortie, JSON.stringify(mesures));
    console.log(rapport(mesures));
    if (lecteur === "qwen") console.log(await lePrixDuLecteur(db, mesures, appelsEmis()));
    if (values["sens-declare"])
      console.log(
        "\n_Le sens de chaque pièce est celui que la personne déclare (`--sens-declare`)._",
      );
    // Le banc BLOQUE : une valeur affirmée fausse, une valeur inventée ou des parties
    // échangées font échouer la mesure. Une piste signalée ne bloque pas : elle n'est pas
    // affirmée.
    const fautes = mesures.flatMap((m) => {
      const faute = (quoi: string, lu?: string | null) => ({
        cle: `${m.corpus} ${m.id} ${quoi}`,
        detail: lu === undefined ? "" : ` (lu ${lu})`,
      });
      return [
        ...m.champs
          .filter((c) => c.issue === "faux" || c.issue === "invente")
          .map((c) => faute(`${c.champ} : ${c.issue}`, c.lu)),
        ...(m.sens.juste === false ? [faute(": parties échangées")] : []),
        ...(m.production?.emetteur?.juste === false
          ? [faute(": émetteur affirmé sans IA faux", m.production.emetteur.lu)]
          : []),
      ];
    });
    if (fautes.length > 0) {
      console.error(
        `\n${fautes.length} valeur(s) affirmée(s) fausse(s) ou inventée(s) :\n${fautes.map((f) => f.cle + f.detail).join("\n")}`,
      );
    }
    const cles = fautes.map((f) => f.cle);
    if (!values.verrou) {
      if (fautes.length > 0) process.exitCode = 1;
    } else if (values["ecrire-verrou"]) {
      writeFileSync(values.verrou, `${JSON.stringify(etatDuBanc(mesures, cles), null, 2)}\n`);
    } else {
      const ecarts = ecartsAuVerrou(lireJson<VerrouDuBanc>(values.verrou), mesures, cles);
      if (ecarts.length > 0) {
        console.error(`\n${ecarts.length} écart(s) au verrou du banc :\n${ecarts.join("\n")}`);
        process.exitCode = 1;
      } else console.error(`\nVerrou du banc tenu : ${mesures.length} pièces, aucun écart.`);
    }
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await principal();
