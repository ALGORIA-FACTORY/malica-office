-- Une échéance de TVA déposée dit ce qui reste à rectifier.
--
-- Une pièce ou une écriture déclarée qui change après le dépôt, et la TVA retenue à un fournisseur
-- non établi inscrite, corrigée ou annulée après lui, appellent la rectificative de leur mois.
--
-- REJEU (R11) : fonctions seules, aucune donnée touchée.

begin;

create function app.tva_retenue_au_mois(p_tenant uuid, p_mois text, p_au timestamptz)
returns numeric
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(sum(l.credit), 0)
    from socle.ecritures e
    cross join lateral (
      select a.payload from audit.event_log a
       where a.object_table = 'ecritures' and a.object_id = e.id and a.action = 'reglement.qualifie'
       order by a.at desc limit 1) q
    cross join lateral jsonb_path_query(q.payload, '$.retenue.retenues[*]') t (v)
    join socle.ecriture_lignes l
      on l.ecriture_id = e.id and l.libelle = t.v ->> 'libelle'
     and l.credit = coalesce(t.v ->> 'auJournal', t.v ->> 'montant')::numeric
   where e.tenant_id = p_tenant and e.nature = 'reglement' and e.status = 'booked'
     and e.reverses_id is null and e.piece_id is not null and t.v -> 'tvaDue' is not null
     and p_mois ~ '^\d{4}-\d{2}$'
     and e.date_ecriture >= to_date(p_mois || '-01', 'YYYY-MM-DD')
     and e.date_ecriture < to_date(p_mois || '-01', 'YYYY-MM-DD') + interval '1 month'
     and (p_au is null or e.booked_at < p_au)
     and not exists (select 1 from socle.ecritures r
                      where r.reverses_id = e.id and r.status = 'booked'
                        and (p_au is null or r.booked_at < p_au))
$function$;
comment on function app.tva_retenue_au_mois(uuid, text, timestamptz) is
  'La TVA retenue aux fournisseurs non établis, payés ce mois-là : en vigueur, ou à un moment donné.';

CREATE OR REPLACE FUNCTION app.tva_a_revoir(p_echeance uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with derniere as (
    select e.tenant_id, e.period, d.credit_anterieur, d.calcul_credit, r.recu_le, e.fait_le,
           coalesce(d.created_at, (e.fait_le + 1)::timestamptz) as comptee_le
      from schedule.echeances e
      left join (schedule.declarations_tva d
                 join collab.depots_recus r on r.depot_id = d.depot_id) on d.echeance_id = e.id
     where e.id = p_echeance
       and (e.tenant_id in (select app.member_orgs()) or e.tenant_id in (select app.engaged_orgs()))
     order by r.recu_le desc nulls last, d.created_at desc
     limit 1
  )
  select case
    when exists (
      select 1
        from schedule.tva_choix c
        join socle.ecritures w on w.piece_id = c.piece_id and w.nature = 'piece'
       where c.tenant_id = v.tenant_id and c.mois = v.period
         and c.rang = (select max(x.rang) from schedule.tva_choix x where x.piece_id = c.piece_id)
         and c.created_at > coalesce(v.recu_le, '-infinity')
         and app.ecriture_vivante(w.id)
         and app.tva_piece_figee(c.piece_id) is null
    ) or exists (
      select 1
        from (select to_date(v.period || '-01', 'YYYY-MM-DD') as du
               where v.period ~ '^\d{4}-\d{2}$') m
        cross join lateral app.tva_des_ecritures_sans_piece(
               v.tenant_id, m.du, (m.du + interval '1 month - 1 day')::date) s
       where (s.sens = 'collectee' or app.est_une_regularisation_du_prorata(s.ecriture_id))
         and coalesce(s.inscrite_le > v.recu_le, s.inscrite_le::date > v.fait_le)
         -- Celle qui en remplace une autre se juge par leur différence.
         and not exists (select 1 from app.tva_sans_piece_suivies(v.tenant_id) x
                          where x.ecriture_id = s.ecriture_id)
    ) or exists (
      -- Une pièce déclarée, annulée ou corrigée depuis : le mois doit de la taxe en plus.
      select 1 from app.tva_lignes_suivies(v.tenant_id, v.period) s
       where s.mois = v.period and s.a_rectifier
    ) or exists (
      select 1 from app.tva_sans_piece_suivies(v.tenant_id) s
       where s.a_rectifier = v.period and s.change_le >= v.comptee_le
    ) or (
      -- La taxe retenue à un fournisseur non établi se déclare au mois du paiement, et se régularise
      -- par une rectificative de ce mois (note commune 24/2014, II.2.a).
      v.comptee_le is not null
      and app.tva_retenue_au_mois(v.tenant_id, v.period, null)
          <> app.tva_retenue_au_mois(v.tenant_id, v.period, v.comptee_le)
    ) or exists (
      -- Une régularisation déclarée, puis annulée.
      select 1
        from schedule.proratas_de_l_annee p
        join socle.ecritures w on w.id = p.ecriture_id
        join socle.ecritures c on c.reverses_id = w.id and c.status = 'booked'
       where p.tenant_id = v.tenant_id and to_char(w.date_ecriture, 'YYYY-MM') = v.period
         and w.booked_at <= v.recu_le and c.booked_at > v.recu_le
    ) then 'rectificative'
    when v.recu_le is not null
     and app.tva_credit_reporte(v.tenant_id,
           to_char(to_date(v.period || '-01', 'YYYY-MM-DD') - interval '1 month', 'YYYY-MM'))
         <> coalesce(v.calcul_credit, v.credit_anterieur)
      then 'credit'
  end
  from derniere v
$function$;

revoke all on function app.tva_retenue_au_mois(uuid, text, timestamptz) from public, anon, authenticated;

commit;
