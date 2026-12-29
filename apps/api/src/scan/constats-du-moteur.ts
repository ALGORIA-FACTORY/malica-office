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
import type { MessageKey } from "@malica/socle/messages-fr";
import type { Phrase } from "@malica/socle/phrase";
import type { ReadFlag } from "@malica/socle/ports/malica";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";

import { phrase } from "./dire-le-jugement.ts";

/** Ce que chaque constat dit au cabinet, par sa clé ; `detail` porte les montants. */
const MOTIFS = {
  TOTAL_CONTREDIT: "jugement.constat.total",
  LETTRES_CONTREDITES: "jugement.constat.lettres",
  LIGNES_EN_ECART: "jugement.constat.lignes",
  LIGNES_NON_LUES: "jugement.constat.lignes_non_lues",
  MONTANT_NON_REPRIS: "jugement.constat.non_repris",
  "moteur.non_execute": "jugement.constat.non_controle",
} as const satisfies Partial<Record<ReadFlag["code"], MessageKey>>;

type Drapeau = { readonly field?: unknown; readonly code?: unknown; readonly detail?: unknown };

const estUnConstat = (code: unknown): code is keyof typeof MOTIFS =>
  typeof code === "string" && Object.hasOwn(MOTIFS, code);

/** Les champs de la grille dont les constats ont besoin (`champsDeLaGrille`). */
export interface RolesDesConstats {
  readonly ht: string | null;
  readonly lettres: string | null;
  /** Le total que l'écriture reçoit, pour la variante retenue. */
  readonly ttc: string | null;
  /** Ce que la preuve `lignes` de la grille compare ; nul : la grille ne lit aucune ligne. */
  readonly lignes: RolesDesLignes | null;
}

/** Les totaux que la somme des lignes peut faire, tels que les preuves de la grille les nomment. */
export interface RolesDesLignes {
  /** La grille attend des lignes sur toute pièce de son type (`ref.grille_champs.obligatoire`). */
  readonly attendues: boolean;
  /** Le total avant remise globale. */
  readonly brut: string | null;
  readonly remise: string | null;
  /** Les totaux faits du total HT, pour la variante retenue (le TTC). */
  readonly totaux: readonly string[];
  /** Ce que ces totaux ajoutent au total HT (TVA, FODEC, timbre) : une ligne peut le porter. */
  readonly ajouts: readonly string[];
}

/** Les totaux imprimés que la solution contredit, un noyau dont le net diffère compris. */
export const totauxContredits = (sortie: Pick<SortieDuSudoku, "ecarts_de_libelle">) =>
  (sortie.ecarts_de_libelle ?? []).flatMap((e) =>
    e.lu !== undefined && (e.genre === "contredit" || e.genre === "hors_du_noyau")
      ? [{ champ: e.champ, lu: e.lu, retenu: e.retenu }]
      : [],
  );

/** Toutes les sommes d'une partie des montants, la somme vide comprise. */
const sommesPartielles = (montants: readonly number[]): number[] =>
  montants.reduce<number[]>((s, m) => [...s, ...s.map((x) => x + m)], [0]);

/**
 * Les lignes lues font-elles un total de la pièce ?
 *
 * Une facture dont une ligne manque se fermait quand même par son pied, et sortait « prouvée » avec
 * un tableau partiel, ou sans tableau. Ses lignes sont rapprochées quand le moteur les a prouvées,
 * ou quand leur somme fait :
 * - le total HT ou le total brut ;
 * - l'un d'eux avant la remise globale imprimée ;
 * - le total HT augmenté de ce que la grille y ajoute (des lignes en TTC, la FODEC ou le timbre
 *   portés par une ligne) ;
 * - l'un d'eux à un montant imprimé près, quand aucune rangée du tableau n'est laissée de côté, ou
 *   quand les lignes dépassent le total (une remise au libellé illisible) : une ligne qui manque ne
 *   fait jamais dépasser.
 * L'arrondi est celui du moteur (`pack.tolerance`), une fois par ligne : chacune est un produit
 * arrondi. Une grille sans preuve de lignes, ou qui ne les attend pas, n'exige rien : une facture de
 * service public, un ticket ou un avoir sont d'autres types, leur grille le dit.
 *
 * Rend `null` quand rien n'est à redire, sinon la somme lue (`null` : aucune ligne).
 */
export function lignesNonRapprochees(
  sortie: Pick<SortieDuSudoku, "champs" | "lignes" | "issue">,
  roles: Pick<RolesDesConstats, "ht" | "lignes">,
  imprimes: ReadonlySet<number>,
  tolerance: number,
): { readonly somme: number | null; readonly ht: number } | null {
  const l = sortie.lignes;
  const champ = (code: string | null) => (code ? sortie.champs[code] : undefined);
  const montant = (code: string | null): number | null => {
    const c = champ(code);
    if (c?.instances?.length)
      return c.instances.reduce((s, i) => s + Number(i.valeur ?? Number.NaN), 0);
    return c?.valeur == null ? null : Number(c.valeur);
  };
  const lus = (codes: readonly (string | null)[]) =>
    codes.map(montant).filter((v): v is number => Number.isSafeInteger(v));
  const [ht] = lus([roles.ht]);
  if (!roles.lignes || ht === undefined || l?.statut === "prouve") return null;
  const htProuve = champ(roles.ht)?.statut === "prouve";
  if (!l || l.instances.length === 0)
    return roles.lignes.attendues && sortie.issue === "prouvee" ? { somme: null, ht } : null;
  // Des lignes lues en partie ne se comparent qu'à un total prouvé.
  if (!l.complet && !htProuve) return null;

  const montants = l.instances.map((i) => Number(i.montant?.valeur ?? Number.NaN));
  const somme = montants.reduce((s, m) => s + (Number.isSafeInteger(m) ? m : 0), 0);
  const { brut, remise, totaux, ajouts } = roles.lignes;
  const avantRemise = lus([remise]).map((r) => Math.sign(ht || 1) * Math.abs(r));
  const attendus = [
    ...lus([brut, ...totaux]),
    ...sommesPartielles(lus(ajouts)).map((a) => ht + a),
  ].flatMap((t) => [t, ...avantRemise.map((r) => t + r)]);
  const arrondi = tolerance * l.instances.length;
  const ecart = Math.abs(somme - ht);
  const depasse = Math.sign(ht || 1) * somme > Math.sign(ht || 1) * ht;
  const rapproche =
    montants.every(Number.isSafeInteger) &&
    (attendus.some((t) => Math.abs(somme - t) <= arrondi) ||
      (imprimes.has(ecart) && (l.complet === true || depasse)));
  return rapproche ? null : { somme, ht };
}

/**
 * Les constats d'une sortie du moteur. `imprimes` : les montants que la pièce imprime ; un écart de
 * lignes qui s'y trouve (un port, une remise) est expliqué par elle. `tolerance` : l'arrondi que le
 * moteur admet sur un produit, à la précision de la pièce.
 */
export function constatsDuMoteur(
  sortie: SortieDuSudoku,
  roles: RolesDesConstats,
  imprimes: ReadonlySet<number>,
  decimales: number,
  tolerance: number,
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

  const nonRapprochees = lignesNonRapprochees(sortie, roles, imprimes, tolerance);
  const lignes = !nonRapprochees
    ? []
    : nonRapprochees.somme === null
      ? [drapeau("totals.base_ht", "LIGNES_NON_LUES", ecrit(nonRapprochees.ht))]
      : [
          drapeau(
            "totals.base_ht",
            "LIGNES_EN_ECART",
            `${ecrit(nonRapprochees.somme)} ≠ ${ecrit(nonRapprochees.ht)}`,
          ),
        ];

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
): Phrase[] {
  return drapeauxEnVigueur(drapeaux, donnes).flatMap((f) =>
    estUnConstat(f.code) ? [phrase(MOTIFS[f.code], { detail: String(f.detail ?? "") })] : [],
  );
}
