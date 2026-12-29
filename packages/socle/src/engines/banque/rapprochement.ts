/**
 * Moteur de rapprochement bancaire — appariement déterministe.
 * L'IA peut suggérer un ordre de lecture ; l'appariement retenu et l'écart
 * sortent d'ici. Tolérances passées en paramètres (pack), jamais en dur.
 */
import { D, toFixedStr } from "../../domain/decimal.ts";
import type {
  BankLine,
  BookLine,
  RapprochementPaire,
  RapprochementV1,
} from "../../contracts/rapprochement.v1.ts";

export interface RapprochementParams {
  currency: string;
  decimals: number;
  toleranceJours: number;
  toleranceMontant: string;
}

function days(a: string, b: string): number {
  const ms = Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

function normalizeRef(ref: string | null): string {
  return (ref ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const sansMontant = (l: { montant: string }) => D(l.montant).isZero();

/**
 * La paire qu'une ligne ferait avec une écriture, quelle que soit leur date ; `null` : l'argent ne va
 * pas dans le même sens, ou l'écart dépasse la tolérance.
 *
 * Score = 60 pour un montant exact (40 dans la tolérance), + 20 pour la date (dégressif dans la
 * tolérance), + 20 pour une référence identique.
 */
export function paireDe(
  params: Omit<RapprochementParams, "currency">,
  b: BankLine,
  k: BookLine,
): RapprochementPaire | null {
  if (sansMontant(b) || sansMontant(k)) return null;
  if (D(b.montant).isNegative() !== D(k.montant).isNegative()) return null;
  const ecart = D(b.montant).minus(k.montant);
  if (ecart.abs().gt(D(params.toleranceMontant))) return null;

  const ecartJours = days(b.at, k.at);
  const refExacte =
    normalizeRef(b.reference).length > 0 && normalizeRef(b.reference) === normalizeRef(k.reference);
  const score =
    (ecart.isZero() ? 60 : 40) +
    Math.max(0, 20 - Math.round((Math.abs(ecartJours) / Math.max(1, params.toleranceJours)) * 20)) +
    (refExacte ? 20 : 0);
  return {
    bank_id: b.id,
    book_id: k.id,
    score: Math.min(100, score),
    ecart_montant: toFixedStr(ecart, params.decimals),
    ecart_jours: ecartJours,
    reference_exacte: refExacte,
  };
}

const parId = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

/**
 * Les écritures qu'une personne peut rapprocher d'une ligne à la main : la date ne limite plus.
 * L'écart le plus petit d'abord, puis la date la plus proche.
 */
export function ecrituresPossibles(
  params: RapprochementParams,
  ligne: BankLine,
  book: readonly BookLine[],
): RapprochementPaire[] {
  return book
    .flatMap((k) => paireDe(params, ligne, k) ?? [])
    .sort(
      (x, y) =>
        D(x.ecart_montant).abs().comparedTo(D(y.ecart_montant).abs()) ||
        Math.abs(x.ecart_jours) - Math.abs(y.ecart_jours) ||
        parId(x.book_id, y.book_id),
    );
}

/**
 * Appariement par score décroissant, une ligne au plus par côté. À score égal, rien ne départage :
 * une ligne que deux écritures expliquent aussi bien, ou l'inverse, est une question (`ambigues`),
 * jamais un choix fait au hasard.
 */
export function computeRapprochement(
  params: RapprochementParams,
  bank: readonly BankLine[],
  book: readonly BookLine[],
): RapprochementV1 {
  const candidates = bank.flatMap((b) =>
    book.flatMap((k) => {
      const p = paireDe(params, b, k);
      return p && Math.abs(p.ecart_jours) <= params.toleranceJours ? [p] : [];
    }),
  );

  const usedBank = new Set<string>();
  const usedBook = new Set<string>();
  const paires: RapprochementPaire[] = [];
  const ambigues = new Map<string, string[]>();
  const scores = [...new Set(candidates.map((c) => c.score))].sort((x, y) => y - x);
  for (const score of scores) {
    const libres = candidates.filter(
      (c) => c.score === score && !usedBank.has(c.bank_id) && !usedBook.has(c.book_id),
    );
    const seule = (c: RapprochementPaire) =>
      libres.every((x) => x === c || (x.bank_id !== c.bank_id && x.book_id !== c.book_id));
    for (const c of libres) {
      if (seule(c)) paires.push(c);
      else ambigues.set(c.bank_id, [...(ambigues.get(c.bank_id) ?? []), c.book_id]);
    }
    for (const c of libres) {
      usedBank.add(c.bank_id);
      usedBook.add(c.book_id);
    }
  }
  const apparies = new Set(paires.flatMap((p) => [p.bank_id, p.book_id]));

  const totalBank = bank.reduce((acc, l) => acc.plus(l.montant), D(0));
  const totalBook = book.reduce((acc, l) => acc.plus(l.montant), D(0));

  return {
    contract: "rapprochement.v1",
    currency: params.currency,
    tolerance_jours: params.toleranceJours,
    tolerance_montant: toFixedStr(D(params.toleranceMontant), params.decimals),
    paires,
    ambigues: [...ambigues].map(([bank_id, book_ids]) => ({ bank_id, book_ids })),
    bank_orphelines: bank.filter((l) => !apparies.has(l.id)).map((l) => l.id),
    book_orphelines: book.filter((l) => !apparies.has(l.id)).map((l) => l.id),
    totals: {
      bank: toFixedStr(totalBank, params.decimals),
      book: toFixedStr(totalBook, params.decimals),
      ecart: toFixedStr(totalBank.minus(totalBook), params.decimals),
    },
  };
}
