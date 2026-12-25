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
import { computeRapprochement } from "@malica/socle/engines/banque/rapprochement";

/** `null` : rien à apparier d'un côté ou de l'autre. */
export function pairesProposees(
  lignes: readonly BankStatementLine[],
  ecritures: readonly BankBookLine[],
  devise: string,
  params: SocleParams,
): ReturnType<typeof computeRapprochement> | null {
  const aPlat = (l: BankStatementLine | BankBookLine) => ({
    id: l.id,
    at: l.at,
    label: l.label,
    montant: l.montant,
    reference: l.reference,
  });
  const bank = lignes.filter((l) => l.status === "ouverte").map(aPlat);
  const book = ecritures.filter((b) => !b.lettree).map(aPlat);
  if (bank.length === 0 || book.length === 0) return null;
  return computeRapprochement(
    {
      currency: devise,
      decimals: params.moneyDecimals,
      toleranceJours: params.rapprochementToleranceJours,
      toleranceMontant: params.rapprochementToleranceMontant,
    },
    bank,
    book,
  );
}

const UN_JOUR = 86_400_000;

/** Les jours où chercher les écritures d'un relevé : ses bornes, élargies de la tolérance du pack. */
export function joursAvecTolerance(premier: string, dernier: string, toleranceJours: number) {
  const decaler = (jour: string, de: number) =>
    new Date(Date.parse(`${jour}T00:00:00Z`) + de * UN_JOUR).toISOString().slice(0, 10);
  return { from: decaler(premier, -toleranceJours), to: decaler(dernier, toleranceJours) };
}
