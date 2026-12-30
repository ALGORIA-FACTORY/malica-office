/**
 * Le chiffre de TVA d'un mois, côté société et côté comptabilité (maquette validée le 27 décembre 2026).
 *
 * Avant le dépôt, une estimation : le calcul du mois, moins le crédit que la dernière déclaration du
 * mois d'avant reporte, quand Malica la connaît. Après, les montants déposés, et eux seuls.
 *
 * Au Socle : les écrans et « Parler à Malica » disent le même chiffre, par la même règle.
 */
import type { DeclarationDeTva, Echeance, TvaADeclarer } from "../../ports/repositories.ts";
import { moisDecale } from "../../exercice.ts";
import { estNul, sommeDecimale } from "../../somme-decimale.ts";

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

/** Le calcul des pièces cochées, dans la forme que lit `tvaDuMois`. */
export const tvaDuCalcul = (c: Pick<TvaADeclarer, "collectee" | "deductible" | "decimales">) => ({
  collectee: c.collectee,
  deductible: c.deductible,
  solde: sommeDecimale([c.collectee, oppose(c.deductible)], c.decimales),
});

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

/** Une échéance attend un geste : elle n'est pas faite, ou sa déclaration déposée est à revoir. */
export const attendUnGeste = (e: {
  status: string;
  tvaARevoir?: Echeance["tvaARevoir"];
}): boolean => e.status !== "fait" || Boolean(e.tvaARevoir);

/** Pas faite, et le dernier jour où elle n'était pas en retard est passé. */
export const estEnRetard = (
  e: Pick<Echeance, "status" | "enRetardApres">,
  aujourdhui: string,
): boolean => e.status !== "fait" && e.enRetardApres < aujourdhui;

/**
 * Les échéances de TVA à montrer, une par mois : celles de l'année, celles qui attendent encore un
 * geste, et le mois qui vient. Un mois au calendrier sous deux formes garde celle qui est déposée.
 */
export function moisDeTva(
  echeances: readonly Echeance[],
  periode: string,
  moisCourant: string,
): Array<Echeance & { period: string }> {
  const parMois = new Map<string, Echeance & { period: string }>();
  const suivant = moisDecale(moisCourant, -1);
  for (const e of echeances) {
    const mois = e.period;
    if (!e.estTva || !mois || !/^\d{4}-\d{2}$/.test(mois) || mois > suivant) continue;
    if (mois.slice(0, 4) !== periode.slice(0, 4) && !attendUnGeste(e)) continue;
    if (parMois.get(mois)?.status !== "fait") parMois.set(mois, { ...e, period: mois });
  }
  return [...parMois.values()].sort((a, b) => a.period.localeCompare(b.period));
}
