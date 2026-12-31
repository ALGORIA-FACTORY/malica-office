/**
 * Which documents a document is linked to: the join of the relation, applied to what was read.
 * A key that was not read links nothing; it never links by default.
 */
import { D, type Decimal } from "../../domain/decimal.ts";
import type { CleDeJointure, EgaliteDeJointure, Jointure } from "./langage.ts";
import { finDuMoisDe, lireLaPeriode, type Periode } from "./periode.ts";
import { memeTexte, serre } from "./valeurs.ts";

export type TypeDeChamp =
  | "texte"
  | "montant"
  | "identifiant"
  | "liste"
  | "date"
  | "booleen"
  | "nombre"
  | "adresse"
  | "periode"
  | "taux";

export interface DefinitionDeChamp {
  readonly type: TypeDeChamp;
  readonly repetee: boolean;
  /** The grid knows words that announce it: their absence from the page means something. */
  readonly annonce: boolean;
  /** Digits that name the holder of a tax number, printed short or whole; null for any other field. */
  readonly noyau: number | null;
}

export type Definitions = ReadonlyMap<string, ReadonlyMap<string, DefinitionDeChamp>>;

export interface ValeurLue {
  readonly champ: string;
  readonly rang: number | null;
  readonly instance: string | null;
  readonly valeur: string | null;
  readonly statut: string;
}

export interface PieceLue {
  readonly id: string;
  readonly grille: string;
  /** Digits after the point of its currency: amounts are stored in the smallest unit. */
  readonly exposant: number;
  readonly valeurs: readonly ValeurLue[];
  /** Fields announced on the page, even when their value was not read; null when not looked for. */
  readonly annonces: ReadonlySet<string> | null;
}

export interface Relation {
  readonly vers: readonly string[];
  readonly jointure: Jointure;
}

export interface PieceLiee {
  readonly piece: PieceLue;
  /** The rows of the linked document that carry the key; null when the key is not in a table. */
  readonly rangs: ReadonlySet<number> | null;
}

export interface Lexique {
  readonly mois: ReadonlyMap<string, number>;
  /** Les glyphes qu'une OCR rend à la place d'un chiffre (`ref.glyphes_confondus`), en capitale. */
  readonly glyphes: readonly string[];
}

const SURES: ReadonlySet<string> = new Set(["prouve", "conforme"]);
export const estSure = (v: ValeurLue): boolean => v.valeur !== null && SURES.has(v.statut);

/** The year printed beside a quarter or a month, when the grid gives it its own field. */
const anneeAutour = (piece: PieceLue): number | null => {
  const a = piece.valeurs.find((v) => v.champ === "annee" && estSure(v))?.valeur;
  const m = a ? /(?:19|20)\d{2}/u.exec(a) : null;
  return m ? Number(m[0]) : null;
};

export function periodeDe(
  valeur: string,
  type: TypeDeChamp,
  piece: PieceLue,
  lexique: Lexique,
): Periode | null {
  // « 2026-09-01/2026-09-30 » begins like a day, and is not one.
  const iso = /^(\d{4}-\d{2}-\d{2})(?:T.*)?$/u.exec(valeur)?.[1];
  if (iso) return { de: iso, a: iso };
  if (type === "montant" || type === "nombre" || type === "taux") return null;
  return lireLaPeriode(valeur, lexique, anneeAutour(piece));
}

export function plusJours(jour: string, n: number): string {
  const t = new Date(`${jour}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export function plusMois(jour: string, n: number): string {
  const [y, m, d] = jour.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + n;
  const fin = finDuMoisDe(Math.floor(total / 12), (total % 12) + 1);
  return `${fin.slice(0, 8)}${String(Math.min(d, Number(fin.slice(8)))).padStart(2, "0")}`;
}

/** `2025`, `2025-03` or `2025-T1`; null when the period spans more than one of them. */
export function auGrain(p: Periode, grain: "annee" | "mois" | "trimestre"): string | null {
  const dire = (jour: string): string => {
    if (grain === "annee") return jour.slice(0, 4);
    if (grain === "mois") return jour.slice(0, 7);
    return `${jour.slice(0, 4)}-T${Math.ceil(Number(jour.slice(5, 7)) / 3)}`;
  };
  return dire(p.de) === dire(p.a) ? dire(p.a) : null;
}

/** The key of one read value, comparable to the key of the other document. */
function cle(
  lue: ValeurLue,
  c: CleDeJointure,
  definition: DefinitionDeChamp,
  piece: PieceLue,
  lexique: Lexique,
): string | Decimal | null {
  if (!estSure(lue)) return null;
  const v = lue.valeur!;
  if (c.grain) {
    const p = periodeDe(v, definition.type, piece, lexique);
    if (!p) return null;
    const pas = { annee: 12, trimestre: 3, mois: 1 }[c.grain] * c.decalage;
    return auGrain({ de: plusMois(p.de, pas), a: plusMois(p.a, pas) }, c.grain);
  }
  if (definition.type === "date") return plusJours(v.slice(0, 10), c.decalage);
  if (definition.type === "periode") {
    const p = periodeDe(v, "periode", piece, lexique);
    return p ? `${p.de}/${p.a}` : null;
  }
  if (definition.type === "montant") return D(v).div(D(10).pow(piece.exposant));
  if (definition.type === "nombre") return D(v.replace(",", ".")).plus(c.decalage);
  return v;
}

const memeCle = (
  a: string | Decimal,
  b: string | Decimal,
  mode: EgaliteDeJointure["mode"],
  nature: "code" | "nom",
  noyau: number | null,
): boolean => {
  if (typeof a !== "string" || typeof b !== "string")
    return typeof a !== "string" && typeof b !== "string" && a.eq(b);
  if (mode === "egal") return memeTexte(a, b, nature, noyau);
  const [long, court] = mode === "contient" ? [serre(a), serre(b)] : [serre(b), serre(a)];
  // Three signs at least: « 12 » is held by every long number.
  return court.length >= 3 && long.includes(court);
};

export interface Liens {
  readonly liees: readonly PieceLiee[];
  /** A key of the source was not read: having no link proves nothing. */
  readonly cleManquante: string | null;
}

/** `rang` is the row of the source being judged; without it, any row may carry the key. */
export function lier(
  source: PieceLue,
  candidates: readonly PieceLue[],
  jointure: Jointure,
  definitions: Definitions,
  lexique: Lexique,
  rang: number | null = null,
): Liens {
  const duSource = definitions.get(source.grille);
  const cles = (e: EgaliteDeJointure): (string | Decimal)[] => {
    const d = duSource?.get(e.source.champ);
    if (!d) return [];
    return source.valeurs
      .filter((v) => v.champ === e.source.champ)
      .filter((v) => rang === null || !d.repetee || v.rang === rang)
      .map((v) => cle(v, e.source, d, source, lexique))
      .filter((k) => k !== null);
  };
  const manquante = jointure.find((alternatives) =>
    alternatives.every((e) => cles(e).length === 0),
  );
  if (manquante) return { liees: [], cleManquante: manquante[0]!.source.champ };

  const liees: PieceLiee[] = [];
  for (const piece of candidates) {
    if (piece.id === source.id) continue;
    const def = definitions.get(piece.grille);
    let rangs: Set<number> | null = null;
    const tient = jointure.every((alternatives) => {
      const e = alternatives.find(
        (x) =>
          cles(x).length > 0 &&
          def?.has(x.cible.champ) === true &&
          piece.valeurs.some((v) => v.champ === x.cible.champ && estSure(v)),
      );
      if (!e) return false;
      const d = def!.get(e.cible.champ)!;
      const miennes = cles(e);
      const noyau = d.noyau ?? definitions.get(source.grille)?.get(e.source.champ)?.noyau ?? null;
      const trouvees = piece.valeurs.filter((v) => {
        if (v.champ !== e.cible.champ) return false;
        const k = cle(v, e.cible, d, piece, lexique);
        return (
          k !== null &&
          miennes.some((m) =>
            memeCle(m, k, e.mode, d.type === "identifiant" ? "code" : "nom", noyau),
          )
        );
      });
      if (trouvees.length === 0) return false;
      if (d.repetee) {
        const ici = new Set(trouvees.flatMap((v) => (v.rang === null ? [] : [v.rang])));
        const avant: Set<number> | null = rangs;
        rangs =
          avant === null ? ici : new Set([...ici].filter((r) => (avant as Set<number>).has(r)));
        return rangs.size > 0;
      }
      return true;
    });
    if (tient) liees.push({ piece, rangs });
  }
  return { liees, cleManquante: null };
}
