/**
 * Les écritures d'un bien, telles que la base les passera (`immo_dotation_constater`,
 * `immo_depreciation_constater`, `immo_sortir`) : l'écran les montre avant de comptabiliser.
 *
 * Seuls les montants naissent ici ; chaque ligne nomme son compte par son rôle
 * (`ComptesDuBien`). Une épreuve compare la sortie montrée à la sortie inscrite.
 */
import type { ComptesDuBien } from "../../ports/repositories.ts";
import { estNul, sommeDecimale } from "../../somme-decimale.ts";

export interface LigneAConfirmer {
  compte: keyof ComptesDuBien;
  sens: "debit" | "credit";
  montant: string;
}

const oppose = (montant: string) => (montant.startsWith("-") ? montant.slice(1) : `-${montant}`);

/** Un montant et ses deux comptes ; négatif, l'écriture s'inverse. */
function passer(
  montant: string,
  debit: keyof ComptesDuBien,
  credit: keyof ComptesDuBien,
): LigneAConfirmer[] {
  const inverse = montant.startsWith("-");
  const valeur = inverse ? oppose(montant) : montant;
  return [
    { compte: inverse ? credit : debit, sens: "debit", montant: valeur },
    { compte: inverse ? debit : credit, sens: "credit", montant: valeur },
  ];
}

export const ecritureDeDotation = (dotation: string): LigneAConfirmer[] =>
  passer(dotation, "dotation", "amort");

/** Une perte dote la dépréciation ; une reprise (mouvement négatif) la solde par un produit. */
export const ecritureDeDepreciation = (mouvement: string): LigneAConfirmer[] =>
  mouvement.startsWith("-")
    ? passer(oppose(mouvement), "deprec", "deprecReprise")
    : passer(mouvement, "deprecDotation", "deprec");

/** La sortie : l'écart de dotation de l'exercice, la sortie de l'actif, puis le prix. */
export function ecritureDeSortie(input: {
  decimals: number;
  valeurBrute: string;
  /** La dotation de l'exercice de sortie au plan, et ce que les livres en portent déjà. */
  dotation: string;
  dejaDote: string;
  cumul: string;
  cumulDepreciation: string;
  vnc: string;
  prix: string;
  tva: string;
}): LigneAConfirmer[] {
  const d = input.decimals;
  const ecart = sommeDecimale([input.dotation, oppose(input.dejaDote)], d);
  const debit = (compte: keyof ComptesDuBien, montant: string): LigneAConfirmer => ({
    compte,
    sens: "debit",
    montant,
  });
  const credit = (compte: keyof ComptesDuBien, montant: string): LigneAConfirmer => ({
    compte,
    sens: "credit",
    montant,
  });
  return [
    ...passer(ecart, "dotation", "amort"),
    debit("amort", input.cumul),
    debit("deprec", input.cumulDepreciation),
    debit("charge", input.vnc),
    credit("immo", input.valeurBrute),
    debit("debiteur", sommeDecimale([input.prix, input.tva], d)),
    credit("produit", input.prix),
    credit("tva", sommeDecimale([input.tva], d)),
  ].filter((l) => !estNul(l.montant, d));
}
