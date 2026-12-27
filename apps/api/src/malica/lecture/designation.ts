/**
 * La chaîne de désignation : un principal, un repli, puis l'arrêt.
 *
 * ================================================================== LA DÉCISION
 *
 * 8 novembre 2026, décision du dirigeant :
 *
 *   - Claude désigne (rang 1) ;
 *   - DeepSeek prend la main « pour ne pas s'arrêter » (rang 2), quand Claude
 *     est en DÉFAUT TECHNIQUE (erreur, délai, indisponibilité, clé absente)
 *     ou quand son BUDGET de la période est épuisé ;
 *   - les deux budgets épuisés, ON S'ARRÊTE : aucun modèle n'est appelé, la
 *     pièce est lue par le moteur Sudoku seul, et le motif est journalisé.
 *
 * 27 décembre 2026, décision du dirigeant : Google, qui relit la PHOTO, entre dans la même file, à
 * la place que la tour lui donne (`lecteur`). Sa lecture ne vaut que si l'appelant la retient, sur
 * preuve ; sinon la file continue, sur la première lecture.
 *
 * ================================================================== CE QU'IL NE DÉCIDE PAS
 *
 * Ni les modèles, ni les plafonds, ni la dépense : la chaîne arrive de la base
 * (`public.designation_chaine`), maillon par maillon, avec son verdict
 * `epuise` déjà calculé sur la facture réelle du fournisseur. La tour la règle
 * (`plateforme.secours_regler`), datée et motivée (R4, R8, R10).
 *
 * L'appel lui-même est INJECTÉ : la chaîne se juge sans réseau, et une épreuve
 * peut faire tomber Claude, épuiser un budget ou les deux sans un centime.
 *
 * ================================================================== DEUX ISSUES, PLUS UNE
 *
 *   designee  un maillon a répondu ; les maillons sautés avant lui sont dits
 *             (`bascules`), avec leur motif ;
 *   arretee   TOUS les maillons étaient épuisés (ou la chaîne est vide) : pas
 *             d'appel, pas de dépense, la pièce passe au Sudoku seul ;
 *   (lève)    au moins un maillon est en panne et aucun n'a répondu : la panne
 *             remonte telle quelle, une panne passagère d'abord — la file
 *             durable la rejouera. Une panne n'est pas un budget épuisé.
 *
 * Un maillon qui a RÉPONDU de travers — réponse coupée par sa limite de sortie, hors du schéma,
 * vide — n'a pas désigné non plus : la chaîne passe au suivant. Si aucun ne fait mieux, elle
 * s'arrête (`arret.reponse_inutilisable`) au lieu de lever : la même question rendrait la même
 * réponse, en payant, et le moteur seul prouve ce qu'il peut (25 décembre 2026).
 */

import { accesPermis, type Acces } from "./acces-fournisseur.ts";
import { qualifierEchec } from "../../fabrique/travaux-execution.ts";

/** `anthropic`, `deepseek`, ou un fournisseur branché par la tour qui parle `gemini`. */
export type Fournisseur = string;

/** Comment joindre un fournisseur que la tour a branché : son adresse, son accès, son délai. */
export interface AccesGemini {
  readonly url: string;
  readonly acces: Acces;
  readonly delaiMs: number;
}

/** Un maillon de la chaîne, tel que la base le rend. */
export interface MaillonDeDesignation {
  rang: number;
  fournisseur: Fournisseur;
  modele: string;
  /** Le rôle sous lequel le modèle est tarifé : le journal cherche le tarif par le couple. */
  role: string;
  periode: "jour" | "mois";
  plafond: number | string;
  depense: number | string;
  epuise: boolean;
  /**
   * Le modèle du fournisseur qui lit une IMAGE, déduit du tarif par la base
   * (`app.chaine_de_designation`) ; `null` : ce maillon ne lit pas d'image.
   */
  modeleVision?: string | null;
  /** Le fournisseur parle `gemini` : par où l'appeler. Absent, c'est Claude ou DeepSeek. */
  gemini?: AccesGemini;
}

type MotifDeBascule = "technique" | "budget";

export interface Bascule {
  fournisseur: Fournisseur;
  modele: string;
  role: string;
  motif: MotifDeBascule;
  /** Pour une panne : ce que le fournisseur a dit, borné. Jamais une clé. */
  detail: string | null;
}

/** Ce qu'un maillon rend quand il a désigné. */
export interface ReponseDeDesignation {
  answer: string;
  tokensIn: number | null;
  tokensOut: number | null;
  latencyMs: number;
  /** Le cache du prompt système (Claude) : jetons lus et écrits, tarifés à part. */
  cache?: { lus: number | null; ecrits: number | null };
  /** La réponse s'est arrêtée à la limite de sortie : elle est incomplète, même si elle se lit. */
  coupee?: boolean;
}

/**
 * Le fournisseur a répondu, et sa réponse ne peut pas désigner : coupée, hors du schéma, vide. Ce
 * n'est pas une panne : la reposer rendrait la même chose. Le message ne cite jamais la réponse.
 */
export class ReponseInutilisable extends Error {
  constructor(raison: string) {
    super(`réponse inutilisable : ${raison}`);
    this.name = "ReponseInutilisable";
  }
}

/** Le lecteur qui prend son tour dans la file : avant le premier maillon de rang au moins égal. */
export interface LecteurDansLaFile<L> {
  readonly rang: number;
  /** Relire la photo ; `null` : rien de mieux que la première lecture. Ne lève pas. */
  readonly relire: () => Promise<L | null>;
}

export type IssueDeLaChaine<R extends ReponseDeDesignation = ReponseDeDesignation, L = never> =
  | { issue: "relue"; lecture: L; bascules: readonly Bascule[] }
  | {
      issue: "designee";
      maillon: MaillonDeDesignation;
      reponse: R;
      bascules: readonly Bascule[];
    }
  | { issue: "arretee"; motif: MotifDArret; bascules: readonly Bascule[] };

/**
 * Pourquoi la désignation par modèle ne s'est pas faite. `arret.hors_facture` ne vient pas de la
 * chaîne : la pièce désigne une grille hors facture (relevé, procès-verbal…), que le moteur lit
 * seul, et l'invite de désignation de FACTURE n'a pas lieu d'être (`vision.ts`).
 * `arret.envoi_non_autorise` non plus : le réglage de l'organisation interdit que le texte de la
 * pièce parte chez un fournisseur extérieur (`envoi-externe.ts`), et le moteur la lit seul.
 * `arret.autre_lecteur` : Google relit la photo dans la file. La lecture qu'il remplace s'arrête
 * sans modèle ; la sienne aussi, tant que le moteur n'y prouve rien.
 */
export type MotifDArret =
  | "arret.budgets_epuises"
  | "arret.chaine_vide"
  | "arret.hors_facture"
  | "arret.envoi_non_autorise"
  | "arret.reponse_inutilisable"
  | "arret.autre_lecteur";

/** Les deux que le serveur appelle par leur propre module, sans réglage de la tour. */
const FOURNISSEURS_D_ORIGINE: readonly Fournisseur[] = ["anthropic", "deepseek"];

/** L'accès d'un maillon `gemini`, ou `null` si la base ne le donne pas en entier et sûr. */
function accesGemini(x: Record<string, unknown>): AccesGemini | null {
  const { url, delai_ms: delaiMs } = x;
  if (x["protocole"] !== "gemini" || typeof delaiMs !== "number" || delaiMs <= 0) return null;
  const acces = accesPermis(x["acces"], x["cle_env"], url);
  return acces && typeof url === "string" ? { url, acces, delaiMs } : null;
}

/**
 * Relire ce que la base rend, sans rien deviner : un maillon dont le
 * fournisseur n'est pas de ceux que le serveur sait appeler est une
 * erreur nommée, pas un maillon qu'on saute en silence.
 */
export function lireLaChaine(brute: unknown): MaillonDeDesignation[] {
  if (!Array.isArray(brute)) throw new Error("designation.chaine_illisible");
  return brute
    .map((m: unknown) => {
      const x = (m ?? {}) as Record<string, unknown>;
      const fournisseur = x["fournisseur"];
      const dOrigine = FOURNISSEURS_D_ORIGINE.find((f) => f === fournisseur);
      const gemini = dOrigine ? null : accesGemini(x);
      if (
        typeof fournisseur !== "string" ||
        (!dOrigine && !gemini) ||
        typeof x["modele"] !== "string" ||
        typeof x["role"] !== "string" ||
        typeof x["epuise"] !== "boolean" ||
        typeof x["rang"] !== "number"
      )
        throw new Error("designation.chaine_illisible");
      return {
        rang: x["rang"],
        fournisseur,
        modele: x["modele"],
        role: x["role"],
        periode: x["periode"] === "jour" ? "jour" : "mois",
        plafond: x["plafond"] as number | string,
        depense: x["depense"] as number | string,
        epuise: x["epuise"],
        ...(gemini ? { gemini } : {}),
        modeleVision: typeof x["modele_vision"] === "string" ? x["modele_vision"] : null,
      } satisfies MaillonDeDesignation;
    })
    .sort((a, b) => a.rang - b.rang);
}

function detailDe(e: unknown): string {
  const brut = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return brut.replace(/\s+/g, " ").slice(0, 200);
}

/**
 * Parcourir la chaîne, dans l'ordre des rangs.
 *
 * Un maillon épuisé est sauté sans être appelé (motif `budget`) ; un maillon
 * qui lève est sauté après coup (motif `technique`). Le premier qui répond
 * désigne.
 */
export async function designerEnChaine<R extends ReponseDeDesignation, L = never>(input: {
  chaine: readonly MaillonDeDesignation[];
  appeler: (maillon: MaillonDeDesignation) => Promise<R>;
  lecteur?: LecteurDansLaFile<L> | undefined;
}): Promise<IssueDeLaChaine<R, L>> {
  const bascules: Bascule[] = [];
  const pannes: unknown[] = [];
  let lecteur = input.lecteur;
  const sonTour = async (rang: number): Promise<L | null> => {
    if (!lecteur || lecteur.rang > rang) return null;
    const { relire } = lecteur;
    lecteur = undefined;
    return relire();
  };

  for (const maillon of [...input.chaine].sort((a, b) => a.rang - b.rang)) {
    const lecture = await sonTour(maillon.rang);
    if (lecture !== null) return { issue: "relue", lecture, bascules };
    const qui = { fournisseur: maillon.fournisseur, modele: maillon.modele, role: maillon.role };
    if (maillon.epuise) {
      bascules.push({ ...qui, motif: "budget", detail: null });
      continue;
    }
    try {
      const reponse = await input.appeler(maillon);
      return { issue: "designee", maillon, reponse, bascules };
    } catch (e: unknown) {
      pannes.push(e);
      bascules.push({ ...qui, motif: "technique", detail: detailDe(e) });
    }
  }

  // Aucun modèle n'a répondu : Google, s'il venait après eux, prend le relais.
  const lecture = await sonTour(Number.POSITIVE_INFINITY);
  if (lecture !== null) return { issue: "relue", lecture, bascules };

  const passagere = pannes.findLast((e) => qualifierEchec(e) === "panne_fournisseur");
  if (passagere !== undefined) throw passagere;
  if (pannes.some((e) => e instanceof ReponseInutilisable))
    return { issue: "arretee", motif: "arret.reponse_inutilisable", bascules };
  if (pannes.length > 0) throw pannes.at(-1);
  return {
    issue: "arretee",
    motif: input.chaine.length === 0 ? "arret.chaine_vide" : "arret.budgets_epuises",
    bascules,
  };
}

/**
 * Ce que le journal inscrit pour une bascule ou un arrêt : un code d'abord,
 * lisible par la tour (`split_part(error, ':', 1)`), puis le détail. Une chaîne arrêtée sur des
 * réponses inutilisables dit la bascule de chaque maillon : c'est le maillon qui a failli. De même
 * quand rien ne s'est arrêté : une pièce hors facture, ou la main passée à Google.
 */
const ARRETS_DE_LA_CHAINE: readonly MotifDArret[] = [
  "arret.budgets_epuises",
  "arret.chaine_vide",
  "arret.envoi_non_autorise",
];

export function erreurAuJournal(b: Bascule, arret: MotifDArret | null): string {
  const code = arret && ARRETS_DE_LA_CHAINE.includes(arret) ? arret : `bascule.${b.motif}`;
  return b.detail ? `${code}: ${b.detail}` : code;
}

/**
 * Une chaîne d'un seul maillon, sans plafond, pour les bancs payants lancés à
 * la main (`tests/real/`) : ils ne passent pas par la base, et nomment
 * eux-mêmes le modèle qu'ils mesurent. Jamais en production.
 */
export function chaineDeBanc(
  fournisseur: Fournisseur,
  modele: string,
  role = "chat",
): MaillonDeDesignation[] {
  return [
    { rang: 1, fournisseur, modele, role, periode: "mois", plafond: 0, depense: 0, epuise: false },
  ];
}
