/**
 * La TVA de chaque taux, et le total de TVA d'une pièce à plusieurs taux. Pure.
 *
 * ================================================================= POURQUOI
 *
 * Pilote du 12 décembre 2026, ticket de pharmacie à deux taux (7 % et 19 %), sans total de TVA
 * imprimé : la fiche lisait `totals.vat` seul, nul à plusieurs taux, et disait « je n'ai pas lu »
 * la TVA d'une pièce que le jugement avait pourtant prouvée. La proposition, elle, savait déjà
 * composer ce total. Deux calculs du même montant auraient fini par diverger : il n'y en a plus
 * qu'un, ici, que la proposition et la fiche appellent.
 *
 * ======================================================== CE QU'IL PROMET
 *
 * Il ne part que des montants que le jugement a RETENUS (`ResultatNormalisation.montants`), et
 * rend `null` dès qu'une base manque : aucun total ne se compose d'une base non lue, aucune TVA
 * ne se calcule d'une base que rien ne prouve. La TVA d'un taux est celle que l'écriture porte
 * (`tvaDeBase`, le calcul même qui vérifie la facture ; la TVA lue quand la pièce n'a qu'un
 * taux) ; la TVA IMPRIMÉE du taux est confrontée, jamais substituée :
 *
 *   - `lue`      : la pièce l'imprime, et c'est la même ;
 *   - `calculee` : la pièce ne l'imprime pas pour ce taux ;
 *   - `ecart`    : la pièce imprime autre chose (un arrondi d'une autre convention) — les deux
 *                  se disent, l'écriture garde la sienne.
 *
 * Le total est la TVA totale imprimée quand le jugement l'a retenue (`lue`), sinon la somme des
 * taux (`somme`).
 */
import { tvaDeBase, type ResultatNormalisation } from "./normaliser-montants.ts";

export type OrigineDeLaTvaDUnTaux = "lue" | "calculee" | "ecart";

export interface TvaDUnTaux {
  /** Le taux décimal du paramétrage (« 0.07 »). */
  taux: string;
  /** La base retenue, en unités mineures. */
  base: number;
  /** La TVA que l'écriture porte, en unités mineures. */
  tva: number;
  /** La TVA imprimée pour ce taux, en unités mineures ; `null` : non imprimée ou non lue. */
  imprimee: number | null;
  origine: OrigineDeLaTvaDUnTaux;
}

export interface TvaParTaux {
  parTaux: TvaDUnTaux[];
  /** Le total de TVA, en unités mineures. */
  total: number;
  origineDuTotal: "lue" | "somme";
}

export function tvaParTaux(
  m: Pick<ResultatNormalisation["montants"], "bases" | "tva">,
  /** La TVA imprimée de chaque taux, dans l'ordre des bases, en unités mineures. */
  imprimeeParTaux: ReadonlyArray<number | null> = [],
): TvaParTaux | null {
  // Une base non lue : rien ne se compose. Aucune base : le total est celui que la pièce imprime,
  // ou nul (une pièce sans ligne de TVA), et aucun taux ne se dit.
  if (m.bases.some((b) => b.ht === null)) return null;
  const parTaux = m.bases.map((b, i): TvaDUnTaux => {
    const tva = m.bases.length === 1 && m.tva !== null ? m.tva : tvaDeBase(b.ht!, b.taux);
    const imprimee = imprimeeParTaux[i] ?? null;
    return {
      taux: b.taux,
      base: b.ht!,
      tva,
      imprimee,
      origine: imprimee === null ? "calculee" : imprimee === tva ? "lue" : "ecart",
    };
  });
  return {
    parTaux,
    total: m.tva ?? parTaux.reduce((s, t) => s + t.tva, 0),
    origineDuTotal: m.tva !== null ? "lue" : "somme",
  };
}
