/**
 * Le chiffre de TVA d'un mois, côté société (maquette validée le 27 décembre 2026).
 *
 * Avant le dépôt, une estimation : le calcul du mois, moins le crédit que la dernière déclaration du
 * mois d'avant reporte, quand Malica la connaît. Après, les montants déposés, et eux seuls.
 */
import type { DeclarationDeTva } from "@malica/socle/ports/repositories";
import { moisDecale } from "@malica/socle/exercice";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";

export interface TvaDuMois {
  collectee: string | null;
  deductible: string | null;
  /** Le crédit repris du mois précédent ; nul : aucun, ou Malica ne le connaît pas. */
  credit: string | null;
  /** Positif : à payer ; négatif : un crédit qui se reporte. */
  solde: string | null;
  /** La dernière version déposée ; nulle : le mois est une estimation. */
  declaration: DeclarationDeTva | null;
}

const oppose = (v: string) => (v.startsWith("-") ? v.slice(1) : `-${v}`);

export function tvaDuMois(
  periode: string,
  calcul: { collectee: string; deductible: string; solde: string } | null,
  declarations: readonly DeclarationDeTva[],
  decimales: number,
): TvaDuMois {
  const derniereDe = (mois: string) =>
    declarations.find((d) => d.periode === mois && d.derniere) ?? null;
  const connu = (credit: string | undefined) =>
    credit === undefined || estNul(credit, decimales) ? null : credit;

  const declaration = derniereDe(periode);
  if (declaration)
    return {
      collectee: declaration.collectee,
      deductible: declaration.deductible,
      credit: connu(declaration.creditAnterieur),
      solde: sommeDecimale([declaration.aPayer, oppose(declaration.creditReporte)], decimales),
      declaration,
    };
  if (!calcul)
    return { collectee: null, deductible: null, credit: null, solde: null, declaration: null };
  const credit = connu(derniereDe(moisDecale(periode, 1))?.creditReporte);
  return {
    collectee: calcul.collectee,
    deductible: calcul.deductible,
    credit,
    solde: credit ? sommeDecimale([calcul.solde, oppose(credit)], decimales) : calcul.solde,
    declaration: null,
  };
}
