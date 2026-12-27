/**
 * Où en est le règlement d'une pièce — UNE phrase, pour l'en-tête de la
 * section « Règlement » (maquette « Paiements d'une pièce », validée par
 * Wissem le 25 octobre 2026).
 *
 * Elle se dérive des lignes que la base rend, et de rien d'autre : la somme
 * des règlements vivants (dette éteinte comprise, donc une retenue à la
 * source qualifiée compte), comparée à ce qui se verse (`duDeLaPiece`). Les annulations ne comptent
 * pas ; elles vont dans l'historique.
 *
 * Au Socle depuis le 27 décembre 2026 : l'écran de la pièce et « Parler à Malica » disent le même
 * état, par la même règle.
 */
import type { PaiementDUnePiece, SoldeDUnePiece } from "../../ports/repositories.ts";
import { totalDesPaiements, type ReglementAJuger } from "./total.ts";

/** Ce que la règle lit d'un solde. */
export type SoldeAJuger = Pick<SoldeDUnePiece, "devise" | "totalMineur" | "retenueMineur"> & {
  avoirs: ReadonlyArray<{ montantMineur: number }>;
};

/**
 * Ce qu'un règlement doit solder : le total, moins les avoirs rattachés, moins la retenue imprimée
 * qu'aucune écriture n'a encore constatée. En unités mineures ; la base applique la même règle.
 */
export interface DuDeLaPiece {
  total: number | null;
  avoirs: number;
  retenue: number;
  /** Ce qui se verse ; nul tant que le total n'est pas lu. */
  net: number | null;
}

export function duDeLaPiece(
  ttcMineur: number | null,
  solde: SoldeAJuger | null | undefined,
  devise: string,
): DuDeLaPiece {
  // Un solde d'une autre devise que l'écran ne se soustrait pas.
  const s = solde?.devise === devise ? solde : null;
  const avoirs = (s?.avoirs ?? []).reduce((t, a) => t + a.montantMineur, 0);
  const retenue = s?.retenueMineur ?? 0;
  // Une facture à retenue s'affiche souvent à son net : le total retenue comprise vient de la base.
  const total = retenue > 0 && s?.totalMineur != null ? s.totalMineur : ttcMineur;
  return {
    total,
    avoirs,
    retenue,
    net: total === null ? null : Math.max(0, total - avoirs - retenue),
  };
}

export type EtatDuReglement =
  | { kind: "rien" }
  /** Rien de versé, mais un avoir réduit déjà ce qui reste. */
  | { kind: "a_payer"; paye: number; reste: number }
  /** Les avoirs couvrent toute la facture. */
  | { kind: "couverte" }
  | { kind: "non_paye"; depuis: string }
  | { kind: "partiel"; paye: number; reste: number }
  | { kind: "paye"; paye: number }
  | { kind: "a_confirmer"; paye: number }
  | { kind: "illisible" };

export function etatDuReglement(
  /** Ce qui se verse : le total, moins les avoirs et la retenue (`duDeLaPiece`). */
  du: Pick<DuDeLaPiece, "net" | "avoirs">,
  lignes: readonly ReglementAJuger[],
  /** La devise de la pièce : un règlement dans une autre rend l'état illisible. */
  devise: string,
): EtatDuReglement {
  const vivants = lignes.filter((l) => !l.eteint);
  const { net } = du;
  if (vivants.length === 0) {
    if (du.avoirs === 0 || net === null) return { kind: "rien" };
    return net === 0 ? { kind: "couverte" } : { kind: "a_payer", paye: 0, reste: net };
  }
  const nonPaye = vivants.find((l) => l.moyenCode === "non_paye");
  if (nonPaye && vivants.length === 1) return { kind: "non_paye", depuis: nonPaye.createdAt };
  const paye = totalDesPaiements(vivants, devise);
  if (paye === null) return { kind: "illisible" };
  if (net === null) return { kind: "a_confirmer", paye };
  if (paye >= net) return { kind: "paye", paye };
  return { kind: "partiel", paye, reste: net - paye };
}

/** Un règlement annulé, avec ce qui l'a annulé : la ligne d'historique. */
export interface Annule {
  ligne: PaiementDUnePiece;
  le: string | null;
  motifId: string | null;
}

/**
 * L'historique : chaque règlement annulé UNE fois, avec la date et le motif
 * de son annulation — la ligne d'annulation elle-même n'est pas une ligne
 * de plus (« Espèces · Annulé » puis « Espèces · Annulation », relevé le
 * 25 octobre, disaient deux fois la même chose). Le plus récent d'abord.
 */
export function historiqueDuReglement(lignes: readonly PaiementDUnePiece[]): Annule[] {
  return lignes
    .filter((l) => l.eteint && l.annulePaiementId === null)
    .map((l) => {
      const a = lignes.find((x) => x.annulePaiementId === l.id) ?? null;
      return { ligne: l, le: a?.createdAt ?? null, motifId: a?.annulationMotifId ?? null };
    })
    .sort((x, y) => (y.le ?? "").localeCompare(x.le ?? ""));
}
