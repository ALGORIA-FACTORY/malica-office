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
  if (pieceIds.length === 0) return new Map();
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
 * 9 décembre 2026), par pièce. Il ne vaut que s'il n'a pas été suivi d'un autre type : choisir
 * ensuite « Relevé bancaire » défait « Chèque ». Le choix d'une grille inscrit son type dans la même
 * transaction, à la même heure : les deux tiennent ensemble.
 */
async function grillesChoisies(
  db: Requete,
  pieceIds: readonly string[],
): Promise<Map<string, string>> {
  if (pieceIds.length === 0) return new Map();
  const { rows } = await db.query<{ piece_id: string; grille: string }>(
    `select distinct on (g.piece_id) g.piece_id, g.valeur as grille
       from precisions_v g
      where g.piece_id = any($1::uuid[]) and g.champ = 'grille'
        and g.decided_at >= coalesce((select max(t.decided_at) from precisions_v t
                                       where t.piece_id = g.piece_id
                                         and t.champ = 'document_kind'),
                                     g.decided_at)
      order by g.piece_id, g.decided_at desc, g.id`,
    [pieceIds],
  );
  return new Map(rows.map((r) => [r.piece_id, r.grille]));
}

/** Le type précis choisi au crayon sur une pièce, ou `null`. */
export async function grilleChoisie(db: Requete, pieceId: string): Promise<string | null> {
  return (await grillesChoisies(db, [pieceId])).get(pieceId.toLowerCase()) ?? null;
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

/**
 * Les types de document qui ont un en-tête à eux : seules leurs pièces, et celles lues hors facture,
 * peuvent en porter un corrigé au crayon. Une liste de factures ne cherche donc aucune correction.
 */
export async function typesDeDocumentAEnTete(db: Requete): Promise<Set<string>> {
  const { rows } = await db.query<{ type: string }>(
    `select distinct g.document_type as type
       from ref.grilles g
       join ref.grille_en_tete e
         on e.pack_version_id = g.pack_version_id and e.grille_code = g.code
      where g.code <> 'facture' and g.document_type is not null`,
  );
  return new Set(rows.map((r) => r.type));
}

/**
 * L'en-tête d'une pièce `p` d'un type HORS FACTURE (procès-verbal, relevé, quittance) : la grille de
 * sa dernière lecture, et les champs d'en-tête (`ref.grille_en_tete`) lus sous elle. Leur rôle et le
 * crayon se posent après (`enTetesDesPieces`). Une facture n'en a pas.
 */
export const COLONNES_DE_L_EN_TETE = `(select jsonb_agg(jsonb_build_object('champ', l.champ_code, 'valeur', l.valeur))
   from capture.champs_lus l
  where l.piece_id = p.id and l.valeur is not null and l.rang is null
    and exists (select 1 from ref.grille_en_tete e
                 where e.grille_code = l.grille_code and e.champ_code = l.champ_code)
    and l.lecture_id = (select x.lecture_id from capture.champs_lus x
                         where x.piece_id = p.id
                         order by x.created_at desc limit 1)) as en_tete,
(select x.grille_code from capture.champs_lus x
  where x.piece_id = p.id order by x.created_at desc limit 1) as grille_lue`;

/** Un rôle de l'en-tête d'une pièce typée (`ref.grille_en_tete`), après le crayon. */
interface RoleDEnTete {
  readonly valeur: string | null;
  /** La valeur, ou son absence, est la parole d'une personne : elle l'emporte sur toute lecture. */
  readonly corrige: boolean;
}

/** L'en-tête que les listes montrent d'une pièce typée : son émetteur, sa date, son total. */
export interface EnTeteDeLaPiece {
  readonly grille: string;
  readonly roles: ReadonlyMap<string, RoleDEnTete>;
}

/** Une pièce telle que la liste l'a lue : sa dernière grille, et les champs d'en-tête inscrits. */
export interface PieceAEnTete {
  readonly id: string;
  readonly tenantId: string;
  readonly grilleLue: string | null;
  readonly lus: ReadonlyArray<{ readonly champ: string; readonly valeur: string | null }>;
}

/**
 * L'en-tête de chaque pièce d'un type hors facture, tel que la fiche le montre : ce que le lecteur a
 * inscrit, puis les corrections de la personne. Une pièce que le lecteur n'a jamais lue et qu'une
 * personne a remplie a le sien, par la grille de son type ; la grille choisie au crayon l'emporte sur
 * la grille lue, dont les valeurs ne valent alors plus (`capture.vueDeLaLecture`).
 */
export async function enTetesDesPieces(
  db: Requete,
  pieces: readonly PieceAEnTete[],
  corrections: ReadonlyMap<string, readonly CorrectionDeChamp[]>,
): Promise<Map<string, EnTeteDeLaPiece>> {
  const choisies = await grillesChoisies(
    db,
    pieces.filter((p) => corrections.has(p.id)).map((p) => p.id),
  );
  const retenues: Array<PieceAEnTete & { grille: string }> = [];
  for (const p of pieces) {
    const grille = corrections.has(p.id)
      ? (choisies.get(p.id) ?? p.grilleLue ?? (await grilleDuTypeSansLecture(db, p.id)))
      : p.grilleLue;
    if (grille !== null && grille !== "facture") retenues.push({ ...p, grille });
  }
  const enTetes = new Map<string, EnTeteDeLaPiece>();
  if (retenues.length === 0) return enTetes;

  const { rows } = await db.query<{
    tenant_id: string;
    grille: string;
    role: string;
    champ: string;
  }>(
    `select o.id as tenant_id, e.grille_code as grille, e.role, e.champ_code as champ
       from organizations_v o
       join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
       join ref.grille_en_tete e on e.pack_version_id = jp.id
      where o.id = any($1::uuid[]) and e.grille_code = any($2::text[])
        and e.valid_from <= current_date and (e.valid_to is null or e.valid_to >= current_date)
      order by jp.effective_from desc, e.role, e.ordre`,
    [[...new Set(retenues.map((p) => p.tenantId))], [...new Set(retenues.map((p) => p.grille))]],
  );
  const champsDe = new Map<string, Array<{ role: string; champ: string }>>();
  for (const r of rows) {
    const cle = `${r.tenant_id}/${r.grille}`;
    champsDe.set(cle, [...(champsDe.get(cle) ?? []), r]);
  }

  for (const p of retenues) {
    const poses = appliquerLesCorrections<ChampLuDuReleve>(
      p.grille === p.grilleLue
        ? p.lus.map((l) => ({ champ: l.champ, rang: null, valeur: l.valeur, statut: null }))
        : [],
      (corrections.get(p.id) ?? []).filter((c) => c.rang === null),
      (c) => ({ champ: c.champ, rang: null, valeur: c.valeur, statut: "conforme" }),
    );
    const roles = new Map<string, RoleDEnTete>();
    for (const { role, champ } of champsDe.get(`${p.tenantId}/${p.grille}`) ?? []) {
      const dit = poses.find((x) => x.champ === champ && x.valeur !== null);
      const deja = roles.get(role);
      if (deja && deja.valeur !== null) continue;
      const corrige = dit?.corrige ?? poses.some((x) => x.champ === champ && x.corrige);
      roles.set(role, {
        valeur: dit?.valeur ?? null,
        corrige: corrige || (!dit && !!deja?.corrige),
      });
    }
    enTetes.set(p.id, { grille: p.grille, roles });
  }
  return enTetes;
}
