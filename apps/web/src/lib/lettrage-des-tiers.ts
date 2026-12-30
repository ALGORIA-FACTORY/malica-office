/**
 * Ranger les lignes d'un compte de tiers : par tiers ce qui reste ouvert, par lettrage ce qui est
 * soldé. Rien ne se décide ici ; la base lettre et refuse.
 */
import type { LigneDeTiers } from "@malica/socle/ports/repositories";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";

export type SensDeTiers = "facture_achat" | "facture_vente";

export interface GroupeDeTiers {
  cle: string;
  tiersCle: string | null;
  nom: string | null;
  compte: string;
  /** Ce qui reste dû : positif, une facture à régler ; négatif, un paiement d'avance. */
  total: string;
  /** Les lignes s'annulent : il ne manque que la lettre. */
  solde: boolean;
  /** Un débit et un crédit au moins : une partie peut se lettrer. */
  lettrable: boolean;
  lignes: LigneDeTiers[];
}

/** Ce qu'une ligne ajoute au reste dû : un fournisseur au crédit, un client au débit. */
export function effetDe(l: LigneDeTiers, sens: SensDeTiers): string {
  return sens === "facture_achat"
    ? sommeDecimale([l.credit, `-${l.debit}`])
    : sommeDecimale([l.debit, `-${l.credit}`]);
}

function ranger(lignes: readonly LigneDeTiers[], cleDe: (l: LigneDeTiers) => string) {
  const rangees = new Map<string, LigneDeTiers[]>();
  for (const l of lignes) rangees.set(cleDe(l), [...(rangees.get(cleDe(l)) ?? []), l]);
  return [...rangees];
}

/** Ce qui reste ouvert, par tiers et par compte : ce qui ne demande que la lettre d'abord. */
export function groupesATraiter(
  ouvertes: readonly LigneDeTiers[],
  sens: SensDeTiers,
): GroupeDeTiers[] {
  return ranger(ouvertes, (l) => `${l.compte}|${l.tiersCle ?? ""}`)
    .map(([cle, lignes]) => {
      const total = sommeDecimale(lignes.map((l) => effetDe(l, sens)));
      const lettrable =
        lignes.some((l) => !estNul(l.debit)) && lignes.some((l) => !estNul(l.credit));
      return {
        cle,
        tiersCle: lignes[0]!.tiersCle,
        nom: lignes[0]!.tiersNom,
        compte: lignes[0]!.compte,
        total,
        solde: lettrable && estNul(total),
        lettrable,
        lignes,
      };
    })
    .sort(
      (a, b) => Number(b.solde) - Number(a.solde) || a.lignes[0]!.at.localeCompare(b.lignes[0]!.at),
    );
}

/** Ce qui est soldé, un groupe par lettrage, dans l'ordre reçu (le plus récent d'abord). */
export function groupesLettres(lignes: readonly LigneDeTiers[]): GroupeDeTiers[] {
  return ranger(
    lignes.filter((l) => l.lettrage !== null),
    (l) => l.lettrage!.id,
  ).map(([cle, siennes]) => {
    const nommee = siennes.find((l) => l.tiersCle !== null) ?? siennes[0]!;
    return {
      cle,
      tiersCle: nommee.tiersCle,
      nom: nommee.tiersNom,
      compte: nommee.compte,
      total: "0",
      solde: true,
      lettrable: false,
      lignes: siennes,
    };
  });
}

/** Le jour de la plus ancienne facture encore ouverte ; un règlement d'avance n'en est pas une. */
export function plusAncienneOuverte(
  ouvertes: readonly LigneDeTiers[],
  sens: SensDeTiers,
): string | null {
  return (
    ouvertes
      .filter((l) => !effetDe(l, sens).startsWith("-"))
      .map((l) => l.at)
      .sort()[0] ?? null
  );
}
