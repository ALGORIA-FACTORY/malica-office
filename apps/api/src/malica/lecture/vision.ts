/**
 * L'œil — lecture en deux passes, jamais une transcription.
 *
 * Passe 1 : plan de tokens. Ce qui est écrit, token par token, avec sa boîte.
 *           Un PDF natif le fournit lui-même, sans modèle ; sinon l'œil le
 *           relève. C'est le seul moment où du texte entre dans le système,
 *           et il entre sans interprétation.
 * Passe 2 : désignation. Le modèle ne renvoie que des `page`/`ordinal` : il
 *           pointe les tokens qui portent l'émetteur, la date, les bases, les
 *           TVA, les totaux. Aucun montant ne traverse cette réponse.
 *
 * Les valeurs sont ensuite relues depuis le plan de tokens (`token-plan.ts`).
 * Toute désignation orpheline devient un drapeau, jamais une valeur.
 */

import { z } from "zod";

import { callDeepSeek } from "../conseil/deepseek.ts";
import { secretDuFournisseur } from "./acces-fournisseur.ts";
import { callClaude } from "./claude.ts";
import {
  designerEnChaine,
  type Bascule,
  type MaillonDeDesignation,
  type MotifDArret,
  type ReponseDeDesignation,
  ReponseInutilisable,
} from "./designation.ts";
import { repairArticles } from "./article-repair.ts";
import { Depense, type SurUsage } from "./depense.ts";
import { envoyerAGemini, REGLAGE_DE_GEMINI } from "./gemini.ts";
import { RIEN_NE_PART, type PorteDEnvoi } from "./envoi-externe.ts";
import {
  SecondLecteurOccupe,
  delaiDepasse,
  lecteursDuSecondLecteur,
  lireAvecPaddle,
  ouvrirLeCoupeCircuit,
  secondLecteurDisponible,
} from "./paddle.ts";
import { lireLePdf, type ReglagesDuPdf } from "./pdf-pages.ts";
import { laPageSeCroit, type PdfTextLayer, type PertesAdmises } from "./pdf-text.ts";
import { BANDES_MAX, decouperEnBandes, fusionnerBandes } from "./bandes.ts";
import { PanneFournisseur, qualifierEchec } from "../../fabrique/travaux-execution.ts";
import type { LecteurGoogle } from "./google-docai.ts";
import { lireAvecQwen, QwenError } from "./qwen.ts";
import { recollerLesMilliers } from "./recoller-les-milliers.ts";
import { codeDeLecture } from "@malica/socle/issue-de-lecture";
import type { MarqueDeLaPage } from "@malica/socle/ports/malica";

import { tiersPresents } from "./tiers-presents.ts";
import type { PageToken, TokenRef } from "./token-plan.ts";

/**
 * Deux organes, deux fournisseurs, une frontière nette.
 *
 * L'œil relève ce qui est écrit — couche de texte du PDF quand elle existe,
 * Qwen-VL-OCR sinon. Le raisonneur désigne, sans jamais voir la pièce : il ne
 * reçoit que le plan de tokens, et ne peut donc rien lire qui n'y figure pas.
 * C'est la garantie R2 rendue structurelle, et non plus seulement demandée.
 */
// Les noms viennent de `../modeles.ts` ; celui du désignateur, de la chaîne
// réglée par la tour (`designation.ts`).
import { MODELE_RECETTE, MODELE_SUDOKU, ROLE_RECETTE, ROLE_SUDOKU, modeleOcr } from "../modeles.ts";
// Les deux noms que l'invite IMPOSE au modèle : ils viennent de la liste que
// la relecture attend, et non plus d'une saisie à la main. Voir SYSTEM_SELECT.
import {
  REFERENCE_DE_LA_FACTURE_D_ORIGINE,
  REFERENCES_QUI_TRANCHENT_LE_SENS,
} from "../../fabrique/recette.ts";

/*
 * Les délais au-delà desquels un appel est tenu pour perdu. Sans eux, une
 * lecture dont le modèle ne répond pas restait « en cours » sans fin. Le
 * raisonneur est lent par nature — plusieurs minutes sur une facture
 * dense — d'où sa marge.
 */
const DELAI_RELEVE_MS = 120_000;
/*
 * Par fournisseur, parce que le délai est aussi un DÉCLENCHEUR DE BASCULE :
 * Claude, principal, répond en quelques secondes à l'effort bas ; l'attendre
 * cinq minutes avant de passer au repli ferait attendre la personne pour rien.
 * DeepSeek garde sa marge d'avant. Plafonds techniques, pas des règles (R4).
 */
const DELAI_DESIGNATION_MS = {
  anthropic: 90_000,
  deepseek: 300_000,
} as const;

/*
 * Un emplacement dont la page ou l'ordinal vaut `null` ne désigne RIEN. La conversion en nombre
 * en faisait le jeton 0 : `{"page":1,"ordinal":null}` citait le premier mot de la page comme
 * émetteur (reproduit le 25 décembre 2026).
 */
const RefSchema = z.preprocess(
  (v) => {
    const r = v as { page?: unknown; ordinal?: unknown } | null | undefined;
    const sansLieu = r && typeof r === "object" && "ordinal" in r;
    return sansLieu && (r.ordinal === null || r.page === null) ? null : v;
  },
  z
    .object({
      page: z.coerce.number().int().min(1).default(1),
      ordinal: z.coerce.number().int().min(0),
      // Plage optionnelle pour un champ textuel étalé sur plusieurs tokens.
      ordinal_end: z.coerce.number().int().min(0).nullish(),
    })
    .nullable()
    .optional(),
);

/**
 * Le modèle renvoie `null` — et non l'absence — quand la pièce ne porte pas
 * l'élément (un extrait de registre n'est pas une facture). Un `null` explicite
 * doit retomber sur la valeur par défaut, jamais faire échouer la lecture.
 */
const orDefault = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === null ? undefined : v), schema);

/*
 * ================================ CE QUI EST EXIGÉ, ET CE QUI SE TOLÈRE
 *
 * Exigés : l'émetteur, la date, les lignes de TVA, les droits, les totaux. Mal formés, la réponse
 * ne désigne pas, et la chaîne passe au maillon suivant (`lireLaReponse`).
 *
 * Tolérés (`.catch`) : la devise, le sens, la note de confiance, les références, le libellé d'une
 * ligne, les articles. Mal formé, un champ secondaire vaut « non désigné » — ce que la pièce
 * aurait dit s'il manquait —, et ne fait plus perdre les totaux : « DT » pour devise perdait la
 * lecture entière (reproduit le 25 décembre 2026).
 */
const RefSecondaire = RefSchema.catch(null);
const CodeSecondaire = z.string().min(1).nullish().catch(null);

const SelectionResponse = z.object({
  // `null` est une RÉPONSE : « aucune des deux parties n'est le dossier ».
  // Aucune valeur par défaut — deviner « achat » classait des ventes.
  document_kind: z.enum(["facture_achat", "facture_vente"]).nullable().default(null).catch(null),
  // Aucune devise par défaut : ce que la pièce n'imprime pas, le dossier le
  // dit. Un « TND » écrit ici lisait une facture en euros comme une facture en
  // dinars, et l'écart ne se voyait nulle part.
  currency: z.preprocess(
    (v) => (v === null || v === "" ? undefined : v),
    z.string().min(3).max(3).optional().catch(undefined),
  ),
  issuer: RefSchema,
  document_date: RefSchema,
  lines: orDefault(
    z
      .array(
        z.object({
          // Le modèle désigne parfois le libellé par un token plutôt qu'en clair :
          // on accepte les deux, la valeur restant relue dans le plan de tokens.
          label: z
            .union([
              z.string(),
              z.object({
                page: z.coerce.number().int().min(1).default(1),
                ordinal: z.coerce.number().int().min(0),
              }),
            ])
            .nullish()
            .catch(null),
          // Un taux non désigné rend la ligne inexploitable : elle est écartée,
          // jamais complétée par défaut.
          tax_code: z.string().min(1).nullish(),
          base_ht: RefSchema,
          vat_amount: RefSchema,
          ttc: RefSchema,
        }),
      )
      .default([]),
  ),
  articles: orDefault(
    z
      .array(
        z
          .object({
            designation: RefSecondaire,
            quantity: RefSecondaire,
            unit_price_ht: RefSecondaire,
            unit_price_ttc: RefSecondaire,
            total_ht: RefSecondaire,
            tax_code: CodeSecondaire,
          })
          .catch({}),
      )
      // Aucune borne au nombre : la limite de sortie du modèle en est une, et une facture de plus
      // de deux cents lignes perdait sa lecture.
      .default([])
      .catch([]),
  ),
  other_charges: orDefault(
    z
      .array(z.object({ code: z.string().min(1), amount: RefSchema }))
      .max(20)
      .default([]),
  ),
  // `withholding` : la retenue à la source DÉDUITE sur la facture, quand le
  // total désigné est le net à payer qu'elle laisse (note d'honoraires MAP,
  // 21 novembre 2026). Absente partout ailleurs.
  totals: orDefault(
    z
      .object({ base_ht: RefSchema, vat: RefSchema, ttc: RefSchema, withholding: RefSchema })
      .default({}),
  ),
  references: orDefault(z.record(z.string(), RefSecondaire).default({}).catch({})),
  overall_confidence: orDefault(z.coerce.number().min(0).max(1).default(0.5).catch(0.5)),
});

interface VisionLine {
  label: string;
  tax_code: string;
  base_ht: TokenRef | null;
  vat_amount: TokenRef | null;
  ttc: TokenRef | null;
}

export interface VisionArticle {
  designation: TokenRef | null;
  quantity: TokenRef | null;
  unit_price_ht: TokenRef | null;
  unit_price_ttc: TokenRef | null;
  total_ht: TokenRef | null;
  tax_code: string | null;
}

interface VisionCharge {
  code: string;
  amount: TokenRef | null;
}

export type VisionSelection = Omit<
  z.infer<typeof SelectionResponse>,
  "lines" | "articles" | "other_charges" | "currency"
> & {
  /**
   * Celle que la pièce imprime, ou null. Elle ne se remplace plus par celle du
   * dossier ici : la devise de la pièce se décide à la relecture, confrontée
   * aux marques imprimées (`deviseDeLaPiece`, revue de la PR 144).
   */
  currency: string | null;
  lines: VisionLine[];
  articles: VisionArticle[];
  other_charges: VisionCharge[];
  /**
   * Le sens que la GRILLE donne à la retenue de `totals.withholding` dans l'équation du total,
   * posé par le sudoku d'après la variante qui l'a prouvée — jamais par le modèle (le schéma de
   * réponse ci-dessus ne le porte pas, il serait ôté) ni déduit du montant.
   *   « deducted » : la variante retranche le montant imprimé (imprimé sans signe) ;
   *   « printed »  : la variante additionne le montant avec son signe imprimé (en négatif).
   * Absent : aucune preuve ne dit le sens, la retenue s'ajoute avec son signe imprimé.
   */
  withholding_sign?: "deducted" | "printed";
};

/**
 * Le lecteur qui a RÉELLEMENT relevé le plan de jetons.
 *
 * Il se déduisait du nom du modèle (`readModel.includes("PP-OCR")`) : un
 * renommage du modèle aurait suffi à faire relire une pièce par le lecteur
 * qui venait de la lire. Le chemin le dit désormais lui-même.
 *
 * `google` : une RELECTURE par Document AI, située dans la page de notre lecteur. C'est un lecteur
 * optique, pas un modèle génératif : ses mots ne sont pas tenus pour douteux d'avance. En échange,
 * sa lecture n'est gardée que si le moteur la prouve (`read-flow.ts`). Une page que lui seul a pu
 * lire est relevée « vision » : rien ne la recoupe.
 */
export type Lecteur = "pdf-text" | "paddle" | "vision" | "google" | "fourni";

export interface VisionRead {
  tokens: PageToken[];
  /**
   * Les marques vues sans modèle (les cachets) par le relevé qui a produit `tokens` ;
   * absentes d'une lecture rejouée ou fournie, qui ne les a pas vues.
   */
  marques?: MarqueDeLaPage[];
  selection: VisionSelection;
  lecteur: Lecteur;
  /** PaddleOCR a-t-il été essayé sur cette pièce (même sans rien rendre) ? */
  paddleTente: boolean;
  /** Les deux organes réunis, pour l'affichage et le diagnostic. */
  model: string;
  /**
   * Chaque organe séparément : `agents_run_log` cherche un tarif par nom de
   * modèle, et la chaîne composite n'en désigne aucun. Une lecture se journalise
   * donc en deux exécutions — le relevé, puis la désignation — chacune avec ses
   * jetons et son prix. `pdf-text` est tarifé à zéro : lire un PDF natif ne
   * coûte rien, mais reste une lecture qui doit apparaître au journal.
   */
  readModel: string;
  selectModel: string;
  /**
   * Le ROLE sous lequel la designation a ete appelee.
   *
   * Il voyage avec le modele, et c'est tout l'objet : `agents.model_pricing`
   * cherche un tarif par le COUPLE (modele, role). Le journal l'ecrivait en
   * dur — « reasoner » — pendant que l'appel passait par `ROLE_DESIGNATION`,
   * devenu « chat » le 5 octobre 2026. Aucun tarif pour ce couple : l'ecriture
   * du journal etait refusee, en silence, et plus AUCUNE designation n'a ete
   * mesuree depuis.
   *
   * Le deriver d'une seule source rend le desaccord impossible, plutot
   * qu'interdit — c'est deja la raison d'etre de `MODELE_DESIGNATION`.
   */
  selectRole: string;
  latencyMs: number;
  tokensIn: number | null;
  tokensOut: number | null;
  /** Chaque passe séparément, pour le journal des exécutions (`agents.agent_runs`). */
  releve: { latencyMs: number; tokensIn: number | null; tokensOut: number | null };
  designation: {
    latencyMs: number;
    tokensIn: number | null;
    tokensOut: number | null;
    /** Le cache du prompt système, quand le désignateur en a un (Claude). */
    cache?: { lus: number | null; ecrits: number | null };
  };
  /**
   * Les maillons de la chaîne de désignation SAUTÉS avant celui qui a désigné
   * — ou tous, si la chaîne s'est arrêtée —, avec leur motif (`technique`,
   * `budget`). Le journal les inscrit un par un (`read-flow.ts`).
   */
  bascules?: readonly Bascule[];
  /**
   * Posé quand AUCUN modèle n'a désigné parce que les budgets sont épuisés :
   * la sélection est vide, et seul le moteur Sudoku désigne ce qu'il prouve.
   * `arret.hors_facture` : la pièce désigne une grille hors facture, que le
   * moteur lit seul ; l'invite de facture n'est pas partie.
   */
  sansModele?: MotifDArret;
  /**
   * Le Sudoku d'abord : le moteur seul a prouvé tout ce que l'écriture exige,
   * et AUCUN modèle n'a été appelé. La sélection est la sienne.
   */
  prouveeSansIa?: boolean;
  /**
   * Une pièce hors facture dont un modèle a désigné les champs manquants (`read-flow.ts`) : la
   * grille a lu le reste (`sansModele`), et `designation` porte ce que cet appel a coûté.
   */
  champsDesignes?: boolean;
  /**
   * Les pages que la lecture n'a pas lues (au-delà de `lecture.pages_max`, impossibles à dessiner,
   * ou où aucun lecteur n'a vu de texte) : rien de la pièce ne se prouve (`lecture_tronquee`).
   * Absent ou zéro : tout a été lu. Posé par le seul constructeur du résultat (`rendre`).
   */
  pagesNonLues?: number;
}

/** Le libellé de ligne est relu dans le plan quand le modèle l'a désigné. */
function labelText(
  v: string | { page: number; ordinal: number } | null | undefined,
  tokens: ReadonlyArray<PageToken>,
): string {
  if (typeof v === "string" && v.trim().length > 0) return v.trim();
  if (v && typeof v === "object") {
    const tok = tokens.find((t) => t.page === v.page && t.ordinal === v.ordinal);
    if (tok) return tok.text;
  }
  return "Ligne";
}

/**
 * Une réponse tronquée par la limite de sortie du modèle n'est pas une valeur
 * inventée : on referme les tableaux/objets ouverts et on abandonne le dernier
 * élément incomplet. Aucun contenu n'est ajouté.
 */
/**
 * Le relevé et la lecture souple du JSON servent à TOUS les documents.
 *
 * La première passe — ce qui est écrit sur le papier, et où — ne dépend pas de
 * ce que le papier EST. Une facture et une carte d'identification fiscale
 * produisent le même plan de tokens ; seule la désignation qui suit diffère.
 * Les exporter évite d'écrire un second œil pour le second document.
 */
export function parseJsonLoose(raw: string): unknown {
  const text = raw
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
  try {
    return JSON.parse(text);
  } catch {
    // ignore, on tente la réparation
  }
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  let lastSafe = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") stack.pop();
    if ((ch === "}" || ch === "]") && stack.length > 0) lastSafe = i;
  }
  if (lastSafe < 0) throw new Error("réponse du modèle illisible");
  let head = text.slice(0, lastSafe + 1);
  const open: string[] = [];
  inStr = false;
  esc = false;
  for (let i = 0; i < head.length; i += 1) {
    const ch = head[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") open.push("}");
    else if (ch === "[") open.push("]");
    else if (ch === "}" || ch === "]") open.pop();
  }
  head += open.reverse().join("");
  return JSON.parse(head);
}

/**
 * Un emplacement rendu par un désignateur, ou `null` s'il ne désigne aucun token.
 * Partagé par la pièce et la carte d'identification fiscale (`lire-carte.ts`).
 */
export function toRef(v: unknown): TokenRef | null {
  const r = v as
    { page?: number; ordinal?: number; ordinal_end?: number | null } | null | undefined;
  if (!r || typeof r.ordinal !== "number") return null;
  const ref: TokenRef = { page: r.page ?? 1, ordinal: r.ordinal };
  if (typeof r.ordinal_end === "number" && r.ordinal_end > r.ordinal)
    ref.ordinalEnd = r.ordinal_end;
  return ref;
}

/** Une passerelle qui répond 429/5xx ou du HTML est réessayée : jamais devinée. */
async function withRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  let passagere = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      /*
       * Un délai dépassé n'est pas passager DANS CET APPEL : le rejouer tout
       * de suite ferait attendre deux fois. On le nomme — l'écran traduit le
       * code — et c'est une PANNE DE FOURNISSEUR : le modèle n'a pas répondu.
       * La file durable, elle, a le droit de le rejouer plus tard, après son
       * délai de repli ; sans cette classe, elle le prendrait pour un défaut
       * de NOTRE code et fermerait le travail sans jamais le reprendre.
       */
      if (delaiDepasse(e)) throw new PanneFournisseur("lecture.trop_longue");
      const msg = e instanceof Error ? e.message : String(e);
      const transient =
        /\b(429|5\d\d)\b/.test(msg) || /Unrecognized token|illisible|JSON/i.test(msg);
      passagere = transient;
      if (!transient || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  const message = `${label} : ${last instanceof Error ? last.message : String(last)}`;
  /*
   * LA CLASSE DE L'ERREUR SURVIT AU LABEL.
   *
   * Elle ne survivait pas : ce `throw` enveloppait tout dans un `new Error`,
   * ce qui détruisait `QwenError`. Or `estTronque` teste
   * `e instanceof QwenError` — il était donc TOUJOURS faux, et la boucle de
   * relecture en bandes de `lireUnePage` ne s'est jamais exécutée. Mesuré le
   * 18 octobre 2026 : une pièce dense a rendu « Qwen a tronqué le relevé » en
   * un seul appel, sans la moindre tentative en bandes.
   *
   * `bandes.ts` et son épreuve gardaient donc un chemin que rien n'atteignait
   * depuis sa création, et c'est l'explication de l'échec de `6ddc6804` le
   * 15 octobre : les bandes devaient le sauver et ne le pouvaient pas.
   */
  // De même : la chaîne doit savoir que le maillon a répondu (`designerEnChaine`).
  if (last instanceof ReponseInutilisable) throw last;
  if (last instanceof QwenError)
    throw new QwenError(message, last.status, last.retryable, last.code);
  /*
   * ========================= TROIS ÉCHECS, ET ILS NE SE TRAITENT PAS PAREIL
   *
   * Trois tentatives sur un 429 ou un 5xx, et la passerelle n'a toujours pas
   * répondu : c'est le FOURNISSEUR qui est tombé, pas notre code. La file
   * durable le rejoue après son délai de repli. Tant que l'erreur ne le DIT
   * pas, `qualifierEchec` la prend pour une erreur technique — « une erreur
   * qu'on ne sait pas nommer n'est PAS rejouée » — et le travail se ferme sur
   * une panne passagère, définitivement.
   */
  if (passagere) throw new PanneFournisseur(message);
  throw new Error(message);
}

/*
 * ================================ LES DEUX NOMS QUE L'INVITE N'ÉCRIT PLUS
 *
 * L'invite est ce qui IMPOSE les clés au modèle ; la relecture est ce qui les
 * attend. Tant que les deux les écrivaient chacune de son côté, un renommage
 * d'un seul côté passait : le modèle obéissait à l'invite, la clé rendue ne
 * correspondait plus à rien, et AUCUNE compilation ne protestait. C'était le
 * septième appariement muet de ce dépôt, et le cran au-dessus des six autres,
 * parce qu'il traverse un modèle — donc aucun type ne le tient.
 *
 * Les deux noms sont donc interpolés depuis `REFERENCES_QUI_TRANCHENT_LE_SENS`,
 * la liste unique que `read-piece.ts` relit et que le validateur de recettes
 * réserve. Rien d'autre de l'invite n'est touché : elle est éprouvée, et R2 la
 * protège. Le texte rendu est mot pour mot celui d'avant — une épreuve le fige.
 */
const [NOM_MATRICULE_EMETTEUR, NOM_MATRICULE_CLIENT] = REFERENCES_QUI_TRANCHENT_LE_SENS;

export const SYSTEM_SELECT = `Tu es un désignateur. On te donne le plan de tokens déjà lu sur une facture.
Tu ne transcris JAMAIS une valeur : tu renvoies uniquement l'emplacement du token qui la porte,
sous la forme {"page":n,"ordinal":n}. Si un élément est absent de la pièce, renvoie null — ne
devine jamais.
Réponds STRICTEMENT en JSON :
{"document_kind":"facture_achat"|"facture_vente"|null,"currency":"<code ISO de la devise imprimée, ou null>",
 "issuer":{"page":1,"ordinal":3},"document_date":{"page":1,"ordinal":12},
 "totals":{"base_ht":{...},"vat":{...},"ttc":{...}},
 "lines":[{"label":"...","tax_code":"<un code de la liste fournie>",
           "base_ht":{...},"vat_amount":{...},"ttc":{...}}],
 "other_charges":[{"code":"<un code de droits fournis>","amount":{...}}],
 "references":{"${NOM_MATRICULE_EMETTEUR}":{...},"${NOM_MATRICULE_CLIENT}":{...},"numero":{...}},
 "overall_confidence":0.0,
 "articles":[{"designation":{"page":1,"ordinal":40,"ordinal_end":43},"quantity":{...},
             "unit_price_ht":{...},"unit_price_ttc":{...},"total_ht":{...},"tax_code":"<code ou null>"}]}
Respecte cet ORDRE : les totaux d'abord, les articles en dernier.
LE SENS DE LA PIÈCE, À TRANCHER EN PREMIER : tout le reste en dépend.
On te donne le DOSSIER (raison sociale, matricule fiscal). Il est l'UNE des deux parties, jamais
les deux. L'ÉMETTEUR est la partie dont le nom et l'adresse OUVRENT le document, en haut : c'est
elle qui facture. Le CLIENT est l'autre, nommée ensuite, souvent introduite par « facturé à »,
« client », « doit », ou simplement posée sous l'émetteur.
 — le DOSSIER est le CLIENT   → "document_kind" vaut "facture_achat"
 — le DOSSIER est l'ÉMETTEUR  → "document_kind" vaut "facture_vente"
MATRICULES : ils DÉCOULENT du sens, ils ne se devinent pas séparément.
"references.${NOM_MATRICULE_EMETTEUR}" est celui de l'ÉMETTEUR de la pièce ;
"references.${NOM_MATRICULE_CLIENT}" est celui du CLIENT, s'il est imprimé — sinon null.
Donc, pour une "facture_achat", le matricule du DOSSIER va dans "${NOM_MATRICULE_CLIENT}", et
JAMAIS dans "${NOM_MATRICULE_EMETTEUR}" : celui-là porte le matricule du fournisseur.
Si NI l'émetteur NI le client n'est le dossier, ou si tu ne peux pas l'établir, renvoie null pour
"document_kind" : la personne tranchera. Ne déduis jamais le sens du seul vocabulaire
(« facture », « bon de livraison ») ni de la présence d'un tiers connu.
VÉRIFIE CECI AVANT DE RÉPONDRE : si "document_kind" vaut "facture_achat" et que
"${NOM_MATRICULE_EMETTEUR}" porte le matricule du DOSSIER, tu t'es trompé — intervertis-les.
UN AVOIR qui imprime le numéro de la facture qu'il corrige : désigne ce numéro dans
"references.${REFERENCE_DE_LA_FACTURE_D_ORIGINE}". Sinon, ne renvoie pas cette clé.
PLAGES DE TOKENS. Le plan est découpé sur les ESPACES : une valeur peut donc occuper plusieurs
tokens contigus. Dans ce cas, et dans ce cas seulement, ajoute "ordinal_end" pour couvrir TOUS ses
tokens : {"page":1,"ordinal":3,"ordinal_end":5}. Cela vaut pour n'importe quel champ.
Les trois cas où c'est indispensable :
 — un MONTANT coupé par l'espace des milliers. « 2 800,000 » est DEUX tokens (« 2 » puis
   « 800,000 ») : désigne-les ensemble. Ne cite jamais « 2 » seul — ce serait rendre 2 dinars pour
   2 800 dinars. Même chose pour « 3 020,000 », « 1 234,560 », « 12 500 ». Ne cite jamais
   « 800,000 » seul non plus : la moitié qui reste a l'air d'un montant juste, et elle est fausse
   d'un facteur mille. Cette règle vaut TELLE QUELLE sur une pièce qui se lit de DROITE À GAUCHE :
   les chiffres, eux, s'y impriment de gauche à droite, donc « 5 650,000 » y est encore le token
   « 5 » SUIVI du token « 650,000 », et la plage va du premier au second.
 — une DATE en toutes lettres. « 1 septembre 2026 » est TROIS tokens : désigne-les ensemble.
 — un TEXTE en plusieurs mots : raison sociale, numéro en deux morceaux, désignation d'article.
Une valeur qui tient dans un seul token n'a pas de "ordinal_end" : « 220,000 » se cite seul.
La plage ne sert qu'à CITER plus large, jamais à assembler ce qui n'est pas contigu : les tokens
d'une plage doivent se suivre, et porter une seule valeur.
UNE PLAGE NE COUVRE JAMAIS DEUX MONTANTS. Beaucoup de factures répètent le même total côte à côte
(pied de colonne, puis récapitulatif) : « 514,700 514,700 » est DEUX montants, pas un montant en
deux tokens. Cite le premier seul. Le repère est la VIRGULE DÉCIMALE : si la plage que tu désignes
en contient deux, elle est trop large.
ARTICLES : une entrée par ligne du tableau des articles/prestations, dans l'ordre imprimé.
N'OMETS AUCUNE LIGNE du tableau, même sans prix unitaire, même sur plusieurs pages.
Méthode imposée : repère d'abord la ligne d'ENTÊTES du tableau (Désignation, Qté, P.U., P.U. TTC,
Total HT — ou leurs équivalents anglais/arabes), note l'ordinal de chaque entête, puis pour chaque
ligne du tableau prends les tokens de la MÊME bande horizontale, colonne par colonne, dans l'ordre
imprimé de gauche à droite (de droite à gauche si la pièce est en arabe).
La désignation est un champ TEXTUEL (utilise "ordinal_end" pour couvrir tous ses tokens, y compris
une désignation qui court sur deux lignes).
La quantité, les prix unitaires et les totaux de ligne suivent la règle des PLAGES ci-dessus :
un seul token quand la valeur en tient un, "ordinal_end" dès qu'une espace de milliers la coupe.
Ne confonds jamais la colonne du prix unitaire avec celle du total de ligne, ni le taux de TVA
(« 19 », « 19% ») avec un prix. Si une colonne n'est pas imprimée sur la pièce (pas de prix
unitaire TTC par exemple), renvoie null pour elle — ne la reconstitue jamais.
Un montant total de pied de facture n'est jamais une ligne d'article.
DROITS HORS TVA : si la pièce imprime un droit de timbre ou un droit assimilé, désigne le token
de son montant avec le code correspondant de la liste des droits fournie. Sinon, tableau vide.
Une ligne par taux de TVA présent sur la pièce. Le code de taux vient exclusivement de la liste
fournie ; s'il n'y a pas de correspondance, n'émets pas la ligne.
Le "ttc" d'une ligne ne se renseigne que si la pièce imprime un TTC PAR TAUX. Le total TTC du
pied de facture n'est le TTC d'aucune ligne : il porte aussi les droits hors TVA (timbre), qui
n'appartiennent à aucun taux. Il va dans "totals.ttc" et nulle part ailleurs — sinon renvoie null
pour le "ttc" de la ligne.`;

/**
 * Le relevé — trois chemins, un seul contrat de sortie.
 *
 * 1. PDF portant une couche de texte : il est lu tel quel, sans modèle et sans
 *    appel réseau. Rien ne peut être halluciné de ce qui est déjà écrit.
 * 2. PDF scanné : l'image de chaque page est extraite sans canvas, puis lue
 *    par l'œil. La page réelle est imposée aux tokens.
 * 3. Image : lue directement par l'œil.
 *
 * Quel que soit le chemin, il en sort un plan de tokens — du texte et sa
 * géométrie — et la suite ignore d'où il vient.
 */
function estTronque(e: unknown): boolean {
  return e instanceof QwenError && e.code === "tronque";
}

/**
 * Lire UNE page : entière d'abord ; si l'œil la tronque, en deux bandes ;
 * si une bande est encore trop dense, en quatre. Au-delà, la page n'est pas
 * dense, elle est illisible — et on le dit.
 *
 * Chaque bande est un appel de modèle : on ne coupe que quand il le faut.
 * Le recollage (`fusionnerBandes`) est pur et éprouvé.
 */
async function lireUnePage(
  image: { dataUrl: string; page: number },
  envoi: PorteDEnvoi,
  depense: Depense,
): Promise<{
  tokens: PageToken[];
  tokensIn: number;
  tokensOut: number;
}> {
  const uneBande = (dataUrl: string) =>
    withRetry(`relevé page ${image.page}`, () =>
      envoi.envoyer("image", () =>
        depense.payer({ organe: "releve", modele: modeleOcr(), role: "vision" }, (surUsage) =>
          lireAvecQwen({
            dataUrl,
            parseJson: parseJsonLoose,
            page: image.page,
            signal: AbortSignal.timeout(DELAI_RELEVE_MS),
            surUsage,
          }),
        ),
      ),
    ).catch((e: unknown) => {
      // La clé refusée : le modèle est suspendu, et la pièce le dit par un code.
      if (e instanceof QwenError && (e.status === 401 || e.status === 403)) {
        visionSuspendueJusqua = Date.now() + SUSPENSION_DE_LA_VISION_MS;
        console.error(`[lecture] modèle de vision refusé (${e.status}) : suspendu`);
        throw sansLecteur(false);
      }
      throw panneCodee(e);
    });

  try {
    const lu = await uneBande(image.dataUrl);
    return { tokens: lu.tokens, tokensIn: lu.tokensIn ?? 0, tokensOut: lu.tokensOut ?? 0 };
  } catch (e) {
    if (!estTronque(e)) throw e;
  }

  for (let nombre = 2; nombre <= BANDES_MAX; nombre *= 2) {
    const bandes = await decouperEnBandes(image.dataUrl, nombre);
    const lues: Array<{ bande: (typeof bandes)[number]; tokens: PageToken[] }> = [];
    let entree = 0;
    let sortie = 0;
    let tropDense = false;
    const depuis = depense.nombre;
    for (const bande of bandes) {
      try {
        const lu = await uneBande(bande.dataUrl);
        lues.push({ bande, tokens: lu.tokens });
        entree += lu.tokensIn ?? 0;
        sortie += lu.tokensOut ?? 0;
      } catch (e) {
        if (!estTronque(e)) throw e;
        tropDense = true;
        // Les bandes déjà lues de ce découpage ne servent pas : le suivant relit toute la page.
        depense.perdre(depuis, "bandes_abandonnees");
        break;
      }
    }
    if (!tropDense) {
      return { tokens: fusionnerBandes(lues, image.page), tokensIn: entree, tokensOut: sortie };
    }
  }
  throw new Error("lecture.trop_dense");
}

/** Les octets d'une image rendue en `data:` — ce que le second lecteur attend. */
export function octetsDuDataUrl(dataUrl: string): Uint8Array {
  const virgule = dataUrl.indexOf(",");
  return new Uint8Array(Buffer.from(dataUrl.slice(virgule + 1), "base64"));
}

/** Le compte des pages non lues, porté seulement quand il y en a. */
const nonLues = (n: number): { pagesNonLues?: number } => (n > 0 ? { pagesNonLues: n } : {});

/**
 * Relever des pages : PaddleOCR D'ABORD, le modèle de vision ensuite.
 *
 * ================================================================== POURQUOI
 *
 * 14 octobre 2026, à la demande du dirigeant. La mesure du 13 le soutient :
 * sur les treize pièces réelles, PaddleOCR trouve 20 montants que la chaîne
 * rate, et en rate 4 qu'elle trouve.
 *
 * Et ce n'est pas qu'une question de justesse. Le modèle de vision est un
 * appel payant, par page, avec une stratégie de bandes qui peut le rappeler
 * jusqu'à quatre fois quand il tronque. PaddleOCR ne coûte que du processeur,
 * et il est là, sur le réseau interne. Le mettre devant, c'est AUSSI l'ôter
 * du chemin courant.
 *
 * ================================================= CE QUI NE PASSE PAS DEVANT
 *
 * La couche de texte d'un PDF reste première, et ce n'est pas négociable : un
 * PDF émis par un logiciel porte son texte EXACT. Aucune reconnaissance
 * d'image, si bonne soit-elle, ne peut faire mieux que de recopier ce qui est
 * déjà écrit — elle peut seulement faire moins bien.
 *
 * ================================================== ET SI PADDLEOCR N'EST PAS LÀ
 *
 * `OCR_URL` absente, ou service muet : on retombe exactement sur la chaîne
 * d'avant. Ce n'est pas un repli silencieux, c'est le chemin nominal du jour
 * où le second lecteur n'est pas déployé.
 */
async function releverDesPages(
  pages: ReadonlyArray<{ dataUrl: string; page: number }>,
  sansPaddle: boolean,
  cote: number,
  visionLa: boolean,
  surLeTableau?: (tokens: PageToken[]) => void,
  cadrer = false,
): Promise<{ releve: Releve | null; tente: boolean }> {
  if (sansPaddle || !secondLecteurDisponible()) return { releve: null, tente: false };

  // Les pages d'une pièce, autant à la fois que le service a de lecteurs ; chacune
  // garde sa place dans le plan.
  const parPage: Array<Awaited<ReturnType<typeof lireAvecPaddle>>> = [];
  const enParallele = pages.length > 1 ? await lecteursDuSecondLecteur() : 1;
  let suivante = 0;
  const arret: { echec: { erreur: unknown } | null; muette: boolean } = {
    echec: null,
    muette: false,
  };
  await Promise.all(
    Array.from({ length: Math.min(enParallele, pages.length) }, async () => {
      while (!arret.echec && !arret.muette && suivante < pages.length) {
        const k = suivante++;
        const image = pages[k]!;
        try {
          // Le tableau d'abord, quand la pièce tient sur une page : une page d'une
          // pièce plus longue n'en porte qu'une partie.
          parPage[k] = await lireAvecPaddle(
            octetsDuDataUrl(image.dataUrl),
            image.page,
            cote,
            undefined,
            surLeTableau && pages.length === 1
              ? (t) => surLeTableau(recollerLesMilliers(t))
              : undefined,
            cadrer,
          );
        } catch (erreur) {
          arret.echec ??= { erreur };
          return;
        }
        // Une seule page muette et on renonce, quand l'autre lecteur peut relire
        // la pièce entière. Seul, ce lecteur garde les pages qu'il a lues : la
        // muette (le verso blanc d'un scan, ou une page illisible) est COMPTÉE
        // non lue, et rien de la pièce ne se prouve (`pagesNonLues`).
        if (parPage[k]?.tokens.length) continue;
        if (visionLa) arret.muette = true;
      }
    }),
  );
  if (arret.echec) {
    const e = arret.echec.erreur;
    /*
     * PADDLEOCR TOMBÉ NE REND PLUS LA PIÈCE ILLISIBLE.
     *
     * Quand le modèle de vision est là, la pièce bascule sur lui, et le
     * coupe-circuit écarte PaddleOCR des pièces suivantes. Sans modèle de
     * vision, la panne remonte telle quelle : la file durable la rejouera,
     * et c'est le seul recours qui reste.
     */
    if (!(e instanceof PanneFournisseur) || !visionLa) throw e;
    // Occupé n'est pas tombé : la panne remonte et la file rejoue la lecture. Une saturation de
    // notre machine n'envoie jamais une page chez un fournisseur extérieur (25 décembre 2026).
    if (e instanceof SecondLecteurOccupe) throw e;
    ouvrirLeCoupeCircuit();
    console.error(
      `[lecture] PaddleOCR indisponible (${e.message}) : bascule sur le modèle de vision`,
    );
    return { releve: null, tente: true };
  }
  const lues = pages.flatMap((page, k) => {
    const lu = parPage[k];
    return lu && lu.tokens.length > 0 ? [{ page, lu }] : [];
  });
  if (arret.muette || lues.length === 0) return { releve: null, tente: true };
  const tokens: PageToken[] = lues.flatMap(({ lu }) => lu.tokens);
  const modele = lues.at(-1)?.lu.modele ?? "paddleocr";
  return {
    releve: {
      tokens,
      marques: lues.flatMap(({ lu }) => lu.marques),
      // la borne que le service a appliquée (plafonnée), sinon celle demandée (un ancien service)
      pages: lues.map(({ page, lu }) => ({
        ...page,
        cote: lu.cote ?? cote,
        ...(cadrer ? { cadrer: true } : {}),
        ...(lu.quart ? { quart: lu.quart } : {}),
      })),
      source: modele,
      lecteur: "paddle",
      paddleTente: true,
      tokensIn: null,
      tokensOut: null,
      ...nonLues(pages.length - lues.length),
    },
    tente: true,
  };
}

/**
 * La couche de texte d'un PDF se croit-elle ? Il faut qu'elle porte du texte
 * (un scan n'en porte pas) et qu'aucune page n'en ait PERDU plus que le pack
 * n'admet : un glyphe sans correspondance Unicode rend son MOT illisible — le
 * titre d'un avoir arabe y passait pour celui d'une facture (31 octobre 2026).
 *
 * Sans réglage, une seule lettre perdue fait relire la pièce entière en image.
 * Avec les réglages du pack (`PertesAdmises`), une page garde sa couche quand
 * ses mots perdus sont peu nombreux et pas plus grands que le texte courant
 * (ce n'est pas le titre) : audit OCR du 8 décembre 2026, 20 PDF sur 54 du jeu
 * d'ALGORIA partaient à l'OCR, dont quatre déclarations françaises à en-tête
 * arabe (CNSS 144 : 27 mots perdus sur 187, tout le reste exact). Les mots
 * perdus restent au plan, tels quels : ils ne portent ni montant ni date, et le
 * contrôle de nature (`controles.ts`) les voit encore.
 *
 * Le jugement sur un document entier que les bancs connaissent. Une pièce reçue se juge page par
 * page, par la même règle (`laPageSeCroit`, dans `pdf-fil.ts`).
 */
export function laCoucheSeCroit(couche: PdfTextLayer, admis?: PertesAdmises): boolean {
  return (
    couche.exploitable &&
    couche.pagesSansUnicode.every((page) =>
      laPageSeCroit(
        couche.tokens.filter((t) => t.page === page),
        admis,
      ),
    )
  );
}

/*
 * ============================================ LE MODÈLE DE VISION, DISPONIBLE OU NON
 *
 * Audit OCR du 8 décembre 2026 (E-01) : le modèle de vision était appelé quand PaddleOCR rendait
 * une page muette, MÊME SANS CLÉ, et à chaque pièce quand sa clé était refusée (401, 403). Il
 * échouait toujours, sans code, et l'écran accusait la photo. Désormais une seule porte,
 * `visionDisponible()`, est consultée avant tout appel : une clé posée, et pas refusée depuis
 * peu. Une clé refusée suspend le modèle `SUSPENSION_DE_LA_VISION_MS` : les pièces suivantes ne
 * le rappellent pas pour la même réponse. Comme le coupe-circuit de PaddleOCR, c'est un réglage
 * technique d'exploitation, pas une règle métier (R4).
 */
const SUSPENSION_DE_LA_VISION_MS = 15 * 60_000;
let visionSuspendueJusqua = 0;

/** Le modèle de vision peut-il prendre le relais ? Sa clé posée, et pas refusée depuis peu. */
export function visionDisponible(maintenant: number = Date.now()): boolean {
  return Boolean(process.env["QWEN_API_KEY"]?.trim()) && maintenant >= visionSuspendueJusqua;
}

/**
 * Aucun lecteur ne peut relever la page : un CODE, que l'écran traduit honnêtement — ce n'est
 * pas la photo. `muette` : PaddleOCR a regardé la page et n'y a trouvé aucune ligne, et aucun
 * autre lecteur ne peut la relire — un échec, que « Relire » ne changera pas tant qu'aucun
 * lecteur ne revient. Sinon aucun lecteur n'est joignable : une PANNE, que la file rejoue.
 */
function sansLecteur(muette: boolean): Error {
  return muette
    ? new Error("lecture.page_muette")
    : new PanneFournisseur("lecture.lecteur_indisponible");
}

/**
 * La panne d'un fournisseur porte un CODE, que l'écran sait dire ; son détail reste au journal.
 * Sans lui, un modèle qui répond 500 se lisait « erreur interne ». Un échec déjà codé, ou qui
 * n'est pas une panne (requête refusée, relevé tronqué), passe tel quel.
 */
function panneCodee(e: unknown): unknown {
  const detail = e instanceof Error ? e.message : String(e);
  if (qualifierEchec(e) !== "panne_fournisseur" || codeDeLecture(detail) !== null) return e;
  const code =
    e instanceof QwenError && e.code === "muet"
      ? "lecture.page_muette"
      : "lecture.lecteur_indisponible";
  return new PanneFournisseur(`${code} : ${detail}`);
}

export interface Releve {
  tokens: PageToken[];
  /** Les marques vues sans modèle (les cachets) ; seul le second lecteur en relève. */
  marques: MarqueDeLaPage[];
  /**
   * Les images des pages que le second lecteur a lues, chacune à sa page : de quoi relire
   * une cellule seule, dans sa boîte (`sudoku.ts`, `relireLesCellules`). Absentes pour la
   * couche de texte d'un PDF et pour le modèle de vision. `cote` : la borne à laquelle la page
   * a été lue, que la relecture reprend pour retrouver la même géométrie (`POST /relire`).
   */
  pages?: ReadonlyArray<PageLue>;
  source: string;
  lecteur: Lecteur;
  paddleTente: boolean;
  tokensIn: number | null;
  tokensOut: number | null;
  /** Les pages laissées sans lecture (voir `VisionRead.pagesNonLues`). */
  pagesNonLues?: number;
}

/** Les bornes de la lecture d'une grille (`ref.grilles` : cote, cadrage, pages). */
export interface BornesDeLecture {
  readonly cote: number;
  readonly cadrer: boolean;
  readonly pagesMax: number;
}

/** Une page que le second lecteur a lue : son image, sa place, et la borne de sa lecture. */
export interface PageLue {
  dataUrl: string;
  page: number;
  cote: number;
  /**
   * La page a été lue la feuille cadrée (`/lire?cadrer=1`, `ref.grilles.cadrer_la_feuille`) :
   * la relecture doit refaire le même cadre (`BornesDeRelecture.cadrer`).
   */
  cadrer?: boolean;
  /** Les quarts de tour qui ont remis la page droite (`/lire`, `quart`) : la relecture les refait. */
  quart?: number;
}

export interface ParamsDeReleve {
  dataUrl: string;
  mime: string;
  bytes?: Uint8Array;
  /**
   * La borne, en pixels sur le grand côté, de l'image que le second lecteur lit
   * (`lecture.cote_de_lecture` du pack, ou celle de la grille : `ContexteDuSudoku.coteDeLecture`).
   * Obligatoire : aucune borne n'est supposée (R4).
   */
  cote: number;
  /**
   * Cadrer la feuille avant la borne (`ref.grilles.cadrer_la_feuille`), quand le type de la
   * pièce est connu avant la lecture (la carte fiscale). Absent : l'image est lue entière.
   */
  cadrer?: boolean;
  /** Forcer le modèle de vision : c'est le rattrapage, dans l'autre sens. */
  sansPaddle?: boolean;
  /** Ce que la couche de texte peut avoir perdu et se croire (règles de lecture du pack). */
  pertesAdmises?: PertesAdmises;
  /**
   * Les premières pages d'un PDF relues en image (`lecture.pages_max`, règles de lecture du
   * pack). Sans elle, un PDF à relire en image lève : aucune borne n'est supposée (R4).
   */
  pagesMax?: number;
  /** Les bornes de la lecture d'un PDF (`lecture.pdf_delai_ms`…). Sans elles, un PDF lève (R4). */
  reglagesDuPdf?: ReglagesDuPdf;
  /**
   * Relire un PDF par ses IMAGES, en ignorant sa couche de texte : c'est le
   * rattrapage d'un PDF hybride, dont l'en-tête est du texte et le corps une
   * image. Sans lui, le rattrapage relisait la même couche de texte et ne
   * faisait que repayer la désignation.
   */
  sansCoucheTexte?: boolean;
  /**
   * Les jetons du TABLEAU d'une image d'une page, dès que le second lecteur les a
   * lus (`lireAvecPaddle`) : de quoi prouver les totaux et les articles pendant
   * que le reste de la page se lit. Le relevé rendu reste la lecture complète.
   */
  surLeTableau?: (tokens: PageToken[]) => void;
  /** Ce qui peut partir chez un fournisseur extérieur (`envoi-externe.ts`). Absent : rien. */
  envoi?: PorteDEnvoi;
  /** Où se notent les appels payés (`depense.ts`) ; l'appelant les journalise. */
  depense?: Depense;
  /** Le lecteur Google, quand la tour l'a mis en marche : il tient alors la place de Qwen. */
  google?: LecteurGoogle;
  /** La première lecture, pour situer celle de Google. Absente, notre lecteur la refait. */
  appui?: Appui;
}

/** Ce que Google reprend de la lecture de notre lecteur : sa page redressée et ses cachets. */
type Appui = Pick<Releve, "tokens"> & { marques?: MarqueDeLaPage[] };

/**
 * Relever une pièce — et recoller ce que l'espace des milliers a coupé.
 *
 * ======================================== POURQUOI LE RECOLLAGE EST ICI
 *
 * `recollerLesMilliers` existe depuis le 5 octobre 2026, éprouvé par treize
 * cas, et **aucun code de production ne l'importait**. Son propre en-tête
 * annonce pourtant ce qu'il vient faire : « recoller ici rend la garantie
 * STRUCTURELLE — le montant n'est plus jamais coupé dans le plan, donc plus
 * jamais citable à moitié ». Il n'a jamais eu l'occasion de le faire.
 *
 * Le 18 octobre 2026, une facture arabe lue par la chaîne réelle est sortie
 * `extract.v1` VALIDE avec 650,000 D là où le papier porte 5 650,000 D : le
 * désignateur avait cité le second jeton de la paire sur les TROIS totaux à
 * la fois, et les trois équations ont confirmé la lecture. La consigne, elle,
 * n'interdisait plus la plage depuis le 5 octobre — c'est bien l'obéissance
 * du modèle qui a manqué, exactement le risque que ce module nommait.
 *
 * Il est posé au SEUL point par où tout plan de jetons passe, quel que soit
 * le lecteur : couche de texte d'un PDF, PaddleOCR, modèle de vision. Un
 * recollage branché sur un seul des trois chemins serait un recollage qu'on
 * croit avoir.
 */
export async function relever(params: ParamsDeReleve): Promise<Releve> {
  const brut = await releverSansRecollage(params);
  return { ...brut, tokens: recollerLesMilliers(brut.tokens) };
}

/** Le même lecteur, qui ne lira rien de plus : notre lecteur finit seul, et Qwen ne revient pas. */
const eteint = (google: LecteurGoogle): LecteurGoogle => ({ ...google, disponible: () => false });

async function releverSansRecollage(params: ParamsDeReleve): Promise<Releve> {
  const estPdf = params.mime.toLowerCase().includes("pdf");
  // Le modèle de vision est chez un fournisseur extérieur : il faut qu'il réponde ET que
  // l'organisation laisse partir une image.
  const envoi = params.envoi ?? RIEN_NE_PART;
  const depense = params.depense ?? new Depense();
  const { google } = params;
  const visionLa = (google ? google.disponible() : visionDisponible()) && envoi.permet("image");
  /*
   * En première lecture, un refus de Google (limite atteinte, panne) rend la main à notre lecteur
   * seul, qui garde les pages qu'il a lues. En relecture, l'échec remonte : la première lecture
   * existe, c'est elle qui reste.
   */
  const parGoogle = async (
    lecteur: LecteurGoogle,
    pages: ReadonlyArray<{ dataUrl: string; page: number }>,
    tente: boolean,
  ): Promise<{ lu: Releve } | { seul: Releve }> => {
    try {
      return {
        lu: await depense.tenter(() =>
          releverParGoogle(lecteur, pages, params, envoi, depense, tente),
        ),
      };
    } catch (e) {
      if (params.sansPaddle) throw e;
      console.error(`[lecture] Google n'a pas lu : ${e instanceof Error ? e.message : String(e)}`);
      return { seul: await releverSansRecollage({ ...params, google: eteint(lecteur) }) };
    }
  };

  // Un PDF émis par un logiciel porte déjà son texte et sa géométrie : aucun
  // modèle n'a à le relire. Chaque page se juge seule (`pdf-fil.ts`) : son
  // texte se croit, ou son image va à l'œil — un scan, un texte perdu, un
  // texte invisible posé là par l'OCR d'un copieur.
  if (estPdf && params.bytes) {
    if (!params.reglagesDuPdf)
      throw new Error("lecture : réglage absent du pack : lecture.pdf_delai_ms");
    const pdf = await lireLePdf(params.bytes, {
      reglages: params.reglagesDuPdf,
      pagesMax: params.pagesMax,
      ...(params.pertesAdmises ? { pertesAdmises: params.pertesAdmises } : {}),
      parImages: params.sansCoucheTexte ?? false,
    });
    const pages = pdf.images;
    // Le texte des pages crues, avec les pages non lues : ce qui reste quand aucune image n'est lue.
    const leTexteSeul = (muettes = 0): Releve => ({
      tokens: pdf.tokens,
      marques: [],
      source: "pdf-text",
      lecteur: "pdf-text",
      paddleTente: false,
      tokensIn: null,
      tokensOut: null,
      ...nonLues(pdf.pagesNonLues + muettes),
    });
    if (pages.length === 0) {
      // Ni texte cru, ni page à regarder — ou une relecture par les images d'un
      // PDF qui n'en a pas : un code, que l'écran traduit dans la langue du
      // dirigeant.
      if (pdf.tokens.length === 0 || params.sansCoucheTexte) throw new Error("lecture.illisible");
      return leTexteSeul();
    }
    /*
     * Un plan de deux lecteurs. Les ordinaux sont propres à la page et les boîtes en fractions
     * de page : les deux se répondent. Le relevé porte le nom du lecteur d'IMAGE, le moins sûr
     * des deux : aucun jeton n'y gagne le statut de texte exact (`jetonsDuSudoku`).
     */
    const avecLeTexte = (releve: Releve): Releve => {
      const { pagesNonLues = 0, ...reste } = releve;
      return {
        ...reste,
        tokens: [...pdf.tokens, ...releve.tokens].sort((a, b) => a.page - b.page),
        ...nonLues(pdf.pagesNonLues + pagesNonLues),
      };
    };

    // Le second lecteur passe DEVANT, quand il est là.
    const parPaddle = await releverDesPages(
      pages,
      params.sansPaddle ?? false,
      params.cote,
      visionLa,
      // Un tableau lu seul ne vaut que pour une pièce d'une page.
      pdf.tokens.length > 0 ? undefined : params.surLeTableau,
      params.cadrer ?? false,
    );
    /*
     * LE NOM DU MODELE, SANS LE CHEMIN QUI L'A APPELE.
     *
     * 15 octobre 2026. Les relevés d'un PDF scanné ne se journalisaient pas —
     * ni ceux de PaddleOCR, ni ceux du modèle de vision, et depuis toujours.
     * La source portait un suffixe « +pdf-scan », et `agents.model_pricing`
     * cherche un tarif par le NOM DU MODELE : ce nom composite n'en désigne
     * aucun, l'écriture du journal était refusée, en silence.
     *
     * C'est le même défaut que celui du rôle écrit en dur, corrigé la veille :
     * une valeur composée là où le tarif attend une valeur simple. Le chemin
     * voyage donc à côté, et non dans le nom.
     */
    if (parPaddle.releve) return avecLeTexte(parPaddle.releve);
    if (!visionLa) {
      // Les pages regardées sont muettes, mais le texte des autres est là.
      if (parPaddle.tente && pdf.tokens.length > 0) return leTexteSeul(pages.length);
      throw sansLecteur(parPaddle.tente);
    }
    if (google) {
      const r = await parGoogle(google, pages, parPaddle.tente);
      return "lu" in r ? avecLeTexte(r.lu) : r.seul;
    }

    const tokens: PageToken[] = [];
    let entree = 0;
    let sortie = 0;
    let muettes = 0;
    for (const image of pages) {
      // Le modèle ne voit qu'une image à la fois : la page réelle du PDF lui
      // est imposée, sinon deux pages porteraient les mêmes `page.ordinal` et
      // une citation désignerait deux tokens différents.
      const lu = await lireUnePage(image, envoi, depense);
      tokens.push(...lu.tokens);
      if (lu.tokens.length === 0) muettes += 1;
      entree += lu.tokensIn;
      sortie += lu.tokensOut;
    }
    return avecLeTexte({
      tokens,
      marques: [],
      source: modeleOcr(),
      lecteur: "vision",
      paddleTente: parPaddle.tente,
      tokensIn: entree || null,
      tokensOut: sortie || null,
      ...nonLues(muettes),
    });
  }

  const parPaddle = await releverDesPages(
    [{ dataUrl: params.dataUrl, page: 1 }],
    params.sansPaddle ?? false,
    params.cote,
    visionLa,
    params.surLeTableau,
    params.cadrer ?? false,
  );
  if (parPaddle.releve) return parPaddle.releve;
  if (!visionLa) throw sansLecteur(parPaddle.tente);
  if (google) {
    const r = await parGoogle(google, [{ dataUrl: params.dataUrl, page: 1 }], parPaddle.tente);
    return "lu" in r ? r.lu : r.seul;
  }

  const lecture = await lireUnePage({ dataUrl: params.dataUrl, page: 1 }, envoi, depense);
  return {
    tokens: lecture.tokens,
    marques: [],
    source: modeleOcr(),
    lecteur: "vision",
    paddleTente: parPaddle.tente,
    tokensIn: lecture.tokensIn || null,
    tokensOut: lecture.tokensOut || null,
  };
}

/**
 * Relever des pages par le lecteur Google, réservées d'abord, toutes ou aucune.
 *
 * En relecture (`sansPaddle`), une page se situe dans celle de notre lecteur : la première lecture
 * quand l'appelant l'apporte, sinon refaite ici — la nuit, le plan gardé en base n'a plus sa
 * géométrie. Sans elle, aucune page ne part. Une page que notre lecteur n'a pas su lire se lit
 * telle quelle, et le relevé se dit alors « vision ».
 */
async function releverParGoogle(
  google: LecteurGoogle,
  pages: ReadonlyArray<{ dataUrl: string; page: number }>,
  params: ParamsDeReleve,
  envoi: PorteDEnvoi,
  depense: Depense,
  paddleTente: boolean,
): Promise<Releve> {
  let appui: Appui | null = null;
  if (params.sansPaddle) {
    appui =
      params.appui ??
      (await releverDesPages(
        pages,
        false,
        params.cote,
        false,
        undefined,
        params.cadrer ?? false,
      ).then(
        (r) => r.releve,
        () => null,
      ));
    if (!appui) throw new PanneFournisseur("lecture.lecteur_indisponible : page non située");
  }
  if (!(await google.reserver(pages.length)))
    throw new PanneFournisseur("lecture.lecteur_indisponible : aucune page Google réservée");

  const tokens: PageToken[] = [];
  let muettes = 0;
  let situees = appui !== null;
  for (const image of pages) {
    const voisins = appui?.tokens.filter((t) => t.page === image.page) ?? [];
    const lus = await envoi.envoyer("image", () =>
      depense.payer({ organe: "releve", modele: google.modele, role: "vision" }, (surUsage) =>
        google.lire(image, voisins.find((t) => t.versLaPhoto)?.versLaPhoto, surUsage),
      ),
    );
    if (lus.length === 0) muettes += 1;
    else if (voisins.length === 0) situees = false;
    tokens.push(...lus);
  }
  return {
    tokens,
    marques: appui?.marques ?? [],
    source: google.modele,
    lecteur: situees ? "google" : "vision",
    paddleTente,
    tokensIn: null,
    tokensOut: null,
    ...nonLues(muettes),
  };
}

/** La borne d'un relevé : donnée par l'appelant, ou une erreur nommée (R4). */
function coteDuReleve(cote: number | undefined): number {
  if (cote === undefined)
    throw new Error("lecture : réglage absent du pack : lecture.cote_de_lecture");
  return cote;
}

/**
 * Relire la pièce sous les bornes de sa grille hors facture, quand elles sont plus larges que
 * celles de sa première lecture : une seule fois, par le même second lecteur. Rend `null` quand
 * rien n'est à relire (plan fourni, couche de texte, bornes égales, ou relecture vide) : la
 * première lecture reste alors celle de la pièce. De même quand la relecture échoue : une
 * première lecture valide ne se perd pas pour une panne survenue après elle.
 */
async function releverSousLesBornes(
  params: Parameters<typeof runVisionRead>[0],
  pass1: Releve,
  grille: string,
): Promise<Releve | null> {
  if (!params.bornesDeLaGrille || params.tokens || pass1.lecteur !== "paddle") return null;
  const bornes = await params.bornesDeLaGrille(grille);
  if (bornes === null) return null;
  const cote = coteDuReleve(params.cote);
  const plusLarge =
    bornes.cote > cote ||
    bornes.cadrer ||
    (params.pagesMax !== undefined && bornes.pagesMax > params.pagesMax);
  if (!plusLarge) return null;
  const relu = await relever({
    dataUrl: params.dataUrl,
    mime: params.mime ?? "image/jpeg",
    cote: Math.max(cote, bornes.cote),
    cadrer: bornes.cadrer,
    pagesMax: Math.max(params.pagesMax ?? 0, bornes.pagesMax),
    ...(params.bytes ? { bytes: params.bytes } : {}),
    ...(params.pertesAdmises ? { pertesAdmises: params.pertesAdmises } : {}),
    ...(params.envoi ? { envoi: params.envoi } : {}),
    ...(params.depense ? { depense: params.depense } : {}),
    ...(params.reglagesDuPdf ? { reglagesDuPdf: params.reglagesDuPdf } : {}),
    // La pièce est déjà lue : une page muette sous ces bornes ne vaut pas une page de Google.
    ...(params.google ? { google: eteint(params.google) } : {}),
  }).catch((e: unknown) => {
    console.error(
      `[lecture] relecture sous les bornes de ${grille} impossible : ${
        e instanceof Error ? e.message : String(e)
      } ; la première lecture est conservée`,
    );
    return null;
  });
  // Une relecture qui perd des pages que la première a lues ne la remplace pas.
  const perd = (relu?.pagesNonLues ?? 0) > (pass1.pagesNonLues ?? 0);
  return relu && relu.tokens.length > 0 && !perd ? relu : null;
}

/**
 * La réponse du désignateur, convertie en sélection — le seul chemin.
 *
 * Sortie de `runVisionRead` le 5 octobre 2026 pour que l'épreuve de coût
 * (`tests/real/designation-cout.ts`) emprunte EXACTEMENT ce que la production
 * emprunte. Une épreuve qui recopierait cette conversion mesurerait sa propre
 * copie, et dériverait d'elle en silence — c'est ainsi qu'on obtient un banc
 * vert sur un produit faux.
 */
export function selectionDepuisReponse(
  reponse: unknown,
  tokens: readonly PageToken[],
): VisionSelection {
  const raw = SelectionResponse.parse(reponse);
  return {
    ...raw,
    currency: raw.currency ?? null,
    issuer: toRef(raw.issuer),
    document_date: toRef(raw.document_date),
    lines: raw.lines
      .filter((l): l is typeof l & { tax_code: string } => Boolean(l.tax_code))
      .map((l) => ({
        ...l,
        label: labelText(l.label, tokens),
        base_ht: toRef(l.base_ht),
        vat_amount: toRef(l.vat_amount),
        ttc: toRef(l.ttc),
      })),
    // Colonnes manquantes complétées par géométrie, jamais par le modèle :
    // le token désigné existe déjà dans le plan.
    articles: repairArticles(
      tokens,
      raw.articles.map((a) => ({
        designation: toRef(a.designation),
        quantity: toRef(a.quantity),
        unit_price_ht: toRef(a.unit_price_ht),
        unit_price_ttc: toRef(a.unit_price_ttc),
        total_ht: toRef(a.total_ht),
        tax_code: a.tax_code ?? null,
      })),
    ),
    other_charges: raw.other_charges.map((c) => ({ code: c.code, amount: toRef(c.amount) })),
    totals: {
      base_ht: toRef(raw.totals.base_ht),
      vat: toRef(raw.totals.vat),
      ttc: toRef(raw.totals.ttc),
    },
    references: Object.fromEntries(Object.entries(raw.references).map(([k, v]) => [k, toRef(v)])),
  };
}

/*
 * ============================================ UN PLAN TROP LONG GARDE SA FIN
 *
 * Le plan était coupé à 60 000 caractères PAR LA FIN : sur une pièce de
 * plusieurs pages, les totaux — imprimés en bas de la dernière — sortaient
 * du plan, et la désignation ne pouvait plus les citer (audit du 24 octobre
 * 2026). L'en-tête (émetteur, date, références) et le pied (totaux, timbre)
 * sont les deux bouts qui portent les champs ; le milieu est fait d'articles.
 * On garde donc les deux bouts, entiers, ligne par ligne — jamais un mot
 * coupé —, et une ligne dit au désignateur ce qui manque.
 *
 * Plafond technique de l'invite, pas une règle métier (R4).
 */
const PLAN_MAX_CARACTERES = 60_000;
const PART_DE_L_EN_TETE = 0.4;

export function planBorne(lignes: readonly string[]): string {
  const total = lignes.reduce((n, l) => n + l.length + 1, 0);
  if (total <= PLAN_MAX_CARACTERES) return lignes.join("\n");
  const tete: string[] = [];
  let pris = 0;
  for (const l of lignes) {
    if (pris + l.length + 1 > PLAN_MAX_CARACTERES * PART_DE_L_EN_TETE) break;
    tete.push(l);
    pris += l.length + 1;
  }
  const pied: string[] = [];
  for (let i = lignes.length - 1; i >= tete.length; i -= 1) {
    const l = lignes.at(i) ?? "";
    if (pris + l.length + 1 > PLAN_MAX_CARACTERES) break;
    pied.unshift(l);
    pris += l.length + 1;
  }
  const omis = lignes.length - tete.length - pied.length;
  return [...tete, `(${omis} mots du milieu omis)`, ...pied].join("\n");
}

export async function runVisionRead(params: {
  dataUrl: string;
  mime?: string;
  bytes?: Uint8Array;
  taxCodes: ReadonlyArray<{ code: string; label: string; rate: string }>;
  chargeCodes?: ReadonlyArray<{ code: string; label: string }>;
  /**
   * Les tiers déjà connus du dossier.
   *
   * Le raisonneur ne les invente pas : il DÉSIGNE. La liste l'aide à lire une
   * raison sociale que le relevé a pu abîmer — « REAM OPTI » pour « DREAM
   * OPTIC » — sans jamais se substituer à ce qui est imprimé : ce qu'il rend
   * reste un token du plan.
   *
   * Ce qu'elle NE fait PAS encore : rendre le tiers reconnu. Le contrat de
   * sortie n'a pas de champ pour cela, et en ajouter un touche la persistance,
   * le lettrage et la balance auxiliaire. C'est une fonctionnalité à part, pas
   * un effet de bord d'une invite.
   */
  tiers?: ReadonlyArray<{
    code: string;
    raisonSociale: string;
    nature: string;
    identifiantFiscal?: string | null;
  }>;
  /** Les mots des formes juridiques du pack : ils ne disent pas qu'un tiers est sur la pièce. */
  formesJuridiques?: ReadonlySet<string>;
  /** Le dossier lui-même : ce qui décide du sens de la pièce. */
  dossier?: { raisonSociale: string; identifiantFiscal: string | null };
  /**
   * Un plan de jetons DEJA releve, qui remplace la passe 1.
   *
   * C'est par la qu'entre le second lecteur : quand la premiere lecture sort
   * partielle, l'appelant releve a nouveau la page avec PaddleOCR et redemande
   * une designation sur CE plan-la. La passe 2 ne change pas d'un pouce — elle
   * ne voit toujours pas la piece, elle lit un plan et rend des page/ordinal.
   */
  tokens?: readonly PageToken[];
  /** Le nom du releveur, quand les jetons viennent d'ailleurs. Pour le journal. */
  releveur?: string;
  /** Forcer le modèle de vision, en écartant PaddleOCR : c'est le rattrapage. */
  sansPaddle?: boolean;
  /** Relire un PDF par ses images : le rattrapage d'un PDF hybride. */
  sansCoucheTexte?: boolean;
  /** Ce qui peut partir chez un fournisseur extérieur (`envoi-externe.ts`). Absent : rien. */
  envoi?: PorteDEnvoi;
  /**
   * Où se notent les appels payés. La lecture rendue compte les siens (`releve`, `designation`) ;
   * l'appelant journalise en plus `depense.perdus`, ou `depense.tous` si la lecture a levé.
   */
  depense?: Depense;
  /** Le lecteur Google en marche, et la lecture qui le situe (`ParamsDeReleve`). */
  google?: LecteurGoogle;
  appui?: Appui;
  /** Ce que la couche de texte peut avoir perdu et se croire (règles de lecture du pack). */
  pertesAdmises?: PertesAdmises;
  /** Les premières pages d'un PDF relues en image (`lecture.pages_max`). */
  pagesMax?: number;
  /** Les bornes de la lecture d'un PDF (`lecture.pdf_delai_ms`…). */
  reglagesDuPdf?: ReglagesDuPdf;
  /**
   * La borne de l'image que le second lecteur lit (`lecture.cote_de_lecture`). Obligatoire dès
   * qu'un relevé se fait (sans `tokens`) : aucune borne n'est supposée (R4).
   */
  cote?: number;
  /*
   * ====================================== LE SEUL POINT D'INSERTION (tâche 5)
   *
   * Appelé ENTRE la passe 1 et la passe 2, avec le plan de jetons déjà
   * recollé — celui-là même que le modèle recevrait. S'il rend une
   * désignation, la passe 2 ne part pas ; s'il rend `null`, rien n'a changé.
   *
   * Il est INJECTÉ, et non importé ici, pour deux raisons : `vision.ts` ne
   * doit connaître ni la base ni la fabrique (il ne sait relever et désigner
   * que ce qu'on lui donne), et une épreuve doit pouvoir brancher une recette
   * sans base ni fournisseur payant.
   */
  parRecette?: (plan: readonly PageToken[]) => Promise<{
    selection: VisionSelection;
    dureeMs: number;
  } | null>;
  /**
   * La chaîne de désignation (Claude, puis DeepSeek, puis l'arrêt), lue en
   * base au moment de désigner — pas avant : une recette qui désigne n'en a
   * pas besoin, et le budget peut avoir bougé pendant le relevé.
   *
   * `appeler` est injectable : une épreuve fait tomber un maillon sans réseau.
   */
  /**
   * LE SUDOKU D'ABORD (décision du dirigeant, 8 novembre 2026) : appelé sur le
   * plan de jetons AVANT toute désignation. S'il rend une sélection, la pièce
   * est prouvée pour tout ce que l'écriture exige et aucun modèle n'est
   * appelé ; `null`, et la recette puis la chaîne partent comme avant.
   * Injecté, comme la recette : `vision.ts` ne connaît ni la base ni le moteur.
   */
  sudokuDAbord?: (
    plan: readonly PageToken[],
    releve: Pick<Releve, "lecteur" | "marques">,
  ) => Promise<VisionSelection | null>;
  /**
   * LA RELECTURE DES CELLULES (24 novembre 2026) : appelée sur le plan que PaddleOCR vient
   * de relever, AVANT le Sudoku d'abord et avant toute désignation. Elle rend le plan à
   * garder : celui du relevé, ou le même dont les cellules d'un tableau que l'arithmétique
   * contredisait ont été relues seules. Tout l'aval — preuve, désignation, citations,
   * persistance — lit CE plan-là : une valeur citée se relit dans le plan persisté (R2).
   * Injectée comme le Sudoku d'abord : `vision.ts` ne connaît ni la base ni le moteur.
   */
  relireLesCellules?: (plan: readonly PageToken[], releve: Releve) => Promise<readonly PageToken[]>;
  /**
   * LA GRILLE HORS FACTURE (16 décembre 2026) : appelée quand ni le Sudoku d'abord ni la recette
   * n'ont désigné, juste avant la chaîne. Elle rend la grille hors facture que la pièce désigne
   * (choix au crayon, titre imprimé, type déclaré), ou `null` pour une facture ou rien. Une
   * grille rendue : l'invite de désignation de FACTURE ne part pas — aucun modèle n'est appelé,
   * la sélection est vide, et le moteur lit la pièce sous sa grille (`sudoku.ts`).
   * Injectée comme le Sudoku d'abord : `vision.ts` ne connaît ni la base ni le moteur.
   */
  grilleHorsFacture?: (plan: readonly PageToken[]) => Promise<string | null>;
  /**
   * LES BORNES DE LA GRILLE (19 décembre 2026, relevés) : le type d'une pièce ne se connaît
   * qu'après sa première lecture. Quand la grille hors facture désignée se lit sous des bornes
   * plus larges que celles de la première lecture (`ref.grilles.cote_de_lecture`,
   * `cadrer_la_feuille`, `pages_max` : un relevé à 2400 px, cadré, jusqu'à 20 pages), la pièce
   * se relit une fois sous elles, par le même second lecteur. Injectée : `vision.ts` ne connaît
   * pas la base.
   */
  bornesDeLaGrille?: (grille: string) => Promise<BornesDeLecture | null>;
  /**
   * GOOGLE DANS LA FILE (27 décembre 2026) : notre lecteur a lu, le moteur ne prouve pas la pièce,
   * et Google prend son tour parmi les modèles (`designerEnChaine`). Vrai : sa lecture remplace
   * celle-ci, que `runVisionRead` rend alors arrêtée (`arret.autre_lecteur`).
   */
  autreLecteur?: { rang: number; relire: (premiere: VisionRead) => Promise<boolean> };
  /**
   * Un modèle désigne-t-il cette lecture ? Reçoit la lecture sans modèle. Faux : elle s'arrête là.
   * Google ne se paie pas une désignation que le moteur ne pourra pas retenir.
   */
  designerSi?: (sansModele: VisionRead) => Promise<boolean>;
  /** LES CASES DU MATRICULE du type (`Sudoku.relireLesCasesDuType`) : le plan, complété. */
  relireLesCasesDuType?: (
    grille: string,
    plan: readonly PageToken[],
    releve: Releve,
  ) => Promise<readonly PageToken[]>;
  designation?: {
    chaine: () => Promise<readonly MaillonDeDesignation[]>;
    appeler?: (
      maillon: MaillonDeDesignation,
      invite: InviteDeDesignation,
    ) => Promise<ReponseDeDesignation>;
  };
}): Promise<VisionRead> {
  const started = Date.now();
  const envoi = params.envoi ?? RIEN_NE_PART;
  const depense = params.depense ?? new Depense();

  // ---- Passe 1 : le relevé. Ce qui est écrit, rien de plus.
  //
  // Sauf si l'appelant en apporte un : c'est le rattrapage du second lecteur,
  // et on ne repaie pas un relevé qu'on vient de faire.
  const pass1: Releve = params.tokens
    ? {
        tokens: params.tokens as PageToken[],
        marques: [],
        source: params.releveur ?? "fourni",
        lecteur: "fourni",
        paddleTente: false,
        tokensIn: null,
        tokensOut: null,
      }
    : await relever({
        dataUrl: params.dataUrl,
        mime: params.mime ?? "image/jpeg",
        cote: coteDuReleve(params.cote),
        ...(params.bytes ? { bytes: params.bytes } : {}),
        sansPaddle: params.sansPaddle ?? false,
        sansCoucheTexte: params.sansCoucheTexte ?? false,
        ...(params.pertesAdmises ? { pertesAdmises: params.pertesAdmises } : {}),
        ...(params.pagesMax === undefined ? {} : { pagesMax: params.pagesMax }),
        envoi,
        depense,
        ...(params.reglagesDuPdf ? { reglagesDuPdf: params.reglagesDuPdf } : {}),
        ...(params.google ? { google: params.google } : {}),
        ...(params.appui ? { appui: params.appui } : {}),
      });
  const finReleve = Date.now();
  /*
   * LE SEUL CONSTRUCTEUR DU RÉSULTAT. Cinq retours recopiaient l'identité du relevé, chacun à sa
   * façon : quatre sur cinq oubliaient `pagesNonLues`, et une facture lue à moitié sortait
   * « prouvée ». Tout ce qui vient du relevé — ses jetons, son lecteur, ses compteurs, ses pages
   * non lues — se prend donc ici, sur le relevé qui a RÉELLEMENT produit les jetons.
   */
  const rendre = (
    releve: Releve,
    parQui: { modele: string; role: string },
    lecture: Pick<VisionRead, "selection" | "designation"> &
      Partial<Pick<VisionRead, "bascules" | "sansModele" | "prouveeSansIa">>,
    finDuReleve: number = finReleve,
  ): VisionRead => ({
    ...lecture,
    tokens: releve.tokens,
    marques: releve.marques,
    ...nonLues(releve.pagesNonLues ?? 0),
    // La lecture a deux auteurs : le journal doit nommer les deux, sinon un
    // coût ou une régression de qualité devient impossible à imputer.
    model: `${releve.source}+${parQui.modele}`,
    readModel: releve.source,
    lecteur: releve.lecteur,
    paddleTente: releve.paddleTente,
    // Le couple (modèle, rôle) de ce qui a RÉELLEMENT désigné : c'est celui
    // que le journal tarife.
    selectModel: parQui.modele,
    selectRole: parQui.role,
    latencyMs: Date.now() - started,
    tokensIn: (releve.tokensIn ?? 0) + (lecture.designation.tokensIn ?? 0) || null,
    tokensOut: (releve.tokensOut ?? 0) + (lecture.designation.tokensOut ?? 0) || null,
    releve: {
      latencyMs: finDuReleve - started,
      tokensIn: releve.tokensIn,
      tokensOut: releve.tokensOut,
    },
  });
  // L'œil a regardé, et n'a rien lu d'exploitable. Même contrat : un code.
  if (pass1.tokens.length === 0) throw new Error("lecture.vide");
  // Un plan fourni (le rattrapage) a déjà été relevé, et relu s'il y avait lieu : on ne le
  // relit pas. Seul un relevé de PaddleOCR se relit, par le même lecteur.
  const tokens: PageToken[] =
    !params.tokens && params.relireLesCellules && pass1.lecteur === "paddle"
      ? [...(await params.relireLesCellules(pass1.tokens, pass1))]
      : pass1.tokens;
  const lu: Releve = { ...pass1, tokens };

  /*
   * ====================================== LE SEUL POINT D'INSERTION (tâche 5)
   *
   * Entre le plan de jetons et la désignation, et nulle part ailleurs. Ce que
   * la recette rend est un `VisionSelection` — LA MÊME CHOSE que ce que rend
   * le modèle —, donc tout l'aval est celui d'avant, à l'instruction près :
   * `buildExtractFromTokenPlan`, `recollerLesMilliers`, les citations, les
   * contrôles, la persistance. Aucun second chemin n'est possible, et la
   * non-régression est structurelle plutôt que surveillée.
   *
   * Le plan passé est celui de la passe 1, donc DÉJÀ recollé par `relever()`
   * (ou fourni recollé par l'appelant du rattrapage). Sur le plan brut, une
   * recette désignerait « 5 » là où le papier porte « 5 650,000 » :
   * « l'amputation change de côté, elle ne disparaît pas ». Le désignateur le
   * vérifie lui-même et refuse — il ne le suppose pas.
   */
  if (params.sudokuDAbord) {
    const debut = Date.now();
    const prouvee = await params.sudokuDAbord(tokens, pass1);
    if (prouvee) {
      // Son couple tarifé, à zéro et souverain : la pièce lue sans IA se
      // compte au journal, et la tour la compte.
      return rendre(
        lu,
        { modele: MODELE_SUDOKU, role: ROLE_SUDOKU },
        {
          selection: prouvee,
          designation: { latencyMs: Date.now() - debut, tokensIn: null, tokensOut: null },
          prouveeSansIa: true,
        },
      );
    }
  }

  if (params.parRecette) {
    const parRecette = await params.parRecette(tokens);
    if (parRecette) {
      // Le couple de la recette a sa ligne de tarif, à zéro et souveraine : sans
      // elle, `agents_run_log` refuserait d'écrire, en silence, et le recours au
      // modèle — ce que le plan demande de mesurer — resterait invisible.
      return rendre(
        lu,
        { modele: MODELE_RECETTE, role: ROLE_RECETTE },
        {
          selection: parRecette.selection,
          // Une interprétation déterministe ne consomme aucun jeton : `null`,
          // et non zéro. Zéro dirait « mesuré à zéro » là où il n'y a rien à
          // mesurer, et la moyenne du journal s'en trouverait fausse.
          designation: { latencyMs: parRecette.dureeMs, tokensIn: null, tokensOut: null },
        },
      );
    }
  }

  /*
   * ============================================== UNE PIÈCE HORS FACTURE
   *
   * Un relevé, un procès-verbal, une quittance ne se désignent pas comme une facture : l'invite
   * de facture (Claude, DeepSeek) ne part pas. La lecture a la forme d'un arrêt — sélection vide,
   * aucune ligne de désignation au journal, aucun rattrapage payant — et son motif le dit.
   */
  const grilleTypee = params.grilleHorsFacture ? await params.grilleHorsFacture(tokens) : null;
  if (grilleTypee !== null) {
    const depuis = depense.nombre;
    const relu = await releverSousLesBornes({ ...params, depense }, pass1, grilleTypee);
    // Relue, la pièce porte l'identité et le coût de la RELECTURE : elle a pu passer à un autre
    // lecteur, dont les mots ne se croient pas pareil (`jetonsDuSudoku`). Le relevé écarté, lui,
    // a été payé : il se note à part.
    if (relu) depense.perdre(0, "releve_remplace", depuis);
    else depense.perdre(depuis, "releve_ecarte");
    const finDuReleve = relu ? Date.now() : finReleve;
    const retenu = relu ?? lu;
    const plan = params.relireLesCasesDuType
      ? await params.relireLesCasesDuType(grilleTypee, retenu.tokens, retenu)
      : retenu.tokens;
    return rendre(
      { ...retenu, tokens: [...plan] },
      { modele: "arret.hors_facture", role: "arret.hors_facture" },
      {
        selection: selectionDepuisReponse({}, tokens),
        designation: { latencyMs: 0, tokensIn: null, tokensOut: null },
        bascules: [],
        sansModele: "arret.hors_facture",
      },
      finDuReleve,
    );
  }

  if (!params.designation)
    throw new Error("designation.chaine_absente : la pièce ne peut pas être désignée");

  /*
   * ============================================== AUCUN MODÈLE NE DÉSIGNE
   *
   * On s'arrête : la chaîne n'a plus de maillon, ou le texte de la pièce ne doit pas partir. La
   * sélection est VIDE — aucune valeur n'est affirmée sans preuve —, et le Sudoku, en aval,
   * désigne ce que l'arithmétique de la pièce prouve (`sudoku.ts`, `sansModele`). Le motif
   * voyage avec la lecture : le journal l'inscrit, la trace le montre.
   */
  const arretee = (motif: MotifDArret, bascules: readonly Bascule[]): VisionRead =>
    rendre(
      lu,
      { modele: motif, role: motif },
      {
        selection: selectionDepuisReponse({}, tokens),
        designation: { latencyMs: 0, tokensIn: null, tokensOut: null },
        bascules,
        sansModele: motif,
      },
    );
  if (params.designerSi && !(await params.designerSi(arretee("arret.autre_lecteur", []))))
    return arretee("arret.autre_lecteur", []);
  if (!envoi.permet("texte")) return arretee("arret.envoi_non_autorise", []);

  // ---- Passe 2 : désignation, sans aucune valeur.
  // Le désignateur ne voit pas la pièce : la géométrie voyage donc dans le plan.
  // Sans elle, « la même bande horizontale » ne veut plus rien dire et les
  // colonnes du tableau d'articles deviennent indevinables.
  const planText = planPourLeModele(tokens);
  const ratesText = params.taxCodes.map((r) => `${r.code} — ${r.label} (${r.rate})`).join("\n");
  const chargesText =
    (params.chargeCodes ?? []).map((c) => `${c.code} — ${c.label}`).join("\n") || "(aucun)";
  // Seuls partent les tiers dont un mot est sur la pièce (`tiers-presents.ts`). Et plafonné :
  // l'invite a une fin. On coupe explicitement plutôt que de laisser le modèle recevoir un
  // texte tronqué au hasard.
  const tiersText =
    tiersPresents(params.tiers ?? [], tokens, params.formesJuridiques ?? new Set())
      .slice(0, 300)
      .map((x) => `${x.code} — ${x.raisonSociale} (${x.nature})`)
      .join("\n") || "(aucun)";
  const invite: InviteDeDesignation = {
    system: SYSTEM_SELECT,
    user: `DOSSIER : ${params.dossier?.raisonSociale || "(inconnu)"} — matricule fiscal ${params.dossier?.identifiantFiscal || "(inconnu)"}.

Tiers déjà enregistrés pour ce dossier. Ils servent à RECONNAÎTRE une raison sociale que le relevé a pu abîmer — « REAM OPTI » pour « DREAM OPTIC ». Tu désignes toujours un token du plan, jamais une entrée de cette liste : elle aide à lire, elle ne remplace pas ce qui est imprimé.\n${tiersText}\n\nCodes de taux autorisés :\n${ratesText}\n\nCodes de droits hors TVA autorisés :\n${chargesText}\n\nPlan de tokens — une ligne par mot, colonnes séparées par une tabulation :\npage.ordinal\tx0,y0,x1,y1\ttexte\nLes coordonnées sont normalisées entre 0 et 1, l'origine en haut à gauche : deux mots de même y appartiennent à la même ligne imprimée, et x croît de gauche à droite.\n\n${planText}`,
  };
  const { autreLecteur } = params;
  const issue = await designerEnChaine({
    chaine: await params.designation.chaine(),
    appeler: interroger({
      envoi,
      depense,
      invite,
      appeler: params.designation.appeler,
      lire: (r) => lireLaReponse(r, tokens),
    }),
    ...(autreLecteur && lu.lecteur === "paddle"
      ? {
          lecteur: {
            rang: autreLecteur.rang,
            relire: async () => {
              const premiere = arretee("arret.autre_lecteur", []);
              return (await autreLecteur.relire(premiere)) ? premiere : null;
            },
          },
        }
      : {}),
  }).catch((e: unknown) => {
    throw panneCodee(e);
  });

  if (issue.issue === "relue") return { ...issue.lecture, bascules: issue.bascules };
  if (issue.issue === "arretee") return arretee(issue.motif, issue.bascules);

  const pass2 = issue.reponse;
  const selection = pass2.selection;

  return rendre(lu, issue.maillon, {
    selection,
    designation: {
      latencyMs: Date.now() - finReleve,
      tokensIn: pass2.tokensIn ?? null,
      tokensOut: pass2.tokensOut ?? null,
      ...(pass2.cache ? { cache: pass2.cache } : {}),
    },
    bascules: issue.bascules,
  });
}

/** Le plan de jetons tel qu'un modèle le reçoit : une ligne par mot, sa place d'abord. */
export function planPourLeModele(tokens: readonly PageToken[]): string {
  return planBorne(
    tokens.map(
      (t) =>
        `${t.page}.${t.ordinal}\t${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)}\t${t.text}`,
    ),
  );
}

/**
 * Poser une question à un maillon et LIRE sa réponse, dans son maillon : le texte passe par la
 * porte d'envoi, l'appel se compte, et une réponse payée que `lire` refuse n'est pas une panne —
 * la chaîne passe au suivant (`designerEnChaine`).
 */
export function interroger<R extends ReponseDeDesignation>(q: {
  envoi: PorteDEnvoi;
  depense: Depense;
  invite: InviteDeDesignation;
  /** Injectable : une épreuve fait tomber un maillon sans réseau. */
  appeler?:
    | ((m: MaillonDeDesignation, i: InviteDeDesignation) => Promise<ReponseDeDesignation>)
    | undefined;
  lire: (reponse: ReponseDeDesignation) => R;
}): (m: MaillonDeDesignation) => Promise<R> {
  const appeler = q.appeler ?? ((m, i) => appelerUnMaillon(m, i, q.depense));
  return (m) =>
    q.envoi.envoyer("texte", () => {
      const depuis = q.depense.nombre;
      return q.depense
        .tenter(async () => {
          const r = await appeler(m, q.invite);
          if (r.coupee) throw new ReponseInutilisable("coupée par la limite de sortie");
          return q.lire(r);
        })
        .catch((e: unknown) => {
          // Payé, et rien d'utilisable : vide ou refusé. Le fournisseur a répondu, ce n'est
          // pas une panne (`designerEnChaine`).
          const aRepondu = q.depense.nombre > depuis && qualifierEchec(e) !== "panne_fournisseur";
          throw aRepondu && !(e instanceof ReponseInutilisable)
            ? new ReponseInutilisable(e instanceof Error ? e.message : String(e))
            : e;
        });
    });
}

/** Ce que reçoit le désignateur, quel qu'il soit : le même système, le même plan. */
export interface InviteDeDesignation {
  system: string;
  user: string;
}

/**
 * La réponse d'un maillon, relue dans SON maillon : coupée ou hors du schéma, elle ne désigne pas,
 * et la chaîne passe au suivant. Elle passait pour complète, ou faisait échouer toute la lecture.
 *
 * Une réponse coupée se referme souvent en un JSON valide (`parseJsonLoose`) dont il manque des
 * lignes ou les totaux : rien ne le montre après coup, donc la raison d'arrêt décide.
 */
function lireLaReponse(
  r: ReponseDeDesignation,
  tokens: readonly PageToken[],
): ReponseDeDesignation & { selection: VisionSelection } {
  try {
    return { ...r, selection: selectionDepuisReponse(parseJsonLoose(r.answer), tokens) };
  } catch (e) {
    // Le chemin des champs fautifs, jamais leur valeur : la pièce n'entre pas au journal.
    const ou =
      e instanceof z.ZodError
        ? [...new Set(e.issues.map((i) => i.path.join(".") || "racine"))].slice(0, 5).join(", ")
        : "syntaxe";
    throw new ReponseInutilisable(`hors du schéma (${ou})`);
  }
}

/**
 * Appeler UN maillon de la chaîne, par son fournisseur. Les réessais
 * passagers (429, 5xx, JSON illisible) restent ceux d'avant ; ce qui sort
 * d'ici en erreur est une PANNE du maillon, et la chaîne passe au suivant.
 */
async function appelerUnMaillon(
  m: MaillonDeDesignation,
  invite: InviteDeDesignation,
  depense: Depense,
): Promise<ReponseDeDesignation> {
  const qui = { organe: "designation", modele: m.modele, role: m.role } as const;
  const uneFois = async (surUsage: SurUsage) => {
    let res: ReponseDeDesignation;
    if (m.gemini) {
      const { url, acces, delaiMs } = m.gemini;
      res = await envoyerAGemini({
        url,
        acces: acces.acces,
        secret: await secretDuFournisseur(acces, url),
        corps: {
          systemInstruction: { parts: [{ text: invite.system }] },
          contents: [{ role: "user", parts: [{ text: invite.user }] }],
          generationConfig: REGLAGE_DE_GEMINI,
        },
        signal: AbortSignal.timeout(delaiMs),
        surUsage,
      });
    } else if (m.fournisseur === "anthropic") {
      res = await callClaude({
        apiKey: process.env["ANTHROPIC_API_KEY"],
        model: m.modele,
        system: invite.system,
        user: invite.user,
        signal: AbortSignal.timeout(DELAI_DESIGNATION_MS.anthropic),
        surUsage,
      });
    } else {
      if (m.fournisseur !== "deepseek") throw new Error(`fournisseur inconnu : ${m.fournisseur}`);
      const cle = process.env["DEEPSEEK_API_KEY"]?.trim();
      if (!cle) throw new Error("DEEPSEEK_API_KEY absente");
      if (m.role !== "chat" && m.role !== "reasoner")
        throw new Error(`rôle DeepSeek inconnu : ${m.role}`);
      res = await callDeepSeek({
        apiKey: cle,
        role: m.role,
        model: m.modele,
        signal: AbortSignal.timeout(DELAI_DESIGNATION_MS.deepseek),
        surUsage,
        messages: [
          { role: "system", content: invite.system },
          { role: "user", content: invite.user },
        ],
      });
    }
    // Coupée, elle se refuse telle quelle (`lireLaReponse`) : la reposer la couperait de même.
    if (!res.coupee) parseJsonLoose(res.answer);
    return res;
  };
  return withRetry(`désignation ${m.modele}`, () => depense.payer(qui, uneFois));
}
