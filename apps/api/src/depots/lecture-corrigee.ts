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

/** Les corrections inscrites sur chaque pièce, la dernière parole de chaque case. */
export async function correctionsDesPieces(
  db: Requete,
  pieceIds: readonly string[],
): Promise<Map<string, CorrectionDeChamp[]>> {
  const { rows } = await db.query<{ piece_id: string; champ: string; valeur: string }>(
    `select distinct on (p.piece_id, p.champ) p.piece_id, p.champ, p.valeur
       from precisions_v p
      where p.piece_id = any($1::uuid[]) and p.champ like 'lu.%'
      order by p.piece_id, p.champ, p.decided_at desc, p.id desc`,
    [pieceIds],
  );
  const parPiece = new Map<string, CorrectionDeChamp[]>();
  for (const r of rows) {
    const c = correctionDeLaPrecision(r.champ, r.valeur);
    if (c) parPiece.set(r.piece_id, [...(parPiece.get(r.piece_id) ?? []), c]);
  }
  return parPiece;
}

/** Les corrections inscrites sur une pièce. */
export async function correctionsDeLaPiece(
  db: Requete,
  pieceId: string,
): Promise<CorrectionDeChamp[]> {
  return (await correctionsDesPieces(db, [pieceId])).get(pieceId) ?? [];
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

/**
 * La grille du type de la pièce quand rien n'a été lu (une pièce rangée dans « Banque » à l'import,
 * le moteur muet) : la seule grille du pack du dossier, pourvue d'une vue, dont le type est le type
 * courant de la pièce. Plusieurs grilles pour un type (un justificatif de paiement : chèque,
 * virement…) ne se départagent pas ici : `null`, la personne choisit le type précis.
 */
export async function grilleDuTypeSansLecture(
  db: Requete,
  pieceId: string,
): Promise<string | null> {
  const { rows } = await db.query<{ code: string }>(
    `select distinct g.code
       from pieces_v pv
       join organizations_v o on o.id = pv.tenant_id
       join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
       join ref.grilles g on g.pack_version_id = jp.id and g.document_type = pv.document_kind
      where pv.id = $1
        and g.valid_from <= current_date and (g.valid_to is null or g.valid_to >= current_date)
        and exists (select 1 from ref.grille_vue v
                     where v.pack_version_id = jp.id and v.grille_code = g.code)
      limit 2`,
    [pieceId],
  );
  return rows.length === 1 ? rows[0]!.code : null;
}

/**
 * Le type PRÉCIS que la personne a choisi au crayon (`capture.precisions`, champ `grille`,
 * 9 décembre 2026), ou `null`. Il ne vaut que s'il n'a pas été suivi d'un autre type : choisir
 * ensuite « Relevé bancaire » défait « Chèque ». Le choix d'une grille inscrit son type dans la même
 * transaction, à la même heure : les deux tiennent ensemble.
 */
export async function grilleChoisie(db: Requete, pieceId: string): Promise<string | null> {
  const { rows } = await db.query<{ grille: string }>(
    `select g.valeur as grille
       from precisions_v g
      where g.piece_id = $1 and g.champ = 'grille'
        and g.decided_at >= coalesce((select max(t.decided_at) from precisions_v t
                                       where t.piece_id = $1 and t.champ = 'document_kind'),
                                     g.decided_at)
      order by g.decided_at desc, g.id
      limit 1`,
    [pieceId],
  );
  return rows[0]?.grille ?? null;
}

/** L'identifiant de cette grille, en vigueur, pour une pièce que le lecteur n'a pas lue. */
export async function grilleDeLaPieceSansLecture(
  db: Requete,
  pieceId: string,
): Promise<string | null> {
  const code = (await grilleChoisie(db, pieceId)) ?? (await grilleDuTypeSansLecture(db, pieceId));
  if (!code) return null;
  const { rows } = await db.query<{ id: string }>(
    `select g.id
       from pieces_v pv
       join organizations_v o on o.id = pv.tenant_id
       join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
       join ref.grilles g on g.pack_version_id = jp.id and g.code = $2
      where pv.id = $1
        and g.valid_from <= current_date and (g.valid_to is null or g.valid_to >= current_date)
      order by g.valid_from desc limit 1`,
    [pieceId, code],
  );
  return rows[0]?.id ?? null;
}
