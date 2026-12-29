/**
 * Une opération du relevé n'entre qu'une fois au compte, d'où qu'elle vienne : le relevé que Malica
 * a lu, ou le fichier de la banque. Les deux chemins comparent ici, aux lignes déjà au compte, sans
 * dépendre de la clé que chacun leur a donnée.
 *
 *   - même date, même montant, même libellé : la même opération. Deux commissions identiques le
 *     même jour sont deux opérations : elles se comptent, elles ne se confondent pas ;
 *   - le libellé change d'une lecture à l'autre. Quand le relevé recouvre déjà des lignes du compte,
 *     une opération du même jour et du même montant y est donc déjà, sous un autre libellé ;
 *   - sans recouvrement, un autre libellé est une autre opération : aucune ligne ne se perd.
 *
 * Module pur : aucune base, aucun réseau.
 */
import { D } from "../../domain/decimal.ts";
import { sansAccents } from "./frais-de-ligne.ts";

export interface OperationDuReleve {
  at: string;
  label: string;
  /** Décimal signé. */
  montant: string;
}

const jourEtMontant = (o: OperationDuReleve): string =>
  `${o.at.slice(0, 10)}|${D(o.montant).toString()}`;
const libelle = (o: OperationDuReleve): string =>
  sansAccents(o.label)
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Pour chaque opération lue, la ligne du compte qui la porte déjà ; `null` : elle est nouvelle. */
export function operationsDejaAuCompte<L extends OperationDuReleve>(
  lues: readonly OperationDuReleve[],
  auCompte: readonly L[],
): Array<L | null> {
  const libres = new Map<string, L[]>();
  for (const l of auCompte) {
    const cle = jourEtMontant(l);
    libres.set(cle, [...(libres.get(cle) ?? []), l]);
  }
  const prendre = (o: OperationDuReleve, convient: (l: L) => boolean): L | null => {
    const candidates = libres.get(jourEtMontant(o)) ?? [];
    const i = candidates.findIndex(convient);
    return i < 0 ? null : candidates.splice(i, 1)[0]!;
  };
  const trouvees = lues.map((o) => prendre(o, (l) => libelle(l) === libelle(o)));
  if (trouvees.every((l) => l === null)) return trouvees;
  return trouvees.map((l, i) => l ?? prendre(lues[i]!, () => true));
}

/** Les rangs que prennent des opérations nouvelles, après celles du même jour et du même montant. */
export function rangsDesNouvelles(
  nouvelles: readonly OperationDuReleve[],
  auCompte: readonly OperationDuReleve[],
): number[] {
  const comptees = new Map<string, number>();
  const suivant = (o: OperationDuReleve): number => {
    const n = (comptees.get(jourEtMontant(o)) ?? 0) + 1;
    comptees.set(jourEtMontant(o), n);
    return n;
  };
  auCompte.forEach(suivant);
  return nouvelles.map(suivant);
}
