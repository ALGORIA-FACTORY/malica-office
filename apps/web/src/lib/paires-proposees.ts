/**
 * Les paires que le moteur propose entre un relevé et les écritures de la banque.
 *
 * L'appariement est déterministe et vient du Socle (`computeRapprochement`), dans les tolérances du
 * pack. Le rapprochement et la revue d'un relevé posent la même question : elle se pose ici, une
 * seule fois, pour que « à lettrer » veuille dire la même chose sur les deux écrans.
 */
import type {
  BankBookLine,
  BankStatementLine,
  SocleParams,
} from "@malica/socle/ports/repositories";
import {
  computeRapprochement,
  ecrituresPossibles,
} from "@malica/socle/engines/banque/rapprochement";

const aPlat = (l: BankStatementLine | BankBookLine) => ({
  id: l.id,
  at: l.at,
  label: l.label,
  montant: l.montant,
  reference: l.reference,
});
const reglages = (devise: string, params: SocleParams) => ({
  currency: devise,
  decimals: params.moneyDecimals,
  toleranceJours: params.rapprochementToleranceJours,
  toleranceMontant: params.rapprochementToleranceMontant,
});

/** `null` : rien à apparier d'un côté ou de l'autre. */
export function pairesProposees(
  lignes: readonly BankStatementLine[],
  ecritures: readonly BankBookLine[],
  devise: string,
  params: SocleParams,
): ReturnType<typeof computeRapprochement> | null {
  const bank = lignes.filter((l) => l.status === "ouverte").map(aPlat);
  const book = ecritures.filter((b) => !b.lettree).map(aPlat);
  if (bank.length === 0 || book.length === 0) return null;
  return computeRapprochement(reglages(devise, params), bank, book);
}

/** Ce que chaque ligne ouverte peut rejoindre au journal, quelle que soit la date. */
export function ecrituresALaMain(
  lignes: readonly BankStatementLine[],
  ecritures: readonly BankBookLine[],
  devise: string,
  params: SocleParams,
): ReadonlyMap<string, ReturnType<typeof ecrituresPossibles>> {
  const book = ecritures.filter((b) => !b.lettree).map(aPlat);
  return new Map(
    lignes
      .filter((l) => l.status === "ouverte")
      .map((l) => [l.id, ecrituresPossibles(reglages(devise, params), aPlat(l), book)]),
  );
}

const UN_JOUR = 86_400_000;

/** Les jours où chercher les écritures d'un relevé : ses bornes, élargies de la tolérance du pack. */
export function joursAvecTolerance(premier: string, dernier: string, toleranceJours: number) {
  const decaler = (jour: string, de: number) =>
    new Date(Date.parse(`${jour}T00:00:00Z`) + de * UN_JOUR).toISOString().slice(0, 10);
  return { from: decaler(premier, -toleranceJours), to: decaler(dernier, toleranceJours) };
}
