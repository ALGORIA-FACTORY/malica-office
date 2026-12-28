/** Les règlements d'une pièce : en inscrire un, en corriger un. Les portes de la base tranchent. */
import { refusAvecValeurs } from "@malica/socle/refus-a-dire";

import type { Requete } from "../db.ts";

/**
 * Inscrire un paiement sur une pièce.
 *
 * ================================================================= POURQUOI
 *
 * Demandé le 10 octobre 2026 : après la lecture, le moyen de paiement, et
 * la photo de son justificatif sauf en espèces.
 *
 * =========================================== UN PAIEMENT S'AJOUTE, IL NE SE CORRIGE PAS
 *
 * La table est append-only (R7). Un acompte puis un solde font DEUX lignes,
 * et c'est la réalité : une colonne sur la pièce aurait dit « payée par
 * chèque » là où il y a eu des espèces le 3 et un chèque le 28.
 *
 * Une erreur se corrige donc par un paiement d'annulation, daté, qui laisse
 * l'histoire lisible — jamais en réécrivant celui d'avant.
 *
 * ============================================ CE QUE CETTE MÉTHODE VÉRIFIE
 *
 * Que le moyen existe AU PACK, à la date du paiement. Un code inventé
 * passerait sinon sans bruit et l'écriture s'appuierait sur un compte de
 * trésorerie qui n'existe pas — faute invisible jusqu'à la balance.
 *
 * Ce qu'elle NE vérifie PAS : la présence du justificatif. Un dirigeant qui
 * n'a pas son talon sous la main doit pouvoir avancer, la pièce marquée
 * comme il se doit. Un écran qui refuse se contourne en cochant
 * « espèces », et l'information est perdue au lieu d'être gagnée.
 */
export async function enregistrerPaiement(
  db: Requete,
  input: {
    pieceId: string;
    packId: string;
    moyenCode: string;
    /** En unités mineures. Nul quand rien n'a encore été payé. */
    montantMineur?: number | null;
    devise: string;
    payeLe?: string | null;
    justificatifPieceId?: string | null;
    /** Le numero du cheque, de la traite, la reference du virement. */
    reference?: string | null;
    /** Le compte bancaire où l'argent est passé, quand une ligne de relevé le dit. */
    compteBancaireId?: string | null;
  },
): Promise<string> {
  // La porte vérifie le moyen au paramétrage du pack, à la date du règlement
  // (ou du jour), et tire dossier, établissement et visibilité de la pièce.
  const { rows } = await db.query<{ id: string }>(
    `select public.paiement_inscrire($1, $2, $3, $4::bigint, $5, $6::date, $7, $8, $9) as id`,
    [
      input.pieceId,
      input.moyenCode,
      input.packId,
      input.montantMineur ?? null,
      input.devise,
      input.payeLe ?? null,
      input.justificatifPieceId ?? null,
      input.reference ?? null,
      input.compteBancaireId ?? null,
    ],
  );
  return rows[0]!.id;
}

/**
 * Corriger un règlement d'un geste : l'ancien s'annule avec son motif et
 * le nouveau s'inscrit, dans la même transaction (`paiement_corriger`). La
 * pièce n'est jamais, même un instant, sans règlement ou réglée deux fois,
 * et les règles de `un_reglement_dit_vrai` jugent le nouveau sans l'ancien.
 */
export async function corrigerPaiement(
  db: Requete,
  input: {
    paiementId: string;
    motifId: string;
    moyenCode: string;
    montantMineur: number;
    payeLe: string;
    reference?: string | null;
    devise?: string;
    compteBancaireId?: string | null;
  },
): Promise<string> {
  const { rows: moyen } = await db.query<{ code: string }>(
    `select m.code from ref_payment_means_v m
       join capture.paiements p on p.pack_version_id = m.pack_version_id
      where p.id = $1 and m.code = $2 and m.code <> 'non_paye'
        and m.valid_from <= $3::date and (m.valid_to is null or m.valid_to >= $3::date)`,
    [input.paiementId, input.moyenCode, input.payeLe],
  );
  if (moyen.length === 0) {
    throw Object.assign(
      new Error(refusAvecValeurs("refus.paiement.moyen_inconnu", { moyen: input.moyenCode })),
      { code: "22023" },
    );
  }
  const { rows } = await db.query<{ id: string }>(
    `select public.paiement_corriger($1, $2, $3, $4::bigint, $5::date, $6, $7, $8) as id`,
    [
      input.paiementId,
      input.motifId,
      input.moyenCode,
      input.montantMineur,
      input.payeLe,
      input.reference ?? null,
      input.devise ?? null,
      input.compteBancaireId ?? null,
    ],
  );
  return rows[0]!.id;
}
