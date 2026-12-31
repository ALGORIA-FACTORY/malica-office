/**
 * La TVA d'une pièce déjà déclarée dont l'écriture a changé depuis.
 *
 * La base dit ce que chaque mois en porte (`app.tva_extraits_suivis`) : le mois déposé, ce qu'il a
 * compté ou ce qui le rectifie ; le mois à venir, la reprise d'une taxe déclarée en trop (Code de la
 * TVA, art. 9). La lecture ordinaire, par la date de l'écriture en vigueur, la compterait ailleurs.
 */
import { extraitOppose, type LigneDeLaTva } from "@malica/socle/engines/tva/des-extraits";

import type { Requete } from "../db.ts";

export async function avecLesPiecesSuivies<L extends LigneDeLaTva>(
  db: Requete,
  tenantId: string,
  from: string,
  to: string,
  lignes: readonly L[],
): Promise<{ lignes: L[]; suivies: Array<LigneDeLaTva & { jour: string }> }> {
  const { rows } = await db.query<{
    piece_id: string;
    versions: string[] | null;
    jour: string | null;
    signe: number;
    extrait: unknown;
  }>(
    `select piece_id, versions, jour::text as jour, signe, extrait
       from app.tva_extraits_suivis($1, $2::date, $3::date)`,
    [tenantId, from, to],
  );
  const connues = new Set(rows.flatMap((r) => r.versions ?? []));
  return {
    lignes: lignes.filter((l) => !connues.has(l.pieceId.toLowerCase())),
    suivies: rows.flatMap((r) =>
      r.jour === null
        ? []
        : [
            {
              pieceId: r.piece_id,
              jour: r.jour,
              ...(r.signe < 0
                ? { extract: extraitOppose(r.extrait), reprise: true as const }
                : { extract: r.extrait }),
            },
          ],
    ),
  };
}
