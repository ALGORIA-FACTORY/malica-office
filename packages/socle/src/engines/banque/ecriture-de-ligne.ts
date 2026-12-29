/**
 * L'écriture qu'une ligne du relevé reçoit, selon sa nature — composition déterministe.
 *
 * Décision du dirigeant (24 décembre 2026, maquette « Banque ») : une ligne sans vis-à-vis
 * s'inscrit depuis le relevé ; une entrée aussi depuis le 28 décembre 2026. Ce moteur répartit le
 * montant de la ligne sur celles du modèle d'écriture (`ref.entry_templates`), sans jamais deviner (R3) :
 *
 *   - une seule ligne : elle prend tout le montant ;
 *   - plusieurs (une échéance : principal et intérêts) : leurs montants restent à saisir ;
 *   - une ligne de TVA au modèle : quand le relevé porte la TVA mariée à la commission, les deux
 *     montants imprimés font foi ; sinon le comptable choisit la taxe, et chaque code offert donne
 *     sa variante — le montant du relevé est TTC, la TVA est la différence avec le hors taxe
 *     arrondi à l'unité de la devise.
 *
 * Le sens est celui du relevé : au débit l'argent sort, et les lignes de l'écriture sont au débit
 * face au crédit de la banque ; au crédit il entre, et c'est l'inverse.
 *
 * La ligne de la banque n'est pas ici : c'est la ligne du relevé elle-même, que le serveur ajoute.
 *
 * Module pur : aucune base, aucun réseau.
 */
import { D, toFixedStr } from "../../domain/decimal.ts";
import { ecartDeLaSaisie, type LigneSaisie } from "../../ecriture-saisie.ts";
import { GRANDEUR_TVA, type TauxDeTva } from "./frais-de-ligne.ts";

/** Le sens d'une ligne de relevé (`ref.sens_des_mouvements`) : au débit l'argent sort. */
export type SensDuReleve = "debit" | "credit";

export const sensDeLaLigne = (montant: string): SensDuReleve =>
  D(montant).isNegative() ? "debit" : "credit";

/** De l'argent qui sort paie un achat ; de l'argent qui entre n'en est jamais un. */
export const coteDeLaLigne = (sens: SensDuReleve): "achat" | "vente" =>
  sens === "debit" ? "achat" : "vente";

/** Une ligne du modèle, son compte résolu ; vide : à choisir. */
export interface LigneDeModele {
  compte: string;
  libelle: string;
  grandeur: string;
}

/** Une ligne de l'écriture, et la ligne du relevé qu'elle solde. */
export interface LigneDEcritureBancaire extends LigneSaisie {
  ligneId: string;
}

export interface EcritureComposee {
  lignes: LigneDEcritureBancaire[];
  /** Un choix de taxe attendu : les lignes de chaque code. Vide : rien à choisir. */
  variantes: Array<{ code: string; lignes: LigneDEcritureBancaire[] }>;
}

export function composerLEcriture(entree: {
  ligneId: string;
  sens: SensDuReleve;
  /** Le montant de la ligne du relevé, positif. */
  montant: string;
  modele: readonly LigneDeModele[];
  /** La TVA mariée à cette ligne, que le relevé imprime sur sa propre ligne. */
  mariee: { ligneId: string; montant: string; taxCode: string } | null;
  /** La ligne est elle-même une TVA, sans ses frais. */
  estUneTva: boolean;
  /** Les codes de taxe offerts, avec leur taux, dans l'ordre de l'écran. */
  taux: readonly TauxDeTva[];
  decimales: number;
}): EcritureComposee {
  const { ligneId, mariee, decimales } = entree;
  const total = D(entree.montant);
  const ligne = (
    m: LigneDeModele,
    montant: ReturnType<typeof D> | null,
    taxCode: string | null = null,
    pour = ligneId,
  ): LigneDEcritureBancaire => ({
    ligneId: pour,
    account_code: m.compte,
    libelle: m.libelle,
    debit: "",
    credit: "",
    ...(montant ? { [entree.sens]: toFixedStr(montant, decimales) } : {}),
    tax_code: taxCode,
  });

  const tva = entree.modele.find((m) => m.grandeur === GRANDEUR_TVA);
  const bases = entree.modele.filter((m) => m !== tva);
  if (!tva || bases.length !== 1)
    return {
      lignes: entree.modele.map((m) => ligne(m, entree.modele.length === 1 ? total : null)),
      variantes: [],
    };
  const base = bases[0]!;

  if (mariee)
    return {
      lignes: [
        ligne(base, total, mariee.taxCode),
        ligne(tva, D(mariee.montant), mariee.taxCode, mariee.ligneId),
      ],
      variantes: [],
    };
  if (entree.estUneTva)
    return {
      lignes: [ligne(tva, total)],
      variantes: entree.taux
        .filter((t) => D(t.taux).gt(0))
        .map((t) => ({ code: t.code, lignes: [ligne(tva, total, t.code)] })),
    };
  return {
    lignes: [ligne(base, total)],
    variantes: entree.taux.map((t) => {
      const horsTaxe = D(toFixedStr(total.div(D(t.taux).plus(1)), decimales));
      const taxe = total.minus(horsTaxe);
      return {
        code: t.code,
        lignes: [ligne(base, horsTaxe, t.code), ...(taxe.gt(0) ? [ligne(tva, taxe, t.code)] : [])],
      };
    }),
  };
}

/** La ligne de la banque : au crédit quand l'argent sort, au débit quand il entre. */
export function ligneDeLaBanque(
  { sens, banque }: { sens: SensDuReleve; banque: { compte: string; libelle: string } },
  montant: string,
): LigneSaisie {
  const sort = sens === "debit";
  return {
    account_code: banque.compte,
    libelle: banque.libelle,
    debit: sort ? "" : montant,
    credit: sort ? montant : "",
    tax_code: null,
  };
}

/**
 * Les comptes dont chaque ligne dit son code de taxe : celui de la TVA toujours, et ceux du modèle
 * quand la nature porte une taxe, choisie ou mariée. L'écran le demande, le serveur l'exige.
 */
export function comptesATaxer(
  compteDeTva: string | null,
  { lignes, variantes }: EcritureComposee,
): ReadonlySet<string> {
  const duModele = [...lignes, ...variantes.flatMap((v) => v.lignes)];
  const porteUneTaxe = variantes.length > 0 || duModele.some((l) => !!l.tax_code);
  return new Set(
    [compteDeTva, ...(porteUneTaxe ? duModele.map((l) => l.account_code) : [])].flatMap(
      (c) => c || [],
    ),
  );
}

/** Les lignes de départ d'une nature : celles de la taxe déjà dite, sinon celles à compléter. */
export function lignesDeDepart(
  nature: EcritureComposee & { taxe: string | null },
): LigneDEcritureBancaire[] {
  return nature.variantes.find((v) => v.code === nature.taxe)?.lignes ?? nature.lignes;
}

/**
 * L'écriture proposée s'inscrit-elle telle quelle ? Chaque ligne a son compte et son montant, la
 * taxe attendue est dite. Sinon, une question reste à la comptabilité.
 */
export function ecriturePrete(nature: EcritureComposee & { taxe: string | null }): boolean {
  const taxeDite =
    nature.variantes.length === 0 || nature.variantes.some((v) => v.code === nature.taxe);
  return (
    taxeDite &&
    lignesDeDepart(nature).every((l) => l.account_code !== "" && (l.debit || l.credit) !== "")
  );
}

/**
 * Le reste d'une écriture à plusieurs montants (une échéance) : quand une seule ligne n'en a pas,
 * elle prend l'écart avec la ligne du relevé. Un écart de l'autre côté ne se corrige pas seul.
 */
export function completerLeReste<L extends LigneSaisie>(
  lignes: readonly L[],
  banque: LigneSaisie,
  sens: SensDuReleve,
  decimales: number,
): L[] {
  const vides = lignes.filter((l) => l.debit.trim() === "" && l.credit.trim() === "");
  const reste = vides.length === 1 ? ecartDeLaSaisie([...lignes, banque], decimales) : null;
  return reste?.cote === sens
    ? lignes.map((l) => (l === vides[0] ? { ...l, [sens]: reste.montant } : l))
    : [...lignes];
}
