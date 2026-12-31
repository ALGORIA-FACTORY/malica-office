/**
 * La TVA d'un ensemble d'extraits : le SEUL calcul que font le mois
 * (`use-tva`), l'accueil (`use-accueil`), la synthèse du cabinet
 * (`use-synthese-client`) et le PV de réunion (`malica/pv/rediger`).
 *
 * Il vivait dans l'application web ; le PV, côté serveur, refaisait le même
 * assemblage à la main — et écartait EN SILENCE un extrait qui ne validait
 * pas, quand l'écran le refusait en le nommant. Il vit donc au Socle, où les
 * deux rives le lisent (3 novembre 2026).
 *
 * Une pièce dont l'extrait ne valide pas (un taux manquant, revue de #140)
 * n'est jamais écartée en silence : elle est « refusée », avec ce qui manque
 * (`EXTRAIT_ILLISIBLE:<champs>`), à côté des refus du moteur — et l'écran la
 * compte.
 */
import { ExtractV1 } from "../../contracts/extract.v1.ts";
import type { TvaV1 } from "../../contracts/tva.v1.ts";
import type { DeclarationTva, TaxRate } from "../../ports/repositories.ts";
import { D, sum, toFixedStr } from "../../domain/decimal.ts";
import { computeTva } from "./compute.ts";

type Entree = { item_id: string | null; extract: ExtractV1 };

/** Le motif d'un extrait qui ne valide pas le contrat : la pièce entière est hors du calcul. */
export const EXTRAIT_ILLISIBLE = "EXTRAIT_ILLISIBLE";

/**
 * Le motif d'un extrait dans une autre devise que celle du calcul
 * (`EXTRAIT_EN_DEVISE:<code>`) : la pièce entière est hors du calcul.
 *
 * 31 octobre 2026 : le calcul additionnait les montants de chaque extrait
 * sans regarder sa devise — 190,00 € de TVA comptaient 190,000 DT. Une pièce
 * en devise entre dans la TVA par l'extrait que le jugement a CONVERTI
 * (`app.extraits_de_la_tva`) ; sans cours, elle reste en devise, et le calcul
 * la refuse en la nommant, comme un extrait illisible.
 */
export const EXTRAIT_EN_DEVISE = "EXTRAIT_EN_DEVISE";

/**
 * Le motif d'une pièce en devise dont la conversion est refusée
 * (`CONVERSION_REFUSEE:<raison>`, `ConversionRefusee`) : une facture qui ne
 * tient pas dans sa devise, un écart hors de sa borne. Revue de #148 : la
 * lecture de la TVA laissait l'exception remonter et arrêtait tout le mois ;
 * la pièce sort désormais du calcul, nommée, et seule.
 */
export const CONVERSION_REFUSEE = "CONVERSION_REFUSEE";

/** Les motifs qui écartent une pièce ENTIÈRE du calcul (et non une ligne). */
export const HORS_DU_CALCUL = [EXTRAIT_ILLISIBLE, EXTRAIT_EN_DEVISE, CONVERSION_REFUSEE] as const;

/**
 * La marque que `app.extraits_de_la_tva` pose sur la LECTURE d'un avoir
 * (`signe` = -1) : ses montants imprimés, positifs, retranchent.
 */
export const SIGNE_DE_L_AVOIR = -1;

/** Un montant qui retranche : négatif quel que soit son signe imprimé, à ses décimales. */
const retranche = (montant: unknown): unknown =>
  typeof montant === "string" ? oppose(montant.replace(/^-/, "")) : montant;

/** Un montant au signe contraire, à ses décimales. */
function oppose(montant: unknown): unknown {
  if (typeof montant !== "string" || !/^-?\d+(\.\d+)?$/.test(montant)) return montant;
  const d = D(montant);
  return d.isZero() ? montant : d.negated().toFixed(montant.split(".")[1]?.length ?? 0);
}

/**
 * MAL-01 (audit du 9 décembre 2026) : la lecture d'un avoir pèse en MOINS dans
 * la TVA du mois. Une facture et son avoir total donnaient le double de la TVA
 * au lieu de zéro : le calcul additionnait l'avoir, lu aux montants positifs
 * qu'il imprime et au sens d'une facture, comme une facture de plus.
 *
 * Un extrait marqué par la porte (`signe` = {@link SIGNE_DE_L_AVOIR}) rend ses
 * lignes, ses droits et ses totaux négatifs — qu'ils aient été imprimés positifs
 * ou négatifs — et perd la marque. Tout autre extrait passe tel quel. À appliquer
 * APRÈS les montants corrigés au crayon, que la personne dit positifs.
 */
export function extraitSigne(extract: unknown): unknown {
  if (!estUnObjet(extract) || !("signe" in extract)) return extract;
  const { signe, ...reste } = extract;
  return signe === SIGNE_DE_L_AVOIR ? surSesMontants(reste, retranche) : reste;
}

/**
 * L'extrait d'une pièce qu'une déclaration reprend : chaque montant change de signe, celui d'une
 * facture comme celui d'un avoir.
 */
export const extraitOppose = (extract: unknown): unknown =>
  estUnObjet(extract) ? surSesMontants(extract, oppose) : extract;

function surSesMontants(
  extract: Record<string, unknown>,
  change: (montant: unknown) => unknown,
): Record<string, unknown> {
  const { lines, other_charges, totals, vat_non_deductible } = extract;
  const tous = (v: unknown) => (estUnObjet(v) ? changer(v, Object.keys(v), change) : v);
  return {
    ...extract,
    ...(Array.isArray(lines) ? { lines: lines.map((l) => changer(l, LIGNE, change)) } : {}),
    ...(Array.isArray(other_charges)
      ? { other_charges: other_charges.map((c) => changer(c, DROIT, change)) }
      : {}),
    ...(estUnObjet(totals) ? { totals: tous(totals) } : {}),
    ...(estUnObjet(vat_non_deductible) ? { vat_non_deductible: tous(vat_non_deductible) } : {}),
  };
}

/** Les montants d'une ligne et d'un droit d'extrait (`ExtractLineV1`, `ExtractChargeV1`). */
const LIGNE = ["base_ht", "vat_amount", "ttc"] as const;
const DROIT = ["amount"] as const;

function estUnObjet(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Les champs nommés d'un objet, changés ; le reste tel quel. */
function changer(
  v: unknown,
  champs: readonly string[],
  change: (montant: unknown) => unknown,
): unknown {
  if (!estUnObjet(v)) return v;
  return {
    ...v,
    ...Object.fromEntries(champs.filter((c) => c in v).map((c) => [c, change(v[c])])),
  };
}

/** Une ligne lue pour la TVA du mois : une pièce, ou la taxe retenue au règlement d'une pièce. */
export interface LigneDeLaTva {
  pieceId: string;
  extract: unknown;
  /** La pièce est déjà écartée en amont, avec sa raison (`CONVERSION_REFUSEE:…`). */
  refus?: string;
  /**
   * La taxe retenue à un fournisseur non établi (CTVA art. 19, § 1), due à l'État. `extract` en porte
   * alors la déduction, ou rien quand elle ne se déduit pas.
   */
  tvaRetenue?: string;
  /** Aucune pièce : `pieceId` désigne l'écriture. Elle compte au mois, sans case à cocher. */
  sansPiece?: true;
  /** Le montant d'un mois déjà déclaré, que ce mois retranche avant de compter le nouveau. */
  reprise?: true;
}

/**
 * Combien de PIÈCES ces lignes portent : une facture et la taxe retenue à son règlement, une ; une
 * écriture sans pièce, une.
 */
export const piecesDeLaTva = (rows: ReadonlyArray<{ pieceId: string }>): number =>
  new Set(rows.map((r) => r.pieceId.toLowerCase())).size;

/** La facture et la taxe retenue à son règlement portent la même pièce : ce sont deux lignes. */
const cleDeLaLigne = (l: Pick<LigneDeLaTva, "pieceId" | "tvaRetenue">) =>
  `${l.pieceId.toLowerCase()}|${l.tvaRetenue ? "retenue" : "piece"}`;

/**
 * Les pièces de la TVA d'une société SANS comptabilité mandatée : celles qu'elle a comptabilisées,
 * plus celles qui tiennent et que personne n'a encore reprises, en estimation. Une pièce des deux
 * côtés ne compte qu'une fois : l'écriture l'emporte sur la lecture. La règle de l'écran de la
 * TVA, que « Parler à Malica » suit aussi.
 */
export function reunirEcritesEtLues<L extends Pick<LigneDeLaTva, "pieceId" | "tvaRetenue">>(
  ecrites: readonly L[],
  lues: readonly L[],
): { lignes: L[]; estimation: boolean } {
  const dejaEcrites = new Set(ecrites.map(cleDeLaLigne));
  const enPlus = lues.filter((l) => !dejaEcrites.has(cleDeLaLigne(l)));
  return { lignes: [...ecrites, ...enPlus], estimation: enPlus.length > 0 };
}

export function tvaDesExtraits(args: {
  period: string;
  currency: { code: string; decimals: number };
  taux: ReadonlyArray<TaxRate>;
  /** Les lignes de la déclaration, au référentiel (`referentiel.declarationTva`). */
  declaration: DeclarationTva;
  rows: ReadonlyArray<LigneDeLaTva>;
}): TvaV1 {
  const achats: Entree[] = [];
  const ventes: Entree[] = [];
  const illisibles: TvaV1["refused"] = [];
  const retenues = args.rows.flatMap((r) => (r.tvaRetenue ? [r.tvaRetenue] : []));
  for (const row of args.rows) {
    if (row.tvaRetenue && row.extract === null) continue;
    if (row.refus) {
      illisibles.push({ reason: row.refus, item_id: row.pieceId });
      continue;
    }
    const lu = ExtractV1.safeParse(row.extract);
    if (!lu.success) {
      const champs = [...new Set(lu.error.issues.map((i) => i.path.join(".")))].sort();
      illisibles.push({ reason: `${EXTRAIT_ILLISIBLE}:${champs.join(",")}`, item_id: row.pieceId });
      continue;
    }
    if (lu.data.currency !== args.currency.code) {
      illisibles.push({ reason: `${EXTRAIT_EN_DEVISE}:${lu.data.currency}`, item_id: row.pieceId });
      continue;
    }
    const entree = { item_id: row.pieceId, extract: lu.data };
    if (lu.data.document_kind === "facture_vente") ventes.push(entree);
    else achats.push(entree);
  }
  const calcul = computeTva({
    period: args.period,
    currency: args.currency,
    tax_rates: args.taux.map((r) => ({
      code: r.code,
      label: r.label,
      rate: r.rate,
      valid_from: r.validFrom,
      valid_to: r.validTo,
      jurisdiction: r.jurisdiction,
    })),
    declaration: {
      nature_par_defaut: args.declaration.natureParDefaut,
      lignes: args.declaration.lignes.map(({ codeDeTaxe, taxeSupportee, ...l }) => ({
        ...l,
        tax_code: codeDeTaxe,
        taxe_supportee: taxeSupportee,
      })),
      affectations: args.declaration.affectations,
    },
    achats,
    ventes,
  });
  return {
    ...calcul,
    ...(retenues.length > 0
      ? { tva_retenue: toFixedStr(sum(retenues), args.currency.decimals) }
      : {}),
    refused: [...illisibles, ...calcul.refused],
  };
}
