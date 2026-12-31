/**
 * « Parler à Malica » — la boucle d'agent.
 *
 * ================================================================ LE GESTE
 *
 *   1. le dossier est-il bien le sien, a-t-il une juridiction (R4), le plafond
 *      du mois permet-il un appel (ANO-029) — avant d'ouvrir le flux ;
 *   2. la chaîne de la plateforme (#274) dit qui peut répondre : Claude si son
 *      budget n'est pas épuisé et sa clé posée, sinon DeepSeek, sinon Google
 *      quand la tour l'a réglé, sinon l'arrêt — un message honnête, aucun appel ;
 *   3. la configuration se lit en base : consigne versionnée, modèles, effort,
 *      réflexion, tours d'outils (R8, R10) ; Haiku par défaut, Sonnet si la
 *      question l'exige ;
 *   4. Claude répond EN FLUX. Il appelle les outils du dossier (lecture seule,
 *      sous la RLS de la personne) ; leurs résultats lui reviennent en blocs
 *      citables ; la boucle continue tant qu'il appelle un outil, dans la
 *      limite réglée ;
 *   5. chaque phrase passe la garde des chiffres (`garde.ts`) avant l'écran ;
 *   6. une action qui modifie est PROPOSÉE (bouton), jamais exécutée ;
 *   7. le modèle conclut par l'outil final `conclure_reponse` : conseil ou
 *      non, portée, certitude, doute, thème ;
 *   8. l'échange se range dans le fil, l'appel se journalise au tarif de la
 *      base, et la fin porte sources et suggestions. La mesure (modèle, coût,
 *      latence, outils) reste au serveur : rien de la mécanique ne part au
 *      navigateur.
 *
 * ============================================================ LA RELECTURE
 *
 * La conversation DeepSeek (`askMalica`) fait relire par le cabinet mandaté
 * une réponse de conseil qui engage le dossier d'une PME : la PME lit « votre
 * comptable relit ma réponse », et la réponse attend dans la file du cabinet.
 * L'assistant tient la même règle, avec la même fonction (`doitEtreRelue`).
 *
 * Mais il parle en flux, et une réponse lâchée mot à mot ne se retient plus.
 * Donc, quand la règle PEUT retenir — la personne est membre de la PME, un
 * cabinet est engagé —, le texte gardé s'accumule sans partir : l'écran ne
 * reçoit que les étapes (« Je regarde vos pièces… »). À la conclusion, la règle
 * tranche : retenue, la PME ne lit que le message de relecture et la réponse
 * part dans la file (`conseil.creer`) ; sinon, la réponse part d'un bloc. Un
 * modèle qui ne conclut pas laisse une portée « incertaine » : retenue — le
 * défaut prudent qu'`askMalica` applique déjà à une réponse illisible.
 *
 * Sans cabinet engagé, ou quand le cabinet interroge lui-même le dossier,
 * rien ne peut être retenu : la réponse part en flux, comme avant.
 *
 * Le repli DeepSeek passe par `askMalica`, qui retient lui-même : l'agent n'y
 * ajoute rien — une réponse n'entre qu'une fois dans la file.
 *
 * ================================================================ LE CACHE
 *
 * Les définitions d'outils puis la consigne sont identiques d'un appel à
 * l'autre : un point de cache sur le dernier outil, un sur la consigne. Le
 * contexte du jour (date, dossier, langue) vient APRÈS, hors cache. Et le
 * cache automatique de l'API (`cache_control` au premier niveau) suit la
 * conversation qui grandit pendant la boucle d'outils : chaque tour relit le
 * précédent au dixième du prix (docs « Prompt caching », 8 novembre 2026).
 *
 * Tout ce qui parle au monde est injecté : la boucle se juge sans réseau.
 */

import { texte as message } from "@malica/socle/conseil";
import type {
  BlocDeReponse,
  EvenementDeLAssistant,
  FinDeLaReponse,
  PropositionDAction,
  SourceDeLAssistant,
  SuggestionDeSuite,
} from "@malica/socle/ports/assistant";
import type { MessageKey } from "@malica/socle/messages";
import type { LexiqueDesLettres } from "@malica/socle/montant-en-lettres";
import type { ContexteConseil, SourceCitee } from "@malica/socle/ports/repositories";

import type { AppelApi } from "../appel-local.ts";
import { avantUnAppel, dossiersFermes, passeRemisAuModele } from "../avant-un-appel.ts";
import { coutDeLAppel, type UsageDeLAppel } from "../conseil/cite.ts";
import { journaliserClaude } from "../journal-d-un-appel.ts";
import { ARRETS_QUI_COUPENT } from "../lecture/claude.ts";
import { coupeEnRoute } from "../lecture/depense.ts";
import type { ResultatDuConseilCite } from "../conseil/conseil-cite.ts";
import { doitEtreRelue, sePartageAvecLaComptabilite } from "../conseil/conseil.ts";
import { jourDeLaPlateforme } from "../../horloge.ts";
import {
  type AccesGemini,
  lireLaChaine,
  type MaillonDeDesignation,
} from "../lecture/designation.ts";
import {
  Assembleur,
  type BlocBrut,
  type ClientEnFlux,
  type MessageAssemble,
} from "./claude-flux.ts";
import {
  choisirLeModele,
  leModeleDifficile,
  lireConfigurationAssistant,
  type ConfigurationDeLAssistant,
} from "./configuration.ts";
import {
  chiffresDe,
  extraitQuiProuve,
  nombresEnLettres,
  CLE_DES_CONNAISSANCES,
  GardeDesChiffres,
  type CitationRecue,
  type PhraseAReprendre,
  type SourceConnue,
  type VersionDeLaReponse,
} from "./garde.ts";
import { clientsDuFil } from "./clients-du-fil.ts";
import { nommerLaCause } from "./cause-de-la-panne.ts";
import { lisibleParLaPersonne } from "./outils-commun.ts";
import { FiltreDeMecanique } from "./sans-mecanique.ts";
import {
  COMPARER_LES_SOCIETES,
  COMPTABILITE,
  CONCLURE_REPONSE,
  DEFINITIONS,
  DEFINITIONS_POUR_UNE_COMPTABILITE,
  etapeDeLOutil,
  outilDeRechercheWeb,
  RECHERCHE_WEB,
  executerOutil,
  lireLaConclusion,
  type ConclusionDeLaReponse,
  type ActiviteRelevee,
  type ContexteDesOutils,
} from "./outils.ts";

/** Le nom de l'organe au journal des agents. */
const AGENT_ASSISTANT = "malica.assistant";

interface ReponseDeRepli {
  /** La réponse RANGÉE au fil — donc déjà passée par `garder`. */
  answer: string;
  model: string;
  conversationId: string;
  messageId: string | null;
  titre: string | null;
  /** `askMalica` a retenu la réponse pour le cabinet : `answer` est le message de relecture. */
  retenue?: boolean;
  /** `askMalica` a déposé la réponse dans la file du cabinet (retenue ou annoncée). */
  auCabinet?: boolean;
}

/** Pourquoi Claude ne répond pas : le motif reste dans la mesure, au serveur. */
type MotifDuRepli = "budget_claude" | "plafond_assistant" | "cle_absente" | "panne";

/**
 * La mesure d'une réponse — SERVEUR SEULEMENT. Elle sert le journal des coûts
 * et l'épreuve ; elle ne part jamais au navigateur (`versLEcran`).
 */
interface MesureDeLaReponse {
  modele: string | null;
  /** Qui a répondu à la place de Claude, ou l'on s'est arrêté (`arret`). */
  repli: "deepseek" | "gemini" | "arret" | null;
  /** Pourquoi Claude n'a pas répondu ; `null` quand il a répondu. */
  motifDuRepli: MotifDuRepli | null;
  latencePremierMotMs: number | null;
  latenceTotaleMs: number;
  /** Au tarif de la base (R8) ; `null` si un tarif manque. */
  coutUsd: number | null;
  outils: string[];
  iterations: number;
  /** Ce que le modèle a conclu de sa réponse ; `null` s'il n'a pas conclu. */
  conclusion: ConclusionDeLaReponse | null;
  /** La réponse a été retenue pour le cabinet (par l'agent ou par `askMalica`). */
  retenue: boolean;
  /** La réponse est partie à la personne, et une copie au cabinet, qui la relit. */
  annoncee: boolean;
  /** Les phrases dites de mémoire, rangées sous leur source (le corpus n'avait pas répondu). */
  nonVerifies: number;
  /** Les annonces d'outil (« je regarde vos pièces ») que l'écran n'a pas reçues. */
  annoncesTues: number;
}

/** La fin telle que le serveur la connaît : ce que l'écran reçoit, plus la mesure. */
export interface FinMesuree extends FinDeLaReponse {
  mesure: MesureDeLaReponse;
}

/**
 * Ce qui part au navigateur, champ par champ : une liste blanche, pour qu'un
 * champ technique ajouté à la fin ne parte pas par mégarde.
 */
function versLEcran(f: FinMesuree): FinDeLaReponse {
  return {
    conversationId: f.conversationId,
    messageId: f.messageId,
    titre: f.titre,
    reponse: f.reponse,
    sources: f.sources,
    propositions: f.propositions,
    suggestions: f.suggestions,
    // Les blocs composés par le serveur : déjà formatés, déjà traduits, sans mécanique.
    blocs: f.blocs,
    chiffresRetires: f.chiffresRetires,
    sansCitations: f.sansCitations,
    auCabinet: f.auCabinet,
    partageable: f.partageable,
  };
}

/**
 * Ce que l'agent tient pour conclu quand le modèle n'a rien conclu (ou mal) :
 * du conseil à la portée incertaine, sans certitude et sans domaine. Rien ne
 * part à la comptabilité : une question non classée est peut-être privée.
 */
/** Les noms d'outils : la garde tait toute phrase qui en porte un. */
const NOMS_DE_LA_MECANIQUE = [
  ...DEFINITIONS_POUR_UNE_COMPTABILITE,
  COMPARER_LES_SOCIETES,
  CONCLURE_REPONSE,
].map((d) => d.name);

/**
 * Les outils qui SUIVENT une réponse au lieu de la précéder : un geste proposé,
 * la conclusion. Le paragraphe écrit juste
 * avant eux est la réponse ; avant tout autre outil, c'est une annonce.
 */
const ACTION_PROPOSER = "action_proposer";
const CONSEIL_FISCAL = "conseil_fiscal";
/** Un paragraphe fini, puis le début d'un autre. */
const SECOND_PARAGRAPHE = /\S[ \t]*\n\s*\n\s*\S/;
const SUITES_D_UNE_REPONSE: ReadonlySet<string> = new Set([CONCLURE_REPONSE.name, ACTION_PROPOSER]);

/** Ce qu'on dit au modèle qui a répondu sans conclure. Aucun texte n'en sort à l'écran. */
const DEMANDE_DE_CONCLUSION =
  "Tu as répondu sans conclure. Appelle maintenant conclure_reponse pour la réponse que tu viens de donner, et rien d'autre.";

/**
 * La même demande au modèle qui réfléchit : l'outil final n'est pas offert pendant sa réponse, et
 * l'ajouter ensuite changerait le début de la demande. Toute la lecture se repaierait alors au prix
 * fort (mesuré le 31 décembre 2026 : 28 % du coût d'une réponse). Il écrit donc les mêmes champs.
 */
const DEMANDE_DE_CONCLUSION_ECRITE =
  "Tu as fini ta réponse. Donne maintenant les champs de la section « CONCLURE TA RÉPONSE » pour la réponse que tu viens d'écrire : un seul objet JSON conforme à ce schéma, sans aucun texte autour.\n" +
  JSON.stringify(CONCLURE_REPONSE.input_schema);

/** La conclusion écrite, sortie du texte qui la porte ; `undefined` si aucun objet ne s'y lit. */
function conclusionEcrite(content: readonly BlocBrut[]): unknown {
  const ecrit = content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join("");
  try {
    return JSON.parse(ecrit.slice(ecrit.indexOf("{"), ecrit.lastIndexOf("}") + 1));
  } catch {
    return undefined;
  }
}

/**
 * Ce qu'on dit au modèle avant son dernier tour, où aucun outil ne lui répond plus. Sans cela, mesuré
 * le 31 décembre 2026 : trois réponses sur huit finissaient sur « j'ouvre l'article 13 », ou vides.
 */
const LECTURES_FINIES =
  "Tes lectures sont terminées : plus aucun outil ne te répondra. Écris maintenant ta réponse entière, conclusion en premier, dans la langue de la question, avec ce que tu as lu. N'annonce aucune lecture. Si un point de la question n'a pas pu être lu, dis lequel en une phrase. Ne parle pas de ce message.";

/** Ce qu'on dit au modèle dont la réponse, suivie d'un outil, n'a pas été montrée. */
const REPONSE_NON_RECUE =
  "La personne n'a reçu aucun texte : ce qui précède un outil ne lui est pas montré. Écris maintenant ta réponse entière, dans la langue de sa question, sans outil et sans parler de ce message ni d'une réponse précédente.";

/**
 * Ce qu'on dit au modèle dont des phrases n'ont pas pu être montrées. Il les croyait lues : la réponse
 * arrivait sans sa conclusion, et la phrase suivante renvoyait à un montant que personne n'avait vu.
 */
const demandeDeReprise = (phrases: readonly PhraseAReprendre[]): string =>
  [
    "Ta réponse n'a pas été montrée telle quelle à la personne. Ces phrases posent problème :",
    ...phrases.map((p) =>
      p.mot
        ? `- « ${p.phrase} » : le mot « ${p.mot} » mélange deux écritures et ne se lit pas.`
        : `- « ${p.phrase} » : retirée, aucune source ne porte ${p.chiffres.join(", ")}.`,
    ),
    "Un chiffre qui résulte d'un calcul passe par l'outil de calcul, avec les nombres de tes sources, même si le résultat est zéro ; un chiffre écrit dans un texte se reprend tel que le texte l'écrit. Un chiffre que tu ne peux pas établir ainsi ne s'écrit pas : dis ce qui manque pour l'établir.",
    "Récris ensuite ta réponse entière, conclusion en premier, dans la langue de la question, sans parler de ce message ni d'une réponse précédente.",
  ].join("\n");

/** Une première réponse mise de côté : son texte gardé, sa conclusion, et le tour qui l'a écrite. */
interface PremiereReponse {
  version: VersionDeLaReponse;
  conclusion: ConclusionDeLaReponse | null;
  tour: BlocBrut[] | null;
}

const SANS_CONCLUSION: ConclusionDeLaReponse = {
  conseil: true,
  portee: "incertaine",
  // Sans domaine, la réponse ne se partage pas : elle reste à la personne.
  domaine: null,
  certitude: 0,
  doute: null,
  theme: null,
  suites: [],
};

/** Les articles que la réponse cite, sous la forme que la file du cabinet range. */
function articlesCites(sources: readonly SourceConnue[]): SourceCitee[] {
  const vus = new Set<string>();
  const articles: SourceCitee[] = [];
  for (const s of sources) {
    if (s.genre !== "article" || !s.article?.numero) continue;
    const cle = `${s.article.corpus}|${s.article.numero}`;
    if (vus.has(cle)) continue;
    vus.add(cle);
    articles.push({
      corpus: s.article.corpus,
      numero: s.article.numero,
      validFrom: s.article.validFrom,
      validTo: null,
      langue: null,
    });
  }
  return articles;
}

export interface DependancesDeLAssistant {
  /** Claude en flux ; `null` quand la clé n'est pas posée. */
  claude: ClientEnFlux | null;
  /**
   * DeepSeek, dans la MÊME boucle d'outils que Claude (`deepseek-flux.ts`) :
   * mêmes outils, même garde, même consigne. Absent, le repli reste l'ancienne
   * conversation (`repli`), qui ne voit qu'un instantané du dossier.
   */
  deepseek?: ClientEnFlux | null;
  /**
   * Google, dans la même boucle encore (`gemini-flux.ts`) : son adresse et son
   * accès viennent du maillon que la tour a réglé. Un client par question.
   */
  gemini?: (maillon: AccesGemini) => ClientEnFlux;
  /** Le conseil cité (#278), pour l'outil `conseil_fiscal`. */
  conseil: (question: string, jour: string | null) => Promise<ResultatDuConseilCite>;
  /**
   * Le repli : l'ancienne conversation DeepSeek (`askMalica`, `repli.ts`). Il
   * DOIT passer sa réponse par `garder` avant de la ranger au fil, avec ce
   * que le modèle avait sous les yeux : le fil garde la version contrôlée.
   */
  repli: (input: {
    question: string;
    conversationId: string | null;
    garder: (reponse: string, sources: SourceConnue[]) => string;
  }) => Promise<ReponseDeRepli>;
  maintenant?: () => number;
  aujourdhui?: () => string;
  idProposition?: () => string;
}

export interface QuestionPosee {
  tenantId: string;
  question: string;
  locale: "fr" | "en" | "ar";
  conversationId: string | null;
  pieceIds: string[];
  /** La personne regarde « Toutes les sociétés » : la comparaison lui est ouverte. */
  toutesLesSocietes?: boolean;
}

/** Ce qui est vérifié AVANT d'ouvrir le flux : un refus part en 4xx, pas dans un flux. */
export interface DossierVerifie {
  organisation: {
    id: string;
    name: string;
    kind: string;
    jurisdiction: string;
    currency: string;
    role: string;
  };
  /** Les sociétés de la personne (même genre que le dossier), la société ouverte en tête. */
  societes?: ReadonlyArray<{ id: string; name: string; currency: string }>;
  /** Combien de ses sociétés restent hors d'une comparaison : leur réglage ne laisse rien partir. */
  societesFermees?: number;
}

/** Le dossier est-il le sien, a-t-il une juridiction, le plafond le permet-il. */
export async function verifierLeDossier(api: AppelApi, tenantId: string): Promise<DossierVerifie> {
  const organisations = await api.rpc<DossierVerifie["organisation"][]>(
    "identite",
    "listMyOrganizations",
    [],
  );
  const organisation = organisations.find((o) => o.id === tenantId);
  if (!organisation) throw new Error("organisation introuvable ou non autorisée");
  // R4 : aucune juridiction par défaut.
  if (!organisation.jurisdiction) throw new Error("assistant.juridiction_absente");
  await avantUnAppel(api, tenantId);
  const siennes = organisations.filter((o) => o.kind === organisation.kind);
  const fermees = await dossiersFermes(
    api,
    siennes.map((o) => o.id),
  );
  return {
    organisation,
    // Ses sociétés, telles que la base les lui reconnaît : c'est le seul périmètre
    // que « Toutes les sociétés » peut ouvrir. La société ouverte vient en premier.
    // Une société fermée à l'envoi n'y entre pas : ses chiffres partiraient au modèle.
    societes: siennes
      .filter((o) => !fermees.has(o.id))
      .sort((a, b) => Number(b.id === tenantId) - Number(a.id === tenantId))
      .map((o) => ({ id: o.id, name: o.name, currency: o.currency })),
    societesFermees: fermees.size,
  };
}

const LANGUES: Record<string, string> = { fr: "français", en: "anglais", ar: "arabe" };

/** Le contexte du jour : hors cache, parce qu'il change. Aucun chiffre du dossier ici. */
/**
 * La marque que les réponses d'avant le 30 décembre 2026 portaient dans leur texte, à côté de chaque
 * taux dit de mémoire. Elle ne s'écrit plus ; un fil ancien la garde, et se relit avec elle.
 */
const MARQUES_D_AVANT: readonly string[] = (["fr", "en", "ar"] as const).map((l) =>
  message(l, "pme.assistant.nonVerifie"),
);
/** Les origines dont un nombre ne se redit pas comme une source au tour suivant. */
const ORIGINES_SANS_PREUVE: ReadonlySet<string | undefined> = new Set(["web", "connaissances"]);

/**
 * Une réponse du fil dont les chiffres ont tous passé la garde avec une source
 * du dossier ou du droit. Une réponse nourrie par internet ou par la mémoire de
 * Malica n'en est pas une : ses nombres n'entrent pas dans un calcul (revue
 * de la PR #358 : un cours lu sur internet passait la garde au tour suivant).
 */
export function estUneReponseVerifiee(m: {
  role: "user" | "assistant";
  contenu: string;
  sources?: ReadonlyArray<{ genre?: string }> | null;
}): boolean {
  if (m.role !== "assistant") return false;
  if ((m.sources ?? []).some((s) => ORIGINES_SANS_PREUVE.has(s.genre))) return false;
  return !MARQUES_D_AVANT.some((marque) => m.contenu.includes(marque));
}

/** Le message est-il écrit en arabe — la majorité de ses lettres le sont ? */
export function ecritEnArabe(texte: string): boolean {
  const lettres = texte.match(/\p{L}/gu) ?? [];
  if (lettres.length === 0) return false;
  const arabes = lettres.filter((l) => /\p{Script=Arabic}/u.test(l)).length;
  return arabes * 2 > lettres.length;
}

function contexteDuJour(
  d: DossierVerifie,
  locale: string,
  aujourdhui: string,
  question: string,
  toutesLesSocietes: boolean,
): string {
  const o = d.organisation;
  const fermees = toutesLesSocietes ? (d.societesFermees ?? 0) : 0;
  return [
    `Aujourd'hui : ${aujourdhui} (heure de Tunis).`,
    `Dossier ouvert : « ${o.name} » (${o.kind === COMPTABILITE ? "cabinet d'expertise comptable" : "société"}), juridiction ${o.jurisdiction}, devise ${o.currency}.`,
    `La personne qui parle y a le rôle : ${o.role}.`,
    ...(o.kind === COMPTABILITE
      ? [
          "La personne est du côté de la comptabilité. Pour toute question sur un client, passe son nom dans `client` : sans lui, l'outil lit le dossier de la comptabilité elle-même. Si elle ne dit pas de quel client elle parle, demande-le.",
        ]
      : []),
    `Langue de l'interface : ${LANGUES[locale] ?? LANGUES["fr"]}. Réponds dans la langue du message de la personne.`,
    ...(fermees > 0
      ? [
          `Sociétés de la personne dont tu ne reçois rien, par leur réglage : ${fermees}. Si elle demande ses autres sociétés ou une comparaison, dis-lui que ${fermees === 1 ? "celle-ci manque" : "celles-ci manquent"}.`,
        ]
      : []),
    // Les résultats d'outils et les textes de loi arrivent en français : mesuré
    // le 11 novembre 2026, ils entraînaient la langue de la réponse une fois
    // sur trois. Quand le message est en arabe, c'est dit ici, en toutes lettres.
    ...(ecritEnArabe(question)
      ? [
          "Le message de la personne est écrit en arabe : ta réponse est entièrement en arabe, du premier au dernier mot, quelle que soit la langue des résultats d'outils et des textes.",
        ]
      : []),
  ].join("\n");
}

/** Le titre d'un fil neuf : le début de la question, coupé sur un mot. Aucun appel. */
function titreDuFil(question: string): string {
  const q = question.replace(/\s+/g, " ").trim();
  if (q.length <= 60) return q;
  const coupe = q.slice(0, 60);
  return `${coupe.slice(0, Math.max(coupe.lastIndexOf(" "), 30))}…`;
}

const SUITES: ReadonlyArray<{ cle: MessageKey; outil: string }> = [
  { cle: "pme.assistant.suite.aTraiter", outil: "pieces_chercher" },
  { cle: "pme.assistant.suite.tva", outil: "tva_du_mois" },
  { cle: "pme.assistant.suite.echeances", outil: "echeances_fiscales" },
  { cle: "pme.assistant.suite.ecritures", outil: "ecritures_proposees" },
  { cle: "pme.assistant.suite.textes", outil: "conseil_fiscal" },
];

/**
 * Les suggestions de suite : celles que Malica a écrites en concluant, propres à cette question.
 * À défaut, ce qu'elle n'a pas encore regardé dans ce tour, dans la langue de la personne.
 */
function suggestionsDeSuite(
  outils: readonly string[],
  locale: string,
  suites: readonly string[] = [],
): SuggestionDeSuite[] {
  if (suites.length > 0) return suites.map((texte) => ({ texte }));
  return SUITES.filter((s) => !outils.includes(s.outil))
    .slice(0, 3)
    .map((s) => ({ texte: message(locale, s.cle) }));
}

function versSourceAffichee(s: SourceConnue, reponse: string): SourceDeLAssistant {
  const { texte, clients: _clients, titreLu, ...reste } = s;
  // Ce que la source a remis au modèle, que l'écran déplie au clic — sans les
  // identifiants techniques ni les consignes, qui ne regardent que lui.
  return {
    ...reste,
    titre: titreLu ?? s.titre,
    extrait: extraitQuiProuve(s, lisibleParLaPersonne(texte), reponse),
  };
}

/**
 * UN TEXTE DE LOI NE SE PAIE PAS DEUX FOIS. Deux consultations de suite rendent
 * souvent les mêmes articles : le second envoi renvoie au premier, à sa place
 * dans la liste (l'index des citations ne bouge pas). La garde, elle, garde tout.
 */
const TEXTE_DEJA_REMIS =
  "Texte déjà remis en entier plus haut dans cette réponse, sous le même titre : relis-le là.";
const empreinteDUnTexte = (s: SourceConnue): string => `${s.cle}\n${s.texte}`;

/** Un résultat d'outil en blocs citables (docs « Search results », 8 novembre 2026). */
function blocDeRecherche(s: SourceConnue) {
  const paragraphes = s.texte
    .split(/\n{2,}|\n(?=- )/)
    .map((p) => p.trim())
    .filter(Boolean);
  return {
    type: "search_result" as const,
    source: s.cle,
    title: s.titre,
    content: (paragraphes.length > 0 ? paragraphes : [s.titre]).map((t) => ({
      type: "text" as const,
      text: t,
    })),
    citations: { enabled: true },
  };
}

/**
 * Le contenu d'un tour de Claude, tel qu'on le lui renvoie. Les blocs de
 * réflexion reviennent intacts (avec leur signature) ; les citations des blocs
 * de texte ne sont pas renvoyées — elles désignent des résultats que le
 * modèle a déjà, et la forme d'un tour renvoyé n'en a pas besoin.
 */
function tourARenvoyer(content: readonly BlocBrut[]): BlocBrut[] {
  return content
    .filter((b) => !(b.type === "text" && !(b as { text: string }).text))
    .map((b) => (b.type === "text" ? { type: "text", text: (b as { text: string }).text } : b));
}

const estUneReflexion = (b: BlocBrut): boolean =>
  b.type === "thinking" || b.type === "redacted_thinking";

/**
 * Un tour repris hors de sa place perd ses réflexions : la signature d'une réflexion est liée à ce
 * qui la précède, et l'API refuse toute la demande (400) si on la rejoue ailleurs.
 */
const sansReflexion = (content: readonly BlocBrut[]): BlocBrut[] =>
  content.filter((b) => !estUneReflexion(b));

const USAGE_NUL: UsageDeLAppel = { entree: 0, sortie: 0, cacheLu: 0, cacheEcrit: 0 };

/** La réponse avait commencé, ou un délai l'a coupée : elle est due, et sa sortie n'est pas dite. */
const coupeEnCours = (m: MessageAssemble, e: unknown): boolean =>
  (m.model !== null && m.stopReason === null) || coupeEnRoute(e);

/** Une panne AVANT tout mot montré : le suivant peut encore répondre. */
class PanneAvantLePremierMot extends Error {
  readonly conversationId: string;
  /** Le fournisseur tombé, tel que la chaîne le nomme. */
  readonly tombe: string;
  constructor(message: string, conversationId: string, tombe: string) {
    super(message);
    this.conversationId = conversationId;
    this.tombe = tombe;
  }
}

/** Un modèle qui répond dans la boucle à la place de Claude. */
interface Relais {
  genre: "deepseek" | "gemini";
  /** Son nom dans la chaîne. */
  fournisseur: string;
  modele: string;
  client: ClientEnFlux;
}

/**
 * Qui peut prendre la place de Claude dans la boucle, dans l'ordre : DeepSeek,
 * puis Google. Un budget épuisé, un client absent ou une panne au premier mot
 * écarte.
 */
function relaisPossibles(
  chaine: readonly MaillonDeDesignation[],
  deps: DependancesDeLAssistant,
  tombes: ReadonlySet<string>,
): Relais[] {
  const libres = chaine.filter((m) => !m.epuise && !tombes.has(m.fournisseur));
  const { deepseek, gemini } = deps;
  return [
    ...libres.flatMap((m): Relais[] =>
      m.fournisseur === "deepseek" && deepseek
        ? [{ genre: "deepseek", fournisseur: m.fournisseur, modele: m.modele, client: deepseek }]
        : [],
    ),
    ...libres.flatMap((m): Relais[] =>
      m.gemini && gemini
        ? [
            {
              genre: "gemini",
              fournisseur: m.fournisseur,
              modele: m.modele,
              client: gemini(m.gemini),
            },
          ]
        : [],
    ),
  ];
}

/**
 * La conversation, de la question à la fin. `emettre` reçoit chaque
 * événement au fil de l'eau ; la fin est aussi rendue.
 */
async function converser(
  api: AppelApi,
  dossier: DossierVerifie,
  q: QuestionPosee,
  deps: DependancesDeLAssistant,
  emettre: (ev: EvenementDeLAssistant) => void,
  /** Tombés avant leur premier mot : le suivant reprend, dans la même boucle. */
  tombes: ReadonlySet<string> = new Set(),
): Promise<FinMesuree> {
  const maintenant = deps.maintenant ?? (() => Date.now());
  const debut = maintenant();
  const aujourdhui = (deps.aujourdhui ?? (() => jourDeLaPlateforme()))();

  /* --------------------------------------------------- qui peut répondre (#274) */
  const chaine = lireLaChaine(await api.rpc<unknown>("conseil", "chaineDeLAssistant", []));
  const anthropic = chaine.find((m) => m.fournisseur === "anthropic");
  const deepseek = chaine.find((m) => m.fournisseur === "deepseek");
  const repliPossible = Boolean(deepseek && !deepseek.epuise);

  // Claude ne répond que si sa clé est posée, si le budget commun de la chaîne
  // n'est pas épuisé ET si l'assistant n'a pas atteint SON plafond (décision
  // du dirigeant, 8 novembre 2026 : la lecture des pièces garde sa part).
  // Sinon DeepSeek, puis Google, répondent DANS LA MÊME BOUCLE (mêmes outils,
  // même garde) ; sans aucun des deux, l'ancienne conversation prend le relais.
  let motif: MotifDuRepli | null = !deps.claude
    ? "cle_absente"
    : !anthropic || anthropic.epuise
      ? "budget_claude"
      : tombes.has(anthropic.fournisseur)
        ? "panne"
        : null;
  const relais = relaisPossibles(chaine, deps, tombes);
  let configuration: ConfigurationDeLAssistant | null = null;
  if (motif === null || relais.length > 0 || repliPossible) {
    configuration = lireConfigurationAssistant(
      await api.rpc<unknown>("conseil", "configurationAssistant", []),
    );
    if (motif === null && configuration.plafond.epuise) motif = "plafond_assistant";
  }
  // Celui qui répond : Claude quand rien ne s'y oppose, sinon le premier relais.
  const remplacant = motif === null ? null : (relais[0] ?? null);

  if (configuration === null || (motif !== null && remplacant === null)) {
    const m = motif ?? "budget_claude";
    return repliPossible
      ? repondreParLeRepli(q, deps, emettre, debut, maintenant, m, configuration?.lettres)
      : sArreter(api, q, emettre, debut, maintenant, m);
  }
  const client = remplacant ? remplacant.client : deps.claude!;
  // Quelqu'un peut-il encore répondre si celui-ci tombe avant son premier mot ?
  const suivantPossible = remplacant ? relais.length > 1 : relais.length > 0 || repliPossible;

  const reglage = configuration.reglage;
  const choixClaude = choisirLeModele(q.question, q.pieceIds.length, reglage);
  // Le modèle d'un relais est celui que la chaîne règle (R8), jamais un nom en code.
  let choix = remplacant ? { ...choixClaude, modele: remplacant.modele } : choixClaude;

  /*
   * La relecture du cabinet peut-elle retenir cette réponse ? Les conditions
   * de `doitEtreRelue` qui ne tiennent pas à la réponse elle-même — la
   * personne est membre, un cabinet est engagé — se jugent AVANT le premier
   * mot : une réponse de conseil à la portée incertaine serait-elle relue ?
   * Si oui, rien ne part avant la conclusion du modèle.
   */
  const contexte = await api
    .rpc<ContexteConseil>("conseil", "contexte", [q.tenantId])
    .catch(() => null);
  // En mode « annoncer », rien n'est retenu : la réponse part en flux, et
  // l'envoi au cabinet se dit à la fin.
  const cabinetPeutRelire = contexte?.appelantMembre === true && contexte.cabinetId !== null;
  const enAttente = configuration.relecture === "retenir" && cabinetPeutRelire;

  const conversationId =
    q.conversationId ??
    (await api.rpc<{ id: string }>("conversations", "ouvrirNouvelle", [q.tenantId])).id;
  const range = await api.rpc<
    Array<{
      role: "user" | "assistant";
      contenu: string;
      sources?: Array<{ genre?: string }> | null;
      clients?: string[] | null;
    }>
  >("conversations", "ouvrir", [conversationId]);
  const passe = await passeRemisAuModele(api, range);
  emettre({ type: "debut", conversationId });

  const garde = new GardeDesChiffres(q.question, configuration.garde, configuration.lettres);
  // Aucun nom d'outil ne part à l'écran, quoi que le modèle écrive.
  garde.taire(NOMS_DE_LA_MECANIQUE);
  let premierMot: number | null = null;
  // Le texte gardé s'accumule dans la garde (`texteEmis`) ; il ne part à
  // l'écran qu'en flux libre. En attente de la conclusion, il attend.
  let texteMontre = false;
  const montrer = (t: string) => {
    if (!t) return;
    if (premierMot === null && t.trim()) premierMot = maintenant() - debut;
    texteMontre = true;
    emettre({ type: "texte", texte: t });
  };
  // La première réponse, tant que le modèle en écrit une meilleure : la seconde ne s'affiche pas à
  // la suite de la première, la fin remplace l'une par l'autre.
  let premiere: PremiereReponse | null = null;
  const envoyerTexte = (t: string) => {
    if (!enAttente && premiere === null) montrer(t);
  };
  const etape = (nom: string, etat: "debut" | "fin") => {
    const etiquette = etapeDeLOutil(nom, q.locale);
    if (etiquette) emettre({ type: "outil", etiquette, etat });
  };

  const ctx: ContexteDesOutils = {
    api,
    tenantId: q.tenantId,
    locale: q.locale,
    organisation: dossier.organisation,
    aujourdhui,
    conseil: deps.conseil,
    idProposition: deps.idProposition ?? (() => crypto.randomUUID()),
    repondreSansTexte: configuration.sansTexte === "marquer",
    // Un calcul n'emploie que ce que la personne a écrit ou qu'un outil a rendu.
    nombresAdmis: () =>
      new Set([
        ...chiffresDe(q.question),
        ...dejaDit.flatMap(chiffresDe),
        ...[q.question, ...deLaPersonne].flatMap((t) =>
          nombresEnLettres(t, configuration.lettres.mots),
        ),
        ...garde.toutesLesSources().flatMap((s) => garde.nombresDeLaSource(s)),
      ]),
    // Le périmètre élargi : seulement si la personne le regarde, et sur SES sociétés.
    ...(q.toutesLesSocietes && (dossier.societes?.length ?? 0) > 1
      ? { societes: dossier.societes! }
      : {}),
  };

  /* ------------------------------------------------------------ la requête */
  // L'outil final vient en dernier : c'est lui qui porte le point de cache.
  /*
   * UN MODÈLE QUI RÉFLÉCHIT CONCLUT APRÈS, PAS DANS LE MÊME TOUR. Essai réel du
   * 11 novembre 2026 sur le modèle des questions difficiles : dès qu'un outil
   * suit sa réponse dans le même tour, l'API rend cette réponse comme une
   * « réflexion », pas comme du texte — la personne lisait « je n'ai rien
   * trouvé de sûr à vous répondre » une fois sur deux. À ce modèle-là, l'outil
   * final n'est donc pas offert pendant la réponse : il écrit, finit son tour,
   * et la conclusion lui est demandée ensuite (voir « LA CONCLUSION DEMANDÉE »).
   */
  const conclutApres = (): boolean => choix.reflexion !== "disabled";
  const definitions = () => [
    // Une comptabilité nomme le client dont elle parle ; les autres n'ont qu'un dossier.
    ...(dossier.organisation.kind === COMPTABILITE
      ? DEFINITIONS_POUR_UNE_COMPTABILITE
      : DEFINITIONS),
    // Offert seulement quand il y a de quoi comparer : le modèle ne le voit pas autrement.
    ...(ctx.societes ? [COMPARER_LES_SOCIETES] : []),
    ...(conclutApres() ? [] : [CONCLURE_REPONSE]),
  ];
  // La recherche sur internet est un outil du fournisseur : offerte seulement
  // au modèle qui la sert, et seulement si la tour l'a laissée active.
  const web = remplacant ? null : configuration.web;
  const outilsOfferts = (): unknown[] => [
    ...definitions().slice(0, -1),
    ...(web ? [outilDeRechercheWeb(web)] : []),
    { ...definitions().at(-1)!, cache_control: { type: "ephemeral" as const } },
  ];
  // Fixés pour tout l'échange : les réflexions renvoyées au modèle sont liées à ses outils.
  let outils = outilsOfferts();
  const system = [
    { type: "text", text: configuration.consigne.texte, cache_control: { type: "ephemeral" } },
    {
      type: "text",
      text: contexteDuJour(dossier, q.locale, aujourdhui, q.question, q.toutesLesSocietes === true),
    },
  ];
  const historique = passe.slice(-2 * reglage.tours_transmis);
  while (historique[0]?.role === "assistant") historique.shift();
  const jointes =
    q.pieceIds.length > 0
      ? `\n\n[Pièces jointes à ce message, lues par la lecture Malica — ouvre-les avec piece_ouvrir : ${q.pieceIds.join(", ")}]`
      : "";
  // Seulement pour le fournisseur qui accepte une consigne d'opérateur en cours de fil.
  const rappelDeLangue =
    !remplacant && ecritEnArabe(q.question)
      ? "Rappel : le message de la personne est en arabe. Ta réponse est entièrement en arabe, quelle que soit la langue des résultats ci-dessus."
      : null;
  const messages: Array<{ role: "user" | "assistant" | "system"; content: unknown }> = [
    ...historique.map((m) => ({ role: m.role, content: m.contenu })),
    { role: "user", content: `${q.question}${jointes}` },
  ];

  // Ce que la personne a écrit plus haut dans ce fil, et ce que Malica y a déjà dit, garde passée,
  // peut se redire et se recalculer — sauf ce que Malica n'avait pas vérifié : une réponse nourrie
  // par internet ou donnée de mémoire ne devient pas une source au tour suivant.
  const deLaPersonne = historique.filter((m) => m.role === "user").map((m) => m.contenu);
  const dejaDit = [
    ...deLaPersonne,
    ...historique.filter(estUneReponseVerifiee).map((m) => m.contenu),
  ];
  garde.admettreDuFil(dejaDit);
  const outilsAppeles: string[] = [];
  const appelsFaits = new Set<string>();
  const propositions: PropositionDAction[] = [];
  const activites = new Map<string, ActiviteRelevee>();
  // Les visuels que les outils ont composés, posés dans l'ordre, une fois chacun.
  const blocs: BlocDeReponse[] = [];
  const montres = new Set<string>();
  let conclusion: ConclusionDeLaReponse | null = null;
  let usageTotal: UsageDeLAppel = { ...USAGE_NUL };
  let coutTotal: number | null = 0;
  let modeleRendu: string = choix.modele;
  let iterations = 0;
  let interrompue: string | null = null;
  // La limite de sortie ou de contexte a arrêté la réponse avant sa fin.
  let coupee = false;
  // Le dernier tour du modèle, s'il a fini sans appeler d'outil : ce qu'on lui
  // remet quand il faut lui demander sa conclusion.
  let dernierTour: Parameters<typeof tourARenvoyer>[0] | null = null;
  // Les annonces d'outil que l'écran n'a pas vues (mesure).
  let annoncesTues = 0;

  /**
   * UNE PHRASE PERDUE SE DIT AU MODÈLE, UNE FOIS. Il lui reste au moins un tour pour récrire ; ce qu'il
   * a lu ne se relit pas. Sans phrase perdue, aucun appel de plus.
   */
  const reprendre = (tour: number, ecrit: BlocBrut[] | null): string | null => {
    const phrases = garde.aReprendre();
    if (premiere !== null || phrases.length === 0 || tour >= reglage.iterations_max - 1)
      return null;
    premiere = { version: garde.mettreDeCote(), conclusion, tour: ecrit };
    conclusion = null;
    return demandeDeReprise(phrases);
  };

  for (let tour = 0; tour < reglage.iterations_max; tour += 1) {
    iterations = tour + 1;
    const dernier = tour === reglage.iterations_max - 1;
    const requete: Record<string, unknown> = {
      model: choix.modele,
      max_tokens: reglage.sortie_max_jetons,
      output_config: { effort: choix.effort },
      thinking: { type: choix.reflexion },
      cache_control: { type: "ephemeral" },
      tools: outils,
      ...(dernier ? { tool_choice: { type: "none" } } : {}),
      system,
      messages,
    };

    const assembleur = new Assembleur();
    const blocsDeTexte = new Set<number>();
    // Par tour : une conclusion écrite en clair coupe la suite du tour, pas la réponse suivante.
    const filtre = new FiltreDeMecanique();
    const debutAppel = maintenant();
    garde.nouveauTour();
    /*
     * L'ANNONCE D'UN OUTIL NE PART PAS À L'ÉCRAN. Avant de lire, le modèle écrit
     * souvent une phrase pour lui-même (« Je regarde d'abord ce que disent les
     * textes », parfois en anglais, parfois « ce message vient de l'interface »
     * — relevé à l'écran sur staging le 11 novembre 2026). L'écran dit déjà
     * l'étape en cours, dans la langue de la personne. Le premier paragraphe
     * d'un tour attend donc de savoir ce qui le suit : une lecture, et il
     * tombe ; un second paragraphe, une conclusion ou la fin du tour, et il
     * part tel quel, jugé par la garde comme le reste. Une réponse n'y perd
     * que l'attente de son premier paragraphe. Et si le modèle demande une
     * lecture après avoir écrit davantage, tout le tour s'oublie
     * (`oublierLeTour`) : la réponse est ce qu'il écrit quand il a fini de lire.
     */
    let preambule: { texte: string; citations: CitationRecue[]; close: boolean } | null = {
      texte: "",
      citations: [],
      close: false,
    };
    const liberer = (): void => {
      if (!preambule) return;
      const tenue = preambule;
      preambule = null;
      garde.ouvrirBloc();
      for (const c of tenue.citations) garde.recevoirCitation(c);
      envoyerTexte(garde.recevoirTexte(tenue.texte));
      if (tenue.close) fermer();
    };
    const fermer = (): void => {
      envoyerTexte(garde.fermerBloc().aEmettre);
    };
    const texteDuModele = (t: string): void => {
      if (!preambule) {
        envoyerTexte(garde.recevoirTexte(t));
        return;
      }
      preambule.texte += t;
      // Un second paragraphe commence : ce n'était pas une annonce.
      if (SECOND_PARAGRAPHE.test(preambule.texte)) liberer();
    };
    try {
      for await (const ev of client(requete)) {
        assembleur.recevoir(ev);
        const i = ev.index;
        if (ev.type === "content_block_start" && typeof i === "number") {
          if (ev.content_block?.type === "text") {
            blocsDeTexte.add(i);
            // Un second bloc de texte : le premier n'annonçait pas un outil.
            if (preambule?.close) liberer();
            if (!preambule) garde.ouvrirBloc();
          } else if (ev.content_block?.type === "server_tool_use") {
            // Une recherche lancée chez le fournisseur : une lecture comme une
            // autre — l'annonce tombe, l'étape s'affiche, et elle se compte.
            if (preambule?.texte.trim()) annoncesTues += 1;
            preambule = null;
            outilsAppeles.push(RECHERCHE_WEB);
            etape(RECHERCHE_WEB, "debut");
          } else if (ev.content_block?.type === "web_search_tool_result") {
            etape(RECHERCHE_WEB, "fin");
            // Des résultats : une liste. Une erreur du fournisseur est un objet, et ne compte pas.
            const pages = (ev.content_block as { content?: unknown }).content;
            if (Array.isArray(pages)) garde.consulterInternet(pages);
          } else if (ev.content_block?.type === "tool_use") {
            const nom = String((ev.content_block as { name?: string }).name);
            if (preambule && !SUITES_D_UNE_REPONSE.has(nom)) {
              if (preambule.texte.trim()) annoncesTues += 1;
              preambule = null;
            } else liberer();
            etape(nom, "debut");
          }
        } else if (
          ev.type === "content_block_delta" &&
          typeof i === "number" &&
          blocsDeTexte.has(i)
        ) {
          if (ev.delta?.type === "text_delta") {
            texteDuModele(filtre.passer(ev.delta.text ?? ""));
          } else if (ev.delta?.type === "citations_delta" && ev.delta.citation) {
            if (preambule) preambule.citations.push(ev.delta.citation);
            else garde.recevoirCitation(ev.delta.citation);
          }
        } else if (
          ev.type === "content_block_stop" &&
          typeof i === "number" &&
          blocsDeTexte.has(i)
        ) {
          texteDuModele(filtre.vider());
          if (preambule) preambule.close = true;
          else fermer();
        }
      }
      // Le tour finit sans lecture : ce qui attendait était la réponse.
      liberer();
    } catch (e) {
      const m = assembleur.message();
      await journaliserClaude(api, {
        tenantId: q.tenantId,
        agent: AGENT_ASSISTANT,
        modele: choix.modele,
        usage: m.usage,
        latencyMs: maintenant() - debutAppel,
        erreur: e instanceof Error ? e.message : String(e),
        coupe: coupeEnCours(m, e),
      });
      if (tour === 0 && !texteMontre && suivantPossible)
        throw new PanneAvantLePremierMot(
          String(e),
          conversationId,
          remplacant?.fournisseur ?? "anthropic",
        );
      interrompue = e instanceof Error ? e.message : String(e);
      break;
    }

    const m = assembleur.message();
    modeleRendu = m.model ?? choix.modele;
    await journaliserClaude(api, {
      tenantId: q.tenantId,
      agent: AGENT_ASSISTANT,
      modele: choix.modele,
      usage: m.usage,
      latencyMs: maintenant() - debutAppel,
      erreur: null,
      coupe: false,
    });
    usageTotal = {
      entree: usageTotal.entree + m.usage.entree,
      sortie: usageTotal.sortie + m.usage.sortie,
      cacheLu: usageTotal.cacheLu + m.usage.cacheLu,
      cacheEcrit: usageTotal.cacheEcrit + m.usage.cacheEcrit,
    };
    const cout = coutDeLAppel(choix.modele, m.usage, configuration.tarifs);
    coutTotal = coutTotal === null || cout === null ? null : coutTotal + cout;

    // Le fournisseur a suspendu un tour long (une recherche en cours) : on le
    // lui rend tel quel, et il reprend où il en était.
    if (m.stopReason === "pause_turn") {
      messages.push({ role: "assistant", content: tourARenvoyer(m.content) });
      continue;
    }
    if (ARRETS_QUI_COUPENT.has(m.stopReason ?? "")) {
      const entames = m.content
        .filter((b) => b.type === "tool_use")
        .map((b) => String((b as { name?: string }).name));
      // Coupé pendant une lecture : ce qui la précède n'était pas une réponse.
      if (entames.some((nom) => !SUITES_D_UNE_REPONSE.has(nom))) garde.oublierLeTour();
      // Coupé pendant sa conclusion : la réponse, elle, est entière.
      coupee = !entames.includes(CONCLURE_REPONSE.name) || garde.texteEmis() === "";
      break;
    }
    if (m.stopReason !== "tool_use") {
      // Seulement un tour fini proprement et qui ne porte que du texte : un
      // tour coupé au milieu d'un outil ne se renvoie pas au modèle.
      const renvoi = tourARenvoyer(m.content);
      const propre =
        m.stopReason === "end_turn" &&
        renvoi.some((b) => b.type === "text") &&
        renvoi.every((b) => b.type === "text" || estUneReflexion(b));
      const demande = propre ? reprendre(tour, m.content) : null;
      if (demande !== null) {
        messages.push({ role: "assistant", content: renvoi });
        messages.push({ role: "user", content: [{ type: "text", text: demande }] });
        continue;
      }
      dernierTour = propre ? m.content : null;
      break;
    }

    const appels = m.content.filter((b) => b.type === "tool_use") as Array<{
      id: string;
      name: string;
      input: unknown;
    }>;
    /*
     * LE DROIT VA AU MODÈLE DES QUESTIONS DIFFICILES. Constat du 28 décembre 2026 :
     * la même question fiscale, écrite avec d'autres chiffres, tombait sur l'un ou
     * l'autre modèle selon sa longueur, et le modèle courant se trompait. Aucune
     * liste de mots ne reconnaît une question de droit ; le modèle qui la lit, si,
     * puisqu'il demande le conseil fiscal. Il passe alors la main, avant que la
     * lecture ne se paie : l'autre reprend le fil au même point, avec SES outils, et
     * choisit lui-même ce qu'il demande et à quelle date.
     */
    if (
      !remplacant &&
      !choix.difficile &&
      reglage.modele_difficile !== choix.modele &&
      appels.some((a) => a.name === CONSEIL_FISCAL)
    ) {
      garde.oublierLeTour();
      etape(CONSEIL_FISCAL, "fin");
      choix = leModeleDifficile(reglage, "droit");
      outils = outilsOfferts();
      tour -= 1;
      continue;
    }
    // Le modèle demande une lecture : ce qu'il a écrit dans ce tour n'était pas
    // sa réponse. On l'oublie avant de poser quoi que ce soit d'autre.
    if (appels.some((a) => !SUITES_D_UNE_REPONSE.has(a.name))) garde.oublierLeTour();
    const resultats: unknown[] = [];
    let conclusionIllisible = false;
    // Les lectures demandées ensemble se font ensemble ; leurs résultats se rangent dans l'ordre des
    // appels, qui est celui des citations. Aucune ne rejette : un échec est un résultat.
    const lectures = new Map<string, ReturnType<typeof executerOutil>>();
    for (const appel of appels) {
      if (appel.name === CONCLURE_REPONSE.name) {
        const lue = lireLaConclusion(appel.input);
        if (lue) conclusion = lue;
        else conclusionIllisible = true;
        resultats.push({
          type: "tool_result",
          tool_use_id: appel.id,
          ...(lue
            ? { content: "Conclusion enregistrée." }
            : {
                content:
                  "Conclusion illisible : rappelle conclure_reponse avec exactement les champs demandés.",
                is_error: true,
              }),
        });
        continue;
      }
      /*
       * UN OUTIL NE SE RAPPELLE PAS POUR RIEN. Mesuré le 11 novembre 2026 : le
       * modèle rappelait parfois le même outil avec la même demande, ou le
       * conseil fiscal quatre fois de suite, et écrivait sa réponse à chaque
       * tour — la personne lisait la même réponse deux à quatre fois. Le même
       * appel ne s'exécute donc qu'une fois par réponse, et le conseil fiscal
       * au plus `conseils_max` fois, lu en base.
       */
      const cleDAppel = `${appel.name}:${JSON.stringify(appel.input)}`;
      const conseilsFaits = outilsAppeles.filter((n) => n === CONSEIL_FISCAL).length;
      const dejaFait = appelsFaits.has(cleDAppel);
      if (dejaFait || (appel.name === CONSEIL_FISCAL && conseilsFaits >= reglage.conseils_max)) {
        // L'écran a montré « je consulte… » : sans cette fin, l'étiquette restait.
        etape(appel.name, "fin");
        resultats.push({
          type: "tool_result",
          tool_use_id: appel.id,
          content: dejaFait
            ? "Tu as déjà ce résultat dans cette réponse. Ne rappelle pas cet outil : réponds maintenant avec ce que tu as, sans répéter ce que tu as déjà écrit."
            : "Tu as atteint le nombre de consultations de cette réponse : cette règle n'a pas été lue. Réponds avec ce que tu as, et dis quel point de la question tu n'as pas pu lire.",
        });
        continue;
      }
      appelsFaits.add(cleDAppel);
      outilsAppeles.push(appel.name);
      lectures.set(appel.id, executerOutil(ctx, appel.name, appel.input));
      resultats.push(null);
    }
    for (const [i, appel] of appels.entries()) {
      const lecture = lectures.get(appel.id);
      if (!lecture) continue;
      const r = await lecture;
      etape(appel.name, "fin");
      if (!r.ok) {
        resultats[i] = {
          type: "tool_result",
          tool_use_id: appel.id,
          content: r.erreur,
          is_error: true,
        };
        continue;
      }
      const dejaRemis = new Set(garde.toutesLesSources().map(empreinteDUnTexte));
      for (const s of r.sources) garde.ajouterSource(s);
      // Le corpus, consulté, n'a pas répondu : Malica répond quand même, et ce
      // qu'elle chiffre de mémoire se range sous ses connaissances (M-9).
      if (
        configuration.sansTexte === "marquer" &&
        r.sources.some((s) => s.cle.startsWith("malica:conseil:refus:"))
      ) {
        garde.admettreDeMemoire(
          message(q.locale, "pme.assistant.source.connaissances"),
          configuration.unitesMarquables,
        );
      }
      /*
       * LE VISUEL S'AFFICHE DE LUI-MÊME. Il fallait jusqu'ici que le modèle le
       * demande, sur la foi d'une ligne ajoutée à son tour (« un visuel est
       * disponible… »). Mesuré le 11 novembre 2026, sur trois passes : cette
       * ligne, lue comme un message, faisait écrire au modèle une phrase sur
       * elle (parfois en anglais), le faisait répondre en français à une
       * question en arabe, et lui faisait écrire sa réponse deux fois, avant
       * puis après le visuel. Un outil du dossier qui rend un tableau ou un
       * graphique a été appelé pour cette question : son visuel se pose donc
       * là où Malica en est, sans rien demander au modèle.
       */
      for (const v of r.visuels ?? []) {
        if (montres.has(v.cle)) continue;
        montres.add(v.cle);
        const place = { ...v.bloc, apres: garde.texteEmis().length };
        blocs.push(place);
        // En attente de la conclusion, le bloc attend aussi : une réponse
        // retenue ne montre que son message de relecture.
        if (!enAttente) emettre({ type: "bloc", bloc: place });
      }
      resultats[i] = {
        type: "tool_result",
        tool_use_id: appel.id,
        content: r.sources.map((s) =>
          blocDeRecherche(
            s.genre === "article" && s.article && dejaRemis.has(empreinteDUnTexte(s))
              ? { ...s, texte: TEXTE_DEJA_REMIS }
              : s,
          ),
        ),
      };
      for (const p of r.propositions ?? []) {
        propositions.push(p);
        // En attente de la conclusion, le bouton attend aussi : une réponse
        // retenue ne montre rien d'autre que son message de relecture.
        if (!enAttente) emettre({ type: "proposition", proposition: p });
      }
      if (r.activite)
        activites.set(
          `${r.activite.tenantId}:${r.activite.origine}:${r.activite.code}`,
          r.activite,
        );
      if (r.coutUsd !== undefined) {
        coutTotal = coutTotal === null || r.coutUsd === null ? null : coutTotal + r.coutUsd;
      }
    }
    if (appels.every((a) => a.name === CONCLURE_REPONSE.name)) {
      const demande = reprendre(tour, null);
      if (demande !== null) {
        messages.push({ role: "assistant", content: tourARenvoyer(m.content) });
        messages.push({
          role: "user",
          content: appels.map((a) => ({
            type: "tool_result",
            tool_use_id: a.id,
            content: demande,
            is_error: true,
          })),
        });
        continue;
      }
      const reponseEcrite = garde.texteEmis().trim() !== "";
      // La conclusion seule, et lisible : la réponse est finie, rien à renvoyer.
      if (!conclusionIllisible && (reponseEcrite || !conclutApres())) break;
      /*
       * UNE RÉPONSE ÉCRITE NE SE REPREND PAS. Relancé pour une conclusion mal
       * formée, le modèle qui réfléchit reparlait (« ma réponse est complète
       * ci-dessus »). Sa conclusion lui est demandée à part, hors de l'écran.
       */
      if (reponseEcrite && conclutApres()) {
        dernierTour = m.content.filter((b) => b.type !== "tool_use");
        break;
      }
      /*
       * RIEN N'EST ARRIVÉ À LA PERSONNE. Ce qu'un modèle qui réfléchit écrit avant
       * un outil revient comme une réflexion : la réponse est perdue, et lui la
       * croit donnée. On le lui dit, et il l'écrit.
       */
      if (!reponseEcrite && conclutApres()) {
        conclusion = null;
        resultats.length = 0;
        for (const a of appels) {
          resultats.push({
            type: "tool_result",
            tool_use_id: a.id,
            content: REPONSE_NON_RECUE,
            is_error: true,
          });
        }
      }
    }
    messages.push({ role: "assistant", content: tourARenvoyer(m.content) });
    messages.push({
      role: "user",
      content:
        // Une réponse déjà écrite, suivie d'une action proposée, ne se fait pas récrire.
        tour === reglage.iterations_max - 2 && garde.texteEmis().trim() === ""
          ? [...resultats, { type: "text", text: LECTURES_FINIES }]
          : resultats,
    });
    // Les résultats viennent d'arriver, en français : c'est le moment où la
    // langue de la réponse se perdait. La consigne d'opérateur le redit ici.
    if (rappelDeLangue) messages.push({ role: "system", content: rappelDeLangue });
  }

  /*
   * LA MEILLEURE DES DEUX. La réponse récrite l'emporte si elle est arrivée au bout et a perdu moins
   * de phrases que la première ; sinon la première, amputée mais vraie, reste celle qui se lit.
   */
  const mise = premiere as PremiereReponse | null;
  if (mise !== null) {
    const recrite =
      garde.texteEmis() !== "" &&
      interrompue === null &&
      !coupee &&
      garde.aReprendre().length < mise.version.aReprendre.length;
    if (!recrite) {
      garde.rendre(mise.version);
      conclusion = mise.conclusion;
      interrompue = null;
      coupee = false;
      dernierTour = mise.tour;
    } else if (!enAttente && !texteMontre) montrer(garde.texteEmis());
  }
  if (!enAttente && garde.retirees().length > 0)
    // Le nombre seulement : la phrase retirée porte le chiffre sans source.
    emettre({ type: "retire", nombre: garde.retirees().length });

  /*
   * LA CONCLUSION DEMANDÉE. Mesuré le 11 novembre 2026 sur le vrai modèle : cinq
   * réponses générales sur huit finissaient sans `conclure_reponse`. Leur portée
   * restait « incertaine », et sous mandat une explication de l'inflation
   * partait en relecture chez le comptable. Quand un cabinet peut relire et que
   * le modèle n'a pas conclu, on la lui demande une fois, outil imposé. S'il ne
   * la rend pas, la réponse n'a pas de domaine : elle reste privée.
   */
  if (
    conclusion === null &&
    dernierTour !== null &&
    !interrompue &&
    garde.texteEmis() !== "" &&
    // Un cabinet peut relire ; ou bien le modèle n'a pas pu conclure dans son
    // tour et vient de consulter le droit, pour une personne du dossier.
    (cabinetPeutRelire ||
      (conclutApres() &&
        contexte?.appelantMembre === true &&
        outilsAppeles.includes(CONSEIL_FISCAL)))
  ) {
    const assembleur = new Assembleur();
    const debutAppel = maintenant();
    try {
      for await (const ev of client({
        model: choix.modele,
        max_tokens: reglage.sortie_max_jetons,
        output_config: { effort: choix.effort },
        // Le modèle qui réfléchit n'accepte ni réflexion coupée ni outil imposé : la demande
        // reprend mot pour mot celle de sa réponse, déjà en cache, et il écrit sa conclusion.
        thinking: { type: conclutApres() ? choix.reflexion : "disabled" },
        cache_control: { type: "ephemeral" },
        tools: outils,
        tool_choice: conclutApres()
          ? { type: "none" }
          : { type: "tool", name: CONCLURE_REPONSE.name },
        system,
        messages: [
          ...messages,
          { role: "assistant", content: sansReflexion(tourARenvoyer(dernierTour)) },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: conclutApres() ? DEMANDE_DE_CONCLUSION_ECRITE : DEMANDE_DE_CONCLUSION,
              },
            ],
          },
        ],
      })) {
        assembleur.recevoir(ev);
      }
      const m = assembleur.message();
      await journaliserClaude(api, {
        tenantId: q.tenantId,
        agent: AGENT_ASSISTANT,
        modele: choix.modele,
        usage: m.usage,
        latencyMs: maintenant() - debutAppel,
        erreur: null,
        coupe: false,
      });
      usageTotal = {
        entree: usageTotal.entree + m.usage.entree,
        sortie: usageTotal.sortie + m.usage.sortie,
        cacheLu: usageTotal.cacheLu + m.usage.cacheLu,
        cacheEcrit: usageTotal.cacheEcrit + m.usage.cacheEcrit,
      };
      const cout = coutDeLAppel(choix.modele, m.usage, configuration.tarifs);
      coutTotal = coutTotal === null || cout === null ? null : coutTotal + cout;
      const appel = m.content.find(
        (b) => b.type === "tool_use" && (b as { name?: string }).name === CONCLURE_REPONSE.name,
      ) as { input: unknown } | undefined;
      const lue = lireLaConclusion(appel ? appel.input : conclusionEcrite(m.content));
      if (lue) conclusion = lue;
    } catch (e) {
      // La demande a échoué : la portée reste incertaine, et la réponse est
      // relue. L'échec se journalise — un appel payant ne disparaît pas.
      const m = assembleur.message();
      await journaliserClaude(api, {
        tenantId: q.tenantId,
        agent: AGENT_ASSISTANT,
        modele: choix.modele,
        usage: m.usage,
        latencyMs: maintenant() - debutAppel,
        erreur: e instanceof Error ? e.message : String(e),
        coupe: coupeEnCours(m, e),
      }).catch(() => undefined);
    }
  }

  /* ------------------------------------------------------------ la fin */
  // Ce que la réponse doit à un texte, à internet ou à la mémoire de Malica se lit dans ses sources,
  // avec l'état du texte ce jour-là : rien ne s'ajoute à ses mots que ce qui l'a interrompue.
  const dite = garde.texteEmis();
  const ajouts: string[] = [];
  if (interrompue) {
    ajouts.push(
      message(q.locale, dite ? "pme.assistant.interrompue" : "pme.assistant.indisponible"),
    );
  } else if (coupee) {
    ajouts.push(message(q.locale, "pme.assistant.coupee"));
  } else if (!dite) {
    ajouts.push(message(q.locale, "pme.assistant.vide"));
  }
  const reponseComplete = [dite, ...ajouts].filter(Boolean).join("\n\n");

  /*
   * La relecture. La règle est celle d'`askMalica`, appliquée à ce que le
   * modèle a conclu (ou à la portée incertaine, s'il n'a pas conclu). Une
   * réponse vide n'a rien à faire relire.
   */
  // Un chiffre « non vérifié » part chez le comptable quelle que soit la portée
  // que le modèle a conclue — mais jamais hors des domaines qui se partagent.
  const nonVerifie = garde.marquees().length > 0;
  const domaine = conclusion?.domaine ?? null;
  const aRelire =
    dite !== "" &&
    (doitEtreRelue(conclusion ?? SANS_CONCLUSION, contexte) ||
      (nonVerifie && cabinetPeutRelire && sePartageAvecLaComptabilite(domaine, contexte)));
  const retenue = enAttente && aRelire;
  const sourcesCitees = garde.sourcesCitees();
  // « Je n'ai pas trouvé ce point dans les textes » ne se dit pas sous une réponse qui en cite.
  const citeDesTextes = articlesCites(sourcesCitees).length > 0;
  const deposerAuCabinet = async (): Promise<void> => {
    const c = conclusion ?? SANS_CONCLUSION;
    const articles = articlesCites(sourcesCitees);
    await api.rpc<{ id: string; cabinetId: string }>("conseil", "creer", [
      {
        tenantId: q.tenantId,
        conversationId,
        question: q.question,
        reponse: reponseComplete,
        sources: articles,
        // Comme `lireReponseDeConseil` : sans article cité, un avis vaut zéro.
        // Un chiffre « non vérifié » est la raison même de l'envoi : la réponse
        // n'arrive jamais au cabinet comme certaine, et le doute le lui dit.
        certitude: nonVerifie
          ? 0
          : !c.conseil
            ? 1
            : articles.length === 0
              ? 0
              : Math.round(c.certitude * 100) / 100,
        doute: nonVerifie
          ? [
              c.conseil ? c.doute : null,
              message(
                q.locale,
                citeDesTextes
                  ? "pme.conseil.douteNonVerifieAvecTextes"
                  : "pme.conseil.douteNonVerifie",
              ),
            ]
              .filter(Boolean)
              .join(" ")
          : c.conseil
            ? c.doute
            : null,
        canal: "conversation",
        theme: c.conseil ? c.theme : null,
        domaine,
        langue: q.locale,
        statut: "en_attente",
      },
    ]);
  };
  /*
   * « ANNONCER » (décision du dirigeant, 11 novembre 2026) : la réponse part entière à la personne, et
   * une copie entre dans la file du cabinet. Le 30 décembre 2026, il en a ôté la phrase : l'écran le
   * dit par l'état du geste « Demander l'avis », pas la réponse. Si la file la refuse, la réponse
   * reste, et le geste reste ouvert.
   */
  // Vrai seulement si la file a reçu la réponse : l'écran en ferme « Demander l'avis ».
  let deposee = false;
  let reponse = reponseComplete;
  if (retenue) {
    // Une réponse retenue qui ne pourrait pas entrer dans la file serait
    // perdue : cet échec-là remonte, comme dans `askMalica`.
    await deposerAuCabinet();
    deposee = true;
    reponse = message(q.locale, "pme.conseil.relecture");
    montrer(reponse);
  } else {
    if (enAttente) {
      // La conclusion est connue et la réponse peut partir : d'un bloc.
      montrer(reponse);
      for (const b of blocs) emettre({ type: "bloc", bloc: b });
      for (const p of propositions) emettre({ type: "proposition", proposition: p });
      if (garde.retirees().length > 0) emettre({ type: "retire", nombre: garde.retirees().length });
    } else {
      for (const [k, a] of ajouts.entries()) montrer(dite || k > 0 ? `\n\n${a}` : a);
    }
    if (aRelire)
      deposee = await deposerAuCabinet().then(
        () => true,
        (e: unknown) => {
          console.error(`[assistant] réponse non déposée au cabinet : ${nommerLaCause(e).journal}`);
          return false;
        },
      );
  }

  const latenceTotale = maintenant() - debut;
  const sourcesAffichees: SourceDeLAssistant[] = retenue
    ? []
    : sourcesCitees
        .filter((s) => !s.cle.startsWith("malica:proposition:"))
        // Une source qui ne contient que des consignes au modèle n'a rien à montrer à la personne.
        .filter((s) => s.texte === "" || lisibleParLaPersonne(s.texte).trim() !== "")
        .map((s) => versSourceAffichee(s, dite));
  // Du conseil que rien n'appuie vient de ce que Malica sait : la personne le lit aussi en bas.
  if (sourcesAffichees.length === 0 && !retenue && dite !== "" && conclusion?.conseil)
    sourcesAffichees.push({
      cle: CLE_DES_CONNAISSANCES,
      genre: "connaissances",
      titre: message(q.locale, "pme.assistant.source.connaissances"),
      objetId: null,
    });
  const propositionsAffichees = retenue ? [] : propositions;
  const blocsAffiches = retenue ? [] : blocs;
  const ranger = () =>
    api.rpc<void>("conversations", "ajouter", [
      {
        conversationId,
        question: q.question,
        // Retenue, le fil garde le message de relecture — ce que la PME a lu.
        reponse,
        model: modeleRendu,
        tokensIn: usageTotal.entree + usageTotal.cacheLu + usageTotal.cacheEcrit,
        tokensOut: usageTotal.sortie,
        latencyMs: latenceTotale,
        // Rangées avec la réponse : un fil rouvert réaffiche ses sources et ses
        // propositions (le bouton se rejuge alors contre la porte du circuit).
        sources: sourcesAffichees,
        propositions: propositionsAffichees,
        blocs: blocsAffiches,
        domaine,
        clients: clientsDuFil([...garde.toutesLesSources(), ...historique]),
      },
    ]);
  /*
   * LA RÉPONSE EST DÉJÀ LUE. Si la base refuse de la ranger, une erreur la remplaçait à l'écran. On
   * réessaie une fois ; si le fil ne la garde pas, la personne garde la sienne, et le journal le dit.
   */
  const rangee = await ranger()
    .catch(() => ranger())
    .then(
      () => true,
      (e: unknown) => {
        console.error(`[assistant] réponse non rangée au fil : ${nommerLaCause(e).journal}`);
        return false;
      },
    );
  // Sans rangement, le dernier message du fil est celui d'une AUTRE réponse : il ne se juge pas.
  const dernierMessage = rangee
    ? await api
        .rpc<{ id: string } | null>("conversations", "dernierMessage", [conversationId])
        .catch(() => null)
    : null;
  // La question est rangée : la base y retrouve les mots qui disent l'activité. Un lien manqué ne coûte
  // rien à la réponse, déjà partie.
  for (const a of activites.values())
    await api
      .rpc<boolean>("activites", "relever", [{ ...a, conversationId }])
      .catch((e: unknown) =>
        console.error(`[assistant] activité non reliée : ${nommerLaCause(e).journal}`),
      );
  let titre: string | null = null;
  if (range.length === 0) {
    titre = titreDuFil(q.question);
    await api.rpc<void>("conversations", "renommer", [{ conversationId, titre }]).catch(() => {
      titre = null;
    });
  }

  const fin: FinMesuree = {
    conversationId,
    messageId: dernierMessage?.id ?? null,
    titre,
    reponse,
    sources: sourcesAffichees,
    propositions: propositionsAffichees,
    suggestions: retenue ? [] : suggestionsDeSuite(outilsAppeles, q.locale, conclusion?.suites),
    blocs: blocsAffiches,
    chiffresRetires: retenue ? 0 : garde.retirees().length,
    sansCitations: false,
    auCabinet: deposee,
    partageable: sePartageAvecLaComptabilite(domaine, contexte),
    mesure: {
      modele: modeleRendu,
      repli: remplacant?.genre ?? null,
      motifDuRepli: remplacant ? motif : null,
      latencePremierMotMs: premierMot,
      latenceTotaleMs: latenceTotale,
      coutUsd: coutTotal === null ? null : Math.round(coutTotal * 1_000_000) / 1_000_000,
      outils: outilsAppeles,
      iterations,
      conclusion,
      retenue,
      annoncee: deposee && !retenue,
      nonVerifies: garde.marquees().length,
      annoncesTues,
    },
  };
  emettre({ type: "fin", fin: versLEcran(fin) });
  return fin;
}

/**
 * La conversation entière, repli compris : si Claude tombe avant d'avoir dit un
 * mot, DeepSeek puis Google reprennent la question DANS LA BOUCLE, sur le fil
 * déjà ouvert (« pour ne pas s'arrêter », #274).
 */
export async function converserAvecRepli(
  api: AppelApi,
  dossier: DossierVerifie,
  question: QuestionPosee,
  deps: DependancesDeLAssistant,
  emettre: (ev: EvenementDeLAssistant) => void,
): Promise<FinMesuree> {
  const tombes = new Set<string>();
  let q = question;
  // Chaque tour écarte un fournisseur de la chaîne : la boucle finit.
  for (;;) {
    try {
      return await converser(api, dossier, q, deps, emettre, tombes);
    } catch (e) {
      if (!(e instanceof PanneAvantLePremierMot)) throw e;
      tombes.add(e.tombe);
      q = { ...q, conversationId: e.conversationId };
    }
  }
}

async function repondreParLeRepli(
  q: QuestionPosee,
  deps: DependancesDeLAssistant,
  emettre: (ev: EvenementDeLAssistant) => void,
  debut: number,
  maintenant: () => number,
  motif: MotifDuRepli,
  lettres: LexiqueDesLettres | undefined,
): Promise<FinMesuree> {
  // Le repli ne cite pas en flux : sa réponse entière passe la même garde,
  // contre ce qu'il avait sous les yeux — et AVANT d'être rangée au fil.
  const garde = new GardeDesChiffres(q.question, null, lettres);
  let controlee: string | null = null;
  const garder = (brute: string, sources: SourceConnue[]): string => {
    for (const s of sources) garde.ajouterSource(s);
    garde.jugerTout(brute);
    controlee = garde.texteEmis() || message(q.locale, "pme.assistant.vide");
    return controlee;
  };
  // `askMalica` applique lui-même la relecture du cabinet : retenue, sa réponse
  // EST le message de relecture, et la file a déjà reçu la réponse. Rien n'est
  // déposé une seconde fois ici.
  const r = await deps.repli({ question: q.question, conversationId: q.conversationId, garder });
  emettre({ type: "debut", conversationId: r.conversationId });
  // Un repli qui n'aurait pas appelé `garder` ne montre rien d'incontrôlé :
  // sa réponse passe la garde ici, sans aucune source — toute phrase chiffrée
  // tombe.
  const reponse = controlee ?? garder(r.answer, []);
  const premierMot = maintenant() - debut;
  emettre({ type: "texte", texte: reponse });
  if (garde.retirees().length > 0) emettre({ type: "retire", nombre: garde.retirees().length });
  const retenue = r.retenue === true;
  const fin: FinMesuree = {
    conversationId: r.conversationId,
    messageId: r.messageId,
    titre: r.titre,
    reponse,
    sources: [],
    propositions: [],
    suggestions: retenue ? [] : suggestionsDeSuite([], q.locale),
    blocs: [],
    chiffresRetires: garde.retirees().length,
    sansCitations: !retenue,
    auCabinet: r.auCabinet === true,
    // L'ancienne conversation ne dit pas de quel domaine elle parle : le doute penche du côté privé.
    partageable: r.auCabinet === true,
    mesure: {
      modele: r.model,
      repli: "deepseek",
      motifDuRepli: motif,
      latencePremierMotMs: premierMot,
      latenceTotaleMs: maintenant() - debut,
      coutUsd: null,
      outils: [],
      iterations: 1,
      conclusion: null,
      retenue,
      annoncee: false,
      nonVerifies: 0,
      annoncesTues: 0,
    },
  };
  emettre({ type: "fin", fin: versLEcran(fin) });
  return fin;
}

/** Les deux budgets épuisés : aucun appel, un message honnête, le fil garde l'échange. */
async function sArreter(
  api: AppelApi,
  q: QuestionPosee,
  emettre: (ev: EvenementDeLAssistant) => void,
  debut: number,
  maintenant: () => number,
  motif: MotifDuRepli,
): Promise<FinMesuree> {
  const conversationId =
    q.conversationId ??
    (await api.rpc<{ id: string }>("conversations", "ouvrirNouvelle", [q.tenantId])).id;
  emettre({ type: "debut", conversationId });
  const reponse = message(q.locale, "pme.assistant.arret");
  emettre({ type: "texte", texte: reponse });
  await api.rpc<void>("conversations", "ajouter", [
    { conversationId, question: q.question, reponse, model: null, latencyMs: 0 },
  ]);
  const fin: FinMesuree = {
    conversationId,
    messageId: null,
    titre: null,
    reponse,
    sources: [],
    propositions: [],
    suggestions: [],
    blocs: [],
    chiffresRetires: 0,
    sansCitations: false,
    auCabinet: false,
    partageable: false,
    mesure: {
      modele: null,
      repli: "arret",
      motifDuRepli: motif,
      latencePremierMotMs: maintenant() - debut,
      latenceTotaleMs: maintenant() - debut,
      coutUsd: 0,
      outils: [],
      iterations: 0,
      conclusion: null,
      retenue: false,
      annoncee: false,
      nonVerifies: 0,
      annoncesTues: 0,
    },
  };
  emettre({ type: "fin", fin: versLEcran(fin) });
  return fin;
}
