/**
 * L'émetteur, la date et le total qu'une liste montre d'une pièce : la parole de la personne, sinon
 * la lecture. Une seule règle pour la liste de la société (`capture.ts`), la file de la comptabilité
 * (`supervision.ts`) et la bibliothèque (`bibliotheque.ts`) : une quittance corrigée au crayon se lit
 * pareil des deux côtés.
 */
import { depuisUniteMineure } from "@malica/socle/somme-decimale";

import type { Requete } from "../db.ts";

import { dateDeLaPiece } from "./dates.ts";
import {
  COLONNES_DE_L_EN_TETE,
  correctionsDesPieces,
  enTetesDesPieces,
  type EnTeteDeLaPiece,
} from "./lecture-corrigee.ts";

export interface ValeursRetenues {
  readonly emetteur: string | null;
  readonly date: string | null;
  readonly total: string | null;
  /** Le total est la parole d'une personne : elle l'a vu sur la pièce. */
  readonly totalDit: boolean;
  /** Le total de l'en-tête d'une pièce typée, en devise du dossier. `undefined` : elle n'en a pas. */
  readonly totalDeLEnTete: string | null | undefined;
  /** Ce total est corrigé au crayon, vidé compris : il passe avant toute lecture. */
  readonly enTeteCorrige: boolean;
}

/**
 * UN TYPE HORS FACTURE. L'en-tête d'un procès-verbal, d'un relevé, d'une
 * quittance se lit dans les champs de sa grille (`ref.grille_en_tete`), pas dans la désignation
 * d'une facture. Lu, il ne passe qu'APRÈS ce que la lecture de facture et la personne ont dit : il
 * remplit un vide. Corrigé au crayon, il est la parole de la personne : il passe avant toute
 * lecture, et une case vidée reste vide. Le total d'une quittance est son net reçu, en unités
 * mineures dans le champ : il se rend à la précision de la devise du dossier.
 */
export function valeursDeLaPiece(p: {
  lu: Partial<Record<"emetteur" | "date" | "ttc", string | null | undefined>>;
  dit: { emetteur: string | null; date: string | null; ttc: string | null };
  enTete: EnTeteDeLaPiece | null;
  /** L'exposant de la devise du dossier (`ref.devises`). */
  decimales: number | null | undefined;
}): ValeursRetenues {
  const role = (r: string) => p.enTete?.roles.get(r) ?? null;
  const inscrit = role("total")?.valeur ?? null;
  const totalTypee =
    inscrit !== null && /^\d+$/u.test(inscrit) && p.decimales != null
      ? depuisUniteMineure(Number(inscrit), p.decimales)
      : null;
  /** Le crayon d'abord (une case vidée vaut « rien »), puis la lecture de facture, puis celle du type. */
  const selonLeCrayon = (r: string, facture: string | null | undefined, type: string | null) =>
    role(r)?.corrige ? type : (facture ?? type);
  const totalCorrige = role("total")?.corrige === true;
  return {
    emetteur:
      p.dit.emetteur ?? selonLeCrayon("emetteur", p.lu.emetteur, role("emetteur")?.valeur ?? null),
    date: dateDeLaPiece(selonLeCrayon("date", p.lu.date, role("date")?.valeur ?? null), p.dit.date),
    total: p.dit.ttc ?? selonLeCrayon("total", p.lu.ttc, totalTypee),
    totalDit: p.dit.ttc !== null || (totalCorrige && totalTypee !== null),
    totalDeLEnTete: totalCorrige || totalTypee !== null ? totalTypee : undefined,
    enTeteCorrige: totalCorrige,
  };
}

/**
 * Le montant que la comptabilité voit : le crayon, sinon le jugement, sinon l'en-tête du type.
 * `deLEnTete` : il vient de l'en-tête, donc dans la devise du dossier et non dans celle du jugement.
 */
export function totalRetenu(
  v: ValeursRetenues | undefined,
  juge: string | null,
): { montant: string | null; deLEnTete: boolean } {
  const deLEnTete = v?.totalDeLEnTete !== undefined && (v.enTeteCorrige || juge === null);
  return { montant: deLEnTete ? (v?.totalDeLEnTete ?? null) : juge, deLEnTete };
}

/** Le tiers d'une pièce, sans blanc autour ; rien plutôt qu'un nom vide. */
export const tiersRetenu = (v: ValeursRetenues): string | null => v.emetteur?.trim() || null;

/**
 * Les valeurs retenues des pièces, parmi celles-ci, dont la dernière lecture de facture ne dit pas
 * tout : un type à en-tête, une date ou un total dits par une personne. Les autres n'y sont pas :
 * leur lecture vaut telle quelle.
 */
export async function valeursRetenuesDesPieces(
  db: Requete,
  pieceIds: readonly string[],
): Promise<Map<string, ValeursRetenues>> {
  if (pieceIds.length === 0) return new Map();
  const { rows: concernees } = await db.query<{ id: string }>(
    `select q.piece_id as id from precisions_v q
      where q.piece_id = any($1::uuid[])
        and (q.champ in ('document_date', 'totals.ttc') or q.champ like 'lu.%')
     union
     select l.piece_id from capture.champs_lus l
      where l.piece_id = any($1::uuid[]) and l.grille_code <> 'facture'`,
    [pieceIds],
  );
  if (concernees.length === 0) return new Map();
  const { rows } = await db.query<{
    id: string;
    tenant_id: string;
    emetteur: string | null;
    date: string | null;
    ttc: string | null;
    emetteur_dit: string | null;
    date_dite: string | null;
    ttc_dit: string | null;
    decimales: number | null;
    grille_lue: string | null;
    en_tete: Array<{ champ: string; valeur: string | null }> | null;
  }>(
    `select p.id, p.tenant_id, x.payload ->> 'issuer' as emetteur,
            x.payload ->> 'document_date' as date, x.payload -> 'totals' ->> 'ttc' as ttc,
            app.emetteur_dit(p.id) as emetteur_dit, dit.date as date_dite, dit.ttc as ttc_dit,
            dv.exposant as decimales, ${COLONNES_DE_L_EN_TETE}
       from pieces_v p
       join organizations_v o on o.id = p.tenant_id
       left join ref.devises dv on dv.code = o.currency
       left join lateral (select payload from extractions_v e
                           where e.piece_id = p.id order by created_at desc, id desc limit 1) x on true
       left join lateral (
         select (array_agg(q.valeur order by q.decided_at desc, q.id desc)
                   filter (where q.champ = 'document_date'))[1] as date,
                (array_agg(q.valeur order by q.decided_at desc, q.id desc)
                   filter (where q.champ = 'totals.ttc'))[1] as ttc
           from precisions_v q
          where q.piece_id = p.id and q.champ in ('document_date', 'totals.ttc')) dit on true
      where p.id = any($1::uuid[])`,
    [concernees.map((c) => c.id)],
  );
  const enTetes = await enTetesDesPieces(
    db,
    rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      grilleLue: r.grille_lue,
      lus: r.en_tete ?? [],
    })),
    await correctionsDesPieces(
      db,
      rows.map((r) => r.id),
    ),
  );
  return new Map(
    rows.map((r) => [
      r.id,
      valeursDeLaPiece({
        lu: { emetteur: r.emetteur, date: r.date, ttc: r.ttc },
        dit: { emetteur: r.emetteur_dit, date: r.date_dite, ttc: r.ttc_dit },
        enTete: enTetes.get(r.id) ?? null,
        decimales: r.decimales,
      }),
    ]),
  );
}
