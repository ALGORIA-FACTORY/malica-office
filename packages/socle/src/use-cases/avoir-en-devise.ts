/**
 * L'avoir en devise d'une facture, dans les livres du dossier.
 *
 * La part qui annule ce que la facture doit encore s'inscrit au cours de la FACTURE : une dette et
 * son coût disparaissent ensemble, sans écart de change. Si une clôture a réévalué la dette, le
 * tiers s'éteint à sa valeur réévaluée, et la différence est une perte ou un gain de change.
 *
 * La part reçue après le paiement est une opération nouvelle, au cours du JOUR de l'avoir : elle va
 * aux « autres avoirs » du tiers. La TVA, elle, reprend toujours le cours de la facture, pour annuler
 * exactement ce qui a été déduit ou collecté.
 *
 * R1 : pur. Les comptes, les cours et les valeurs viennent de la base (`app.avoir_en_devise`).
 */
import { D, repartir, sum, toFixedStr, type Decimal } from "../domain/decimal.ts";
import { tauxUnitaire, type ConversionDemandee } from "../engines/fx/convertir-l-extrait.ts";
import type { AvoirEnDevise } from "../ports/repositories.ts";

import type { LigneDeLaFacture } from "./ecriture-d-avoir.ts";
import type { OrigineEnDevise } from "./ecriture-de-reglement.ts";

/** Une ligne de l'écriture d'une facture ou d'un avoir, et son montant dans la devise de la pièce. */
export type LigneAvecOrigine = LigneDeLaFacture & { montant_origine: string | null };

/** Une ligne d'écriture, telle qu'elle se propose. */
export interface LigneDAvoir extends Partial<OrigineEnDevise> {
  account_code: string;
  libelle: string;
  debit: string;
  credit: string;
  tax_code: string | null;
  /** La TVA restée au coût garde son motif et le code lu, comme en monnaie du dossier. */
  motif_tva?: string;
  code_lu?: string;
}

/** Un cours appliqué ; sans identifiant, la facture a été saisie sans son cours. */
export interface CoursDUnePart {
  /** Pour une unité de la devise. */
  taux: string;
  id: string | null;
}

/** Ce que la facture doit encore, et ce que l'avoir en fait : une ligne de `app.avoir_en_devise`. */
export interface FaitsDeLAvoir {
  devise: string;
  compteTiers: string;
  /** Le total de la facture, dans sa devise et dans les livres. */
  total: string;
  valeur: string;
  reste: string;
  valeurDuReste: string;
  partDue: string;
  partRendue: string;
  reevaluee: boolean;
}

/** Les comptes que l'écriture peut demander, résolus par leurs rôles. */
export interface ComptesDeLAvoir {
  autresAvoirs: string;
  perte: { compte: string; libelle: string };
  gain: { compte: string; libelle: string };
}

const montantDe = (l: { debit: string; credit: string }) =>
  D(l.debit).isZero() ? l.credit : l.debit;

/**
 * Les lignes d'une écriture dans la devise de sa pièce : chacune à son montant d'origine. Une ligne
 * sans origine, dans une écriture qui en porte, est un écart de change : elle n'est pas de la pièce.
 * Une écriture saisie sans aucune origine se rapporte au total de la pièce, de chaque côté.
 */
export function lignesDansLaDevise(
  lignes: readonly LigneAvecOrigine[],
  total: string,
  decimales: number,
): LigneDeLaFacture[] {
  const poser = ({ montant_origine: _, ...l }: LigneAvecOrigine, montant: string) => ({
    ...l,
    debit: D(l.debit).isZero() ? "0" : montant,
    credit: D(l.debit).isZero() ? montant : "0",
  });
  if (lignes.some((l) => l.montant_origine !== null))
    return lignes.flatMap((l) =>
      l.montant_origine === null ? [] : [poser(l, toFixedStr(D(l.montant_origine), decimales))],
    );
  return [true, false].flatMap((auDebit) => {
    // Un compte de change n'est ni une base, ni une taxe, ni un tiers : il n'est pas de la pièce.
    const cote = lignes.filter((l) => l.nature !== "autre" && !D(l.debit).isZero() === auDebit);
    if (cote.length === 0) return [];
    const parts = repartir(total, cote.map(montantDe), decimales);
    return cote.map((l, i) => poser(l, toFixedStr(parts[i]!, decimales)));
  });
}

export type ResultatEnDevise =
  | { ok: true; lignes: LigneDAvoir[] }
  /** Le cours du jour de l'avoir manque pour la part à rendre ; ou l'écriture ne se compose pas. */
  | { ok: false; manque: "cours_du_jour" | "lignes" };

/** L'écriture de l'avoir, composée dans sa devise, portée dans celle du dossier. */
export function avoirDansLesLivres(p: {
  /** L'écriture de l'avoir dans sa devise (`ecritureDAvoir`). */
  lignes: readonly LigneDAvoir[];
  sens: "facture_achat" | "facture_vente";
  /** Les comptes de TVA de l'écriture de la facture. */
  comptesDeTva: ReadonlySet<string>;
  /** Ce que la facture doit encore, et ce que l'avoir en fait (`app.avoir_en_devise`). */
  faits: FaitsDeLAvoir;
  facture: CoursDUnePart;
  /** Le cours du jour de l'avoir ; nul s'il manque. */
  jour: CoursDUnePart | null;
  comptes: ComptesDeLAvoir;
  decimalesDOrigine: number;
  decimales: number;
}): ResultatEnDevise {
  const { faits, decimales: n } = p;
  const achat = p.sens === "facture_achat";
  const du = p.lignes.filter((l) => l.account_code === faits.compteTiers);
  const autres = p.lignes.filter((l) => l.account_code !== faits.compteTiers);
  // Un seul compte de tiers, du côté de l'avoir, et ses contreparties de l'autre.
  const auCote = (l: LigneDAvoir, tiers: boolean) => !D(l.debit).isZero() === (tiers === achat);
  if (du.length !== 1 || !auCote(du[0]!, true) || autres.some((l) => !auCote(l, false)))
    return { ok: false, manque: "lignes" };
  const tiers = du[0]!;
  const total = D(montantDe(tiers));
  const due = D(faits.partDue).gt(total) ? total : D(faits.partDue);
  const rendue = total.minus(due);
  if (rendue.gt(0) && !p.jour) return { ok: false, manque: "cours_du_jour" };

  const parts = repartir(
    toFixedStr(due, p.decimalesDOrigine),
    autres.map(montantDe),
    p.decimalesDOrigine,
  );
  const auCours = (m: Decimal, c: CoursDUnePart) => D(toFixedStr(m.times(c.taux), n));
  const origine = (m: Decimal, c: CoursDUnePart): Partial<OrigineEnDevise> =>
    c.id === null
      ? {}
      : {
          devise_origine: faits.devise,
          montant_origine: toFixedStr(m, p.decimalesDOrigine),
          taux_de_change: c.taux,
          cours_id: c.id,
        };
  const poser = (montant: Decimal, auDebit: boolean) => ({
    debit: auDebit ? toFixedStr(montant, n) : "0",
    credit: auDebit ? "0" : toFixedStr(montant, n),
  });
  /**
   * Une part de l'avoir : le tiers pour `valeur`, ses contreparties converties. Leur arrondi va à la
   * plus forte ; ce qu'une réévaluation ou une TVA à un autre cours laisse est un écart de change.
   */
  const composer = (
    montants: readonly Decimal[],
    q: { compte: string; montant: Decimal; valeur: Decimal; ecart: Decimal; cours: CoursDUnePart },
  ): LigneDAvoir[] | null => {
    const cours = autres.map((l) => (p.comptesDeTva.has(l.account_code) ? p.facture : q.cours));
    const convertis = montants.map((m, i) => auCours(m, cours[i]!));
    const attendu = q.valeur.minus(q.ecart);
    const residu = attendu.minus(sum(convertis));
    const base = autres.reduce(
      (max, l, i) =>
        !p.comptesDeTva.has(l.account_code) && (max < 0 || convertis[i]!.gt(convertis[max]!))
          ? i
          : max,
      -1,
    );
    if (!residu.isZero()) {
      if (base < 0 || convertis[base]!.plus(residu).lte(0)) return null;
      convertis[base] = convertis[base]!.plus(residu);
    }
    // Le tiers rend plus que le coût : un gain à l'achat, une perte à la vente.
    const gain = q.ecart.gt(0) === achat;
    const change = gain ? p.comptes.gain : p.comptes.perte;
    return [
      {
        account_code: q.compte,
        libelle: tiers.libelle,
        ...poser(q.valeur, achat),
        tax_code: null,
        ...origine(q.montant, q.cours),
      },
      ...autres.flatMap((l, i) =>
        convertis[i]!.isZero()
          ? []
          : [
              {
                account_code: l.account_code,
                libelle: l.libelle,
                ...poser(convertis[i]!, !achat),
                tax_code: l.tax_code,
                ...(l.motif_tva ? { motif_tva: l.motif_tva } : {}),
                ...(l.code_lu ? { code_lu: l.code_lu } : {}),
                ...origine(montants[i]!, cours[i]!),
              },
            ],
      ),
      ...(q.ecart.isZero()
        ? []
        : [
            {
              account_code: change.compte,
              libelle: change.libelle,
              ...poser(q.ecart.abs(), !gain),
              tax_code: null,
            },
          ]),
    ];
  };

  const lignes: LigneDAvoir[] = [];
  if (due.gt(0)) {
    const auReste = due.eq(faits.reste);
    const cout = D(toFixedStr(D(faits.valeur).times(due).div(faits.total), n));
    const valeur = auReste
      ? D(faits.valeurDuReste)
      : faits.reevaluee
        ? D(toFixedStr(D(faits.valeurDuReste).times(due).div(faits.reste), n))
        : cout;
    const part = composer(parts, {
      compte: faits.compteTiers,
      montant: due,
      valeur,
      ecart: faits.reevaluee ? valeur.minus(cout) : D(0),
      cours: p.facture,
    });
    if (!part) return { ok: false, manque: "lignes" };
    lignes.push(...part);
  }
  if (rendue.gt(0)) {
    const jour = p.jour!;
    const montants = autres.map((l, i) => D(montantDe(l)).minus(parts[i]!));
    const tva = sum(montants.filter((_, i) => p.comptesDeTva.has(autres[i]!.account_code)));
    const part = composer(montants, {
      compte: p.comptes.autresAvoirs,
      montant: rendue,
      valeur: auCours(rendue, jour),
      // La TVA garde le cours de la facture : la différence est du change, pas de la charge.
      ecart: auCours(tva, jour).minus(auCours(tva, p.facture)),
      cours: jour,
    });
    if (!part) return { ok: false, manque: "lignes" };
    lignes.push(...part);
  }
  // Les débits d'abord, comme toute écriture proposée.
  const auDebit = (l: LigneDAvoir) => !D(l.debit).isZero();
  return { ok: true, lignes: [...lignes.filter(auDebit), ...lignes.filter((l) => !auDebit(l))] };
}

/**
 * La conversion des chiffres d'un avoir dans ceux du mois, comme son écriture : la TVA au cours de la
 * facture, les charges ou les ventes au cours de chaque part, à leur poids. Nulle quand un cours
 * manque.
 */
export function conversionDUnAvoir(
  parts: { due: string; rendue: string },
  facture: ConversionDemandee | undefined,
  jour: ConversionDemandee | undefined,
  pour: "tva" | "base",
): ConversionDemandee | null {
  if (!facture) return null;
  const due = D(parts.due);
  const rendue = D(parts.rendue);
  if (pour === "tva" || rendue.isZero()) return facture;
  if (!jour) return null;
  if (due.isZero()) return jour;
  const taux = due
    .times(tauxUnitaire(facture.cours))
    .plus(rendue.times(tauxUnitaire(jour.cours)))
    .div(due.plus(rendue));
  return { ...jour, cours: { ...jour.cours, taux: taux.toString(), unite: 1 } };
}

/** Ce qu'une saisie à un autre cours laisserait au compte du tiers. */
export interface AutreCours {
  /** Le cours que la saisie applique à la part annulée. */
  cours: string;
  /** Ce qui resterait au compte du tiers, sans signe. */
  reste: string;
}

type LigneTapee = Pick<LigneDAvoir, "account_code" | "libelle" | "debit" | "credit">;

const lu = (v: string) => (/^\d+(\.\d+)?$/.test(v.trim()) ? D(v.trim()) : D(0));

/** L'écart d'une saisie avec la dette annulée, signé : positif, le tiers est trop réduit. */
function ecartDeLaSaisie(
  lignes: readonly LigneTapee[],
  sens: "facture_achat" | "facture_vente",
  attendu: Pick<NonNullable<AvoirEnDevise["attendu"]>, "compte" | "montant">,
): Decimal | null {
  const tapees = lignes.filter((l) => l.account_code.trim() === attendu.compte);
  if (tapees.length !== 1) return null;
  const l = tapees[0]!;
  return (
    sens === "facture_achat" ? lu(l.debit).minus(lu(l.credit)) : lu(l.credit).minus(lu(l.debit))
  ).minus(attendu.montant);
}

/**
 * Une personne change le montant du tiers d'un avoir qui annule une facture encore due : le cours
 * que cela suppose, et ce qui resterait à tort au compte. Nul quand la dette annulée se solde.
 */
export function autreCoursDeLAvoir(
  lignes: readonly LigneTapee[],
  sens: "facture_achat" | "facture_vente",
  attendu: NonNullable<AvoirEnDevise["attendu"]>,
  decimales: number,
): AutreCours | null {
  const ecart = ecartDeLaSaisie(lignes, sens, attendu);
  if (ecart === null || ecart.isZero()) return null;
  const saisi = ecart.plus(attendu.montant);
  if (saisi.lte(0)) return null;
  return {
    cours: saisi.div(attendu.origine).toDecimalPlaces(6).toString(),
    reste: toFixedStr(ecart.abs(), decimales),
  };
}

/**
 * Garder l'autre cours : la dette s'annule pour ce qu'elle vaut, et la différence va au compte de
 * perte ou de gain de change. Dans les deux cas le compte du tiers se solde.
 */
export function garderLAutreCours<L extends LigneTapee>(
  lignes: readonly L[],
  sens: "facture_achat" | "facture_vente",
  attendu: NonNullable<AvoirEnDevise["attendu"]>,
  decimales: number,
  /** Une ligne vierge, à la forme de la saisie. */
  vierge: L,
): L[] {
  const ecart = ecartDeLaSaisie(lignes, sens, attendu);
  if (ecart === null || ecart.isZero()) return [...lignes];
  const tiersAuDebit = sens === "facture_achat";
  // Le tiers perdait trop d'un côté : l'écart reprend ce côté-là.
  const auDebit = ecart.gt(0) === tiersAuDebit;
  const change = auDebit ? attendu.perte : attendu.gain;
  const montant = toFixedStr(ecart.abs(), decimales);
  return [
    ...lignes.map((l) =>
      l.account_code.trim() === attendu.compte
        ? {
            ...l,
            debit: tiersAuDebit ? attendu.montant : "",
            credit: tiersAuDebit ? "" : attendu.montant,
          }
        : l,
    ),
    {
      ...vierge,
      account_code: change.compte,
      libelle: change.libelle,
      debit: auDebit ? montant : "",
      credit: auDebit ? "" : montant,
    },
  ];
}
