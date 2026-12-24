/**
 * L'écriture qu'une sortie du relevé reçoit, selon sa nature — composition déterministe.
 *
 * Décision du dirigeant (24 décembre 2026, maquette « Banque ») : une ligne sans vis-à-vis
 * s'inscrit depuis le relevé. Ce moteur répartit le montant de la sortie sur les lignes du modèle
 * d'écriture (`ref.entry_templates`), sans jamais deviner (R3) :
 *
 *   - une seule ligne à débiter : elle prend tout le montant ;
 *   - plusieurs (une échéance : principal et intérêts) : leurs montants restent à saisir ;
 *   - une ligne de TVA au modèle : quand le relevé porte la TVA mariée à la commission, les deux
 *     montants imprimés font foi ; sinon le comptable choisit la taxe, et chaque code offert donne
 *     sa variante — le montant du relevé est TTC, la TVA est la différence avec le hors taxe
 *     arrondi à l'unité de la devise.
 *
 * La ligne de la banque n'est pas ici : c'est la sortie elle-même, que le serveur ajoute.
 *
 * Module pur : aucune base, aucun réseau.
 */
import { D, toFixedStr } from "../../domain/decimal.ts";
import type { LigneSaisie } from "../../ecriture-saisie.ts";
import { GRANDEUR_TVA, type TauxDeTva } from "./frais-de-ligne.ts";

/** Une ligne à débiter du modèle, son compte résolu ; vide : à choisir. */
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
  /** Le montant de la sortie, positif. */
  montant: string;
  modele: readonly LigneDeModele[];
  /** La TVA mariée à cette sortie, que le relevé imprime sur sa propre ligne. */
  mariee: { ligneId: string; montant: string; taxCode: string } | null;
  /** La sortie est elle-même une TVA, sans ses frais. */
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
    debit: montant ? toFixedStr(montant, decimales) : "",
    credit: "",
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
