/**
 * A printed period (« exercice 2025 », « T1 2025 », « du 01/01/2025 au 31/03/2025 ») as two dates.
 * The names of the months come from the base (`ref.mois_en_lettres`). What does not carry its own
 * year says so: no year is guessed.
 */
import { enChiffresLatins } from "../../chiffres.ts";
import { comparable } from "../../mot-comparable.ts";

export interface Periode {
  readonly de: string;
  readonly a: string;
}

const deux = (n: number): string => String(n).padStart(2, "0");

const jourReel = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
    ? `${y}-${deux(m)}-${deux(d)}`
    : null;
};

export const finDuMoisDe = (y: number, m: number): string =>
  new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

const mois = (y: number, de: number, a: number): Periode => ({
  de: `${y}-${deux(de)}-01`,
  a: finDuMoisDe(y, a),
});

/** `annee` is the year the document prints beside a quarter or a month that carries none. */
export function lireLaPeriode(
  texte: string,
  moisEnLettres: ReadonlyMap<string, number>,
  annee: number | null = null,
): Periode | null {
  const s = comparable(enChiffresLatins(texte));
  const jours: string[] = [];
  for (const m of s.matchAll(
    /(?<!\d)(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}))(?!\d)/gu,
  )) {
    const j = m[1]
      ? jourReel(Number(m[1]), Number(m[2]), Number(m[3]))
      : jourReel(Number(m[6]), Number(m[5]), Number(m[4]));
    if (j) jours.push(j);
  }
  if (jours.length === 2) {
    const [de, a] = jours.sort() as [string, string];
    return { de, a };
  }
  if (jours.length > 0) return jours.length === 1 ? { de: jours[0]!, a: jours[0]! } : null;

  const chiffre = /(?<!\d)(?:(\d{4})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{4}))(?!\d)/u.exec(s);
  if (chiffre) {
    const y = Number(chiffre[1] ?? chiffre[4]);
    const m = Number(chiffre[2] ?? chiffre[3]);
    return m >= 1 && m <= 12 ? mois(y, m, m) : null;
  }

  const annees = [...new Set([...s.matchAll(/(?<!\d)((?:19|20)\d{2})(?!\d)/gu)].map((m) => m[1]!))];
  if (annees.length > 1) return null;
  const y = annees.length === 1 ? Number(annees[0]) : annee;
  const reste = annees.length === 1 ? s.replace(annees[0]!, " ") : s;

  const t =
    /(?:^|[^\p{L}\d])t(?:rim(?:estre)?)?\s*\.?\s*([1-4])(?!\d)/u.exec(reste) ??
    /(?<!\d)([1-4])\s*(?:er|e|eme|ere|nd|nde)?\s*\.?\s*trim/u.exec(reste) ??
    /^\s*0?([1-4])\s*$/u.exec(reste);
  if (t) return y === null ? null : mois(y, Number(t[1]) * 3 - 2, Number(t[1]) * 3);

  const nommes = reste
    .split(/[^\p{L}]+/u)
    .map((mot) => moisEnLettres.get(mot))
    .filter((m): m is number => m !== undefined);
  if (nommes.length > 0) {
    if (y === null || nommes.length > 2 || nommes[0]! > nommes.at(-1)!) return null;
    return mois(y, nommes[0]!, nommes.at(-1)!);
  }
  // A year alone, or behind words (« exercice 2025 »); a duration (« 3 ans ») is not a period.
  return annees.length === 1 && !/\d/u.test(reste) ? mois(y!, 1, 12) : null;
}
