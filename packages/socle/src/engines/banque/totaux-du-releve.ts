/**
 * Les totaux qu'un relevé imprime, face à la somme de ses lignes — déterministe.
 *
 * Deux façons d'imprimer « TOTAUX » se rencontrent : les mouvements seuls, ou les mouvements ET
 * l'ancien solde, repris dans sa colonne (créditeur au crédit, débiteur au débit). Le solveur du
 * lecteur (`releve.rs`) admet les deux ; l'écran et le rejugement d'un relevé corrigé n'admettaient
 * que la première, et signalaient un écart sur un relevé que le solveur venait de prouver
 * (28 décembre 2026).
 *
 * L'un ou l'autre, jamais un mélange : les deux totaux se lisent de la même façon.
 *
 * Module pur : des entiers en unités mineures, aucune base, aucun réseau.
 */
export interface TotauxDuReleve {
  /** Les totaux imprimés, en valeur absolue ; nul : non lu, rien à comparer. */
  readonly imprimes: { readonly credits: bigint | null; readonly debits: bigint | null };
  /** Les sommes des lignes, en valeur absolue. */
  readonly sommes: { readonly credits: bigint; readonly debits: bigint };
  /** L'ancien solde signé (positif : créditeur) ; nul : illisible, seuls les mouvements comptent. */
  readonly ancienSolde: bigint | null;
}

/** Les totaux que ni l'une ni l'autre lecture n'explique ; vides quand tout se retrouve. */
export function totauxEnEcart({
  imprimes,
  sommes,
  ancienSolde,
}: TotauxDuReleve): ("credits" | "debits")[] {
  const ecarts = (credits: bigint, debits: bigint) => [
    ...(imprimes.credits !== null && imprimes.credits !== credits ? (["credits"] as const) : []),
    ...(imprimes.debits !== null && imprimes.debits !== debits ? (["debits"] as const) : []),
  ];
  const seuls = ecarts(sommes.credits, sommes.debits);
  if (seuls.length === 0 || ancienSolde === null || ancienSolde === 0n) return seuls;
  const repris =
    ancienSolde > 0n
      ? ecarts(sommes.credits + ancienSolde, sommes.debits)
      : ecarts(sommes.credits, sommes.debits - ancienSolde);
  return repris.length === 0 ? [] : seuls;
}
