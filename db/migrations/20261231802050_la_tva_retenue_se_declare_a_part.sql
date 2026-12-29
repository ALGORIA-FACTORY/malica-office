-- La TVA retenue à un fournisseur étranger se déclare à part.
--
-- Le client établi en Tunisie retient toute la taxe d'un fournisseur sans établissement et la verse
-- en plus de la TVA du mois (CTVA art. 19, § 1 ; NC 24/2014) : un crédit de TVA ne la paie pas. Le
-- registre des dépôts ne gardait que la TVA ; il garde désormais aussi cette taxe, et un écart avec
-- le calcul s'explique comme les autres.
--
-- Les dépôts déjà inscrits portent 0 des deux côtés : Malica ne leur a jamais demandé ce montant.

begin;

alter table schedule.declarations_tva
  add column tva_retenue numeric not null default 0 check (tva_retenue >= 0),
  add column calcul_tva_retenue numeric not null default 0;
comment on column schedule.declarations_tva.tva_retenue is
  'La TVA retenue à des fournisseurs non établis, déposée en plus du solde ; 0 : aucune, ou un dépôt '
  'd''avant ce montant.';
comment on column schedule.declarations_tva.calcul_tva_retenue is
  'La même, telle que Malica l''a calculée au dépôt.';

alter table schedule.declarations_tva drop constraint declarations_tva_check;
alter table schedule.declarations_tva add constraint declarations_tva_check check (
  motif is not null
  or (collectee = calcul_collectee and deductible = calcul_deductible
      and credit_anterieur = coalesce(calcul_credit, credit_anterieur)
      and tva_retenue = calcul_tva_retenue));

create or replace view public.declarations_tva_v with (security_invoker = true) as
select d.id, d.tenant_id, d.echeance_id, e.period, e.due_date, p.piece_id,
       (row_number() over (partition by d.echeance_id order by r.recu_le, d.created_at))::int
         as version,
       r.recu_le = max(r.recu_le) over (partition by d.echeance_id) as derniere,
       d.collectee, d.deductible, d.credit_anterieur,
       greatest(0, d.collectee - d.deductible - d.credit_anterieur) as a_payer,
       greatest(0, d.deductible + d.credit_anterieur - d.collectee) as credit_reporte,
       d.motif, d.deposee_le, d.par_nom, d.tva_retenue
  from schedule.declarations_tva d
  join schedule.echeances e on e.id = d.echeance_id
  join collab.depots_recus r on r.depot_id = d.depot_id
  join collab.documents_deposes p on p.id = d.depot_id;

-- Repris de 20261231760000 : la taxe retenue se dépose, et se compare, avec les autres montants.
create or replace function public.tva_declarer(
  p_piece uuid, p_montants jsonb, p_calcul jsonb, p_pieces uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d        collab.documents_deposes;
  e        schedule.echeances;
  v_exp    int;
  v_id     uuid;
  -- Un écran d'avant ne la donne pas : zéro, et l'écart avec le calcul demande son motif.
  v_retenue text := coalesce(p_montants ->> 'tvaRetenue', '0');
  v_motif  text := nullif(btrim(p_montants ->> 'motif'), '');
  v_jour   date;
  v_m      numeric[];
begin
  select * into d from collab.documents_deposes x
   where x.piece_id = p_piece and x.depose_par = auth.uid();
  if d.id is null or not app.prepare_le_dossier(d.tenant_id) then
    raise exception 'refus.tva.reserve' using errcode = '42501';
  end if;
  -- Rejouable : le même dépôt garde ses montants.
  if exists (select 1 from schedule.declarations_tva x where x.depot_id = d.id) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tva:' || d.tenant_id::text, 0));
  -- L'échéance de TVA du dépôt : la sienne, ou l'une de celles que le même PDF couvre.
  select x.* into e
    from schedule.echeances x
    join identity.organizations s on s.id = x.tenant_id
   where (x.id = d.echeance_id
          or x.id in (select a.echeance_id from collab.depots_autres_echeances a
                       where a.depot_id = d.id))
     and exists (select 1 from ref.fiscal_obligations o
                  where o.jurisdiction = s.jurisdiction and o.code = x.kind
                    and o.exige_assujettissement_tva)
   limit 1;
  if e.id is null then
    raise exception 'refus.tva.echeance' using errcode = 'check_violation';
  end if;
  select v.exposant into v_exp from ref.devises v
    join identity.organizations s on s.currency = v.code where s.id = d.tenant_id;
  if exists (select 1 from unnest(array['collectee', 'deductible', 'credit']) k(c)
              where coalesce(p_montants ->> k.c, '') !~ '^-?\d{1,15}(\.\d{1,6})?$')
     or v_retenue !~ '^\d{1,15}(\.\d{1,6})?$' then
    raise exception 'refus.tva.montants' using errcode = 'check_violation';
  end if;
  v_m := array[(p_montants ->> 'collectee')::numeric, (p_montants ->> 'deductible')::numeric,
               (p_montants ->> 'credit')::numeric, v_retenue::numeric];
  if v_m[3] < 0 or exists (select 1 from unnest(v_m) x(n) where x.n <> round(x.n, v_exp)) then
    raise exception 'refus.tva.montants' using errcode = 'check_violation';
  end if;
  if length(v_motif) > 300 or v_motif is null
     and (v_m[1] <> (p_calcul ->> 'collectee')::numeric
          or v_m[2] <> (p_calcul ->> 'deductible')::numeric
          or v_m[3] <> coalesce((p_calcul ->> 'credit')::numeric, v_m[3])
          or v_m[4] <> coalesce((p_calcul ->> 'tvaRetenue')::numeric, 0)) then
    raise exception 'refus.tva.motif' using errcode = 'check_violation';
  end if;
  v_jour := (p_montants ->> 'deposeeLe')::date;
  if v_jour is null or v_jour > (select plateforme.jour_de_la_plateforme())
     or v_jour < to_date(e.period || '-01', 'YYYY-MM-DD') then
    raise exception 'refus.tva.jour' using errcode = 'check_violation';
  end if;
  -- La liste que l'API a comptée est toujours celle que la comptabilité a prise.
  if (select count(distinct x) from unnest(p_pieces) x)
     <> (select count(*) from app.tva_pieces_prises(d.tenant_id, e.period, p_pieces)) then
    raise exception 'refus.tva.liste' using errcode = 'check_violation';
  end if;

  insert into schedule.declarations_tva (
    tenant_id, echeance_id, depot_id, collectee, deductible, credit_anterieur,
    calcul_collectee, calcul_deductible, calcul_credit, tva_retenue, calcul_tva_retenue,
    motif, deposee_le, par_nom)
  values (d.tenant_id, e.id, d.id, v_m[1], v_m[2], v_m[3],
          (p_calcul ->> 'collectee')::numeric, (p_calcul ->> 'deductible')::numeric,
          (p_calcul ->> 'credit')::numeric, v_m[4],
          coalesce((p_calcul ->> 'tvaRetenue')::numeric, 0), v_motif, v_jour, app.nom_au_moment(auth.uid()))
  returning id into v_id;
  insert into schedule.declarations_tva_pieces (declaration_id, piece_id, tenant_id)
  select distinct v_id, x, d.tenant_id from unnest(p_pieces) x;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (d.tenant_id, auth.uid(), 'tva.declaree', 'schedule', 'declarations_tva', v_id,
          jsonb_build_object('periode', e.period, 'montants', p_montants, 'calcul', p_calcul,
                             'pieces', cardinality(p_pieces)));
end
$$;

commit;
