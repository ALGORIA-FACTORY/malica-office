/** Une retenue exige une qualification explicite ; le net seul ne prouve aucun impôt. */
import { z } from "zod";

import { D, toFixedStr, type Decimal } from "../domain/decimal.ts";

/** Un taux de retenue possible, tel que le référentiel le rend. */
export interface TauxDeRetenue {
  /** Le code du paramètre fiscal : `RAS_MARCHES_ACQUISITIONS`… */
  code: string;
  /** Une fraction : 0.015, jamais 1,5. */
  taux: string;
  libelle: string;
  /**
   * Ce sur quoi le taux s'applique. Absent : le TTC. `tva_due` : la TVA que la facture d'un
   * fournisseur non établi ne porte pas, et que le client doit à l'État (CTVA art. 19).
   */
  base?: "ttc" | "tva" | "tva_due";
  /** `ir` : impôt sur le revenu ; `tva` : TVA retenue. Absent : `ir`. */
  famille?: "ir" | "tva";
  /** Le seuil TTC propre à ce taux (égal ou supérieur), ou `null` sans seuil. */
  seuil?: string | null;
  /** Une convention fiscale peut abaisser ce taux. */
  conventionnable?: boolean;
  /** `false` : la TVA due avec cette retenue ne se déduit pas (régime fiscal privilégié). */
  tvaDeductible?: boolean;
}

/** Un taux de TVA du référentiel : `TVA19`, 0.19. */
export interface TauxDeTva {
  code: string;
  taux: string;
  libelle: string;
}

export interface EntreeRetenue {
  /** Le TTC de la pièce réglée, lu sur la pièce. */
  ttc: string;
  /** La TVA de la pièce, lue sur la pièce ; nécessaire aux retenues de TVA. */
  tva?: string | null;
  /** Le montant effectivement réglé, déclaré. */
  paye: string;
  /**
   * Le seuil commun, pour les taux qui n'en portent pas : la forme du
   * 19 octobre, qui ne connaissait que l'article 52-I-g.
   */
  seuil: string | null;
  taux: readonly TauxDeRetenue[];
  /** Le TTC dans la devise des seuils, quand la pièce est dans une autre. */
  ttcDuSeuil?: string;
  decimales: number;
  /** Qualification du comptable, conservée avec la proposition. Aucun code implicite. */
  qualification?: QualificationDeRetenue;
}

/**
 * La qualification telle qu'elle entre : un objet venu du navigateur n'est
 * conservé qu'après lecture de ce schéma. Un champ inconnu est refusé, pour
 * que l'audit ne garde que ce que le comptable a qualifié.
 */
const schemaDeQualification = z
  .object({
    codes: z.array(z.string().min(1)).max(4),
    /** Part brute de dette réglée, avant retenues ; peut être partielle. */
    baseReglee: z.string(),
    /** TVA comprise dans cette part, nécessaire seulement pour une retenue de TVA. */
    tvaReglee: z.string().nullable().optional(),
    /** Assiette IR qualifiée si elle diffère du brut éteint (hors sommes exclues). */
    assietteIR: z.string().nullable().optional(),
    /** Référence du certificat ou justification ; exigée dès qu'une retenue est déclarée. */
    justification: z.string().max(500),
    /** Le taux d'une convention fiscale, une fraction plus basse que celle du référentiel. */
    tauxConvention: z.string().nullable().optional(),
    /** Le taux de la TVA due pour un fournisseur non établi : `TVA19`. */
    codeTva: z.string().max(20).nullable().optional(),
  })
  .strict();

export type QualificationDeRetenue = z.infer<typeof schemaDeQualification>;

/** Lit une qualification reçue ; rien d'autre que ses champs n'est gardé. */
export function lireLaQualification(entree: unknown): QualificationDeRetenue {
  const r = schemaDeQualification.safeParse(entree);
  if (!r.success) throw new RetenueNonQualifiee("refus.retenue.illisible");
  return r.data;
}

export class RetenueNonQualifiee extends Error {}

/**
 * Ce qu'une qualification laisse à calculer : la TVA due sur la part réglée, au taux choisi, puis
 * l'assiette de l'impôt, TVA comprise (note commune 2/2015, ex. 3 ; cahier des charges TEJ de
 * septembre 2026). Une assiette écrite par la comptabilité ne change pas. Sans TVA due, rien.
 */
export function completerLaQualification(
  q: QualificationDeRetenue,
  e: {
    taux: readonly TauxDeRetenue[];
    tauxDeTva: readonly TauxDeTva[];
    decimales: number;
  },
): QualificationDeRetenue {
  if (!q.codes.some((c) => e.taux.find((t) => t.code === c)?.base === "tva_due")) return q;
  const tva = e.tauxDeTva.find((t) => t.code === q.codeTva);
  if (!tva || !/^\d+(\.\d+)?$/.test(q.baseReglee))
    throw new RetenueNonQualifiee("refus.retenue.tva_requise");
  const tvaReglee = retenueSurAssiette(q.baseReglee, tva.taux, e.decimales);
  return {
    ...q,
    tvaReglee,
    assietteIR: q.assietteIR || toFixedStr(D(q.baseReglee).plus(tvaReglee), e.decimales),
  };
}

/** Une retenue constatée, une ligne de l'écriture. */
export interface RetenueConstatee {
  code: string;
  taux: string;
  libelle: string;
  famille: "ir" | "tva";
  montant: string;
  /** La TVA due pour un fournisseur non établi : le net versé n'en change pas. `false` : non déductible. */
  tvaDue?: {
    deductible: boolean;
    /** L'assujetti partiel : la part qui ne se déduit pas, dans la devise des livres. */
    auCout?: string;
  };
  /** Le montant dans la devise des livres, pour un règlement en devise. */
  auJournal?: string;
}

export type ConstatDeRetenue =
  | { cas: "a_confirmer" }
  /** Le payé est le net : la ou les retenues ont été opérées. */
  | {
      cas: "operee";
      /** La première retenue — la forme du 19 octobre, gardée pour les lecteurs. */
      code: string;
      taux: string;
      libelle: string;
      montant: string;
      ttc: string;
      /** Toutes les retenues constatées, une ou deux. */
      retenues: RetenueConstatee[];
    }
  /** Sous les seuils, sans référentiel, ou paiement partiel : rien à constater. */
  | { cas: "sans_objet" };

/**
 * Un seuil du référentiel est-il atteint par le TTC de la pièce ?
 *
 * Décision du 24 octobre 2026 (Wissem Barouni) : sous le seuil légal, aucune
 * qualification n'est demandée. Seuls les taux qui PORTENT un seuil peuvent
 * déclencher la question ; un taux sans seuil (honoraires, loyers) dépend de
 * la nature de l'opération, que le règlement ne connaît pas : le comptable le
 * déclare s'il s'applique, rien ne le devine.
 */
function unSeuilEstAtteint(e: Pick<EntreeRetenue, "taux" | "seuil">, ttc: string): boolean {
  return e.taux.some((t) => {
    const seuil = t.seuil !== undefined ? t.seuil : e.seuil;
    return seuil !== null && !D(ttc).lt(D(seuil));
  });
}

/**
 * Le montant d'un taux sur son assiette, aux décimales de la devise : LE calcul de la retenue,
 * partagé par le constat d'un règlement, la reconnaissance d'une retenue imprimée et le choix
 * d'un taux dans la liste du référentiel — un seul arrondi.
 */
function retenueSurAssiette(assiette: string | Decimal, taux: string, decimales: number): string {
  return toFixedStr(D(assiette).times(D(taux)), decimales);
}

const refuse = (message: string): never => {
  throw new RetenueNonQualifiee(message);
};

/** Un montant écrit aux décimales de la devise, ou un refus. */
function montantExact(v: string, decimales: number): Decimal {
  if (typeof v !== "string" || !/^\d+(\.\d+)?$/.test(v))
    return refuse("refus.retenue.montant_invalide");
  const d = D(v);
  if (!d.isFinite() || !d.eq(D(toFixedStr(d, decimales)))) return refuse("refus.retenue.precision");
  return d;
}

/** Les retenues qu'une qualification opère sur la part brute réglée, et leur total hors TVA due. */
function retenuesQualifiees(
  e: Omit<EntreeRetenue, "paye" | "qualification">,
  q: QualificationDeRetenue,
): { brut: Decimal; retenues: RetenueConstatee[]; total: Decimal } {
  const decimal = (v: string) => montantExact(v, e.decimales);
  if (!Array.isArray(q.codes) || typeof q.justification !== "string")
    return refuse("refus.retenue.illisible");
  if (q.codes.length > 0 && !q.justification.trim()) return refuse("refus.retenue.justification");
  // Au-dessus d'un seuil, ne rien retenir est une décision : elle se motive
  // (exonération, attestation, nature de l'opération). Sous le seuil, rien.
  if (
    q.codes.length === 0 &&
    !q.justification.trim() &&
    unSeuilEstAtteint(e, e.ttcDuSeuil ?? e.ttc)
  )
    return refuse("refus.retenue.motif_sans_retenue");
  const ttc = decimal(e.ttc);
  const brut = decimal(q.baseReglee);
  if (brut.lte(0) || brut.gt(ttc)) return refuse("refus.retenue.part_brute");
  if (new Set(q.codes).size !== q.codes.length) return refuse("refus.retenue.en_double");
  const choisis = q.codes.map((code) => e.taux.find((t) => t.code === code));
  const tvaDue = choisis.some((t) => t?.base === "tva_due") ? decimal(q.tvaReglee ?? "") : D(0);
  const deductible = !choisis.some((t) => t?.tvaDeductible === false);
  const familles = new Set<string>();
  const retenues: RetenueConstatee[] = q.codes.map((code) => {
    const t = e.taux.find((t) => t.code === code);
    if (!t) return refuse("refus.retenue.hors_referentiel");
    const famille = t.famille ?? "ir";
    if (familles.has(famille)) return refuse("refus.retenue.meme_famille");
    familles.add(famille);
    // Le seuil de la facture ne refuse pas : un seul paiement qui règle plusieurs factures l'atteint
    // aussi (CIRPPIS art. 52-I-g ; notes communes 8/2007 et 4/2014). La justification le dit.
    let base = q.assietteIR ? decimal(q.assietteIR) : brut;
    if (base.lte(0) || base.gt(brut.plus(tvaDue))) return refuse("refus.retenue.assiette");
    if (t.base === "tva_due") {
      const montant = retenueSurAssiette(tvaDue, t.taux, e.decimales);
      if (D(montant).lte(0)) return refuse("refus.retenue.montant_positif");
      return { code, taux: t.taux, libelle: t.libelle, famille, montant, tvaDue: { deductible } };
    }
    let taux = t.taux;
    if (q.tauxConvention) {
      if (
        !t.conventionnable ||
        !/^\d+(\.\d+)?$/.test(q.tauxConvention) ||
        D(q.tauxConvention).lte(0) ||
        !D(q.tauxConvention).lt(D(t.taux))
      )
        return refuse("refus.retenue.taux_de_convention");
      taux = q.tauxConvention;
    }
    if (t.base === "tva") {
      if (!q.tvaReglee || !e.tva) return refuse("refus.retenue.tva_requise");
      base = decimal(q.tvaReglee);
      if (base.lte(0) || base.gt(decimal(e.tva)) || base.gt(brut))
        return refuse("refus.retenue.tva_trop_grande");
    }
    const montant = retenueSurAssiette(base, taux, e.decimales);
    if (D(montant).lte(0)) return refuse("refus.retenue.montant_positif");
    return { code, taux, libelle: t.libelle, famille, montant };
  });
  // La TVA due à l'État pour le fournisseur ne s'ôte pas de ce qu'il reçoit.
  const total = retenues.reduce((a, r) => (r.tvaDue ? a : a.plus(r.montant)), D(0));
  return { brut, retenues, total };
}

/** Ce que le tiers reçoit une fois les retenues ôtées de la part réglée. */
export function netVerse(
  e: Omit<EntreeRetenue, "paye" | "tva" | "qualification">,
  q: QualificationDeRetenue,
): string {
  const { brut, total } = retenuesQualifiees({ ...e, tva: q.tvaReglee ?? null }, q);
  return toFixedStr(brut.minus(total), e.decimales);
}

export function constaterLaRetenue(e: EntreeRetenue): ConstatDeRetenue {
  const q = e.qualification;
  if (!q)
    return unSeuilEstAtteint(e, e.ttcDuSeuil ?? e.ttc)
      ? { cas: "a_confirmer" }
      : { cas: "sans_objet" };
  const { brut, retenues, total } = retenuesQualifiees(e, q);
  const paye = montantExact(e.paye, e.decimales);
  if (paye.lte(0)) return refuse("refus.retenue.part_brute");
  // Aucun ajustement de taxe pour absorber un écart : cash + taxes = brut strictement.
  if (!paye.plus(total).eq(brut)) return refuse("refus.retenue.net_et_retenues");
  const premiere = retenues[0];
  if (!premiere) return { cas: "sans_objet" };
  return {
    cas: "operee",
    code: premiere.code,
    taux: premiere.taux,
    libelle: premiere.libelle,
    montant: toFixedStr(total, e.decimales),
    ttc: toFixedStr(brut, e.decimales),
    retenues,
  };
}

/** La retenue qu'une facture imprime, telle que sa lecture l'a prouvée. */
export interface RetenueImprimee {
  /** Le montant imprimé, en valeur absolue : « 14.280 ». */
  retenue: string;
  /** Le TTC avant droits hors TVA (HT + TVA) : l'assiette d'une retenue « ttc ». */
  ttc: string;
  /** La TVA de la pièce : l'assiette d'une retenue « tva ». */
  tva: string | null;
  decimales: number;
}

/**
 * Quel taux du référentiel donne la retenue imprimée ?
 *
 * 21 novembre 2026, la note d'honoraires de MAP : « Retenue à la source 3 %
 * -14,280 » sur 476,000. Le pourcentage imprimé n'est pas lu : il se PROUVE.
 * Seul un taux du référentiel dont le calcul (même arrondi que
 * `constaterLaRetenue`) tombe exactement sur le montant imprimé est reconnu ;
 * aucun, ou deux, et rien ne l'est — le comptable qualifie, comme avant.
 * Ce n'est qu'une proposition : la qualification reste la sienne.
 */
export function reconnaitreLaRetenueImprimee(
  e: RetenueImprimee,
  taux: readonly TauxDeRetenue[],
): { code: string; assiette: string } | null {
  const imprimee = D(e.retenue);
  if (!imprimee.isFinite() || imprimee.lte(0)) return null;
  const tombent = taux.flatMap((t) => {
    if (t.base === "tva_due") return [];
    const assiette = t.base === "tva" ? e.tva : e.ttc;
    if (assiette === null) return [];
    const montant = retenueSurAssiette(assiette, t.taux, e.decimales);
    return D(montant).eq(imprimee) ? [{ code: t.code, assiette }] : [];
  });
  return tombent.length === 1 ? tombent[0]! : null;
}

/** Ce que la facture lue donne pour calculer une retenue : sa base HT et sa TVA. */
export interface BaseDeLaRetenue {
  /** La base HT de la pièce (somme de ses bases), `null` si elle ne se lit pas. */
  ht: string | null;
  /** La TVA de la pièce, `null` si elle ne se lit pas. */
  tva: string | null;
  decimales: number;
}

export type RetenueChoisie =
  /** Le montant calculé, et l'assiette sur laquelle le taux s'est appliqué. */
  | { cas: "calculee"; montant: string; assiette: string }
  /** L'assiette (HT + TVA, ou la TVA) n'atteint pas le seuil que le référentiel porte. */
  | { cas: "sous_le_seuil"; seuil: string }
  /** La base ou la TVA manque (ou est nulle) : rien n'est calculé, rien n'est deviné. */
  | { cas: "base_inconnue" };

/**
 * La retenue d'un taux CHOISI dans la liste du référentiel (décision du dirigeant, 2 décembre
 * 2026) : quand la lecture n'a pas lu la retenue, la personne ne saisit pas un montant, elle
 * désigne un taux ; le montant est CALCULÉ ici, jamais écrit à la main.
 *
 * Même convention que `reconnaitreLaRetenueImprimee` : l'assiette « ttc » est HT + TVA, hors
 * droits (le timbre n'est pas un revenu du prestataire) ; l'assiette « tva » est la TVA. Le seuil
 * du référentiel, quand le taux en porte un, se compare à cette assiette TTC (égal ou supérieur :
 * `constaterLaRetenue`). Le moteur de jugement dira ensuite si le net imprimé se ferme.
 */
export function montantDeLaRetenueChoisie(b: BaseDeLaRetenue, t: TauxDeRetenue): RetenueChoisie {
  if (b.ht === null || b.tva === null) return { cas: "base_inconnue" };
  const ttc = D(b.ht).plus(D(b.tva));
  if (!ttc.isFinite() || ttc.lte(0)) return { cas: "base_inconnue" };
  if (t.seuil != null && ttc.lt(D(t.seuil))) return { cas: "sous_le_seuil", seuil: t.seuil };
  const assiette = t.base === "tva" ? D(b.tva) : ttc;
  if (!assiette.isFinite() || assiette.lte(0)) return { cas: "base_inconnue" };
  return {
    cas: "calculee",
    montant: retenueSurAssiette(assiette, t.taux, b.decimales),
    assiette: toFixedStr(assiette, b.decimales),
  };
}
