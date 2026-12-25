/**
 * What a rule handles: a value, or the reasons why there is none. Three-valued on purpose: what
 * was not read, or was read without certainty, never contradicts a document.
 */
import { D, type Decimal } from "../../domain/decimal.ts";
import { enChiffresLatins } from "../../chiffres.ts";
import { comparable } from "../../mot-comparable.ts";

/** Why a rule says nothing. The code travels to the screen, never a value. */
export type Raison =
  | `champ_non_lu:${string}`
  | `valeur_incertaine:${string}`
  | `valeur_supposee:${string}`
  | `piece_liee_absente:${string}`
  | `plusieurs_pieces:${string}`
  | `ensemble_incomplet:${string}`
  | `trop_de_pieces:${string}`
  | `parametre_absent:${string}`
  | `fait_absent:${string}`
  | `format_absent:${string}`
  | `forme_inattendue:${string}`
  | "premiere_rangee"
  | "calcul_impossible";

export interface Nombre {
  readonly k: "nombre";
  readonly v: Decimal;
  /** Gap an equality forgives: the rounding of an amount to its smallest unit. */
  readonly tolerance: Decimal;
  /** The last printed digit of a rate, when it is not exact. */
  readonly pas: Decimal;
  /** Computed by a division: compared at the precision the document prints. */
  readonly quotient: boolean;
  /**
   * `min`: a sum over the linked documents we hold, others may be missing.
   * `suppose`: a term was taken as zero without proof that it is not printed.
   */
  readonly borne: "min" | "suppose" | null;
  readonly reserves: readonly Raison[];
}

export type Valeur =
  | Nombre
  | {
      readonly k: "texte";
      readonly v: string;
      readonly nature: "code" | "nom";
      /** See `DefinitionDeChamp.noyau`. */
      readonly noyau?: number | null;
    }
  | { readonly k: "date"; readonly v: string }
  | { readonly k: "periode"; readonly de: string; readonly a: string }
  /** An optional field the document does not print: it constrains nothing. */
  | { readonly k: "rien" };

export interface Inconnue {
  readonly k: "inconnue";
  readonly raisons: readonly Raison[];
}

export const inconnue = (...raisons: readonly Raison[]): Inconnue => ({ k: "inconnue", raisons });

const ZERO = D(0);

export const nombre = (v: Decimal | string | number, plus: Partial<Nombre> = {}): Nombre => ({
  k: "nombre",
  v: D(v),
  tolerance: ZERO,
  pas: ZERO,
  quotient: false,
  borne: null,
  reserves: [],
  ...plus,
});

/** Letters and digits only, without accent nor case: « S.A.R.L. Ex-Ample » is « sarl ex ample ». */
export const mots = (texte: string): string =>
  comparable(enChiffresLatins(texte))
    .replace(/(?<![\p{L}\d])((?:\p{L}\.){2,}\p{L}?)/gu, (m) => m.replace(/\./gu, ""))
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();

export const serre = (texte: string): string => mots(texte).replace(/ /gu, "");

/** The core of a tax number, its digits then its key letter; null when `v` does not start with one. */
export const noyauDe = (v: string, chiffres: number): string | null =>
  new RegExp(`^\\d{${chiffres}}[a-z]`, "u").exec(serre(v))?.[0] ?? null;

/**
 * Two printed names of the same party rarely match letter for letter: one may hold the other. A code
 * is compared whole, except a tax number, printed short or whole: its core (`noyau` digits) decides.
 */
export function memeTexte(
  a: string,
  b: string,
  nature: "code" | "nom",
  noyau: number | null = null,
): boolean {
  const [x, y] = [serre(a), serre(b)];
  if (x === y) return true;
  if (x === "" || y === "") return false;
  if (nature === "code") {
    if (noyau === null) return false;
    const n = noyauDe(a, noyau);
    return n !== null && n === noyauDe(b, noyau);
  }
  const [court, long] = x.length <= y.length ? [a, b] : [b, a];
  const dansLeLong = new Set(mots(long).split(" "));
  const duCourt = mots(court).split(" ");
  return serre(court).length >= 4 && duCourt.every((m) => dansLeLong.has(m));
}

/** Issue of a condition. `sans_objet`: the case the rule speaks of is not this document's. */
export type Verite =
  | { readonly t: "vrai" | "faux" | "sans_objet" }
  | { readonly t: "inconnu"; readonly raisons: readonly Raison[] };

export const VRAI: Verite = { t: "vrai" };
export const FAUX: Verite = { t: "faux" };
export const SANS_OBJET: Verite = { t: "sans_objet" };
export const inconnu = (raisons: readonly Raison[]): Verite => ({ t: "inconnu", raisons });
export const selon = (b: boolean): Verite => (b ? VRAI : FAUX);

const raisonsDe = (v: readonly Verite[]): Raison[] => [
  ...new Set(v.flatMap((x) => (x.t === "inconnu" ? x.raisons : []))),
];

export function tous(v: readonly Verite[]): Verite {
  if (v.some((x) => x.t === "faux")) return FAUX;
  const r = raisonsDe(v);
  if (v.some((x) => x.t === "inconnu")) return inconnu(r);
  return v.length > 0 && v.every((x) => x.t === "sans_objet") ? SANS_OBJET : VRAI;
}

export function un(v: readonly Verite[]): Verite {
  if (v.some((x) => x.t === "vrai")) return VRAI;
  if (v.some((x) => x.t === "inconnu")) return inconnu(raisonsDe(v));
  return v.some((x) => x.t === "faux") ? FAUX : SANS_OBJET;
}

export const contraire = (v: Verite): Verite => (v.t === "vrai" ? FAUX : v.t === "faux" ? VRAI : v);
