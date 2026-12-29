/**
 * Le contrat de TVA — la forme d'une déclaration calculée par le moteur.
 *
 * Porte la TVA collectée et la TVA déductible par seau (taux et nature), les totaux et
 * le solde (positif : à payer), et les lignes de la déclaration telles que le référentiel
 * les définit. Il porte aussi ce que l'écran doit nommer : les pièces rangées sur la
 * nature par défaut faute d'attribution, les seaux sans ligne au référentiel (qui comptent
 * dans les totaux), les pièces refusées avec leur motif. Une ligne incertaine est un défaut
 * livré que l'expert-comptable doit confirmer (R10). Produit par `engines/tva`.
 */
import { z } from "zod";

const CONTRACT_VERSION = "tva.v1" as const;
const decimalString = z.string().regex(/^-?\d+(\.\d+)?$/);

/** Les deux sens d'une TVA : celle qu'on collecte, celle qu'on déduit. */
export const SensDeTva = z.enum(["collectee", "deductible"]);
export type SensDeTva = z.infer<typeof SensDeTva>;

/** Le sens d'une LIGNE : celui d'une TVA, ou une simple information (« Autres indications »). */
export const SensDUneLigneDeTva = z.enum([...SensDeTva.options, "information"]);
export type SensDUneLigneDeTva = z.infer<typeof SensDUneLigneDeTva>;

export const TvaBucket = z.object({
  tax_code: z.string(),
  /**
   * La nature de ce que le seau taxe (`ref.tva_natures`) : un seau par taux ET
   * par nature, pour que la déclaration isole la TVA des immobilisations.
   * `null` sur un seau d'avant la nature (ajout compatible, 3 novembre 2026).
   */
  nature: z.string().nullable().default(null),
  /** La ligne de la déclaration qui a reçu ce seau (`null` : aucune, voir `sans_ligne`). */
  ligne: z.string().nullable().default(null),
  rate: decimalString,
  base: decimalString,
  vat: decimalString,
});

/**
 * Une ligne de la déclaration, telle que le référentiel la définit
 * (`ref.tva_declaration_lignes`) et que le moteur la remplit. `nature` nulle :
 * la ligne reçoit toutes les natures de son sens.
 */
export const LigneDeDeclarationTva = z.object({
  code: z.string(),
  label: z.string(),
  sens: SensDUneLigneDeTva,
  nature: z.string().nullable(),
  base: decimalString,
  vat: decimalString,
  /**
   * Une ligne d'information : le nombre de pièces qui ne disent pas la TVA qu'elles portent. Leur
   * montant compte toutes taxes comprises, et l'écran demande de le compléter.
   */
  a_completer: z.number().int().positive().optional(),
  /** R10 : un défaut livré que l'expert-comptable doit confirmer (`ref`). */
  incertain: z.boolean(),
});
export type LigneDeDeclarationTva = z.infer<typeof LigneDeDeclarationTva>;

export const TvaV1 = z.object({
  contract: z.literal(CONTRACT_VERSION),
  period: z.string().regex(/^\d{4}-\d{2}$/),
  currency: z.string().length(3),
  collectee: z.array(TvaBucket),
  deductible: z.array(TvaBucket),
  totals: z.object({
    collectee: decimalString,
    deductible: decimalString,
    solde: decimalString, // collectée - déductible ; >0 = à payer
  }),
  /**
   * La TVA retenue à des fournisseurs non établis, payés dans le mois (CTVA art. 19, § 1) : due à
   * l'État EN PLUS du solde, dans la case des retenues de la déclaration. Celle qui se déduit est
   * déjà dans `deductible`. Absente quand rien n'est retenu.
   */
  tva_retenue: decimalString.optional(),
  /** Les lignes de la déclaration, dans l'ordre du référentiel ; leur somme par sens = `totals`. */
  declaration: z.array(LigneDeDeclarationTva).default([]),
  /**
   * Les lignes rangées sur la nature PAR DÉFAUT faute d'avoir pu l'attribuer
   * (`NATURE_NON_ATTRIBUEE`), ou parce que leur nature n'a pas de ligne au
   * référentiel (`NATURE_SANS_LIGNE:<nature>`). Elles COMPTENT dans les totaux ;
   * l'écran les nomme.
   */
  par_defaut: z
    .array(z.object({ reason: z.string(), item_id: z.string().nullable(), tax_code: z.string() }))
    .default([]),
  /**
   * Les seaux qu'aucune ligne du référentiel ne porte (pas de ligne pour leur
   * sens) : ils COMPTENT dans les totaux, la déclaration ne les montre pas, et
   * l'écran les nomme — un référentiel incomplet, pas une pièce à reprendre.
   */
  sans_ligne: z
    .array(
      z.object({ sens: SensDeTva, tax_code: z.string(), nature: z.string(), vat: decimalString }),
    )
    .default([]),
  refused: z.array(z.object({ reason: z.string(), item_id: z.string().nullable() })).default([]),
});
export type TvaV1 = z.infer<typeof TvaV1>;
