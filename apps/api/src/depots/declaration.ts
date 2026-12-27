/**
 * Ce qu'une pièce déposée par la comptabilité déclare : sa période, le mois où elle finit et son
 * formulaire (27 décembre 2026).
 *
 * Une déclaration n'a pas d'émetteur, et sa date d'arrivée n'est pas son mois : sans sa période,
 * la société lisait « Émetteur non lu », rangé au mois du dépôt. La même jointure sert la liste de
 * la société et la bibliothèque de la comptabilité, sous la RLS de chacun.
 */

/** Le mois où finit une période `AAAA-MM`, `AAAA-Tn` ou `AAAA`. */
const MOIS = `case when e.period ~ '^\\d{4}-\\d{2}$' then e.period
                   when e.period ~ '^\\d{4}-T[1-4]$'
                     then left(e.period, 5) || lpad((right(e.period, 1)::int * 3)::text, 2, '0')
                   when e.period ~ '^\\d{4}$' then e.period || '-12' end`;

/** `recue` : son PDF est arrivé. Un envoi coupé laisse la pièce nommée, mais pas « Déposée ». */
/** `dcl.declaration` (jsonb) et `dcl.fin` (`AAAA-MM-JJ`) de la pièce `p` ; nuls sans échéance. */
export const JOINTURE_DE_LA_DECLARATION = `left join (
    select m.piece_id, m.tenant_id,
           jsonb_build_object('periode', m.period, 'mois', m.mois, 'grille', m.grille_code,
                              'recue', m.recue)
             as declaration,
           to_char(to_date(m.mois, 'YYYY-MM') + interval '1 month - 1 day', 'YYYY-MM-DD') as fin
      from (select d.piece_id, d.tenant_id, e.period, e.grille_code, ${MOIS} as mois,
                   exists (select 1 from collab.depots_recus r where r.depot_id = d.id) as recue
              from collab.documents_deposes d
              join echeances_v e on e.id = d.echeance_id) m
     where m.mois is not null
  ) dcl on dcl.piece_id = p.id and dcl.tenant_id = p.tenant_id`;
