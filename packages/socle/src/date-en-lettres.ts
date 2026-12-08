/**
 * Lire une date écrite en toutes lettres : « le trente juin deux mille vingt-six »,
 * « L'an deux mille vingt-six, le vingt-deux juin », « الثاني والعشرين من شهر جوان سنة
 * ألفين وستة وعشرين ».
 *
 * ================================================================= POURQUOI
 *
 * C'est l'usage des procès-verbaux. Audit OCR du 8 décembre 2026 (E-14) : aucun lecteur de
 * date en lettres n'existait ; la date de l'assemblée n'était pas une date pour la chaîne, et
 * la seule date datée près d'un « le » — la clôture de l'exercice — était prise à sa place.
 *
 * ================================================================ CE QU'IL FAIT
 *
 * Il reçoit des mots (les jetons, dans l'ordre de lecture) et le LEXIQUE du pack : les noms de
 * mois (`ref.mois_en_lettres`), les nombres (`ref.nombres_en_lettres`, ceux des montants en
 * lettres) et les mots propres aux dates (`ref.mots_des_dates` : ordinaux, mots de liaison,
 * articles). Aucun mot n'est écrit ici (R4). Il rend la date et le nombre de jetons lus, pour
 * que la citation couvre exactement ces jetons (R2).
 *
 * Deux ordres seulement : jour, mois, année ; ou année, puis jour et mois (« L'an … , le … »).
 * Il ne devine rien : un mot inconnu entre deux parties arrête la lecture, une date qui
 * n'existe pas n'est pas rendue, une année hors de quatre chiffres non plus.
 *
 * Module pur (R1).
 */
import { lireLeNombreEnLettres, type LexiqueDesLettres } from "./montant-en-lettres.ts";
import { comparable } from "./mot-comparable.ts";

/** Un mot propre aux dates (`ref.mots_des_dates.nature`). */
export interface MotDeDate {
  readonly mot: string;
  /**
   * ordinal  un jour écrit en ordinal (« premier », « الثاني ») : sa valeur s'ajoute au jour ;
   * liaison  ne compte pas, entre deux parties de la date (« de », « من », « سنة ») ;
   * article  se retire en tête d'un mot de nombre (« ال » de « العشرين »).
   */
  readonly nature: "ordinal" | "liaison" | "article";
  readonly valeur: number | null;
}

export interface LexiqueDesDates {
  /** Le nom de chaque mois, tel que le pack l'écrit -> son numéro. */
  readonly mois: Readonly<Record<string, number>>;
  /** Les suffixes ordinaux d'un jour en chiffres (« 1er »). */
  readonly suffixesOrdinaux: readonly string[];
  readonly nombres: LexiqueDesLettres;
  readonly mots: readonly MotDeDate[];
}

export interface DateEnLettres {
  readonly annee: number;
  readonly mois: number;
  readonly jour: number;
  /** Le nombre de jetons lus, à partir du premier. */
  readonly mots: number;
}

interface Index {
  readonly mois: ReadonlyMap<string, number>;
  readonly ordinaux: ReadonlyMap<string, number>;
  readonly liaisons: ReadonlySet<string>;
  readonly articles: readonly string[];
  readonly prefixes: readonly string[];
  readonly nombres: ReadonlySet<string>;
  readonly suffixe: RegExp;
}

const INDEX = new WeakMap<LexiqueDesDates, Index>();

/** Un mot comparable, sans la ponctuation qui l'entoure. */
const net = (s: string) =>
  comparable(s)
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const echappe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function indexDe(lexique: LexiqueDesDates): Index {
  const deja = INDEX.get(lexique);
  if (deja) return deja;
  const des = (nature: MotDeDate["nature"]) => lexique.mots.filter((m) => m.nature === nature);
  const suffixes = lexique.suffixesOrdinaux.map((s) => echappe(net(s))).filter((s) => s !== "");
  const index: Index = {
    mois: new Map(Object.entries(lexique.mois).map(([nom, n]) => [net(nom), n])),
    ordinaux: new Map(des("ordinal").map((m) => [net(m.mot), m.valeur ?? 0])),
    liaisons: new Set(des("liaison").map((m) => net(m.mot))),
    articles: des("article").map((m) => net(m.mot)),
    prefixes: lexique.nombres.mots.filter((m) => m.nature === "prefixe").map((m) => net(m.mot)),
    nombres: new Set(lexique.nombres.mots.map((m) => net(m.mot))),
    suffixe: new RegExp(`^(\\d{1,2})(?:${suffixes.join("|") || "(?!)"})?$`, "u"),
  };
  INDEX.set(lexique, index);
  return index;
}

/**
 * Un jeton coupé en mots : aux blancs et aux apostrophes (« l'an » : « l », « an »). Les
 * traits d'union restent (« vingt-deux » est un mot de nombre composé).
 */
function motsDe(jetons: readonly string[]): { texte: string; jeton: number }[] {
  return jetons.flatMap((t, jeton) =>
    t
      .split(/[\s'’`´]+/u)
      .map(net)
      .filter((m) => m !== "")
      .map((texte) => ({ texte, jeton })),
  );
}

/** Le mot sans son article (« العشرين » -> « عشرين », « والعشرين » -> « وعشرين »), s'il est un nombre. */
function sansArticle(mot: string, index: Index): string {
  if (index.nombres.has(mot) || index.ordinaux.has(mot)) return mot;
  for (const p of ["", ...index.prefixes])
    for (const a of index.articles) {
      if (!mot.startsWith(p + a)) continue;
      const reste = mot.slice(p.length + a.length);
      if (index.nombres.has(reste) || index.ordinaux.has(reste)) return p + reste;
    }
  return mot;
}

type Partie =
  | { readonly genre: "mois"; readonly valeur: number; readonly fin: number }
  | {
      readonly genre: "nombre";
      readonly valeur: number;
      readonly fin: number;
      readonly chiffres: boolean;
    };

/**
 * La partie de date qui commence au mot `k` : un mois, un nombre en chiffres, ou une suite de
 * mots de nombre et d'ordinaux. `fin` : l'indice du mot qui suit.
 */
function partieEn(
  mots: readonly { texte: string; jeton: number }[],
  k: number,
  lexique: LexiqueDesDates,
  index: Index,
): Partie | null {
  const m = mots[k]!.texte;
  const mois = index.mois.get(m);
  if (mois !== undefined) return { genre: "mois", valeur: mois, fin: k + 1 };
  if (/^\d{4}$/u.test(m)) return { genre: "nombre", valeur: Number(m), fin: k + 1, chiffres: true };
  const jour = m.match(index.suffixe);
  if (jour) return { genre: "nombre", valeur: Number(jour[1]), fin: k + 1, chiffres: true };
  // Une suite d'ordinaux et de mots de nombre : « premier », « vingt-deux », « الثاني والعشرين ».
  let valeur = 0;
  let j = k;
  let lu = false;
  while (j < mots.length) {
    const mot = sansArticle(mots[j]!.texte, index);
    const ordinal = index.ordinaux.get(mot);
    if (ordinal !== undefined) {
      valeur += ordinal;
      j++;
      lu = true;
      continue;
    }
    // Le plus long nombre en lettres qui commence ici, mot pour mot.
    let n = 0;
    let v: number | null = null;
    for (let fin = j + 1; fin <= mots.length; fin++) {
      const suite = mots.slice(j, fin).map((x) => sansArticle(x.texte, index));
      const nombre = lireLeNombreEnLettres(suite, lexique.nombres);
      if (nombre && nombre.mots === suite.length) {
        n = suite.length;
        v = nombre.valeur;
      } else if (!nombre || nombre.mots < suite.length - 1) break;
    }
    if (v === null) break;
    valeur += v;
    j += n;
    lu = true;
  }
  return lu ? { genre: "nombre", valeur, fin: j, chiffres: false } : null;
}

/**
 * Le jeton est-il un mot de nombre, un ordinal ou une liaison de nombre (« mille », « premier »,
 * « et ») ? Une date en lettres ne commence jamais juste après lui : « deux mille vingt-six »
 * n'est pas « mille vingt-six », ni « trente et un février » le premier février.
 */
export function prolongeUnNombre(jeton: string, lexique: LexiqueDesDates): boolean {
  const index = indexDe(lexique);
  return motsDe([jeton]).some(({ texte }) => {
    const mot = sansArticle(texte, index);
    return (
      index.nombres.has(mot) ||
      index.ordinaux.has(mot) ||
      index.prefixes.some((p) => mot.startsWith(p) && index.nombres.has(mot.slice(p.length)))
    );
  });
}

/**
 * Lire la date en lettres qui commence au premier jeton. `null` : aucune date lisible.
 * Au moins une partie (le jour ou l'année) doit être en lettres : une date toute en chiffres
 * est l'affaire de `normalizeDate`.
 */
export function lireLaDateEnLettres(
  jetons: readonly string[],
  lexique: LexiqueDesDates,
): DateEnLettres | null {
  const index = indexDe(lexique);
  const mots = motsDe(jetons);
  if (mots.length === 0) return null;
  const parties: Partie[] = [];
  let k = 0;
  while (k < mots.length && parties.length < 3) {
    if (parties.length > 0 && index.liaisons.has(mots[k]!.texte)) {
      k++;
      continue;
    }
    const p = partieEn(mots, k, lexique, index);
    if (!p) break;
    parties.push(p);
    k = p.fin;
  }
  if (parties.length < 3) return null;
  const [a, b, c] = parties as [Partie, Partie, Partie];
  // jour, mois, année ; ou année, jour, mois
  const ordre =
    a.genre === "nombre" && b.genre === "mois" && c.genre === "nombre"
      ? { jour: a, mois: b, annee: c }
      : a.genre === "nombre" && b.genre === "nombre" && c.genre === "mois"
        ? { annee: a, jour: b, mois: c }
        : null;
  if (!ordre || ordre.jour.genre !== "nombre" || ordre.annee.genre !== "nombre") return null;
  if (ordre.jour.chiffres && ordre.annee.chiffres) return null;
  const annee = ordre.annee.valeur;
  const mois = ordre.mois.valeur;
  const jour = ordre.jour.valeur;
  if (annee < 1000 || annee > 9999 || jour < 1) return null;
  const d = new Date(Date.UTC(annee, mois - 1, jour));
  if (d.getUTCFullYear() !== annee || d.getUTCMonth() !== mois - 1 || d.getUTCDate() !== jour)
    return null;
  return { annee, mois, jour, mots: mots[c.fin - 1]!.jeton + 1 };
}
