import type { LigneDeReglementLue } from "@malica/socle/ports/repositories";

import type { MessageKey } from "@/i18n";

/**
 * Ce que veut dire une ligne de l'écriture d'un règlement (24 décembre 2026 : « crédit banque,
 * c'est faux », sur un virement au fournisseur). Le Socle dit le rôle du compte, le côté dit le
 * reste. Une retenue, un effet ou une avance n'a pas de phrase : la ligne garde son libellé.
 */
export function sensDUneLigneDeReglement(
  l: Pick<LigneDeReglementLue, "role" | "debit">,
): MessageKey | null {
  const auDebit = Number(l.debit) > 0;
  if (l.role === "tresorerie")
    return auDebit ? "cab.reglement.argentEntre" : "cab.reglement.argentSort";
  if (l.role === "fournisseur" && auDebit) return "cab.reglement.dettePayee";
  if (l.role === "client" && !auDebit) return "cab.reglement.creanceReglee";
  return null;
}
