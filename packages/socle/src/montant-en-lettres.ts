/**
 * Lire un montant écrit en toutes lettres : « mille deux cent trente-quatre
 * dinars et cinq cents millimes », « ألف ومائتان وأربعة وثلاثون دينارا وخمسمائة مليم ».
 *
 * ================================================================= POURQUOI
 *
 * Le 1er novembre 2026, au banc des 150 factures fictives, la pièce 100/D-04
 * imprimait « Trois mille deux cents dinars » sous un net à payer de
 * 9 676,890 : ses chiffres fermaient toute leur arithmétique, et elle sortait
 * PROUVÉE. Les lettres sont la seconde écriture du même montant ; quand elles
 * le contredisent, la pièce ne se prouve pas — elle se signale.
 *
 * ================================================================ CE QU'IL FAIT
 *
 * Il reçoit des mots (les jetons qui suivent le repère, dans l'ordre de
 * lecture) et le LEXIQUE du pack (`ref.nombres_en_lettres`,
 * `ref.devises_en_lettres`) : aucun mot n'est écrit ici (R4). Il rend le montant
 * en unités majeures et mineures de la devise nommée, et le nombre de mots
 * qu'il a lus — pour que la citation couvre exactement ces jetons (R2).
 *
 * Il ne devine rien. Un mot inconnu AU MILIEU du montant (« cinguante » pour
 * « cinquante ») arrête la lecture : si l'unité n'est pas encore lue, ou s'il
 * suit une liaison (« dinars et cing cents millimes », OCR de 100/A-13), il n'y
 * a pas de montant. Des nombres lus après l'unité majeure sans unité mineure
 * (« … dinars et six cent cinquante ») ne se rattachent à rien : pas de montant
 * non plus. Les unités mineures s'écrivent aussi en chiffres (« … dinars et 900 millimes »). Un montant illisible n'est jamais un montant faux.
 *
 * Module pur (R1).
 */
import { enChiffresLatins } from "./chiffres.ts";
import { comparable } from "./mot-comparable.ts";

/**
 * La nature d'un mot de nombre (`ref.nombres_en_lettres.nature`) :
 *
 *   nombre          s'ajoute au groupe en cours (« trois », « vingt », « خمسمائة ») ; un millier
 *                   entier (« ألفان », deux mille) est un groupe déjà fermé ;
 *   centaine        multiplie le groupe en cours (« deux cents ») ;
 *   multiplicateur  ferme le groupe (« mille », « آلاف ») ;
 *   liaison         ne compte pas (« et ») ;
 *   prefixe         se retire d'un mot inconnu (« و » de « ومائتان »), ou ne compte pas seul.
 */
export type NatureDuMot = "nombre" | "centaine" | "multiplicateur" | "liaison" | "prefixe";

export interface MotDeNombre {
  readonly mot: string;
  readonly nature: NatureDuMot;
  readonly valeur: number;
}

/** Une unité monétaire en lettres (`ref.devises_en_lettres`). */
export interface UniteEnLettres {
  readonly mot: string;
  readonly devise: string;
  readonly unite: "majeure" | "mineure" | "qualificatif";
}

export interface LexiqueDesLettres {
  readonly mots: readonly MotDeNombre[];
  readonly unites: readonly UniteEnLettres[];
}

export interface MontantEnLettres {
  readonly devise: string;
  readonly majeures: number;
  /** Les unités mineures lues ; nulles quand la pièce n'en écrit pas. */
  readonly mineures: number | null;
  /** Le nombre de mots (jetons) lus, à partir du premier. */
  readonly mots: number;
}

type Entree =
  | { readonly genre: "mot"; readonly nature: NatureDuMot; readonly valeur: number }
  | { readonly genre: "unite"; readonly devise: string; readonly unite: UniteEnLettres["unite"] };

interface Index {
  readonly entrees: ReadonlyMap<string, Entree>;
  readonly prefixes: readonly string[];
  /** Le plus grand nombre de morceaux d'un mot composé (« quatre-vingt » : 2). */
  readonly composes: number;
}

const INDEX = new WeakMap<LexiqueDesLettres, Index>();

/** La clé d'un mot : comparable, et un mot composé se joint par un trait d'union. */
const cle = (s: string) =>
  comparable(s)
    .trim()
    .split(/[\s-]+/u)
    .join("-");

function indexDe(lexique: LexiqueDesLettres): Index {
  const deja = INDEX.get(lexique);
  if (deja) return deja;
  const entrees = new Map<string, Entree>();
  for (const m of lexique.mots) {
    entrees.set(cle(m.mot), { genre: "mot", nature: m.nature, valeur: m.valeur });
  }
  for (const u of lexique.unites) {
    entrees.set(cle(u.mot), { genre: "unite", devise: u.devise, unite: u.unite });
  }
  const index: Index = {
    entrees,
    prefixes: lexique.mots.filter((m) => m.nature === "prefixe").map((m) => cle(m.mot)),
    composes: Math.max(1, ...[...entrees.keys()].map((k) => k.split("-").length)),
  };
  INDEX.set(lexique, index);
  return index;
}

/** Un morceau de mot, et le jeton qui le porte. */
interface Morceau {
  readonly texte: string;
  readonly jeton: number;
}

/** Les morceaux d'une suite de jetons : sans ponctuation, coupés aux traits d'union. */
function morceaux(jetons: readonly string[]): Morceau[] {
  return jetons.flatMap((t, jeton) =>
    comparable(t)
      .split(/[\s-]+/u)
      .map((m) => m.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
      .filter((m) => m.length > 0)
      .map((texte) => ({ texte, jeton })),
  );
}

/** Ce que la lecture des nombres a lu jusqu'ici : le total fermé, le groupe en cours. */
interface Compte {
  total: number;
  groupe: number;
  /** Mots de nombre lus depuis la dernière fermeture. */
  nombres: number;
}

/**
 * L'entrée du lexique qui commence au morceau `i` : le plus long mot composé connu
 * (« quatre-vingt-dix » : « quatre-vingt », puis « dix »), sinon un mot connu derrière un
 * préfixe collé (« ومائتان ») — jamais un mot inconnu. `n` : les morceaux qu'elle couvre.
 */
function entreeEn(
  ms: readonly Morceau[],
  i: number,
  index: Index,
): { readonly entree: Entree; readonly n: number } | null {
  for (let n = Math.min(index.composes, ms.length - i); n >= 1; n--) {
    const entree = index.entrees.get(
      ms
        .slice(i, i + n)
        .map((m) => m.texte)
        .join("-"),
    );
    if (entree) return { entree, n };
  }
  const p = index.prefixes.find((p) => ms[i]!.texte.startsWith(p));
  const reste = p ? index.entrees.get(ms[i]!.texte.slice(p.length)) : undefined;
  return reste ? { entree: reste, n: 1 } : null;
}

/**
 * Les unités mineures écrites en chiffres (« 900 », « ٩٠٠ », « و900 ») ; « illisible » pour une
 * fraction (« 900/1000 ») ; `null` quand ce n'est pas elles (un total redit, « (369,900) »).
 */
function enChiffres(texte: string, index: Index): number | "illisible" | null {
  const latins = enChiffresLatins(texte);
  const p = index.prefixes.find((p) => latins.startsWith(p));
  const nu = p ? latins.slice(p.length) : latins;
  if (/^\d{1,3}$/u.test(nu)) return Number(nu);
  return /^\d+\/\d+$/u.test(nu) ? "illisible" : null;
}

/** Un mot de nombre ajouté au compte (une liaison ou un préfixe seul ne compte pas). */
function compter(c: Compte, nature: NatureDuMot, valeur: number): void {
  switch (nature) {
    case "nombre":
      // « ألفان ومائة » : deux mille ET cent ; rien ne multiplie plus un duel de mille.
      if (valeur >= 1000) c.total += valeur;
      else c.groupe += valeur;
      c.nombres++;
      break;
    case "centaine":
      c.groupe = Math.max(c.groupe, 1) * valeur;
      c.nombres++;
      break;
    case "multiplicateur":
      c.total += Math.max(c.groupe, 1) * valeur;
      c.groupe = 0;
      c.nombres++;
      break;
    default:
      break;
  }
}

/** Un nombre écrit en lettres (« deux mille vingt-six », « ألفين وستة وعشرين »). */
export interface NombreEnLettres {
  readonly valeur: number;
  /** Le nombre de jetons lus, à partir du premier. */
  readonly mots: number;
}

/**
 * Lire le nombre en lettres qui commence au premier jeton : les mots de nombre du lexique,
 * jusqu'au premier mot qui n'en est pas un. Une liaison (« et ») ou un préfixe seul ne
 * finit pas un nombre. `null` : aucun mot de nombre en tête.
 */
export function lireLeNombreEnLettres(
  jetons: readonly string[],
  lexique: LexiqueDesLettres,
): NombreEnLettres | null {
  const index = indexDe(lexique);
  const ms = morceaux(jetons);
  const c: Compte = { total: 0, groupe: 0, nombres: 0 };
  let fin = -1;
  let i = 0;
  while (i < ms.length) {
    const lu = entreeEn(ms, i, index);
    if (!lu || lu.entree.genre !== "mot") break;
    i += lu.n;
    compter(c, lu.entree.nature, lu.entree.valeur);
    if (lu.entree.nature !== "liaison" && lu.entree.nature !== "prefixe") fin = ms[i - 1]!.jeton;
  }
  if (fin < 0) return null;
  // Un morceau du dernier jeton lu qui n'est pas un nombre : le jeton n'est pas entièrement lu.
  if (ms.some((m, k) => m.jeton === fin && k >= i)) return null;
  return { valeur: c.total + c.groupe, mots: fin + 1 };
}

/**
 * Lire le montant en lettres qui commence au premier jeton.
 *
 * `null` : aucun montant lisible — un mot inconnu avant l'unité, une unité sans
 * nombre, des nombres sans unité, deux devises.
 */
export function lireLeMontantEnLettres(
  jetons: readonly string[],
  lexique: LexiqueDesLettres,
): MontantEnLettres | null {
  const index = indexDe(lexique);
  const ms = morceaux(jetons);

  const c: Compte = { total: 0, groupe: 0, nombres: 0 };
  let devise: string | null = null;
  let majeures: number | null = null;
  let mineures: number | null = null;
  let fin = -1; // dernier jeton rattaché à une unité
  let lie = false; // le dernier mot lu est une liaison : la phrase continue

  const ferme = () => {
    const v = c.total + c.groupe;
    c.total = 0;
    c.groupe = 0;
    c.nombres = 0;
    return v;
  };

  let i = 0;
  lecture: while (i < ms.length) {
    const lu = entreeEn(ms, i, index);
    // Un point ferme la phrase : le nombre qui suit (« … dinars. 1/2 ») n'est plus du montant.
    const finie = !lie && i > 0 && /[.;]$/u.test(jetons[ms[i - 1]!.jeton]!.trim());
    if (!lu && majeures !== null && c.nombres === 0 && !finie) {
      const chiffres = enChiffres(ms[i]!.texte, index);
      if (chiffres !== null) {
        // « … dinars et 900 millimes », la forme la plus courante. Sans son unité, ce nombre
        // manque au montant : il n'y a pas de montant.
        const u = ms[i + 1] ? index.entrees.get(ms[i + 1]!.texte) : undefined;
        if (chiffres === "illisible" || u?.genre !== "unite" || u.unite !== "mineure") return null;
        compter(c, "nombre", chiffres);
        i++;
        continue;
      }
    }
    if (!lu) {
      // « … dinars et cing cents millimes » : la phrase continuait, et le mot n'est pas lu.
      // Ce qui suit la liaison manque au montant : il n'y a pas de montant.
      if (lie) return null;
      break;
    }
    const { entree, n } = lu;
    const jeton = ms[i + n - 1]!.jeton;
    i += n;

    lie = entree.genre === "mot" && (entree.nature === "liaison" || entree.nature === "prefixe");
    if (entree.genre === "mot") {
      compter(c, entree.nature, entree.valeur);
      continue;
    }

    if (entree.unite === "qualificatif") {
      if (fin >= 0) fin = jeton;
      continue;
    }
    if (c.nombres === 0 || (devise !== null && devise !== entree.devise)) return null;
    devise = entree.devise;
    if (entree.unite === "majeure") {
      if (majeures !== null) return null;
      majeures = ferme();
      fin = jeton;
      continue;
    }
    mineures = ferme();
    fin = jeton;
    // Un qualificatif peut suivre (« millimes tunisiens ») ; rien d'autre ne compte.
    while (i < ms.length) {
      const q = index.entrees.get(ms[i]!.texte);
      if (q?.genre !== "unite" || q.unite !== "qualificatif") break lecture;
      fin = ms[i]!.jeton;
      i++;
    }
    break;
  }

  // Des nombres lus que nulle unité ne ferme : on ne sait pas ce qu'ils comptent.
  if (devise === null || c.nombres > 0) return null;
  return { devise, majeures: majeures ?? 0, mineures, mots: fin + 1 };
}
