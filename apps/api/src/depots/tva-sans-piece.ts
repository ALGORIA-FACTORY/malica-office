/**
 * La TVA des écritures qu'aucune pièce ne porte : une immobilisation vendue, des frais inscrits
 * depuis le relevé.
 *
 * La base dit lesquelles, leur mois, leur taux et leur sens (`app.tva_des_ecritures_sans_piece`) :
 * ni un règlement, ni la liquidation d'une TVA déjà comptée. Elles n'ont pas de case à cocher.
 */
import type { SensDeTva } from "@malica/socle/contracts/tva.v1";
import type { LigneDeLaTva } from "@malica/socle/engines/tva/des-extraits";

import type { Requete } from "../db.ts";

export interface EcritureSansPiece {
  ecritureId: string;
  /** Nul : la personne ne lit pas les écritures de cette société. */
  libelle: string | null;
  jour: string;
  sens: SensDeTva;
  montant: string;
  /** Ce qu'en lit le calcul de la TVA du mois. */
  ligne: LigneDeLaTva;
}

export async function tvaDesEcrituresSansPiece(
  db: Requete,
  tenantId: string,
  from: string,
  to: string,
): Promise<EcritureSansPiece[]> {
  const { rows } = await db.query<{
    ecriture_id: string;
    libelle: string | null;
    jour: string;
    sens: SensDeTva;
    montant: string;
    extrait: unknown;
  }>(
    `select s.ecriture_id, s.libelle, s.jour::text as jour, s.sens,
            round(s.montant, d.exposant)::text as montant, s.extrait
       from app.tva_des_ecritures_sans_piece($1, $2::date, $3::date) s
       join ref.devises d on d.code = s.extrait ->> 'currency'`,
    [tenantId, from, to],
  );
  return rows.map((r) => ({
    ecritureId: r.ecriture_id,
    libelle: r.libelle,
    jour: r.jour,
    sens: r.sens,
    montant: r.montant,
    ligne: { pieceId: r.ecriture_id, extract: r.extrait, sansPiece: true },
  }));
}
