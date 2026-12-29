/**
 * La TVA retenue à un fournisseur non établi, dans la TVA du mois (26 décembre 2026).
 *
 * ================================================================= LA RÈGLE
 *
 * Code de la TVA, art. 19, § 1 (édition 2023, dernière lue en français) et note commune 24/2014
 * (jibaya.tn, § I et II) : le client retient toute la taxe au PAIEMENT et la porte dans la case
 * « retenue à la source de la TVA au taux de 100 % » de sa déclaration ; assujetti, il la déduit
 * « de la TVA due sur son chiffre d'affaires au titre du même mois ». Elle n'est donc jamais une
 * TVA collectée : elle s'ajoute à la TVA déductible du mois du paiement, et reste due à part. Celle
 * payée envers un régime fiscal privilégié est due sans se déduire (art. 10-4).
 *
 * Un mois déjà déclaré ne la déplace pas : la note (§ II.2.a) régularise par une déclaration
 * rectificative du mois du paiement.
 *
 * ================================================================= LA LECTURE
 *
 * Tout vient de l'écriture vivante du règlement et de la qualification consignée avec elle
 * (`reglement.qualifie`) : le montant converti, le taux choisi, la part réglée. La société lit ces
 * règlements par ses propres droits. Rien ne se recalcule que la base, au cours de la ligne.
 */
import { D, toFixedStr } from "@malica/socle/domain/decimal";

import type { Requete } from "../db.ts";

export interface TvaRetenueAuReglement {
  pieceId: string;
  /** Le jour de l'écriture : celui du paiement. */
  jour: string;
  /** La déduction, au contrat `extract.v1` ; nulle quand la taxe ne se déduit pas. */
  extract: unknown;
  /** La taxe due à l'État pour le fournisseur. */
  tvaRetenue: string;
}

export async function tvaRetenueAuReglement(
  db: Requete,
  tenantId: string,
  from: string,
  to: string,
): Promise<TvaRetenueAuReglement[]> {
  const { rows } = await db.query<{
    piece: string;
    jour: string;
    devise: string;
    exposant: number;
    code: string;
    libelle: string;
    base: string;
    montant: string;
    deductible: boolean;
    au_cout: string | null;
    emetteur: string | null;
    natures: Array<{ nature: string | null; attribuee: boolean }>;
  }>(
    `with retenues as materialized (
       select e.piece_id, e.date_ecriture::text as jour, e.devise, d.exposant::int as exposant,
              q.payload #>> '{qualification,codeTva}' as code, l.libelle,
              ((q.payload #>> '{qualification,baseReglee}')::numeric
                * coalesce(l.taux_de_change, 1))::text as base,
              l.credit::text as montant,
              (r.v #>> '{tvaDue,deductible}')::boolean as deductible,
              r.v #>> '{tvaDue,auCout}' as au_cout
         from ecritures_v e
         join ref.devises d on d.code = e.devise
         cross join lateral (
           select a.payload from audit.event_log a
            where a.object_table = 'ecritures' and a.object_id = e.id
              and a.action = 'reglement.qualifie'
            order by a.at desc limit 1) q
         cross join lateral jsonb_array_elements(
           case when jsonb_typeof(q.payload #> '{retenue,retenues}') = 'array'
                then q.payload #> '{retenue,retenues}' else '[]'::jsonb end) r (v)
         -- Le montant inscrit fait foi : la ligne de l'écriture, que la qualification désigne.
         join ecriture_lignes_v l
           on l.ecriture_id = e.id and l.libelle = r.v ->> 'libelle'
          and l.credit = coalesce(r.v ->> 'auJournal', r.v ->> 'montant')::numeric
        where e.tenant_id = $1 and e.nature = 'reglement' and e.status = 'booked'
          and e.piece_id is not null
          and e.date_ecriture between $2::date and $3::date
          and app.ecriture_vivante(e.id)
          and r.v -> 'tvaDue' is not null),
     lectures as (
       select distinct on (x.piece_id) x.piece_id, x.payload
         from extractions_v x
        where x.piece_id in (select piece_id from retenues) and x.contract = 'extract.v1'
        order by x.piece_id, x.created_at desc),
     lues as (
       select t.piece_id, t.payload
         from app.extraits_de_la_tva((select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
                                        from lectures c)) t)
     select r.piece_id as piece, r.jour, r.devise, r.exposant, r.code, r.libelle, r.base,
            r.montant, r.deductible, r.au_cout, l.payload ->> 'issuer' as emetteur,
            coalesce((select jsonb_agg(distinct jsonb_build_object(
                               'nature', x ->> 'nature',
                               'attribuee', coalesce((x ->> 'nature_attribuee')::boolean, true)))
                        from jsonb_array_elements(
                          case when jsonb_typeof(l.payload -> 'lines') = 'array'
                               then l.payload -> 'lines' else '[]'::jsonb end) x), '[]'::jsonb)
              as natures
       from retenues r
       left join lues l on l.piece_id = r.piece_id
      order by r.jour, r.piece_id`,
    [tenantId, from, to],
  );
  return rows.map((r) => {
    // Une facture d'une seule nature la donne à sa taxe ; mêlée, la taxe se range par défaut et
    // la TVA du mois la compte à vérifier.
    const nature = r.natures.length === 1 ? r.natures[0]! : null;
    const base = toFixedStr(D(r.base), r.exposant);
    const montant = toFixedStr(D(r.montant), r.exposant);
    // L'assujetti partiel n'en déduit que la part de son prorata ; le reste est au coût.
    const deduite = toFixedStr(D(montant).minus(r.au_cout ?? 0), r.exposant);
    const ttc = toFixedStr(D(base).plus(deduite), r.exposant);
    return {
      pieceId: r.piece,
      jour: r.jour,
      tvaRetenue: montant,
      extract: r.deductible
        ? {
            contract: "extract.v1",
            issuer: r.emetteur || r.libelle,
            document_date: r.jour,
            currency: r.devise,
            document_kind: "facture_achat",
            lines: [
              {
                label: r.libelle,
                tax_code: r.code,
                base_ht: base,
                vat_amount: deduite,
                ttc,
                ...(nature?.nature ? { nature: nature.nature } : {}),
                ...(nature?.attribuee ? {} : { nature_attribuee: false }),
              },
            ],
            totals: { base_ht: base, vat: deduite, ttc },
          }
        : null,
    };
  });
}
