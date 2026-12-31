import { chiffreDouteuxColle } from "@malica/socle/caractere-douteux";
import { enChiffresLatins } from "@malica/socle/chiffres";
import {
  lireLaDateEnLettres,
  type LexiqueDesDates,
  type MotDeDate,
} from "@malica/socle/date-en-lettres";
import { sansMarquesDeSens } from "@malica/socle/marques-de-sens";
import type { LexiqueDesLettres } from "@malica/socle/montant-en-lettres";
import type { DeviseLue } from "@malica/socle/montant-imprime";
import { comparable } from "@malica/socle/mot-comparable";
import type { FieldCitation, PageToken, ReadFlag, TokenRef } from "@malica/socle/ports/malica";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";

import { treillisMontant, type Hypothese } from "./montants.ts";
import type { Lecteur } from "./vision.ts";
import { plageAmputee, TOLERANCE_DE_LIGNE } from "./recoller-les-milliers.ts";
/**
 * Plan de tokens — R2 « zéro hallucination dès la lecture ».
 *
 * Le plan de tokens est la seule vérité de ce qui est écrit sur la pièce.
 * Le modèle de vision ne transcrit jamais un montant : il désigne un token
 * (page + ordinal) déjà présent dans ce plan. Toute valeur émise est ensuite
 * relue depuis le texte du token — jamais depuis la réponse du modèle.
 *
 * Module pur : aucun réseau, aucune base, aucun framework.
 */

export interface CitationBinding {
  zone?: string | null;
  uiField?: string | null;
}

/** Retrouve un token dans le plan. */
function findToken(tokens: readonly PageToken[], ref: TokenRef): PageToken | null {
  return tokens.find((t) => t.page === ref.page && t.ordinal === ref.ordinal) ?? null;
}

/*
 * ================================== CE QUI A ÉTÉ RETIRÉ D'ICI, ET POURQUOI
 *
 * Ce module portait `normalizeAmount`, qui rendait UNE valeur par token. Pour
 * y arriver, il tranchait ce que le papier ne tranche pas : « 2.800 » y était
 * lu 2 800 dinars, par une règle fixe. Sur un ticket, c'est 2,800 dinar — et
 * l'erreur ne se voyait pas, puisque le résultat avait la forme d'un montant.
 *
 * La lecture d'un montant vit désormais dans le lecteur unique du dépôt
 * (`@malica/socle/montant-imprime`, par `treillisMontant`) : elle rend TOUTES
 * les lectures admissibles, et c'est l'arithmétique de la facture qui choisit
 * (`lireMontantDuPlan`, plus bas). Ce qu'elle ne choisit pas est demandé à
 * l'écran plutôt que deviné.
 */

/**
 * Une date existe-t-elle vraiment ?
 *
 * ============================================== POURQUOI CE CONTRÔLE EXISTE
 *
 * La version précédente assemblait les trois nombres sans les vérifier. Un
 * token mal découpé — « 45/13/2026 », ou une date américaine « 12/25/2026 »
 * lue comme jour/mois — produisait « 2026-13-45 » : une chaîne parfaitement
 * conforme au format ISO, donc acceptée par le contrat, et pourtant impossible.
 *
 * Sur un produit fiscal, ce n'est pas un détail de présentation : la date
 * décide de la PÉRIODE DE TVA et du taux applicable. Une date fausse qui passe
 * les contrôles est pire qu'une date absente, qui elle se voit.
 */
function dateReelle(y: string, m: string, d: string): boolean {
  const annee = Number(y);
  const mois = Number(m);
  const jour = Number(d);
  if (mois < 1 || mois > 12 || jour < 1) return false;
  // Le mois 0 du mois suivant : le dernier jour du mois demandé.
  const dernier = new Date(Date.UTC(annee, mois, 0)).getUTCDate();
  return jour <= dernier;
}

/**
 * Comment une date se lit sur une pièce du pack (`ref.conventions_de_date`,
 * `ref.mois_en_lettres`) — rien n'en est écrit ici (R4).
 *
 * ================================================================= POURQUOI
 *
 * Le 4 octobre 2026, une vraie facture portait « Tunis, le 1 septembre 2026 ».
 * Le produit a rendu `null`, le contrat exige la date, et la pièce entière est
 * sortie partielle : aucun nom de mois n'existait alors dans le code de lecture.
 * Ils y ont été écrits, puis ils sont descendus en base (16 novembre 2026) avec
 * l'ordre jour/mois/année et le siècle d'une année à deux chiffres : un autre
 * pack apporte les siens sans fork (R5).
 *
 * L'arabe porte les deux séries de mois : la Tunisie dit « جانفي », « فيفري »,
 * « أوت », là où le Machrek dit « يناير », « فبراير », « أغسطس ». Une facture peut
 * porter l'une ou l'autre, et l'arabe fait foi.
 */
export interface ConventionDeDate {
  /** L'ordre d'une date numérique : jour-mois-année, mois-jour-année, année-mois-jour. */
  readonly ordre: "jma" | "mja" | "amj";
  /** Le siècle d'une année numérique à deux chiffres (20 : « 26 » est 2026) ; nul : refusée. */
  readonly siecleDesAnneesCourtes: number | null;
  /** Une date en lettres peut-elle abréger son année (« 15 mars 26 ») ? */
  readonly anneesCourtesEnLettres: boolean;
  /** Ce qui suit le premier jour du mois en lettres (« 1er », « 1re »). */
  readonly suffixesOrdinaux: readonly string[];
  /** Le numéro de chaque nom de mois, tel qu'il s'imprime. */
  readonly mois: Readonly<Record<string, number>>;
  /**
   * Les ordres qu'une date dont le mois est en lettres peut suivre : jour-mois-année (« 1er
   * juillet 2026 ») et, si le pack l'admet, mois-jour-année (« Jul 1, 2026 »). Absent : jma.
   */
  readonly ordresEnLettres?: readonly ("jma" | "mja")[];
  /**
   * Un jour imprimé sans année (« 01-12 » dans la colonne Date d'un relevé) se lit-il en jour
   * et mois (`ref.conventions_de_date.jours_mois_sans_annee`) ? Il ne devient jamais une date :
   * seul le solveur du relevé lui donne une année, par la date de valeur ou la période.
   */
  readonly joursMoisSansAnnee?: boolean;
  /**
   * Une date écrite en toutes lettres (« le trente juin deux mille vingt-six ») : les nombres
   * du pack (`ref.nombres_en_lettres`) et ses mots des dates (`ref.mots_des_dates`). Absents :
   * une telle date ne se lit pas (elle reste muette, jamais devinée).
   */
  readonly lettres?: {
    readonly nombres: LexiqueDesLettres;
    readonly mots: readonly MotDeDate[];
  };
  /** Les glyphes qu'une OCR rend à la place d'un chiffre (`ref.glyphes_confondus`), en capitale. */
  readonly glyphes: readonly string[];
}

const LEXIQUES_DES_DATES = new WeakMap<ConventionDeDate, LexiqueDesDates>();

/** Le lexique de la date en lettres de la convention ; nul si le pack n'en porte pas. */
export function lexiqueDesDates(convention: ConventionDeDate): LexiqueDesDates | null {
  if (!convention.lettres) return null;
  const deja = LEXIQUES_DES_DATES.get(convention);
  if (deja) return deja;
  const lexique: LexiqueDesDates = {
    mois: convention.mois,
    suffixesOrdinaux: convention.suffixesOrdinaux,
    nombres: convention.lettres.nombres,
    mots: convention.lettres.mots,
  };
  LEXIQUES_DES_DATES.set(convention, lexique);
  return lexique;
}

interface MotifsDeDate {
  readonly mois: ReadonlyMap<string, number>;
  readonly enLettres: RegExp | null;
  /** Mois, jour, année (« jul 1, 2026 ») ; nul si le pack ne l'admet pas. */
  readonly moisDAbord: RegExp | null;
}
const MOTIFS_DE_DATE = new WeakMap<ConventionDeDate, MotifsDeDate>();

const echappe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/*
 * « 1er septembre 2026 », « le 15 mars 2026 ».
 *
 * L'année est exigée sur QUATRE chiffres, sauf si la convention l'admet
 * abrégée. Une date en lettres abrégée — « 15 mars 26 » — est refusée plutôt
 * que rattachée au siècle courant : sur une pièce comptable, choisir un siècle
 * au jugé est une écriture fausse, et la date décide de la période de TVA.
 */
function motifsDe(convention: ConventionDeDate): MotifsDeDate {
  const deja = MOTIFS_DE_DATE.get(convention);
  if (deja) return deja;
  const mois = new Map(Object.entries(convention.mois).map(([nom, n]) => [comparable(nom), n]));
  const noms = [...mois.keys()].sort((a, b) => b.length - a.length).map(echappe);
  const suffixes = convention.suffixesOrdinaux.map((x) => echappe(comparable(x)));
  const annee =
    convention.anneesCourtesEnLettres && convention.siecleDesAnneesCourtes !== null
      ? "(\\d{4}|\\d{2})"
      : "(\\d{4})";
  const ordres = convention.ordresEnLettres ?? ["jma"];
  const suffixe = suffixes.length > 0 ? `(?:${suffixes.join("|")})?` : "";
  // Un mois abrégé peut porter son point (« sept. 30, 2026 »).
  const nom = `(${noms.join("|")})\\.?`;
  const motifs: MotifsDeDate = {
    mois,
    enLettres: ordres.includes("jma")
      ? new RegExp(`(?<!\\d)(\\d{1,2})\\s*${suffixe}\\s+${nom}\\s+${annee}(?!\\d)`)
      : null,
    // Le mois en tête : aucune lettre ni chiffre collé devant lui, aucun nombre avant (« 15
    // mars 12 2026 » n'est pas le 12 mars).
    moisDAbord: ordres.includes("mja")
      ? new RegExp(
          `(?<![\\p{L}\\d])(?<!\\d\\s*)${nom}\\s+(\\d{1,2})${suffixe}\\s*,?\\s+${annee}(?!\\d)`,
          "u",
        )
      : null,
  };
  MOTIFS_DE_DATE.set(convention, motifs);
  return motifs;
}

/**
 * Le jeton est-il le nom d'un mois qui peut ouvrir une date (« Jul », « Sept. ») ? Seulement
 * si le pack lit le mois en tête (`ordresEnLettres` : mja).
 */
export function ouvreUneDateParLeMois(texte: string, convention: ConventionDeDate): boolean {
  const motifs = motifsDe(convention);
  return (
    motifs.moisDAbord !== null && motifs.mois.has(comparable(texte.trim()).replace(/\.$/u, ""))
  );
}

/** L'année écrite sur deux chiffres, rattachée au siècle de la convention ; sinon telle quelle. */
function anneeComplete(y: string, convention: ConventionDeDate): string | null {
  if (y.length !== 2) return y;
  return convention.siecleDesAnneesCourtes === null
    ? null
    : `${convention.siecleDesAnneesCourtes}${y}`;
}

/**
 * Un jour imprimé sans année (« 01-12 », « 1/12 ») lu dans l'ordre de la convention : « MM-JJ »,
 * ou nul. Seulement si la convention l'admet (`joursMoisSansAnnee`) ; jamais une date : l'année
 * ne se devine pas ici (le solveur du relevé la tire de la date de valeur ou de la période).
 */
export function jourMoisSansAnnee(text: string, convention: ConventionDeDate): string | null {
  if (!convention.joursMoisSansAnnee) return null;
  const m = /^(\d{1,2})[-/.](\d{1,2})$/u.exec(text.trim());
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const [jour, mois] = convention.ordre === "jma" ? [a, b] : [b, a];
  if (mois < 1 || mois > 12 || jour < 1 || jour > 31) return null;
  return `${String(mois).padStart(2, "0")}-${String(jour).padStart(2, "0")}`;
}

/**
 * La date lue a-t-elle perdu un caractère ? « Z3/11/2026 » se lit « 3/11/2026 » : une date
 * bien formée, et une autre date. Son premier ou son dernier nombre est douteux quand il peut
 * encore recevoir un chiffre et qu'un glyphe qui en imite un le touche ; un jour à deux
 * chiffres et une année à quatre sont complets (« |12/09/2026 », le filet d'un tableau).
 * L'année courte l'est aussi devant le reste d'une année coupée (« 15/12/20 26 »). La date
 * reste alors vide, donc à vérifier.
 */
function dateAmputee(
  lue: RegExpMatchArray,
  premier: string,
  dernier: string,
  convention: ConventionDeDate,
): boolean {
  const texte = lue.input!;
  const debut = lue.index!;
  const fin = debut + lue[0].length;
  const { avant, apres } = chiffreDouteuxColle(texte, debut, fin, convention.glyphes);
  if (avant && premier.length < 2) return true;
  const anneeEnTete = premier.length === 4;
  if (apres && dernier.length < (anneeEnTete ? 2 : 4)) return true;
  return (
    !anneeEnTete &&
    dernier === String(convention.siecleDesAnneesCourtes) &&
    /^\s+\d{2}(?!\d)/u.test(texte.slice(fin))
  );
}

export function normalizeDate(text: string, convention: ConventionDeDate): string | null {
  // Une facture tunisienne peut porter « ١٥ سبتمبر ٢٠٢٦ ». Les MONTANTS en
  // chiffres arabes, eux, ne se lisent pas au plan : voir `treillisMontant`.
  // Les marques de sens d'un texte arabe ne s'impriment pas (OCR-37) ; les barres et tirets que la couche de
  // texte écrit autrement (« ⁄ », « ∕ », « ／ », le « ٫ » arabe, tirets insécables) se ramènent à la barre, au
  // point et au tiret d'une date. Écrits en échappements : une réécriture de fichier les perd.
  const s = enChiffresLatins(sansMarquesDeSens(text).trim())
    .replace(/[\u2044\u2215\uff0f]/gu, "/")
    .replace(/\u066b/gu, ".")
    .replace(/[\u2010-\u2015\u2212\uff0d]/gu, "-");
  const rendre = (y: string, m: string, d: string): string | null =>
    dateReelle(y, m, d) ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : null;

  /*
   * Le séparateur peut être entouré d'espaces : « ٢٠٢٦ / ١٠ / ٠٧ ». La couche
   * de texte d'un PDF arabe rend chaque série de chiffres en jeton à part, et
   * la plage désignée se relit espacée (jeu synthétique, 31 octobre 2026). Le
   * séparateur reste exigé : l'espace seul ne fait pas une date.
   */
  /*
   * Une date est un TOUT : ni morceau d'une référence (« CEV-26-04-0778 », lue
   * 0778-04-26), ni d'une période (« 05/05-15/05 », lue 2015-05-05) — banc sans IA
   * du 4 novembre 2026, 50/14. Aucun chiffre ne la précède, ni un séparateur collé à
   * une lettre ou un chiffre (« /02/09/2026 », la barre seule d'un « le / », se lit) ;
   * rien ne la prolonge ; ses deux séparateurs sont de la même espèce.
   */
  const iso = s.match(
    /(?<!\d)(?<![\p{L}\d][-/.])(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d|[-/.]\d)/u,
  );
  if (iso)
    return dateAmputee(iso, iso[1]!, iso[4]!, convention)
      ? null
      : rendre(iso[1]!, iso[3]!, iso[4]!);

  // L'ordre est celui du pack. On ne bascule PAS sur mois/jour quand le premier
  // nombre dépasse 12 — ce serait deviner la provenance du document, et une
  // écriture datée au jugé est une écriture fausse. Une date qui n'existe pas
  // est rendue absente, et demandée.
  if (convention.ordre === "amj") {
    const amj = s.match(
      /(?<!\d)(?<![\p{L}\d][-/.])(\d{2})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d|[-/.]\d)/u,
    );
    const y = amj ? anneeComplete(amj[1]!, convention) : null;
    if (!amj || !y || dateAmputee(amj, y, amj[4]!, convention)) return null;
    return rendre(y, amj[3]!, amj[4]!);
  }
  const num = s.match(
    /(?<!\d)(?<![\p{L}\d][-/.])(\d{1,2})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{4}|\d{2})(?!\d|[-/.]\d)/u,
  );
  if (num) {
    const y = anneeComplete(num[4]!, convention);
    if (y === null || dateAmputee(num, num[1]!, num[4]!, convention)) return null;
    return convention.ordre === "jma" ? rendre(y, num[3]!, num[1]!) : rendre(y, num[1]!, num[3]!);
  }

  const motifs = motifsDe(convention);
  const lettres = motifs.enLettres ? comparable(s).match(motifs.enLettres) : null;
  if (lettres) {
    const y = anneeComplete(lettres[3]!, convention);
    const m = motifs.mois.get(lettres[2]!);
    if (!y || !m || dateAmputee(lettres, lettres[1]!, lettres[3]!, convention)) return null;
    return rendre(y, String(m), lettres[1]!);
  }
  const moisDAbord = motifs.moisDAbord ? comparable(s).match(motifs.moisDAbord) : null;
  if (moisDAbord) {
    const y = anneeComplete(moisDAbord[3]!, convention);
    const m = motifs.mois.get(moisDAbord[1]!);
    return y && m ? rendre(y, String(m), moisDAbord[2]!) : null;
  }

  // Toute en lettres (« trente juin deux mille vingt-six ») : le texte ENTIER doit être lu.
  const lexique = lexiqueDesDates(convention);
  const mots = s.split(/\s+/u).filter((m) => m !== "");
  const enMots = lexique ? lireLaDateEnLettres(mots, lexique) : null;
  if (enMots && enMots.mots === mots.length)
    return rendre(String(enMots.annee), String(enMots.mois), String(enMots.jour));

  return null;
}

/**
 * La citation d'une plage de tokens : ce que l'écran surligne, et à quel titre.
 *
 * ============================================= POURQUOI UNE PLAGE, ET NON UN TOKEN
 *
 * Elle ne prenait qu'un token, et perdait donc `ordinalEnd`. Trois
 * conséquences, trouvées le 5 octobre 2026 :
 *
 *   — l'écran surlignait « 2 » d'un montant imprimé « 2 800,000 » : il montrait
 *     à la personne un chiffre qui n'était pas celui qu'on lui annonçait ;
 *   — la relecture d'audit ne pouvait pas retrouver la valeur à partir de sa
 *     citation, ce qui est exactement ce que R2 promet ;
 *   — `analyse.ts` annonçait en commentaire réassembler les tokens cités d'un
 *     champ — un `join(" ")` qui ne joignait jamais rien, faute de second token.
 *
 * Le cadre rendu est l'UNION des tokens de la plage. Pour un token seul, c'est
 * son cadre, et `ordinalEnd` reste absent : une plage d'un token n'est pas une
 * plage, et la citation ne doit pas prétendre le contraire.
 */
function citer(
  plage: readonly PageToken[],
  field: string,
  role: "montant" | "date" | "texte",
  zone?: string | null,
  binding?: CitationBinding,
): FieldCitation {
  const premier = plage[0]!;
  const dernier = plage[plage.length - 1]!;
  return {
    field,
    page: premier.page,
    ordinal: premier.ordinal,
    ...(plage.length > 1 ? { ordinalEnd: dernier.ordinal } : {}),
    zone: binding?.zone ?? zone ?? null,
    ui_field: binding?.uiField ?? field,
    ui_role: role,
    bbox: dansLaVue(
      {
        x0: Math.min(...plage.map((t) => t.x0)),
        y0: Math.min(...plage.map((t) => t.y0)),
        x1: Math.max(...plage.map((t) => t.x1)),
        y1: Math.max(...plage.map((t) => t.y1)),
      },
      premier.versLaPhoto,
    ),
  };
}

/**
 * Le cadre cité, porté de la page que l'OCR a lue (redressée, remise d'aplomb) dans l'image
 * que l'écran montre : ses quatre coins passent par l'homographie, et le cadre rendu les
 * englobe. Sans homographie, le cadre tel quel.
 */
type Cadre = NonNullable<FieldCitation["bbox"]>;

export function dansLaVue(b: Cadre, versLaPhoto: readonly number[] | undefined): Cadre {
  if (!versLaPhoto || versLaPhoto.length !== 9) return b;
  const h = versLaPhoto;
  const coins = [
    [b.x0, b.y0],
    [b.x1, b.y0],
    [b.x1, b.y1],
    [b.x0, b.y1],
  ].map(([x, y]) => {
    const w = h[6]! * x! + h[7]! * y! + h[8]!;
    return [(h[0]! * x! + h[1]! * y! + h[2]!) / w, (h[3]! * x! + h[4]! * y! + h[5]!) / w] as const;
  });
  const borne = (v: number) => Math.min(1, Math.max(0, v));
  return {
    x0: borne(Math.min(...coins.map((c) => c[0]))),
    y0: borne(Math.min(...coins.map((c) => c[1]))),
    x1: borne(Math.max(...coins.map((c) => c[0]))),
    y1: borne(Math.max(...coins.map((c) => c[1]))),
  };
}

export interface ResolvedValue {
  /** Valeur relue depuis le token, jamais depuis le modèle. */
  value: string | null;
  citation: FieldCitation | null;
  flag: ReadFlag | null;
}

/**
 * Le texte d'une plage de jetons, ou celui du jeton seul.
 *
 * Le modèle désigne parfois une VALEUR qui s'étale sur plusieurs jetons : un
 * montant coupé par l'espace des milliers, un libellé en plusieurs mots. La
 * plage est celle qu'il a lui-même donnée — on ne l'étend jamais.
 */
function jetonsDeLaPlage(
  tokens: readonly PageToken[],
  ref: TokenRef,
  token: PageToken,
): PageToken[] {
  if (typeof ref.ordinalEnd !== "number" || ref.ordinalEnd <= ref.ordinal) return [token];
  const plage = tokens
    .filter((t) => t.page === ref.page && t.ordinal >= ref.ordinal && t.ordinal <= ref.ordinalEnd!)
    .sort((a, b) => a.ordinal - b.ordinal);
  return plage.length > 1 ? plage : [token];
}

const texteDeLaPlage = (plage: readonly PageToken[]): string => plage.map((t) => t.text).join(" ");

/**
 * Le texte d'un MONTANT cité, tel qu'il se lit : la plage, moins la parenthèse
 * fermante qui ferme un mot coupé par la plage.
 *
 * ================================================================= POURQUOI
 *
 * La facture du 4 octobre imprime « (base 3 020,000) » : les jetons
 * « (base », « 3 », « 020,000) ». La plage du montant cite « 3 020,000) ». La
 * fermante y est du bruit — elle ferme « (base », un MOT que la plage a
 * laissé dehors. Mais « 1 234,560) » peut aussi être un avoir « (1 234,560) »
 * coupé par la plage, et le lire positif inscrirait un achat (revue de la
 * PR 144). Le texte seul ne tranche pas ; le plan, si.
 *
 * On remonte donc la ligne, à gauche de la plage, jusqu'à la parenthèse
 * ouvrante qui n'est pas fermée : suivie d'une lettre, elle ouvre un mot, et
 * la fermante se retire ; suivie d'un chiffre, d'un signe, ou introuvable, le
 * texte reste tel quel — et le lecteur des montants refuse toute parenthèse
 * (`@malica/socle/montant-imprime`, règle 5). Les deux chaînes lisent ce
 * texte-là : le plan de jetons, et la normalisation du scan (`analyse.ts`).
 */
export function texteDuMontantCite(
  tokens: readonly PageToken[],
  plage: { page: number; ordinal: number; ordinalEnd?: number },
): string | null {
  const fin = typeof plage.ordinalEnd === "number" ? plage.ordinalEnd : plage.ordinal;
  const cites = tokens
    .filter((t) => t.page === plage.page && t.ordinal >= plage.ordinal && t.ordinal <= fin)
    .sort((a, b) => a.ordinal - b.ordinal);
  const premier = cites[0];
  if (!premier) return null;
  const texte = texteDeLaPlage(cites);
  // Les fermantes que la plage ne ferme pas elle-même.
  let profondeur = 0;
  let orphelines = 0;
  for (const c of texte) {
    if (c === "(") profondeur += 1;
    else if (c === ")") {
      if (profondeur > 0) profondeur -= 1;
      else orphelines += 1;
    }
  }
  if (orphelines !== 1 || profondeur !== 0) return texte;
  const avant = tokens
    .filter(
      (t) =>
        t.page === plage.page &&
        t.ordinal < plage.ordinal &&
        Math.abs(t.y0 - premier.y0) <= TOLERANCE_DE_LIGNE,
    )
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((t) => t.text)
    .join(" ");
  // L'ouvrante non fermée la plus proche, à gauche de la plage.
  let ferme = 0;
  for (let i = avant.length - 1; i >= 0; i -= 1) {
    const c = avant[i];
    if (c === ")") ferme += 1;
    else if (c === "(") {
      if (ferme > 0) {
        ferme -= 1;
        continue;
      }
      return /^\p{L}/u.test(avant.slice(i + 1)) ? texte.replace(/\)(?=[^)]*$)/u, "") : texte;
    }
  }
  return texte;
}

/**
 * Filtre du plan de tokens : traduit une désignation de token en valeur.
 * `kind` décide de la relecture : montant, date ou texte brut.
 */
export function resolveFromTokenPlan(
  tokens: readonly PageToken[],
  field: string,
  ref: TokenRef | null | undefined,
  /** Un texte, ou une date lue selon la convention du pack (`ref.conventions_de_date`). */
  kind: "text" | { readonly date: ConventionDeDate },
  zone?: string | null,
  binding?: CitationBinding,
): ResolvedValue {
  if (!ref) {
    return { value: null, citation: null, flag: { field, code: "MISSING_CITATION" } };
  }
  const token = findToken(tokens, ref);
  if (!token) {
    return {
      value: null,
      citation: null,
      flag: {
        field,
        code: "TOKEN_NOT_FOUND",
        detail: `page ${ref.page} · token ${ref.ordinal}`,
      },
    };
  }
  const plage = jetonsDeLaPlage(tokens, ref, token);
  const texte = texteDeLaPlage(plage);
  const citation = citer(plage, field, kind === "text" ? "texte" : "date", zone, binding);
  if (kind !== "text") {
    /*
     * La date se relit sur TOUTE la plage, comme un texte.
     *
     * Elle ne lisait que `token.text`, alors même que la plage était calculée
     * juste à côté pour les champs textuels. Sur « 1 septembre 2026 » — trois
     * tokens — elle recevait « 1 », et rendait « illisible ». Le drapeau
     * portait d'ailleurs ce « 1 » en détail, ce qui désignait le défaut sans
     * que personne le lise.
     */
    const value = normalizeDate(texte, kind.date);
    return value === null
      ? {
          value: null,
          citation,
          flag: { field, code: "DATE_UNREADABLE", detail: texte },
        }
      : { value, citation, flag: null };
  }
  return { value: texte, citation, flag: null };
}

/** Un montant lu au plan : sa valeur si elle est certaine, et toutes ses lectures. */
export interface MontantLu extends ResolvedValue {
  hypotheses: Hypothese[];
}

/**
 * Lit un montant au plan de tokens, sans jamais trancher à la place du papier.
 *
 * Trois sorties, et c'est tout le dispositif :
 *
 *   une seule lecture admissible  → la valeur, sans drapeau ;
 *   plusieurs lectures            → aucune valeur, drapeau « SEPARATEUR_AMBIGU »
 *                                   qui porte les deux lectures, pour que
 *                                   l'écran pose la question ;
 *   aucune lecture                → aucune valeur, drapeau « pas un nombre ».
 *
 * La deuxième sortie est celle qui manquait. Le solveur (`read-piece.ts`) la
 * reprend ensuite : quand l'arithmétique de la facture ne laisse qu'une
 * lecture debout, le drapeau devient « DECIDE_PAR_ARITHMETIQUE ».
 */
export function lireMontantDuPlan(
  tokens: readonly PageToken[],
  field: string,
  ref: TokenRef | null | undefined,
  devise: DeviseLue,
  zone?: string | null,
  binding?: CitationBinding,
  /** Qui a relevé les jetons : il décide des chiffres orientaux (`treillisMontant`). */
  lecteur?: Lecteur,
): MontantLu {
  if (!ref) {
    return {
      value: null,
      citation: null,
      flag: { field, code: "MISSING_CITATION" },
      hypotheses: [],
    };
  }
  const token = findToken(tokens, ref);
  if (!token) {
    return {
      value: null,
      citation: null,
      flag: {
        field,
        code: "TOKEN_NOT_FOUND",
        detail: `page ${ref.page} · token ${ref.ordinal}`,
      },
      hypotheses: [],
    };
  }
  const plage = jetonsDeLaPlage(tokens, ref, token);
  const citation = citer(plage, field, "montant", zone, binding);
  const texte = texteDuMontantCite(tokens, {
    page: plage[0]!.page,
    ordinal: plage[0]!.ordinal,
    ordinalEnd: plage[plage.length - 1]!.ordinal,
  })!;

  /*
   * LE MONTANT EST-IL ENTIER ? La question vient AVANT sa lecture.
   *
   * Un montant amputé n'est ni ambigu ni incohérent : « 650,000 » de
   * « 5 650,000 » a une lecture unique, et l'amputation uniforme de tous les
   * termes d'une somme laisse la somme juste. Aucun des drapeaux suivants ne
   * pouvait donc le voir — c'est ainsi qu'une facture arabe est sortie valide
   * à 650,000 D pour 5 650,000 D le 18 octobre 2026.
   *
   * Les hypothèses sont rendues VIDES, et pas seulement la valeur : sans
   * cela, le solveur de `read-piece.ts` reprendrait la lecture amputée pour
   * boucler ses équations et la CONFIRMERAIT.
   */
  const amputation = plageAmputee(tokens, plage);
  if (amputation) {
    return {
      value: null,
      citation,
      flag: {
        field,
        code: "MONTANT_PEUT_ETRE_AMPUTE",
        detail:
          `« ${texte} » est collé à « ${amputation.voisin.text} » ` +
          `(${amputation.cote === "gauche" ? "avant" : "après"}) : le montant imprimé ` +
          `semble ${amputation.cote === "gauche" ? `${amputation.voisin.text} ${texte}` : `${texte} ${amputation.voisin.text}`}`,
      },
      hypotheses: [],
    };
  }

  const hypotheses = treillisMontant(texte, devise, lecteur);

  if (hypotheses.length === 0) {
    return {
      value: null,
      citation,
      // Toute la plage, pas son premier jeton : « 5,460 301,150 » dit pourquoi
      // rien n'est rendu, « 5,460 » laisserait croire à une panne.
      flag: { field, code: "VALUE_NOT_A_NUMBER", detail: texte },
      hypotheses,
    };
  }
  if (hypotheses.length === 1) {
    return {
      value: depuisUniteMineure(hypotheses[0]!.millimes, devise.decimales),
      citation,
      flag: null,
      hypotheses,
    };
  }
  return {
    value: null,
    citation,
    flag: {
      field,
      code: "SEPARATEUR_AMBIGU",
      detail: `« ${texte} » se lit ${hypotheses.map((h) => depuisUniteMineure(h.millimes, devise.decimales)).join(" ou ")}`,
    },
    hypotheses,
  };
}

export type { FieldCitation, PageToken, ReadFlag, TokenRef } from "@malica/socle/ports/malica";
