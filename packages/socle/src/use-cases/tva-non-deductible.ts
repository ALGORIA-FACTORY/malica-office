/**
 * La TVA payée et non déduite (CTVA art. 9, 10 et 18) : elle entre dans le coût, jamais dans un
 * compte de TVA déductible.
 *
 * Deux règles, et chacune une seule fois. `tvaAuCout` compose l'écriture : la part exclue d'un
 * achat, puis la part qu'un assujetti partiel ne déduit pas. `lignesDeTaxe` relit une écriture,
 * proposée ou saisie : parmi ses lignes de coût, lesquelles sont la taxe elle-même ? La déclaration
 * en a besoin, elle demande un montant hors TVA.
 *
 * Les codes, les motifs et les taux viennent du référentiel : aucun n'est écrit ici.
 */
import type { JournalLineV1 } from "../contracts/pivot.v1.ts";
import { D, repartir, sum, toFixedStr } from "../domain/decimal.ts";
import type { LigneSaisie } from "../ecriture-saisie.ts";

/** Pourquoi la TVA d'une ligne est au coût, et le code de taxe que la pièce imprime pour elle. */
export type TvaDUneLigneAuCout = {
  motif_tva?: string;
  code_lu?: string;
};
export type LigneMotivee = JournalLineV1 & TvaDUneLigneAuCout;

/** La part d'une base qui n'ouvre pas de déduction, par compte et par code de taxe. */
export interface PartExclue {
  account_code: string;
  tax_code: string;
  /** Le montant hors TVA exclu, et celui de toute la base de ce compte à ce code. */
  exclu: string;
  base: string;
}

export interface TvaAuCout {
  /** Le code de taxe d'une TVA non déductible, et le libellé de sa ligne. */
  code: string;
  libelle: string;
  exclusions: readonly PartExclue[];
  /** Le motif des parts exclues. */
  motif: string;
  /** L'assujetti partiel : la part qu'il déduit, entre 0 et 1, et le motif du reste. */
  prorata: { deductible: string; motif: string } | null;
}

/**
 * Chaque base exclue devient deux lignes du même compte, le hors taxe puis sa TVA ; la TVA qui
 * reste se déduit, à hauteur du prorata, et le surplus rejoint la charge qui la porte. La somme des
 * débits ne bouge pas : chaque partage se fait au plus fort reste. Le nombre de lignes ne dépend
 * que des parts, jamais des montants : une pièce en devise et sa conversion restent appariées.
 */
export function tvaAuCout(
  lignes: readonly JournalLineV1[],
  estUnCompteDeTva: (compte: string) => boolean,
  regle: TvaAuCout,
  decimales: number,
): LigneMotivee[] {
  const estUneBase = (l: JournalLineV1) =>
    !!l.tax_code && !estUnCompteDeTva(l.account_code) && D(l.debit).gt(0);
  const apres = new Map<number, LigneMotivee[]>();
  const ecrire = (l: JournalLineV1, montant: string, change: Partial<LigneMotivee> = {}) => ({
    ...l,
    ...change,
    debit: montant,
  });

  lignes.forEach((t, iTva) => {
    if (!t.tax_code || !estUnCompteDeTva(t.account_code) || !D(t.debit).gt(0)) return;
    const bases = lignes.flatMap((l, i) => (estUneBase(l) && l.tax_code === t.tax_code ? [i] : []));
    if (bases.length === 0) return;
    const partages = bases.map((i) => {
      const l = lignes[i]!;
      const e = regle.exclusions.find(
        (x) => x.account_code === l.account_code && x.tax_code === l.tax_code,
      );
      if (!e || D(e.exclu).isZero()) return { i, garde: D(l.debit), exclu: null };
      const [exclu, garde] = repartir(l.debit, [e.exclu, D(e.base).minus(e.exclu)], decimales);
      return { i, garde: D(e.exclu).eq(e.base) ? null : garde!, exclu: exclu! };
    });
    const parts = repartir(
      t.debit,
      partages.flatMap((p) => [p.garde ?? D(0), p.exclu ?? D(0)]),
      decimales,
    );
    const gardees = partages.map((_, k) => parts[2 * k]!);
    const deduite = regle.prorata
      ? D(toFixedStr(sum(gardees).times(regle.prorata.deductible), decimales))
      : sum(gardees);
    const surplus = sum(gardees).minus(deduite);
    const surplusParBase =
      regle.prorata && partages.some((p) => p.garde?.gt(0))
        ? repartir(
            surplus,
            partages.map((p) => p.garde ?? D(0)),
            decimales,
          )
        : null;
    const auCout = { tax_code: regle.code, code_lu: t.tax_code };
    partages.forEach((p, k) => {
      const l = lignes[p.i]!;
      const montant = (v: { toFixed: (n: number) => string }) => v.toFixed(decimales);
      apres.set(p.i, [
        ...(p.garde ? [ecrire(l, montant(p.garde))] : []),
        ...(p.exclu
          ? [
              ecrire(l, montant(p.exclu), { ...auCout, motif_tva: regle.motif }),
              ecrire(l, montant(parts[2 * k + 1]!), {
                ...auCout,
                label: regle.libelle,
                motif_tva: regle.motif,
              }),
            ]
          : []),
        ...(surplusParBase && p.garde
          ? [
              ecrire(l, montant(surplusParBase[k]!), {
                ...auCout,
                label: regle.libelle,
                motif_tva: regle.prorata!.motif,
              }),
            ]
          : []),
      ]);
    });
    apres.set(iTva, [ecrire(t, toFixedStr(deduite, decimales))]);
  });
  return lignes.flatMap((l, i) => apres.get(i) ?? [l]);
}

/**
 * Les lignes d'une écriture qui sont elles-mêmes une TVA non déduite, par leur rang (0, 1…). La part
 * du prorata l'est toujours. Une autre l'est quand une base du même compte, au même motif, donne ce
 * montant à un taux du référentiel, à l'unité près. Rien ne le dit : le montant reste à compléter.
 */
export function lignesDeTaxe(
  lignes: readonly LigneSaisie[],
  regle: {
    /** Les codes de taxe d'une TVA non déductible. */
    codes: ReadonlySet<string>;
    /** Les motifs dont la ligne entière est une taxe. */
    motifsDeTaxe: ReadonlySet<string>;
    /** Les taux en vigueur, supérieurs à zéro. */
    taux: readonly string[];
    decimales: number;
  },
): Set<number> {
  const unite = D(1).div(D(10).pow(regle.decimales));
  const montant = (l: LigneSaisie) => D(l.debit).minus(D(l.credit));
  const auCout = lignes.flatMap((l, i) => (l.tax_code && regle.codes.has(l.tax_code) ? [i] : []));
  return new Set(
    auCout.filter((i) => {
      const l = lignes[i]!;
      if (l.motif_tva && regle.motifsDeTaxe.has(l.motif_tva)) return true;
      return auCout.some((j) => {
        const b = lignes[j]!;
        return (
          j !== i &&
          b.account_code === l.account_code &&
          b.motif_tva === l.motif_tva &&
          regle.taux.some((t) => montant(b).times(t).minus(montant(l)).abs().lte(unite))
        );
      });
    }),
  );
}
