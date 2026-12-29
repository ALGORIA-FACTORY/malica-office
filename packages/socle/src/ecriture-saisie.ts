/**
 * L'écriture que le comptable saisit ou modifie — « forcée » (spec §4).
 *
 * Le Socle ne propose rien quand les montants lus ne se recoupent pas : le
 * comptable saisit alors l'écriture lui-même. Ce contrôle est le même pour
 * l'écran, qui dit « Équilibrée » ou ce qui manque, et pour l'API, qui refuse
 * avant d'écrire : deux contrôles finiraient par se contredire.
 *
 * Les montants sont des décimales EXACTES, lues en unités de la devise (le
 * nombre de décimales vient du pack, jamais d'ici — R4). Un flottant ne sait
 * pas que 0,1 + 0,2 = 0,3 ; la base, si, et elle refuserait une écriture que
 * l'écran aurait dite équilibrée.
 */
import { saisieDecimale } from "./saisie-decimale.ts";
import { enUnitesExactes, sommeDecimale } from "./somme-decimale.ts";

/**
 * Le compte d'une ligne d'achat dont la nature reste à choisir (24 décembre 2026) : vide. Jamais
 * le compte du paramétrage, qui rangeait une domiciliation en matières premières.
 */
export const COMPTE_A_CHOISIR = "";

/** Une ligne telle qu'elle part au Socle (`socle_ecriture_propose`). */
export interface LigneSaisie {
  account_code: string;
  libelle: string;
  debit: string;
  credit: string;
  tax_code: string | null;
  /** Pourquoi la TVA de la ligne ne se déduit pas, quand son code le demande. */
  motif_tva?: string | null | undefined;
}

/**
 * Ce qui empêche d'inscrire, dans l'ordre où on le dit : une écriture a au
 * moins deux lignes ; chaque ligne a un compte, un montant lisible dans la
 * devise, et un seul sens ; débit = crédit.
 */
export type DefautDeSaisie = "lignes" | "compte" | "montant" | "sens" | "desequilibre";

export interface ControleDeSaisie {
  totalDebit: string;
  totalCredit: string;
  defaut: DefautDeSaisie | null;
}

/**
 * Un champ vide vaut zéro ; le reste se relit comme toute saisie de montant
 * (`saisieDecimale` : « 1 234,500 », « ١٢٣٫٥ »). Ce qui ne s'y lit pas reste
 * tel quel, et `unites` le refuse : le défaut « montant » le dit à l'écran.
 */
const montantSaisi = (v: string) => (v.trim() === "" ? "0" : (saisieDecimale(v) ?? v.trim()));

function unites(v: string, decimales: number): bigint | null {
  try {
    const u = enUnitesExactes(montantSaisi(v), decimales);
    return u < 0n ? null : u;
  } catch {
    return null;
  }
}

export function controlerLaSaisie(
  lignes: readonly LigneSaisie[],
  decimales: number,
): ControleDeSaisie {
  const lus = lignes.map((l) => ({
    compte: l.account_code.trim(),
    debit: unites(l.debit, decimales),
    credit: unites(l.credit, decimales),
  }));
  const lisibles = lus.every((l) => l.debit !== null && l.credit !== null);
  const totaux = (cote: "debit" | "credit") =>
    lisibles
      ? sommeDecimale(
          lignes.map((l) => montantSaisi(l[cote])),
          decimales,
        )
      : "";
  const totalDebit = totaux("debit");
  const totalCredit = totaux("credit");
  const defaut: DefautDeSaisie | null =
    lignes.length < 2
      ? "lignes"
      : lus.some((l) => l.compte === "")
        ? "compte"
        : !lisibles
          ? "montant"
          : lus.some((l) => l.debit! > 0n === l.credit! > 0n)
            ? "sens"
            : totalDebit !== totalCredit
              ? "desequilibre"
              : null;
  return { totalDebit, totalCredit, defaut };
}

/** La ligne prête à partir : montants normalisés, compte sans espaces. */
export function ligneNormalisee(l: LigneSaisie): LigneSaisie {
  return {
    account_code: l.account_code.trim(),
    libelle: l.libelle.trim(),
    debit: montantSaisi(l.debit),
    credit: montantSaisi(l.credit),
    tax_code: l.tax_code,
    ...(l.motif_tva ? { motif_tva: l.motif_tva } : {}),
  };
}

/**
 * Ce qui manque pour équilibrer : le côté le plus court et l'écart, en décimales exactes ;
 * `null` quand l'écriture est équilibrée ou qu'un montant ne se lit pas. L'écran préremplit
 * « + Débit » / « + Crédit » et « Équilibrer » avec, sans rien décider : c'est l'arithmétique
 * du total affiché, et le serveur refait le contrôle (`controlerLaSaisie`).
 */
export function ecartDeLaSaisie(
  lignes: readonly LigneSaisie[],
  decimales: number,
): { cote: "debit" | "credit"; montant: string } | null {
  const { totalDebit, totalCredit } = controlerLaSaisie(lignes, decimales);
  if (totalDebit === "" || totalDebit === totalCredit) return null;
  const ecart = sommeDecimale([totalDebit, `-${totalCredit}`], decimales);
  return ecart.startsWith("-")
    ? { cote: "debit", montant: ecart.slice(1) }
    : { cote: "credit", montant: ecart };
}
