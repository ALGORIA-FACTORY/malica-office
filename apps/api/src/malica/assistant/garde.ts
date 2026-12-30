/**
 * La garde des chiffres — aucun chiffre ne sort sans sa source.
 *
 * ================================================================ LA RÈGLE
 *
 * Tout chiffre qu'affiche « Parler à Malica » provient d'un outil appelé dans
 * CE tour (la base, le moteur de TVA du Socle, le corpus cité) et porte sa
 * source. Une phrase qui porte un chiffre qu'aucune source ne porte est
 * RETIRÉE, et elle ne passe jamais à l'écran. C'est la règle de R2, transposée
 * à la conversation : un chiffre se relit dans ce qu'on a montré au modèle,
 * jamais dans ce qu'il écrit. La même règle tient déjà le conseil cité
 * (`conseil/cite.ts`, `adosserLesChiffres`) ; on en reprend la lecture des
 * nombres (`lecturesDesNombres`) pour que les deux disent la même chose d'un chiffre.
 *
 * ============================================================ ET LE STREAMING
 *
 * La réponse s'affiche au fil de l'eau, mais une phrase chiffrée ne peut pas
 * partir avant qu'on sache d'où vient son chiffre — la retirer après coup,
 * c'est l'avoir montrée. D'où la règle d'émission, par bloc de texte :
 *
 *   - une phrase COMPLÈTE sans chiffre part aussitôt ;
 *   - dès qu'une phrase porte un chiffre, le bloc est retenu jusqu'à sa fin
 *     (`content_block_stop`), quand ses citations sont toutes arrivées ;
 *   - alors chaque phrase retenue est jugée : elle part avec ses sources, ou
 *     elle est retirée.
 *
 * Claude découpe une réponse citée en blocs courts (un par passage cité) : un
 * bloc retenu l'est le temps d'une phrase ou deux.
 *
 * ======================================== CE QUI ENGAGE, ET CE QUI N'ENGAGE PAS
 *
 * (11 novembre 2026.) Mesurée sur le vrai modèle, la règle « tout chiffre »
 * vidait les réponses générales : « 17 % de 2 450 » sans résultat, une formule
 * de tableur sans la formule, Ibn Khaldoun sans ses dates. R3 interdit à Malica
 * d'émettre une valeur LIANTE ; une année de naissance n'en est pas une.
 *
 * La garde reçoit donc, de la base (`plateforme.assistant_gardes`, réglable,
 * R4), ce qui rend un chiffre liant :
 *   - par le CONTEXTE : la phrase porte une marque (« % », « TND », « taux »,
 *     « facture », « délai »…) — alors tous ses chiffres se jugent ;
 *   - par la FORME : un nombre à décimales, ou un entier à partir d'un seuil
 *     (un montant) — il se juge où qu'il soit.
 * Le reste — une année, un âge, un rang dans une phrase sans marque — passe.
 * Un montant ou un taux écrit en lettres (« quatre mille deux cents dinars ») se juge comme en
 * chiffres, avec les mots de la base (`lettres-en-chiffres.ts`).
 * Une formule de tableur (« =A2*(1+B2) ») n'est pas un chiffre : ses références
 * de cellules et ses constantes ne se jugent pas.
 *
 * Sans règle remise (`null`), la garde juge TOUT chiffre, comme avant : une
 * configuration incomplète retombe du côté strict, jamais du côté permissif.
 *
 * Pur : aucun réseau, aucune base. `garde.test.ts` l'éprouve phrase par phrase.
 */

import {
  lireLeNombreEnLettres,
  type LexiqueDesLettres,
  type MotDeNombre,
} from "@malica/socle/montant-en-lettres";
import { comparable } from "@malica/socle/mot-comparable";
import type { SourceDeLAssistant } from "@malica/socle/ports/assistant";

import { lecturesDesNombres } from "../conseil/cite.ts";
import { enChiffres, JETONS_D_UN_NOMBRE } from "./lettres-en-chiffres.ts";
import { decimalesIso, lisibleParLaPersonne } from "./outils-commun.ts";

/** Une source remise au modèle dans ce tour : ce qu'elle est, et tout son texte. */
export interface SourceConnue extends SourceDeLAssistant {
  /** Tout le texte remis au modèle sous cette source : c'est là qu'un chiffre se relit. */
  texte: string;
  /** Le titre montré à la personne quand celui remis au modèle porte un code ou une version. */
  titreLu?: string;
  /** Les clients d'une comptabilité dont elle tient quelque chose (`clients-du-fil.ts`). */
  clients?: readonly string[];
}

/** Une citation telle que l'API la rend (`search_result_location`). */
export interface CitationRecue {
  type?: string;
  source?: string;
  cited_text?: string;
  search_result_index?: number;
  /** Pour une page trouvée sur internet (`web_search_result_location`). */
  url?: string;
  title?: string | null;
}

/** Ce qui rend un chiffre liant, lu en base (`plateforme.assistant_gardes`). */
export interface RegleDeLaGarde {
  /**
   * Les marques d'une phrase qui engage. Un mot entier (« taux », « ht »), une
   * racine suivie d'un astérisque (« factur* »), ou un signe (« % », « € »).
   * Écrites en minuscules, sans accent.
   */
  marques_liantes: string[];
  /** Un entier à partir de ce seuil se juge toujours : c'est un montant, pas une année. */
  entier_liant_des: number;
}

/** La marque telle qu'elle se cherche : un mot, une racine, ou un signe trouvé tel quel. */
function chercheurDeMarque(marque: string): ((phrase: string) => boolean) | null {
  const m = comparable(marque.trim());
  if (!m) return null;
  const racine = m.endsWith("*");
  const corps = racine ? m.slice(0, -1) : m;
  if (!corps) return null;
  // Latin : aux bornes du mot. Tout autre signe ou écriture (« % », arabe, où
  // l'article se colle au mot) : la simple présence.
  if (!/^[a-z0-9' -]+$/.test(corps)) return (phrase) => phrase.includes(corps);
  const motif = corps.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![a-z0-9])${motif}${racine ? "" : "(?![a-z0-9])"}`);
  return (phrase) => re.test(phrase);
}

/**
 * Une formule de tableur n'affirme aucun chiffre : une ligne qui commence par
 * « = » et nomme une cellule, ou un passage entre accents graves qui en nomme
 * une (« `1+B2` », le morceau qu'on explique) ou n'est que l'unité ou le
 * « pour cent » d'une formule (« `1` », « `/100` »). Hors formule, une
 * référence de cellule (« A2 », « $B$4 ») non plus.
 */
/** Une cellule de tableur nommée entre accents graves : « `B2` », « `$B$2` », « `A2 = 1 000` ». */
const CELLULE_NOMMEE = /`[^`\n]*\$?\b[A-Za-z]{1,3}\$?\d{1,7}\b[^`\n]*`/;

/** Combien de pages montrer quand le modèle n'en a cité aucune. */
const PAGES_MONTREES = 3;

/** Le site d'une adresse http(s), sans « www. » ; vide si ce n'en est pas une. */
function hoteDe(url: string): string {
  if (!/^https?:\/\//i.test(url)) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** La clé de ce que Malica dit de mémoire : une seule source par réponse. */
export const CLE_DES_CONNAISSANCES = "malica:connaissances";

/** Le type d'une citation de page web, tel que l'API le nomme. */
const CITATION_WEB = "web_search_result_location";

/** Une formule de tableur : un signe égal suivi d'un calcul qui nomme une cellule. */
const FORMULE = /(?:^|`|\n)[ \t]*=[^`\n]*\$?\b[A-Za-z]{1,3}\$?\d{1,7}\b/;

/** En deçà, une phrase peut se répéter sans que ce soit une redite (« Oui. », « Voici le détail : »). */
const LONGUEUR_D_UNE_REDITE = 60;

/** La puce ou le numéro qui ouvre une ligne de liste, avec son espace. */
const PUCE = /^[ \t]*(?:[-*•]|\d{1,2}[.)])[ \t]+/;

function sansFormules(texte: string): string {
  const cellule = /\$?[A-Za-z]{1,3}\$?\d{1,7}\b/;
  return texte
    .replace(/`([^`\n]*)`/g, (tout, code: string) =>
      cellule.test(code) || /^[\s()+*/=-]*(?:1|100)[\s()+*/=-]*$/.test(code) ? " " : tout,
    )
    .replace(/^[ \t]*=.*$/gm, (ligne) => (cellule.test(ligne) ? " " : ligne))
    .replace(/(?<![\p{L}\d])\$?[A-Za-z]{1,3}\$?\d{1,7}(?![\p{L}\d.,])/gu, " ");
}

/** « 1234.500 » et « 1234.5 » sont le même montant écrit à deux précisions. */
function canonique(n: string): string {
  return n.includes(".") ? n.replace(/0+$/, "").replace(/\.$/, "") : n;
}

/**
 * Le texte d'une phrase, débarrassé de ce que le markdown y met et qui n'est
 * pas un chiffre : le numéro d'une liste ordonnée (« 1. »), les dièses d'un
 * titre, l'emphase.
 */
function sansBalisage(phrase: string): string {
  return phrase
    .replace(/^\s*\d{1,2}[.)]\s+/gm, "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/[*_`]/g, "");
}

/** Un chiffre écrit, avec ses lectures possibles : « 850,000 » se lit 850000 ou 850. */
type ChiffreEcrit = readonly string[];

/** Un nombre et son multiple en lettres : « 20 millions », « 400 mille », « 200 ألف ». */
const EN_MULTIPLES =
  /(\d+(?:[.,]\d{1,2})?)[ \u00a0\u202f]?(mille|thousand|millions?|milliards?|billions?|ألفا?|آلاف|ملايين|مليون|ملياري?)(?!\p{L})/giu;
const MULTIPLES: ReadonlyArray<[RegExp, number]> = [
  [/^(?:mille|thousand|ألفا?|آلاف)$/i, 1e3],
  [/^(?:millions?|ملايين|مليون)$/i, 1e6],
  [/^(?:milliards?|billions?|ملياري?)$/i, 1e9],
];

const lus = (texte: string): ChiffreEcrit[] =>
  lecturesDesNombres(texte).map((l) => l.map(canonique));

/**
 * La mécanique racontée sans nom d'outil : « l'outil de calcul refuse le nombre sept », « le résultat
 * de l'outil est surprenant », « je vérifie ». L'« outil de production » d'une entreprise n'en est pas ; une phrase
 * qui porte un chiffre dit peut-être le résultat, elle reste.
 */
const MECANIQUE_RACONTEE = [
  /(?<!\p{L})(?:outils? de (?:calcul|recherche)|(?:résultat|réponse|message|refus) de l['’]outil|l['’]outil (?:m['’]a |a )?(?:refus|rend|renvoi|répond|retourn))/iu,
  /^\W*je (?:re)?(?:vérifie|calcule|consulte|relance)(?!\p{L})/iu,
  /\b(?:calculation|calculator|search) tool\b|\btool(?:'s)? (?:result|response|error|refus|return)/iu,
  /^\W*let me (?:re-?)?(?:check|verify|calculate|compute)\b/iu,
  /أداة (?:الحساب|البحث)|نتيجة الأداة/u,
];

/**
 * Les nombres qu'une personne a écrits EN LETTRES : « sept mois », « سبعة أشهر ». Pour le calcul
 * seulement, jamais pour admettre un chiffre dans la réponse : « neuf » est aussi un adjectif, et
 * « un logement neuf » ne donne pas un taux de 9 %. L'opération, elle, se montre à la personne.
 */
export function nombresEnLettres(texte: string, mots: readonly MotDeNombre[]): string[] {
  if (mots.length === 0) return [];
  const lexique = { mots, unites: [] };
  const rendus = new Set<string>();
  // Une ponctuation sépare deux nombres : « trois, quatre » n'est pas sept.
  for (const morceau of texte.split(/[,،;؛:.!?؟()«»"\n]/u)) {
    const jetons = morceau.split(/[\s'’]+/u).filter((j) => j !== "");
    for (let i = 0; i < jetons.length;) {
      const nombre = lireLeNombreEnLettres(jetons.slice(i, i + JETONS_D_UN_NOMBRE), lexique);
      if (nombre) rendus.add(String(nombre.valeur));
      i += nombre?.mots ?? 1;
    }
  }
  return [...rendus];
}

/** Les chiffres d'une phrase, un par écriture, sous leur forme comparable. */
export function chiffresEcrits(phrase: string): ChiffreEcrit[] {
  const texte = sansBalisage(phrase);
  const rendus: ChiffreEcrit[] = [];
  let debut = 0;
  for (const m of texte.matchAll(EN_MULTIPLES)) {
    // « 10 000 mille » ou « 1.200 millions » : un nombre déjà groupé se lit comme avant.
    if (/\d[., \u00a0\u202f]?$/.test(texte.slice(debut, m.index))) continue;
    const facteur = MULTIPLES.find(([forme]) => forme.test(m[2]!))![1];
    const [seul] = lus(m[1]!);
    rendus.push(...lus(texte.slice(debut, m.index)), [
      String(Math.round(Number(seul!.at(-1)) * facteur)),
      ...seul!,
    ]);
    debut = m.index + m[0].length;
  }
  return [...rendus, ...lus(texte.slice(debut))];
}

/** Les nombres d'un texte, sous leur forme comparable, toutes lectures comprises. */
export function chiffresDe(texte: string): string[] {
  return [...new Set(chiffresEcrits(texte).flat())];
}

/** Les textes que Malica n'écrit pas : « 5.000 dinars » y vaut cinq mille. */
const ECRITS_AILLEURS: ReadonlySet<string> = new Set(["article", "parametre", "web"]);

/**
 * Les nombres qu'une source porte. Un outil du dossier écrit toutes les décimales de la devise : « 850,000 »
 * y vaut huit cent cinquante, et le même chiffre lu huit cent cinquante mille n'a pas de source.
 */
export function chiffresDeLaSource(
  s: Pick<SourceDeLAssistant, "genre" | "titre"> & { texte: string },
): string[] {
  // L'identifiant et les consignes d'un outil ne sont pas des chiffres du dossier : les tirets d'un
  // identifiant laissaient passer un « 6 » que la source ne dit nulle part.
  const texte = `${s.titre}\n${lisibleParLaPersonne(s.texte)}`;
  if (ECRITS_AILLEURS.has(s.genre)) return chiffresDe(texte);
  // Une devise sans décimale s'écrit « 850,000 XOF » en anglais, et vaut huit cent cinquante mille.
  const sansAmbiguite = texte.replace(
    /(?<![\d.,])(\d{1,3})[.,](\d{3})(?=[\s\u00a0\u202f]?([A-Z]{3})\b)/g,
    (ecrit, milliers: string, reste: string, devise: string) =>
      decimalesIso(devise) === 0 ? milliers + reste : ecrit,
  );
  return [...new Set(chiffresEcrits(sansAmbiguite).map((l) => l.at(-1)!))];
}

export const porte = (chiffre: ChiffreEcrit, connus: { includes(n: string): boolean }): boolean =>
  chiffre.some((n) => connus.includes(n));

/** Le début d'une source que l'écran montre toujours, et ce qu'il montre en tout. */
const DEBUT_MONTRE = 1500;
const EXTRAIT_MAX = 6000;

/**
 * Ce que l'écran déplie d'une source : son début, puis chaque passage qui porte un chiffre de la
 * réponse et que ce début ne montre pas. Coupé net, l'extrait d'un long article s'arrêtait avant le
 * taux cité (essai réel du 28 décembre 2026) : la personne ouvrait la preuve et n'y trouvait rien.
 */
export function extraitQuiProuve(
  source: Pick<SourceDeLAssistant, "genre">,
  lisible: string,
  reponse: string,
): string {
  if (lisible.length <= DEBUT_MONTRE) return lisible;
  const nombres = (texte: string) => chiffresDeLaSource({ genre: source.genre, titre: "", texte });
  const coupe = lisible.lastIndexOf("\n", DEBUT_MONTRE);
  const debut = lisible.slice(0, coupe > 0 ? coupe : DEBUT_MONTRE);
  const lignes = lisible
    .slice(debut.length)
    .split("\n")
    .filter((l) => l.trim() !== "");
  const montres = new Set(nombres(debut));
  const portes = lignes.map(nombres);
  const retenues = new Set<number>();
  let taille = debut.length;
  for (const lectures of chiffresEcrits(reponse)) {
    if (lectures.some((n) => montres.has(n))) continue;
    const i = portes.findIndex((p) => porte(lectures, p));
    if (i < 0) continue;
    // La ligne d'avant et celle d'après : un article mis en page coupe ses phrases.
    for (const j of [i, i - 1, i + 1]) {
      const ligne = lignes[j];
      if (ligne === undefined || retenues.has(j) || taille + ligne.length > EXTRAIT_MAX) continue;
      retenues.add(j);
      taille += ligne.length + 1;
      for (const n of portes[j]!) montres.add(n);
    }
  }
  let extrait = debut;
  let precedente = -1;
  for (const j of [...retenues].sort((a, b) => a - b)) {
    extrait += `${j === precedente + 1 ? "" : "\n[…]"}\n${lignes[j]}`;
    precedente = j;
  }
  return precedente === lignes.length - 1 ? extrait : `${extrait}\n[…]`;
}

/**
 * Les phrases d'un texte, séparateurs compris (recollées, elles rendent le
 * texte à l'identique). Une fin de phrase est un point final, un point
 * d'exclamation ou d'interrogation (latin ou arabe) suivi d'un blanc, ou un
 * saut de ligne. « art. 49 », « n° 12 », « 1.5 » ne coupent pas.
 */
export function phrasesDe(texte: string): string[] {
  const morceaux: string[] = [];
  const fin = /(?<!\b(?:art|al|n°|cf|M|Mme|ex|p))[.!?؟](?=\s)|\n/gu;
  let debut = 0;
  for (const m of texte.matchAll(fin)) {
    let i = m.index + m[0].length;
    // Les blancs qui suivent appartiennent à la phrase qui se termine.
    while (i < texte.length && /[ \t]/.test(texte[i]!)) i += 1;
    if (i > debut) morceaux.push(texte.slice(debut, i));
    debut = i;
  }
  if (debut < texte.length) morceaux.push(texte.slice(debut));
  return morceaux;
}

/** La dernière fin de phrase complète d'un tampon : tout ce qui précède peut être jugé. */
function finDeLaDernierePhrase(texte: string): number {
  const morceaux = phrasesDe(texte);
  if (morceaux.length === 0) return 0;
  const dernier = morceaux[morceaux.length - 1]!;
  const complet = /([.!?؟]\s+|\n)$/u.test(dernier);
  return complet ? texte.length : texte.length - dernier.length;
}

/**
 * Un nombre immédiatement suivi d'une unité de taux ou de durée. Les unités
 * viennent de la base (`plateforme.assistant_relectures.unites_marquables`) ;
 * un mot se borne à ses limites, un signe (« % ») se lit tel quel.
 */
function chercheurDeMarquables(unites: readonly string[]): RegExp | null {
  const formes = unites
    .map((u) => u.trim())
    .filter((u) => u !== "")
    .map((u) => {
      const sur = u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return /^[\p{L}\p{M}' ]+$/u.test(u) ? `${sur}(?![\\p{L}\\p{M}])` : sur;
    });
  if (formes.length === 0) return null;
  return new RegExp(
    `\\d[\\d\\s\u00a0\u202f]*(?:[.,]\\d+)?[\\s\u00a0\u202f]*(?:${formes.join("|")})`,
    "giu",
  );
}

/** Une particule arabe devant un mot étranger : « الـTVA », « والIRPP ». Un usage, pas une faute. */
const PARTICULE_ARABE = /^[وف]?(?:[بك]?ال|لل|[بكل])?ـ*$/u;

/**
 * UN MOT CASSÉ. Le modèle glisse parfois des lettres latines au milieu d'un mot arabe : le mot ne se
 * lit plus, et personne ne peut deviner la lettre perdue. Un sigle en capitales (« TVA ») accolé à une
 * particule ou à une terminaison arabe, lui, est juste.
 */
export function motCasse(phrase: string): string | null {
  for (const [mot] of phrase.matchAll(/[\p{L}\p{M}]+/gu)) {
    if (!/\p{Script=Arabic}/u.test(mot)) continue;
    const etranger = /[^\p{Script=Arabic}\p{M}ـ]+/u.exec(mot);
    if (!etranger || /^\p{Lu}+$/u.test(etranger[0])) continue;
    const finit = etranger.index + etranger[0].length === mot.length;
    if (finit && PARTICULE_ARABE.test(mot.slice(0, etranger.index))) continue;
    return mot;
  }
  return null;
}

/** Une phrase que la personne n'a pas lue, ou pas pu lire, et ce qui lui manque. */
export interface PhraseAReprendre {
  phrase: string;
  /** Les chiffres qu'aucune source ne porte. */
  chiffres: string[];
  /** Le mot où deux écritures se mêlent. */
  mot: string | null;
}

/** Une source de la réponse, et les places du texte où elle est appelée. */
interface SourceAppelee {
  source: SourceConnue;
  /** Dans le texte émis, croissantes, sans doublon. */
  appels: number[];
}

/**
 * Où poser l'appel d'une source sur un texte qui vient de s'écrire : au bout de sa dernière phrase,
 * avant sa ponctuation finale, et dans la dernière cellule d'une ligne de tableau. `null` quand il
 * n'y a pas de phrase où le poser (le trait d'un tableau, un texte vide).
 */
function placeDeLAppel(texte: string): number | null {
  const ligne = /[^\n]*$/.exec(texte.trimEnd())![0];
  if (/^[\s|:-]*$/.test(ligne)) return null;
  return texte
    .trimEnd()
    .replace(/\s*\|$/, "")
    .replace(/(?<=\S)\s*[.!?؟…:;،,]+$/u, "").length;
}

/** Ce que la garde a retenu d'une première réponse, le temps d'en lire une meilleure. */
export interface VersionDeLaReponse {
  emis: string;
  citees: SourceAppelee[];
  dites: string[];
  retirees: string[];
  marquees: string[];
  aReprendre: PhraseAReprendre[];
}

export interface Jugement {
  /** Ce qui part à l'écran maintenant. */
  aEmettre: string;
  /** Les phrases retirées : un de leurs chiffres n'avait aucune source. */
  retirees: string[];
}

export class GardeDesChiffres {
  /** Dans l'ordre où le modèle les a reçues : l'index est le `search_result_index`. */
  private readonly sources: SourceConnue[] = [];
  private readonly chiffresDeLaQuestion: Set<string>;
  private readonly citees = new Map<string, SourceAppelee>();
  private readonly retireesDuTour: string[] = [];
  private readonly marqueesDuTour: string[] = [];
  /** Le titre des connaissances de Malica, quand un taux de mémoire est admis ; `null` : la phrase est retirée. */
  private deMemoire: string | null = null;
  /** Reconnaît « un nombre suivi d'une unité de taux ou de durée » ; `null` : rien ne se marque. */
  private marquable: RegExp | null = null;
  /** Les noms de la mécanique (outils) : une phrase qui en porte un ne part pas. */
  private tus: string[] = [];
  private readonly tuesDuTour: string[] = [];
  private readonly aReprendreDuTour: PhraseAReprendre[] = [];
  private emis = "";
  /** Une recherche sur internet a rendu des résultats dans cette réponse. */
  private internetConsulte = false;
  /** Les pages que les recherches ont rendues, dans l'ordre. */
  private readonly pagesTrouvees: SourceConnue[] = [];
  /** Les pages d'internet citées, par adresse. */
  private readonly pagesWeb = new Map<string, SourceConnue>();
  /** Où commence, dans ce qui a été dit, le tour en cours — et ce qui l'était avant lui. */
  private debutDuTour = 0;
  private ditesAvantLeTour = new Set<string>();
  private citeesAvantLeTour: SourceAppelee[] = [];
  private marqueesAvantLeTour = 0;
  private retireesAvantLeTour = 0;
  private aReprendreAvantLeTour = 0;
  /** La réponse a donné une formule de tableur. */
  private tableur = false;
  /** Les longues phrases déjà parties dans cette réponse. */
  private readonly dites = new Set<string>();
  private aSeparer = false;

  // Le bloc de texte en cours.
  private tampon = "";
  private emisDuBloc = 0;
  private retenu = false;
  private citationsDuBloc: Array<{ source: SourceConnue; extrait: string }> = [];

  private readonly marques: Array<(phrase: string) => boolean>;
  private readonly entierLiantDes: number | null;

  /** Les nombres de chaque source remise, lus une fois. */
  private readonly nombresLus = new WeakMap<SourceConnue, string[]>();
  private readonly lettres: LexiqueDesLettres;

  constructor(
    question: string,
    regle: RegleDeLaGarde | null = null,
    /** Les mots des nombres et des devises : sans eux, seuls les chiffres se jugent. */
    lettres: LexiqueDesLettres = { mots: [], unites: [] },
  ) {
    this.lettres = lettres;
    // Ce que la personne a écrit elle-même n'est pas une invention de Malica :
    // « ma facture 2417 » se répète sans outil.
    this.chiffresDeLaQuestion = new Set(this.nombresDits(question));
    this.marques = (regle?.marques_liantes ?? [])
      .map(chercheurDeMarque)
      .filter((c): c is (phrase: string) => boolean => c !== null);
    // Sans règle complète : tout chiffre se juge.
    this.entierLiantDes =
      regle && this.marques.length > 0 && Number.isFinite(regle.entier_liant_des)
        ? regle.entier_liant_des
        : null;
  }

  /** Les nombres d'un message, en chiffres comme en lettres. */
  private nombresDits(texte: string): string[] {
    return [...new Set([...chiffresDe(texte), ...chiffresDe(enChiffres(texte, this.lettres))])];
  }

  /** Les nombres qu'une source porte, en chiffres comme en lettres : « quinze pour cent », dans une loi. */
  nombresDeLaSource(source: SourceConnue): string[] {
    const deja = this.nombresLus.get(source);
    if (deja) return deja;
    const enLettres = enChiffres(source.texte, this.lettres);
    const nombres = [
      ...new Set([
        ...chiffresDeLaSource(source),
        ...(enLettres === source.texte
          ? []
          : chiffresDeLaSource({ ...source, titre: "", texte: enLettres })),
      ]),
    ];
    this.nombresLus.set(source, nombres);
    return nombres;
  }

  /** La personne l'a écrit elle-même, ou Malica l'a déjà dit dans ce fil. */
  private ditParLaPersonne(chiffre: ChiffreEcrit): boolean {
    return chiffre.some((n) => this.chiffresDeLaQuestion.has(n));
  }

  /** Les chiffres d'une phrase qui doivent trouver une source (voir l'en-tête). */
  private aJuger(ecrite: string): ChiffreEcrit[] {
    const phrase = enChiffres(ecrite, this.lettres);
    if (this.entierLiantDes === null) return chiffresEcrits(phrase);
    // Une phrase qui nomme une cellule entre accents graves parle du tableur :
    // ses nombres sont des valeurs à saisir ou un exemple (« saisissez le taux
    // dans `B2`, en pourcentage (10 %) ou en décimale (0,10) »), pas un chiffre
    // du dossier ni du droit. Mesuré le 11 novembre 2026 : ces phrases-là
    // tombaient, et l'explication d'une formule sortait amputée.
    if (FORMULE.test(phrase)) this.tableur = true;
    if (CELLULE_NOMMEE.test(phrase)) return [];
    // Et une réponse qui a donné une formule, sans qu'aucun outil ait rien rendu,
    // est une explication de tableur : ni dossier, ni droit. Ses phrases
    // suivantes (« le 3 arrondit aux millimes », « si vous saisissez 19 sans le
    // signe % ») ne citent pas de cellule et tombaient quand même, laissant une
    // formule sans sa phrase. Dès qu'un outil a répondu, la garde redevient entière.
    if (this.tableur && this.sources.length === 0) return [];
    const chiffres = chiffresEcrits(sansFormules(phrase));
    if (chiffres.length === 0) return chiffres;
    const cherchee = comparable(phrase);
    if (this.marques.some((trouve) => trouve(cherchee))) return chiffres;
    const seuil = this.entierLiantDes;
    return chiffres.filter((lectures) =>
      lectures.some((n) => n.includes(".") || Number(n) >= seuil),
    );
  }

  /**
   * Ce que la personne et Malica ont déjà dit dans ce fil peut se redire. La personne qui répond à
   * une question de Malica ne réécrit pas le montant de son premier message. Et chaque chiffre d'une
   * réponse rangée au fil a passé cette même garde, avec sa source, quand elle
   * a été écrite. Relevé à l'écran le 11 novembre 2026 : à « Et le deuxième ? »,
   * posé juste après le classement des fournisseurs, le modèle reprenait le
   * montant sans rappeler l'outil, la phrase tombait, et la personne lisait
   * « je n'ai rien trouvé de sûr à vous répondre ».
   */
  admettreDuFil(messages: readonly string[]): void {
    for (const r of messages) for (const n of this.nombresDits(r)) this.chiffresDeLaQuestion.add(n);
  }

  /**
   * Les noms que la personne ne doit jamais lire — ceux des outils. Mesuré le
   * 11 novembre 2026 : le modèle a écrit en clair « Calling afficher_visuel on
   * that source is what they're asking for ». Une phrase qui porte l'un de ces
   * noms est du raisonnement échappé : elle est tue, sans être comptée parmi
   * les chiffres retirés.
   */
  taire(noms: readonly string[]): void {
    // Seuls les identifiants : « calculer » est aussi un mot de tous les jours.
    this.tus = noms.map((n) => n.trim().toLowerCase()).filter((n) => n.includes("_"));
  }

  private estTue(phrase: string): boolean {
    if (this.tus.length === 0) return false;
    // « afficher\_visuel » : le soulignement échappé du markdown ne cache pas le nom.
    const p = phrase.toLowerCase().replaceAll("\\", "");
    const dite = phrase.trim();
    if (
      !this.tus.some((n) => p.includes(n)) &&
      (/\d/.test(dite) || !MECANIQUE_RACONTEE.some((m) => m.test(dite)))
    )
      return false;
    this.tuesDuTour.push(phrase.replace(/\s+/g, " ").trim());
    return true;
  }

  /** Les phrases tues parce qu'elles nommaient la mécanique. */
  tues(): string[] {
    return [...this.tuesDuTour];
  }

  /**
   * À partir d'ici, un taux ou un délai sans source n'est plus retiré : il part, et la réponse range
   * sa phrase sous une source « Connaissances générales », que la personne ouvre comme les autres.
   * L'agent ne l'appelle que lorsque le corpus, consulté dans ce tour, n'a pas répondu (M-9).
   */
  admettreDeMemoire(titre: string, unites: readonly string[]): void {
    this.deMemoire = titre.trim() || null;
    this.marquable = chercheurDeMarquables(unites);
  }

  /**
   * La phrase peut-elle se dire de mémoire ? Seulement si, une fois ôtés ses taux
   * et ses durées (« 19 % », « 28 jours »), il ne lui reste aucun chiffre sans
   * source. Un montant du dossier ou le résultat d'un calcul fait de tête
   * restent donc retirés (R2, R3) : la mémoire ne couvre que ce que le dirigeant
   * a admis le 11 novembre 2026 — un taux, un délai.
   */
  private seDitDeMemoire(phrase: string): boolean {
    if (!this.deMemoire || !this.marquable) return false;
    const lue = enChiffres(phrase, this.lettres);
    const reste = lue.replace(this.marquable, " ");
    if (reste === lue) return false;
    return this.aJuger(reste).every(
      (n) =>
        this.ditParLaPersonne(n) || this.sources.some((s) => porte(n, this.nombresDeLaSource(s))),
    );
  }

  /** Une source remise au modèle ; rend son `search_result_index`. */
  ajouterSource(source: SourceConnue): number {
    this.sources.push(source);
    return this.sources.length - 1;
  }

  /** Les sources de ce tour, dans l'ordre. */
  toutesLesSources(): readonly SourceConnue[] {
    return this.sources;
  }

  ouvrirBloc(): void {
    this.tampon = "";
    this.emisDuBloc = 0;
    this.retenu = false;
    this.citationsDuBloc = [];
  }

  /**
   * Une citation du bloc en cours. Elle tient si son index désigne une source
   * remise ET si sa clé est celle de cette source — sinon elle tombe (la même
   * relecture que `lireLaReponseCitee`).
   */
  recevoirCitation(c: CitationRecue): boolean {
    if (c.type === CITATION_WEB) return this.recevoirCitationWeb(c);
    const i = c.search_result_index;
    const source = typeof i === "number" && Number.isInteger(i) ? this.sources[i] : undefined;
    if (c.type !== "search_result_location" || !source || c.source !== source.cle) return false;
    this.citationsDuBloc.push({ source, extrait: c.cited_text ?? "" });
    return true;
  }

  /**
   * Une citation d'une page trouvée sur internet. La page devient une source
   * de la réponse, avec son adresse : la personne peut l'ouvrir. Elle n'entre
   * pas dans les sources remises par les outils du dossier — un nombre lu sur
   * internet ne s'emploie donc ni dans un calcul ni dans une autre phrase que
   * celle qui le cite. Seule une adresse http(s) est admise.
   */
  private recevoirCitationWeb(c: CitationRecue): boolean {
    const url = typeof c.url === "string" ? c.url.trim() : "";
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return false;
    let source = this.pagesWeb.get(url);
    if (!source) {
      let hote: string;
      try {
        hote = new URL(url).hostname;
      } catch {
        return false;
      }
      source = {
        cle: `web:${url}`,
        genre: "web",
        titre: (c.title ?? "").trim() || hote,
        objetId: null,
        url,
        texte: "",
      };
      this.pagesWeb.set(url, source);
    }
    const extrait = c.cited_text ?? "";
    source.texte += `${extrait}\n`;
    this.citationsDuBloc.push({ source, extrait });
    return true;
  }

  /** Une recherche sur internet a rendu des résultats pour cette réponse : ses pages. */
  consulterInternet(pages: ReadonlyArray<{ url?: unknown; title?: unknown }> = []): void {
    this.internetConsulte = true;
    for (const p of pages) {
      const url = typeof p.url === "string" ? p.url.trim() : "";
      const hote = hoteDe(url);
      if (!hote || this.pagesTrouvees.some((x) => x.url === url)) continue;
      const titre = typeof p.title === "string" && p.title.trim() ? p.title.trim() : hote;
      this.pagesTrouvees.push({
        cle: `web:${url}`,
        genre: "web",
        titre,
        objetId: null,
        url,
        texte: "",
      });
    }
  }

  /** La réponse s'appuie-t-elle sur internet — une recherche faite, ou une page citée ? */
  citeInternet(): boolean {
    return this.internetConsulte || [...this.citees.values()].some((c) => c.source.genre === "web");
  }

  /** Un morceau de texte du bloc ; rend ce qui peut partir maintenant. */
  recevoirTexte(delta: string): string {
    this.tampon += delta;
    if (this.retenu) return "";
    const jusqua = finDeLaDernierePhrase(this.tampon);
    if (jusqua <= this.emisDuBloc) return "";
    let sortie = "";
    let position = this.emisDuBloc;
    for (const phrase of phrasesDe(this.tampon.slice(this.emisDuBloc, jusqua))) {
      if (this.aJuger(phrase).length > 0) {
        // Une phrase au chiffre liant : tout le reste du bloc attend ses citations.
        this.retenu = true;
        break;
      }
      if (!this.estTue(phrase)) {
        this.releverLeMotCasse(phrase);
        sortie += phrase;
      }
      position += phrase.length;
    }
    this.emisDuBloc = position;
    return this.sortir(sortie);
  }

  /** La fin du bloc : ce qui restait est jugé, phrase par phrase. */
  fermerBloc(): Jugement {
    const reste = this.tampon.slice(this.emisDuBloc);
    const citations = this.citationsDuBloc;
    const jugement = this.juger(reste, citations);
    this.ouvrirBloc();
    const aEmettre = this.sortir(jugement.aEmettre);
    // Un passage cité s'appelle au bout du bloc : c'est la phrase que le modèle vient d'y adosser.
    for (const c of citations) this.appeler(c.source, this.emis);
    return { ...jugement, aEmettre };
  }

  /**
   * Juger un texte entier d'un coup — la réponse d'un modèle de repli, qui
   * n'arrive pas en flux. Mêmes règles, sans citations de bloc.
   */
  jugerTout(texte: string): Jugement {
    const jugement = this.juger(texte, []);
    return { ...jugement, aEmettre: this.sortir(jugement.aEmettre) };
  }

  private juger(
    texte: string,
    citations: ReadonlyArray<{ source: SourceConnue; extrait: string }>,
  ): Jugement {
    let aEmettre = "";
    const retirees: string[] = [];
    /*
     * RECOUDRE CE QU'UNE PHRASE RETIRÉE LAISSE. Mesuré le 11 novembre 2026 : une
     * phrase retirée seule dans son paragraphe laissait deux lignes vides de
     * trop, et une phrase retirée en tête d'une puce emportait la puce — la
     * suite de la ligne restait sans son tiret (« Négociez donnant-donnant. »
     * au milieu d'une liste). Après un retrait en début de ligne, les sauts de
     * ligne qui suivent tombent donc avec lui ; et la puce d'une phrase retirée
     * passe à la phrase qui la suit sur la même ligne.
     */
    let sautsATaire = false;
    let puceEnAttente = "";
    const dejaEmis = this.aSeparer ? `${this.emis}\n\n` : this.emis;
    const garder = (phrase: string): void => {
      this.releverLeMotCasse(phrase);
      // Une longue phrase déjà dite dans cette réponse ne se redit pas : le modèle
      // répète parfois son texte après avoir posé un visuel.
      const cle = phrase.replace(/\s+/g, " ").trim();
      if (cle.length >= LONGUEUR_D_UNE_REDITE) {
        if (this.dites.has(cle)) return;
        this.dites.add(cle);
      }
      aEmettre += puceEnAttente + phrase;
      puceEnAttente = "";
      sautsATaire = false;
    };
    const retirer = (phrase: string): void => {
      retirees.push(phrase.replace(/\s+/g, " ").trim());
      const dit = this.emis + aEmettre;
      const enDebutDeLigne = dit === "" || /\n[ \t]*$/.test(dit);
      puceEnAttente = enDebutDeLigne ? (PUCE.exec(phrase)?.[0] ?? "") : "";
      sautsATaire = enDebutDeLigne;
    };
    for (const phrase of phrasesDe(texte)) {
      if (this.estTue(phrase)) continue;
      if (phrase.trim() === "") {
        // Un saut de ligne : il clôt la ligne de la puce, et ne s'ajoute pas au trou.
        puceEnAttente = "";
        if (!sautsATaire) aEmettre += phrase;
        continue;
      }
      const chiffres = this.aJuger(phrase);
      if (chiffres.length === 0) {
        garder(phrase);
        continue;
      }
      const porteuses = new Map<string, SourceConnue>();
      const sansSource: string[] = [];
      for (const n of chiffres) {
        if (this.ditParLaPersonne(n)) continue;
        // D'abord ce que le bloc cite : la source la plus précise.
        const citee = citations.find((c) =>
          porte(n, this.nombresDeLaSource({ ...c.source, titre: "", texte: c.extrait })),
        );
        if (citee) {
          porteuses.set(citee.source.cle, citee.source);
          continue;
        }
        // Puis toute source remise dans ce tour, titre compris.
        const remise = this.sources.find((s) => porte(n, this.nombresDeLaSource(s)));
        if (remise) {
          porteuses.set(remise.cle, remise);
          continue;
        }
        // Enfin une page d'internet citée par CE bloc. Le fournisseur n'en rend
        // qu'un court extrait, souvent coupé avant le chiffre (essai réel du
        // 11 novembre 2026 : le cours du dollar tombait, phrase après phrase).
        // La citation est posée par son API sur la phrase même : elle suffit à
        // dire d'où vient le chiffre — et la réponse dit qu'il n'est pas vérifié.
        const page = citations.find((c) => c.source.genre === "web");
        if (page) {
          porteuses.set(page.source.cle, page.source);
          continue;
        }
        /*
         * Et, à défaut, la recherche elle-même. Le fournisseur découpe une
         * réponse web en petits blocs, dont certains portent la citation et
         * d'autres non : jugée bloc par bloc, la réponse sortait en lambeaux
         * (essai réel du 11 novembre 2026 : une liste de cours sans ses
         * libellés, une marque au milieu d'une phrase). Dès qu'une recherche
         * sur internet a rendu des résultats, les chiffres de la réponse sont
         * donc tenus pour venir d'internet — et la réponse le dit, en clair,
         * avec ses liens. Ils n'entrent pas pour autant dans les sources des
         * outils : rien ne se calcule dessus (point M-13).
         */
        if (this.internetConsulte) continue;
        sansSource.push(n.at(-1)!);
      }
      if (sansSource.length === 0) {
        garder(phrase);
        for (const s of porteuses.values()) this.appeler(s, dejaEmis + aEmettre);
      } else if (this.deMemoire && this.seDitDeMemoire(phrase)) {
        garder(phrase);
        const dite = phrase.replace(/\s+/g, " ").trim();
        this.marqueesDuTour.push(dite);
        this.appeler(
          {
            cle: CLE_DES_CONNAISSANCES,
            genre: "connaissances",
            titre: this.deMemoire,
            objetId: null,
            texte: this.marqueesDuTour.join("\n"),
          },
          dejaEmis + aEmettre,
        );
      } else {
        retirer(phrase);
        this.aReprendreDuTour.push({
          phrase: phrase.replace(/\s+/g, " ").trim(),
          chiffres: sansSource,
          mot: null,
        });
      }
    }
    this.retireesDuTour.push(...retirees);
    return { aEmettre, retirees };
  }

  /**
   * Un tour nouveau de la boucle d'outils commence : son premier mot montré
   * sera précédé d'un saut de paragraphe, pour que la phrase d'annonce
   * (« Je regarde vos pièces. ») et la réponse ne se collent pas.
   */
  nouveauTour(): void {
    this.aSeparer = this.emis.trim() !== "" && !/\s$/.test(this.emis);
    this.debutDuTour = this.emis.length;
    this.ditesAvantLeTour = new Set(this.dites);
    this.citeesAvantLeTour = this.copieDesCitees();
    this.marqueesAvantLeTour = this.marqueesDuTour.length;
    this.retireesAvantLeTour = this.retireesDuTour.length;
    this.aReprendreAvantLeTour = this.aReprendreDuTour.length;
  }

  /**
   * Ce que le modèle a écrit dans ce tour n'était pas sa réponse : il vient de
   * demander une autre lecture. Mesuré sur quatre séries, le 11 novembre 2026 :
   * il écrivait une réponse, relançait un outil, puis l'écrivait de nouveau —
   * la personne lisait la même chose deux à quatre fois. La réponse est donc
   * ce que Malica écrit quand elle a fini de lire ; ce tour-ci s'oublie.
   */
  oublierLeTour(): void {
    this.emis = this.emis.slice(0, this.debutDuTour);
    this.dites.clear();
    for (const d of this.ditesAvantLeTour) this.dites.add(d);
    this.remettreLesCitees(this.citeesAvantLeTour);
    this.marqueesDuTour.length = this.marqueesAvantLeTour;
    // Une phrase retirée d'un texte oublié ne manque à personne.
    this.retireesDuTour.length = this.retireesAvantLeTour;
    this.aReprendreDuTour.length = this.aReprendreAvantLeTour;
    this.aSeparer = false;
  }

  private releverLeMotCasse(phrase: string): void {
    const mot = motCasse(phrase);
    if (mot)
      this.aReprendreDuTour.push({
        phrase: phrase.replace(/\s+/g, " ").trim(),
        chiffres: [],
        mot,
      });
  }

  /** Les phrases retirées ou cassées de la réponse en cours : le modèle doit les savoir perdues. */
  aReprendre(): PhraseAReprendre[] {
    return [...this.aReprendreDuTour];
  }

  /** Met la réponse de côté et repart d'une page blanche ; les sources reçues, elles, restent. */
  mettreDeCote(): VersionDeLaReponse {
    const version: VersionDeLaReponse = {
      emis: this.emis,
      citees: this.copieDesCitees(),
      dites: [...this.dites],
      retirees: [...this.retireesDuTour],
      marquees: [...this.marqueesDuTour],
      aReprendre: [...this.aReprendreDuTour],
    };
    this.rendre({ emis: "", citees: [], dites: [], retirees: [], marquees: [], aReprendre: [] });
    return version;
  }

  /** Rend la réponse mise de côté : la nouvelle ne valait pas mieux. */
  rendre(version: VersionDeLaReponse): void {
    this.emis = version.emis;
    this.remettreLesCitees(version.citees);
    this.dites.clear();
    for (const d of version.dites) this.dites.add(d);
    this.retireesDuTour.splice(0, Infinity, ...version.retirees);
    this.marqueesDuTour.splice(0, Infinity, ...version.marquees);
    this.aReprendreDuTour.splice(0, Infinity, ...version.aReprendre);
    this.aSeparer = false;
  }

  /** La source est appelée au bout de ce qui vient d'être dit. */
  private appeler(source: SourceConnue, dit: string): void {
    const appels = this.citees.get(source.cle)?.appels ?? [];
    const place = placeDeLAppel(dit);
    if (place !== null && !appels.includes(place)) appels.push(place);
    this.citees.set(source.cle, { source, appels });
  }

  private copieDesCitees(): SourceAppelee[] {
    return [...this.citees.values()].map((c) => ({ ...c, appels: [...c.appels] }));
  }

  private remettreLesCitees(citees: readonly SourceAppelee[]): void {
    this.citees.clear();
    for (const c of citees) this.citees.set(c.source.cle, c);
  }

  /** Ce qui part : le saut de paragraphe dû, puis le texte ; compté dans ce qui a été dit. */
  private sortir(texte: string): string {
    if (!texte) return "";
    const sortie = this.aSeparer ? `\n\n${texte}` : texte;
    this.aSeparer = false;
    this.emis += sortie;
    return sortie;
  }

  /** La réponse telle que la personne l'a lue. */
  texteEmis(): string {
    return this.emis.trim();
  }

  /**
   * Les sources effectivement citées ou portant un chiffre de la réponse, dans l'ordre où le texte
   * les appelle ; celles qu'aucune phrase n'appelle viennent après.
   */
  sourcesCitees(): SourceConnue[] {
    // `texteEmis` ôte les blancs du début : les places se comptent depuis le premier mot lu.
    const blancs = this.emis.length - this.emis.trimStart().length;
    const premier = (s: SourceConnue) => s.appels?.[0] ?? Number.POSITIVE_INFINITY;
    return this.toutesLesCitees()
      .map(({ source, appels }) =>
        appels.length === 0
          ? source
          : { ...source, appels: appels.map((a) => a - blancs).sort((a, b) => a - b) },
      )
      .sort((a, b) => (premier(a) === premier(b) ? 0 : premier(a) - premier(b)));
  }

  private toutesLesCitees(): SourceAppelee[] {
    const citees = this.copieDesCitees();
    if (!this.internetConsulte) return [...citees, ...this.sourcesDesPetitsChiffres(citees)];
    if (citees.some((c) => c.source.genre === "web")) return citees;
    /*
     * Une recherche a nourri la réponse, mais le modèle n'a posé aucune
     * citation (essai réel du 11 novembre 2026 : il écrivait les adresses
     * dans son texte). La personne doit quand même pouvoir ouvrir d'où cela
     * vient : les pages dont l'adresse ou le site figure dans la réponse, ou,
     * à défaut, les premières que la recherche a rendues.
     */
    const dit = this.emis.toLowerCase();
    const nommees = this.pagesTrouvees.filter((p) => {
      const hote = hoteDe(p.url ?? "");
      return dit.includes((p.url ?? "").toLowerCase()) || (hote !== "" && dit.includes(hote));
    });
    const pages = nommees.length > 0 ? nommees : this.pagesTrouvees;
    return [...citees, ...pages.slice(0, PAGES_MONTREES).map((source) => ({ source, appels: [] }))];
  }

  /**
   * Un compte ou une date (« 6 pièces sur 8 », « le 12 décembre ») ne retient pas une phrase, donc ne
   * désignait aucune source : la personne lisait un chiffre du dossier sans rien à ouvrir. On ajoute
   * la source du dossier qui le porte, seulement si tous les chiffres de la phrase s'y retrouvent :
   * un « 3 étapes » ne va pas chercher une pièce au hasard.
   */
  private sourcesDesPetitsChiffres(citees: readonly SourceAppelee[]): SourceAppelee[] {
    const dossier = this.sources
      .filter((s) => !ECRITS_AILLEURS.has(s.genre))
      .map((source) => ({ source, nombres: this.nombresDeLaSource(source) }));
    if (dossier.length === 0) return [];
    const connus = new Set(citees.flatMap((c) => this.nombresDeLaSource(c.source)));
    const cles = new Set(citees.map((c) => c.source.cle));
    const ajoutees: SourceAppelee[] = [];
    let lu = 0;
    for (const phrase of phrasesDe(this.emis)) {
      lu += phrase.length;
      let restent = chiffresEcrits(sansFormules(enChiffres(phrase, this.lettres))).filter(
        (n) => !this.ditParLaPersonne(n) && !porte(n, { includes: (x) => connus.has(x) }),
      );
      const choisies: typeof dossier = [];
      while (restent.length > 0) {
        const portees = (d: (typeof dossier)[number]) =>
          restent.filter((n) => porte(n, d.nombres)).length;
        const meilleure = dossier.reduce((a, b) => (portees(b) > portees(a) ? b : a));
        if (portees(meilleure) === 0) break;
        choisies.push(meilleure);
        restent = restent.filter((n) => !porte(n, meilleure.nombres));
      }
      if (restent.length > 0) continue;
      for (const { source, nombres } of choisies) {
        for (const n of nombres) connus.add(n);
        if (cles.has(source.cle)) continue;
        cles.add(source.cle);
        const place = placeDeLAppel(this.emis.slice(0, lu));
        ajoutees.push({ source, appels: place === null ? [] : [place] });
      }
    }
    return ajoutees;
  }

  retirees(): string[] {
    return [...this.retireesDuTour];
  }

  /** Les phrases dites de mémoire, faute de texte. */
  marquees(): string[] {
    return [...this.marqueesDuTour];
  }
}
