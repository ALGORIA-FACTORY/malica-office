/**
 * La lecture d'une pièce typée après le crayon (24 décembre 2026, maquette validée par le
 * dirigeant : l'en-tête et chaque ligne d'un relevé se corrigent).
 *
 * Une seule lecture des corrections pour « Vérifier la lecture » (`capture.vueDeLaLecture`) et pour
 * l'import du relevé (`banque.releveDeLaPiece`) : les précisions `lu.<code>[<rang>]` posées sur ce
 * que le lecteur a inscrit (`appliquerLesCorrections`), puis, pour un relevé, les sommes refaites
 * par le moteur déterministe du Socle (`rejugerLeReleve`). Sans correction, la lecture reste
 * telle que le lecteur l'a jugée.
 */
import {
  appliquerLesCorrections,
  correctionDeLaPrecision,
  type ChampCorrige,
  type CorrectionDeChamp,
} from "@malica/socle/lecture-corrigee";
import type {
  ChampLuDuReleve,
  StructureDuReleve,
} from "@malica/socle/engines/banque/releve-a-importer";
import { rejugerLeReleve } from "@malica/socle/engines/banque/releve-corrige";

import type { Requete } from "../db.ts";

/** Les corrections inscrites sur une pièce, la dernière parole de chaque case. */
export async function correctionsDeLaPiece(
  db: Requete,
  pieceId: string,
): Promise<CorrectionDeChamp[]> {
  const { rows } = await db.query<{ champ: string; valeur: string }>(
    `select distinct on (p.champ) p.champ, p.valeur
       from precisions_v p
      where p.piece_id = $1 and p.champ like 'lu.%'
      order by p.champ, p.decided_at desc, p.id desc`,
    [pieceId],
  );
  return rows
    .map((r) => correctionDeLaPrecision(r.champ, r.valeur))
    .filter((c): c is CorrectionDeChamp => c !== null);
}

/**
 * La structure d'un relevé (preuve « un seul sens » de sa grille, `ref.grille_preuves`) : les
 * codes de ses lignes, soldes, en-tête et totaux. `null` : la grille n'est pas celle d'un relevé.
 */
export async function structureDuReleve(
  db: Requete,
  grilleId: string,
): Promise<StructureDuReleve | null> {
  const { rows } = await db.query<{ s: StructureDuReleve }>(
    `select p.expression as s from ref.grille_preuves p
      where p.grille_id = $1 and p.expression->>'op' = 'releve'
        and p.expression ? 'lignes' and p.expression ? 'soldes'
      order by p.code limit 1`,
    [grilleId],
  );
  const s = rows[0]?.s;
  if (!s) return null;
  return {
    lignes: s.lignes ?? {},
    soldes: s.soldes ?? {},
    en_tete: s.en_tete ?? {},
    ...(s.totaux ? { totaux: s.totaux } : {}),
    ...(s.periode ? { periode: s.periode } : {}),
  };
}

/**
 * Les corrections posées sur la lecture, et un relevé corrigé rejugé. `corrige` : au moins une
 * case est la parole d'une personne.
 */
export function lectureCorrigee<T extends ChampLuDuReleve>(
  lus: readonly T[],
  corrections: readonly CorrectionDeChamp[],
  structure: StructureDuReleve | null,
  creer: (c: CorrectionDeChamp) => T,
): { champs: ChampCorrige<T>[]; corrige: boolean } {
  const poses = appliquerLesCorrections(lus, corrections, creer);
  if (corrections.length === 0) return { champs: poses, corrige: false };
  return { champs: structure ? rejugerLeReleve(poses, structure) : poses, corrige: true };
}
