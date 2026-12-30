/**
 * Le contrat d'amortissement — la forme d'un plan, d'une dépréciation et d'une cession.
 *
 * Décrit, et valide à l'exécution (zod), ce que le moteur des immobilisations rend :
 * un plan annuel (base, taux, dotation, cumul, valeur nette), une dépréciation ou reprise
 * à une date, et une cession (prix, valeur nette, plus ou moins-value). Tous les
 * montants sont des chaînes décimales, jamais des flottants ; la durée d'usage est lue au
 * pack, jamais écrite en dur (R4). Utilisé par le moteur `engines/immo` et l'écran des
 * immobilisations du cabinet.
 */
import { z } from "zod";

const CONTRACT_VERSION = "amortissement.v1" as const;
const decimalString = z.string().regex(/^-?\d+(\.\d+)?$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Une dotation annuelle : base, taux appliqué, dotation, cumul, VNC de fin. */
export const AmortissementLigne = z.object({
  /** L'année où l'exercice se clôt. Deux exercices peuvent se clore la même année. */
  exercice: z.number().int(),
  /** Les bornes de l'exercice ; `from` et `to` sont celles des mois amortis. */
  debut: isoDate,
  cloture: isoDate,
  from: isoDate,
  to: isoDate,
  months: z.number().int().min(0).max(12),
  base: decimalString,
  taux: decimalString,
  dotation: decimalString,
  cumul: decimalString,
  vnc: decimalString,
  /**
   * Ce dont la dotation est faite : une part, ou deux quand une dépréciation change le plan en
   * cours d'exercice. Chaque part se répartit sur ses propres mois.
   */
  parts: z.array(
    z.object({
      from: isoDate,
      months: z.number().int().min(1).max(12),
      dotation: decimalString,
    }),
  ),
});
export type AmortissementLigne = z.infer<typeof AmortissementLigne>;

export const AmortissementV1 = z.object({
  contract: z.literal(CONTRACT_VERSION),
  currency: z.string().length(3),
  method: z.enum(["lineaire", "degressif"]),
  /** Durée d'usage en années — lue au pack, jamais en dur. */
  duree_annees: z.number().int().positive(),
  coefficient: decimalString,
  valeur_brute: decimalString,
  valeur_residuelle: decimalString,
  mise_en_service: isoDate,
  /** La clôture de la fiche, « MM-JJ » : les lignes sont des exercices, pas des années civiles. */
  cloture: z.string().regex(/^\d{2}-\d{2}$/),
  /** Les clôtures des exercices déjà dotés : le découpage passé ne bouge plus. */
  clotures_dotees: z.array(isoDate),
  /** Bien de faible valeur : une seule dotation, entière quel que soit le jour de l'exercice. */
  en_une_fois: z.boolean(),
  lignes: z.array(AmortissementLigne),
  totals: z.object({
    dotations: decimalString,
    vnc_finale: decimalString,
  }),
});
export type AmortissementV1 = z.infer<typeof AmortissementV1>;

/** Dépréciation (ou reprise) constatée à une date, adossée à un indice de perte. */
export const DepreciationV1 = z.object({
  contract: z.literal("depreciation.v1"),
  currency: z.string().length(3),
  at: isoDate,
  vnc: decimalString,
  valeur_recouvrable: decimalString,
  /** > 0 = dépréciation à constater ; < 0 = reprise. */
  mouvement: decimalString,
  cumul_apres: decimalString,
});
export type DepreciationV1 = z.infer<typeof DepreciationV1>;

/** Cession : prix, VNC à la date, plus ou moins-value. */
export const CessionV1 = z.object({
  contract: z.literal("cession.v1"),
  currency: z.string().length(3),
  at: isoDate,
  prix: decimalString,
  vnc: decimalString,
  resultat: decimalString,
});
export type CessionV1 = z.infer<typeof CessionV1>;
