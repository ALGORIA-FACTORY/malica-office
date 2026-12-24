import type { MessageKey } from "@/i18n";

/**
 * Ce que veut dire une ligne de l'écriture d'un règlement (24 décembre 2026 : « crédit banque,
 * c'est faux », sur un virement au fournisseur). La trésorerie est la classe 5 du système
 * comptable, les fournisseurs le 40, les clients le 41 (NC 01) : le côté dit le reste. Une
 * retenue, un effet ou une avance n'a pas de phrase : la ligne garde son libellé.
 */
export function sensDUneLigneDeReglement(l: {
  account_code: string;
  debit: string;
}): MessageKey | null {
  const auDebit = Number(l.debit) > 0;
  if (l.account_code.startsWith("5"))
    return auDebit ? "cab.reglement.argentEntre" : "cab.reglement.argentSort";
  if (l.account_code.startsWith("40") && auDebit) return "cab.reglement.dettePayee";
  if (l.account_code.startsWith("41") && !auDebit) return "cab.reglement.creanceReglee";
  return null;
}
