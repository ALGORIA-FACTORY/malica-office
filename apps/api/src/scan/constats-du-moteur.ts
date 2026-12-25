/**
 * CE QUE LE MOTEUR A VU ET QUE LE JUGEMENT DOIT DIRE.
 *
 * Le moteur compare chaque total imprimé, le montant en lettres et les lignes à la solution qu'il
 * retient. Ces constats mouraient avec la lecture : une facture à « Total TTC 119,000 » et « Net à
 * payer 126,500 » sortait signalée du moteur, et son écriture se proposait à 119,000 sans un mot
 * (25 décembre 2026). Ils se gardent dans les drapeaux de l'extraction, comme les pages non lues,
 * et le jugement en fait une RÉSERVE : l'écriture reste possible, la comptabilité décide.
 *
 * Écrits et relus ici, et nulle part ailleurs. Une réserve ne se tait que si une personne a donné le
 * montant contredit lui-même (`drapeauxEnVigueur`).
 */
import type { SortieDuSudoku } from "@malica/sudoku";
import type { ReadFlag } from "@malica/socle/ports/malica";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";

/** Ce que chaque constat dit au cabinet ; `detail` porte les montants. */
const MOTIFS = {
  TOTAL_CONTREDIT: (d: string) => `Deux totaux imprimés se contredisent : ${d}. À vérifier.`,
  LETTRES_CONTREDITES: (d: string) =>
    `Le montant en lettres contredit le total en chiffres : ${d}. À vérifier.`,
  LIGNES_EN_ECART: (d: string) =>
    `La somme des lignes lues ne fait pas le total HT : ${d}. À vérifier.`,
  MONTANT_NON_REPRIS: (d: string) =>
    `Montant imprimé sous le total, non repris dans l'écriture : ${d}. À vérifier.`,
} as const satisfies Partial<Record<ReadFlag["code"], (detail: string) => string>>;

type Drapeau = { readonly field?: unknown; readonly code?: unknown; readonly detail?: unknown };

const estUnConstat = (code: unknown): code is keyof typeof MOTIFS =>
  typeof code === "string" && Object.hasOwn(MOTIFS, code);

/** Les champs de la grille dont les constats ont besoin (`champsDeLaGrille`). */
export interface RolesDesConstats {
  readonly ht: string | null;
  readonly lettres: string | null;
  /** Le total que l'écriture reçoit, pour la variante retenue. */
  readonly ttc: string | null;
}

/** Les totaux imprimés que la solution contredit, un noyau dont le net diffère compris. */
export const totauxContredits = (sortie: Pick<SortieDuSudoku, "ecarts_de_libelle">) =>
  (sortie.ecarts_de_libelle ?? []).flatMap((e) =>
    e.lu !== undefined && (e.genre === "contredit" || e.genre === "hors_du_noyau")
      ? [{ champ: e.champ, lu: e.lu, retenu: e.retenu }]
      : [],
  );

/**
 * Les constats d'une sortie du moteur. `imprimes` : les montants que la pièce imprime ; un écart de
 * lignes qui s'y trouve (un port, une remise) est expliqué par elle.
 */
export function constatsDuMoteur(
  sortie: SortieDuSudoku,
  roles: RolesDesConstats,
  imprimes: ReadonlySet<number>,
  decimales: number,
): ReadFlag[] {
  const ecrit = (v: string | number) => depuisUniteMineure(Number(v), decimales);
  const drapeau = (
    field: "totals.ttc" | "totals.base_ht",
    code: keyof typeof MOTIFS,
    detail: string,
  ): ReadFlag => ({ field, code, detail });
  const valeur = (champ: string | null) => (champ ? (sortie.champs[champ]?.valeur ?? null) : null);

  const totaux = totauxContredits(sortie).map((e) =>
    drapeau(
      e.champ === roles.ht ? "totals.base_ht" : "totals.ttc",
      "TOTAL_CONTREDIT",
      `${ecrit(e.lu)} ≠ ${ecrit(e.retenu)}`,
    ),
  );

  const [lettres, ttc] = [valeur(roles.lettres), valeur(roles.ttc)];
  const enLettres =
    sortie.abstention?.garde === "lettres_contredisent" && lettres !== null && ttc !== null
      ? [drapeau("totals.ttc", "LETTRES_CONTREDITES", `${ecrit(lettres)} ≠ ${ecrit(ttc)}`)]
      : [];

  // Des lignes toutes lues, aucune rangée laissée de côté, et leur somme ne fait aucun total de la
  // pièce : il en manque une, ou un montant est faux. Des lignes lues en partie ne disent rien.
  const l = sortie.lignes;
  const ht = valeur(roles.ht);
  const montants = l?.instances.map((i) => Number(i.montant?.valeur ?? Number.NaN)) ?? [];
  const somme = montants.reduce((s, m) => s + m, 0);
  const totauxLus = new Set(
    Object.values(sortie.champs).map((c) => Number(c.valeur ?? Number.NaN)),
  );
  const enEcart =
    l?.statut === "signale" &&
    l.complet === true &&
    ht !== null &&
    Number.isSafeInteger(somme) &&
    !totauxLus.has(somme) &&
    !imprimes.has(Math.abs(somme - Number(ht)));
  const lignes = enEcart
    ? [drapeau("totals.base_ht", "LIGNES_EN_ECART", `${ecrit(somme)} ≠ ${ecrit(ht)}`)]
    : [];

  const orphelins = (sortie.montants_orphelins ?? []).map((o) =>
    drapeau("totals.ttc", "MONTANT_NON_REPRIS", `${o.libelle} ${ecrit(o.valeur)}`),
  );
  return [...totaux, ...enLettres, ...lignes, ...orphelins];
}

/**
 * Les drapeaux qui tiennent encore, une fois retirés les constats qu'une personne a tranchés en
 * donnant le montant contredit lui-même. Corriger une quantité, une date, un tiers ou une ligne n'en
 * retire aucun ; les autres drapeaux de la lecture ne sont pas touchés.
 */
export function drapeauxEnVigueur<T extends Drapeau>(
  drapeaux: readonly T[] | null | undefined,
  donnes: readonly string[],
): T[] {
  return (drapeaux ?? []).filter((f) => !estUnConstat(f.code) || !donnes.includes(String(f.field)));
}

/** Les réserves que ces drapeaux imposent au jugement, une phrase chacune. */
export function reservesDesConstats(
  drapeaux: readonly Drapeau[] | null | undefined,
  donnes: readonly string[],
): string[] {
  return drapeauxEnVigueur(drapeaux, donnes).flatMap((f) =>
    estUnConstat(f.code) ? [MOTIFS[f.code](String(f.detail ?? ""))] : [],
  );
}
