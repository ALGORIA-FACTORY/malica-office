-- Un constat d'immobilisation s'annule.
--
-- Une dotation, une dépréciation ou une sortie passée à tort se défaisait au journal seul : le
-- registre la comptait encore, et le bien restait bloqué. Le constat s'annule désormais dans le même
-- geste que son écriture. Rien ne s'efface (R7) : l'écriture est contre-passée, l'annulation est une
-- ligne nouvelle, avec son motif ; les vues du registre ne montrent plus que les constats vivants, et
-- le plan, les portes et les écrans qui les lisent repartent comme avant.

begin;

-- --- 1. Un exercice arrêté ----------------------------------------------------------------------------

-- Un exercice dont le résultat est déclaré, ou les comptes approuvés ou déposés, ne se corrige plus
-- par ses propres écritures. Le calendrier du dossier le sait : ces échéances y sont marquées faites.
alter table ref.fiscal_obligations add column arrete_l_exercice boolean not null default false;
comment on column ref.fiscal_obligations.arrete_l_exercice is
  'Faite, cette obligation annuelle arrête l''exercice qu''elle porte : son résultat est déclaré, ou ses comptes sont approuvés ou déposés.';
update ref.fiscal_obligations set arrete_l_exercice = true
 where code in ('IS_PM', 'IS_PM_PROV', 'AVANCE_SOC_PERSONNES', 'IRPP_COMM', 'IRPP_SERV', 'IRPP_ARTIS',
                'IRPP_AGRI', 'IRPP_NONCAL', 'AGO_COMPTES', 'AGO_COMPTES_SUARL', 'RNE_ETATS_FINANCIERS');

-- L'exercice d'un jour, s'il est arrêté ; nul sinon.
create or replace function app.exercice_arrete(p_tenant uuid, p_jour date)
returns smallint
language sql
stable security definer
set search_path = ''
as $$
  select x.exercice
    from (select app.exercice_de_la_date(p_tenant, p_jour) as exercice) x
   where exists (
     select 1
       from schedule.echeances e
       join identity.organizations s on s.id = e.tenant_id
       join ref.fiscal_obligations o on o.jurisdiction = s.jurisdiction and o.code = e.kind
      where e.tenant_id = p_tenant and e.period = x.exercice::text and e.fait_le is not null
        and o.arrete_l_exercice)
$$;
revoke all on function app.exercice_arrete(uuid, date) from public, anon;
grant execute on function app.exercice_arrete(uuid, date) to portier;

-- --- 2. Les annulations -------------------------------------------------------------------------------

create table immo.annulations (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references identity.organizations (id) on delete cascade,
  asset_id         uuid not null references immo.assets (id) on delete cascade,
  dotation_id      uuid references immo.dotations (id) on delete cascade,
  depreciation_id  uuid references immo.depreciations (id) on delete cascade,
  cession_id       uuid references immo.cessions (id) on delete cascade,
  motif            text not null check (length(btrim(motif)) between 5 and 300),
  -- Les contre-passations ; nulles pour un constat d'avant qui n'avait pas d'écriture.
  ecriture_id      uuid references socle.ecritures (id) on delete set null,
  ecriture_prix_id uuid references socle.ecritures (id) on delete set null,
  created_by       uuid not null default auth.uid(),
  created_at       timestamptz not null default now(),
  -- Un constat, une fois ; une sortie emporte la dotation qu'elle avait passée.
  constraint annulations_un_constat_ck check (
    case when depreciation_id is not null then num_nonnulls(dotation_id, cession_id) = 0
         else num_nonnulls(dotation_id, cession_id) > 0 end)
);
comment on table immo.annulations is
  'Les constats annulés du registre des immobilisations, avec leur motif et leurs contre-passations. Rien ne s''y réécrit.';
create unique index annulations_dotation_idx on immo.annulations (dotation_id);
create unique index annulations_depreciation_idx on immo.annulations (depreciation_id);
create unique index annulations_cession_idx on immo.annulations (cession_id);
create index annulations_asset_idx on immo.annulations (asset_id);
create index annulations_tenant_idx on immo.annulations (tenant_id);
create index annulations_ecriture_idx on immo.annulations (ecriture_id);
create index annulations_ecriture_prix_idx on immo.annulations (ecriture_prix_id);

alter table immo.annulations enable row level security;
alter table immo.annulations force row level security;
revoke all on table immo.annulations from public, anon;
grant select on table immo.annulations to authenticated;
grant insert on table immo.annulations to portier;
-- Les mêmes lecteurs et les mêmes auteurs que les constats.
create policy annulations_sel on immo.annulations for select to authenticated
  using (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs())
         or (select app.is_platform()));
create policy annulations_sel_archive on immo.annulations for select to authenticated
  using (tenant_id in (select app.archive_orgs()) and ecriture_id is not null
         and app.ecriture_en_archive(ecriture_id));
create policy annulations_ins on immo.annulations for insert to authenticated
  with check (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()));
create policy service_hors_perimetre on immo.annulations as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger immo_annulations_no_upd before update or delete on immo.annulations
  for each row execute function app.deny_mutation();
create trigger service_hors_perimetre before insert or update or delete on immo.annulations
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus before insert or update or delete
  on immo.annulations
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- --- 3. Le registre ne montre que les constats vivants ------------------------------------------------

create or replace view public.immo_dotations_v with (security_invoker = true) as
select id, tenant_id, asset_id, exercice, months, dotation, cumul, vnc, ecriture_id, pack_version_id,
       created_at
  from immo.dotations d
 where not exists (select 1 from immo.annulations n where n.dotation_id = d.id);

create or replace view public.immo_depreciations_v with (security_invoker = true) as
select id, tenant_id, asset_id, at, vnc, valeur_recouvrable, mouvement, cumul, motif_id, note,
       ecriture_id, created_at
  from immo.depreciations x
 where not exists (select 1 from immo.annulations n where n.depreciation_id = x.id);

create or replace view public.immo_cessions_v with (security_invoker = true) as
select id, tenant_id, asset_id, at, prix, vnc, resultat, ecriture_id, created_at, motif,
       ecriture_prix_id
  from immo.cessions c
 where not exists (select 1 from immo.annulations n where n.cession_id = c.id);

-- Ce qui a été annulé, et par quelles écritures : l'original, puis sa contre-passation.
create view public.immo_annulations_v with (security_invoker = true) as
select n.id, n.tenant_id, n.asset_id, n.motif, n.created_at,
       case when n.cession_id is not null then 'sortie'
            when n.depreciation_id is not null then 'depreciation'
            else 'dotation' end as nature,
       coalesce(c.at, x.at) as at, d.exercice,
       array_remove(array[coalesce(c.ecriture_id, x.ecriture_id, d.ecriture_id), n.ecriture_id,
                          c.ecriture_prix_id, n.ecriture_prix_id], null) as ecritures
  from immo.annulations n
  left join immo.dotations d on d.id = n.dotation_id
  left join immo.depreciations x on x.id = n.depreciation_id
  left join immo.cessions c on c.id = n.cession_id;
revoke all on public.immo_annulations_v from public, anon;
grant select on public.immo_annulations_v to authenticated;

-- Le constat qui s'annule d'abord : la sortie, sinon celui qui prend effet le plus tard (une dotation
-- court jusqu'à la fin de son exercice) ; le même jour, le dernier inscrit.
create or replace function app.dernier_constat(p_asset uuid)
returns table(id uuid, au date)
language sql
stable
rows 1
set search_path = ''
as $$
  select k.id, k.au
    from (select c.id, c.at as au, 1 as rang, c.created_at
            from public.immo_cessions_v c where c.asset_id = p_asset
          union all
          select x.id, x.at, 0, x.created_at
            from public.immo_depreciations_v x where x.asset_id = p_asset
          union all
          select d.id, coalesce(e.date_ecriture, d.created_at::date), 0, d.created_at
            from public.immo_dotations_v d
            left join socle.ecritures e on e.id = d.ecriture_id
           where d.asset_id = p_asset) k
   order by k.rang desc, k.au desc, k.created_at desc, k.id desc
   limit 1
$$;
revoke all on function app.dernier_constat(uuid) from public, anon;
grant execute on function app.dernier_constat(uuid) to authenticated;

create or replace view public.immo_assets_v with (security_invoker = true) as
select id, tenant_id, entity_id, vis, piece_id, category_id, label, mise_en_service, valeur_brute,
       valeur_residuelle, method, duree_annees, coefficient, devise, pack_version_id, status,
       created_at, updated_at, amorti_en_une_fois,
       (select k.id from app.dernier_constat(a.id) k) as dernier_constat_id
  from immo.assets a;

-- Un exercice annulé se redote, un bien revenu ressort : l'unicité porte sur les constats vivants.
create or replace function immo.un_seul_constat_vivant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || new.asset_id::text, 0));
  if tg_table_name = 'dotations' then
    if exists (select 1 from public.immo_dotations_v d
                where d.asset_id = new.asset_id and d.exercice = new.exercice) then
      raise exception 'refus.immo.dotation_deja' using errcode = 'unique_violation';
    end if;
  elsif exists (select 1 from public.immo_cessions_v c where c.asset_id = new.asset_id) then
    raise exception 'refus.immo.sortie.deja_sortie' using errcode = 'unique_violation';
  end if;
  return new;
end
$$;
revoke all on function immo.un_seul_constat_vivant() from public, anon;
create trigger immo_dotations_une_par_exercice before insert on immo.dotations
  for each row execute function immo.un_seul_constat_vivant();
create trigger immo_cessions_une_par_bien before insert on immo.cessions
  for each row execute function immo.un_seul_constat_vivant();
alter table immo.dotations drop constraint dotations_asset_id_exercice_key;
alter table immo.cessions drop constraint cessions_asset_id_key;
create index dotations_asset_exercice_idx on immo.dotations (asset_id, exercice);
create index cessions_asset_idx on immo.cessions (asset_id);

-- --- 4. Les portes lisent les constats vivants --------------------------------------------------------

CREATE OR REPLACE FUNCTION immo.bien_constate_fige()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if (new.category_id      is distinct from old.category_id
      or new.mise_en_service  is distinct from old.mise_en_service
      or new.valeur_brute     is distinct from old.valeur_brute
      or new.valeur_residuelle is distinct from old.valeur_residuelle
      or new.method           is distinct from old.method
      or new.duree_annees     is distinct from old.duree_annees
      or new.coefficient      is distinct from old.coefficient
      or new.devise           is distinct from old.devise)
     and (exists (select 1 from public.immo_dotations_v d where d.asset_id = old.id)
          or exists (select 1 from public.immo_depreciations_v p where p.asset_id = old.id)
          or exists (select 1 from public.immo_cessions_v c where c.asset_id = old.id)) then
    raise exception
      '%', app.refus_avec_valeurs('refus.immo.bien_constate', 'bien', (old.label)::text)
      using errcode = 'check_violation';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION app.exiger_les_dotations_du_plan(p_asset uuid, p_au date)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_annee integer := extract(year from p_au);
  v_dues numeric;
  v_inscrites numeric;
  v_manque boolean;
  v_depuis date;
begin
  select coalesce(sum(p.dotation), 0), coalesce(sum(d.dotation), 0),
         coalesce(bool_or(p.dotation > 0 and d.asset_id is null), false)
    into v_dues, v_inscrites, v_manque
    from app.plan_d_amortissement_au(p_asset, p_au) p
    left join public.immo_dotations_v d on d.asset_id = p_asset and d.exercice = p.exercice
   where p.exercice < v_annee;
  if v_manque then
    raise exception 'refus.immo.sortie.dotations_manquantes' using errcode = '22023';
  end if;
  if v_dues <> v_inscrites
     or exists (select 1 from public.immo_dotations_v d
                 where d.asset_id = p_asset and d.exercice < v_annee
                   and not exists (select 1 from app.plan_d_amortissement_au(p_asset, p_au) p
                                    where p.exercice = d.exercice)) then
    select max(x.at) into v_depuis from public.immo_depreciations_v x where x.asset_id = p_asset;
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date',
      to_char(v_depuis, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
end
$function$;

CREATE OR REPLACE FUNCTION public.immo_dotation_constater(p_asset uuid, p_exercice smallint, p_months smallint, p_dotation numeric, p_cumul numeric, p_vnc numeric, p_pack_version uuid, p_date date DEFAULT NULL::date, p_journal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_entity uuid;
  v_vis app.vis_t;
  v_devise text;
  v_label text;
  v_acc_amort text;
  v_acc_dot text;
  v_date date;
  v_ecr uuid;
  v_dot uuid;
  v_cloture date;
  v_debut date;
  v_status text;
  v_amortissable numeric;
  v_mois smallint;
  v_dotation numeric;
  v_cumul numeric;
  v_brute numeric;
begin
  perform app.exiger_des_nombres(p_dotation, p_cumul, p_vnc);
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || p_asset::text, 0));
  select a.tenant_id, a.entity_id, a.vis, a.devise, a.label,
         c.account_amort, c.account_dotation, a.status, a.valeur_brute,
         a.valeur_brute::numeric - a.valeur_residuelle::numeric
    into v_tenant, v_entity, v_vis, v_devise, v_label, v_acc_amort, v_acc_dot, v_status, v_brute,
         v_amortissable
    from immo.assets a
    join ref.immo_categories c on c.id = a.category_id
   where a.id = p_asset;

  if v_tenant is null then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
  end if;
  if v_status <> 'en_service' then
    raise exception 'refus.immo.sortie.deja_sortie' using errcode = '22023';
  end if;
  if coalesce(p_dotation, 0) <= 0 then
    raise exception 'refus.immo.dotation_positive' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.immo_dotations_v d
              where d.asset_id = p_asset and d.exercice = p_exercice) then
    raise exception 'refus.immo.dotation_deja' using errcode = 'unique_violation';
  end if;

  -- L'exercice N est celui qui se clôt en N, à la clôture de la fiche fiscale du dossier.
  -- Sans clôture saisie, la base refuse : plus de 31 décembre supposé.
  v_cloture := app.cloture_de_l_exercice(v_tenant, p_exercice);
  v_debut := app.cloture_de_l_exercice(v_tenant, p_exercice - 1) + 1;

  -- Le plan d'amortissement (computeAmortissement, Socle) découpe par année civile. Tant qu'il
  -- ne suit pas la clôture du dossier, une dotation d'exercice décalé couvrirait d'autres mois
  -- que ceux de sa date : la base refuse plutôt que de passer une écriture fausse.
  if v_debut <> date_trunc('year', v_debut)::date then
    raise exception '%', app.refus_avec_valeurs('refus.immo.exercice_decale',
                                                'exercice', (p_exercice)::text, 'debut', v_debut::text)
      using errcode = '22023', hint = 'immo.exercice_decale';
  end if;

  if v_debut > public.jour_du_dossier(v_tenant) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.exercice_a_venir',
                                                'exercice', (p_exercice)::text, 'debut', v_debut::text)
      using errcode = '22023', hint = 'immo.exercice_futur';
  end if;
  if p_date is not null and (p_date < v_debut or p_date > v_cloture) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.date_hors_exercice', 'exercice', (p_exercice)::text)
      using errcode = '22023', hint = 'immo.date_hors_exercice';
  end if;

  -- Jamais une date qui n'est pas arrivée : le jour du constat, borné à la clôture.
  v_date := coalesce(p_date, least(v_cloture, public.jour_du_dossier(v_tenant)));

  -- La dotation est celle du plan, dépréciations comprises : la base la calcule.
  select p.mois, p.dotation, p.cumul into v_mois, v_dotation, v_cumul
    from app.plan_d_amortissement_au(p_asset, v_cloture) p
   where p.exercice = p_exercice;
  if coalesce(v_dotation, 0) = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;
  if p_dotation is distinct from v_dotation or p_cumul is distinct from v_cumul
     or p_vnc is distinct from v_brute - v_cumul then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;
  -- Des dotations posées sur un ancien plan ne laissent plus la place de celle-ci.
  if v_dotation > v_amortissable
       - (select coalesce(sum(d.dotation), 0) from public.immo_dotations_v d where d.asset_id = p_asset)
       - (select coalesce(sum(x.mouvement), 0) from public.immo_depreciations_v x where x.asset_id = p_asset)
  then
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date',
      (select to_char(max(x.at), 'DD/MM/YYYY') from public.immo_depreciations_v x where x.asset_id = p_asset))
      using errcode = '22023';
  end if;

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('immo.dotation', p_pack_version)), v_date, v_devise,
          'Dotation aux amortissements ' || p_exercice::text || ' — ' || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                     libelle, debit, credit)
  values (v_tenant, v_ecr, 1, v_acc_dot, 'Dotation — ' || v_label, v_dotation, 0),
         (v_tenant, v_ecr, 2, v_acc_amort, 'Amortissements — ' || v_label, 0, v_dotation);

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul,
                              vnc, ecriture_id, pack_version_id, created_by)
  values (v_tenant, p_asset, p_exercice, v_mois, v_dotation, v_cumul, v_brute - v_cumul,
          v_ecr, p_pack_version, auth.uid())
  returning id into v_dot;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'immo.dotation_constatee', 'immo', 'dotations', v_dot,
          p_pack_version,
          jsonb_build_object('asset_id', p_asset, 'exercice', p_exercice,
                             'dotation', v_dotation, 'ecriture_id', v_ecr));

  return jsonb_build_object('dotation_id', v_dot, 'ecriture_id', v_ecr);
end $function$;

CREATE OR REPLACE FUNCTION public.immo_depreciation_constater(p_asset uuid, p_at date, p_vnc numeric, p_valeur_recouvrable numeric, p_mouvement numeric, p_cumul numeric, p_pack_version uuid, p_note text DEFAULT NULL::text, p_journal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_entity uuid;
  v_vis app.vis_t;
  v_devise text;
  v_label text;
  v_acc_deprec text;
  v_acc_dot text;
  v_acc_rep text;
  v_abs numeric;
  v_ecr uuid;
  v_dep uuid;
  v_status text;
  v_mise_en_service date;
  v_brute numeric;
  v_deprec numeric;
  v_derniere date;
  v_exercice integer;
  v_vnc numeric;
  v_plafond numeric;
  v_mouvement numeric;
begin
  perform app.exiger_des_nombres(p_vnc, p_valeur_recouvrable, p_mouvement, p_cumul);
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || p_asset::text, 0));
  select a.tenant_id, a.entity_id, a.vis, a.devise, a.label,
         c.account_deprec, c.account_deprec_dotation, c.account_deprec_reprise,
         a.status, a.mise_en_service, a.valeur_brute
    into v_tenant, v_entity, v_vis, v_devise, v_label,
         v_acc_deprec, v_acc_dot, v_acc_rep, v_status, v_mise_en_service, v_brute
    from immo.assets a
    join ref.immo_categories c on c.id = a.category_id
   where a.id = p_asset;

  if v_tenant is null then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
  end if;
  if v_status <> 'en_service' then
    raise exception 'refus.immo.sortie.deja_sortie' using errcode = '22023';
  end if;
  if p_at is null or p_valeur_recouvrable is null or p_valeur_recouvrable < 0 then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_at < v_mise_en_service then
    raise exception 'refus.immo.depreciation.avant_mise_en_service' using errcode = '22023';
  end if;
  select coalesce(sum(x.mouvement), 0), max(x.at) into v_deprec, v_derniere
    from public.immo_depreciations_v x where x.asset_id = p_asset;
  if p_at < v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.anterieure', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  -- Un exercice doté en entier l'est jusqu'à sa clôture : une perte datée avant changerait la
  -- dotation déjà passée.
  select max(d.exercice) into v_exercice from public.immo_dotations_v d
   where d.asset_id = p_asset and d.exercice >= extract(year from p_at);
  if v_exercice is not null and p_at < app.cloture_de_l_exercice(v_tenant, v_exercice) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.exercice_dote',
        'exercice', v_exercice::text, 'cloture', to_char(app.cloture_de_l_exercice(v_tenant, v_exercice), 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  perform app.exiger_les_dotations_du_plan(p_asset, p_at);

  -- La valeur nette du jour, amortissement de l'année compris, et ce qu'il reste à inscrire.
  select v_brute - v_deprec - coalesce(max(p.cumul), 0) into v_vnc
    from app.plan_d_amortissement_au(p_asset, p_at) p;
  select v_brute - coalesce(max(p.cumul), 0) into v_plafond
    from app.plan_d_amortissement_au(p_asset, p_at, true) p;
  v_mouvement := v_vnc - p_valeur_recouvrable;
  if v_mouvement < 0 then
    v_mouvement := -least(-v_mouvement, v_deprec, greatest(v_plafond - v_vnc, 0));
  end if;
  if v_mouvement = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;
  if p_vnc is distinct from v_vnc or p_mouvement is distinct from v_mouvement
     or p_cumul is distinct from v_deprec + v_mouvement then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'refus.immo.depreciation.sans_note' using errcode = '22023';
  end if;

  v_abs := abs(v_mouvement);

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('immo.depreciation', p_pack_version)), p_at, v_devise,
          case when v_mouvement > 0 then 'Dépréciation — ' else 'Reprise de dépréciation — ' end
            || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  if v_mouvement > 0 then
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (v_tenant, v_ecr, 1, v_acc_dot, 'Dotation dépréciation — ' || v_label, v_abs, 0),
           (v_tenant, v_ecr, 2, v_acc_deprec, 'Dépréciation — ' || v_label, 0, v_abs);
  else
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (v_tenant, v_ecr, 1, v_acc_deprec, 'Dépréciation — ' || v_label, v_abs, 0),
           (v_tenant, v_ecr, 2, v_acc_rep, 'Reprise dépréciation — ' || v_label, 0, v_abs);
  end if;

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  insert into immo.depreciations (tenant_id, asset_id, at, vnc, valeur_recouvrable,
                                  mouvement, cumul, note, ecriture_id, created_by)
  values (v_tenant, p_asset, p_at, v_vnc, p_valeur_recouvrable, v_mouvement, v_deprec + v_mouvement,
          btrim(p_note), v_ecr, auth.uid())
  returning id into v_dep;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'immo.depreciation_constatee', 'immo', 'depreciations',
          v_dep, p_pack_version,
          jsonb_build_object('asset_id', p_asset, 'at', p_at, 'mouvement', v_mouvement,
                             'ecriture_id', v_ecr, 'note', p_note));

  return jsonb_build_object('depreciation_id', v_dep, 'ecriture_id', v_ecr);
end $function$;

CREATE OR REPLACE FUNCTION public.immo_sortir(p_asset uuid, p_motif text, p_at date, p_exercice smallint, p_mois smallint, p_dotation numeric, p_cumul numeric, p_prix_ht numeric, p_tva numeric, p_pack_version uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a record;
  v_dote_exercice numeric;
  v_ecart numeric;
  v_deja_dote boolean;
  v_deprec numeric;
  v_vnc numeric;
  v_resultat numeric;
  v_ecr uuid;
  v_ecr_prix uuid;
  v_dot uuid;
  v_sortie uuid;
  v_ordinal smallint := 0;
  v_charge text;
  v_produit text;
  v_debiteur text;
  v_tva text;
  v_derniere date;
  v_mois smallint;
  v_dotation numeric;
  v_cumul numeric;
begin
  perform app.exiger_des_nombres(p_dotation, p_cumul, p_prix_ht, p_tva);
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || p_asset::text, 0));
  if p_motif is null or p_motif not in ('cede', 'rebute') or p_at is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if coalesce(p_prix_ht, 0) < 0 or coalesce(p_tva, 0) < 0 or coalesce(p_dotation, 0) < 0 then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_motif = 'rebute' and (coalesce(p_prix_ht, 0) <> 0 or coalesce(p_tva, 0) <> 0) then
    raise exception 'refus.immo.sortie.prix_au_rebut' using errcode = '22023';
  end if;
  if p_exercice <> extract(year from p_at)::smallint then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;

  -- Le bien, que l'appelant voit, verrouillé : deux sorties simultanées
  -- liraient le même état.
  if not exists (select 1 from public.immo_assets_v v where v.id = p_asset) then
    raise exception 'refus.introuvable' using errcode = '42501';
  end if;
  select x.id, x.tenant_id, x.entity_id, x.vis, x.devise, x.label, x.status,
         x.valeur_brute, x.mise_en_service,
         c.account_immo, c.account_amort, c.account_dotation, c.account_deprec
    into a
    from immo.assets x
    join ref.immo_categories c on c.id = x.category_id
   where x.id = p_asset
     for update of x;

  if a.status <> 'en_service' then
    raise exception 'refus.immo.sortie.deja_sortie' using errcode = '22023';
  end if;
  if p_at < a.mise_en_service then
    raise exception 'refus.immo.sortie.avant_mise_en_service' using errcode = '22023';
  end if;
  select coalesce(sum(d.mouvement), 0), max(d.at) into v_deprec, v_derniere
    from public.immo_depreciations_v d where d.asset_id = p_asset;
  if p_at < v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.anterieure', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  if exists (select 1 from public.immo_dotations_v d where d.asset_id = p_asset and d.exercice > p_exercice) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.sortie.exercice_ulterieur', 'exercice',
      (select max(d.exercice)::text from public.immo_dotations_v d where d.asset_id = p_asset))
      using errcode = '22023';
  end if;

  -- Le plan à la date de sortie, dépréciations comprises : la base le calcule, les livres le
  -- portent, et l'écran en a montré les mêmes montants.
  perform app.exiger_les_dotations_du_plan(p_asset, p_at);
  select coalesce(max(p.mois) filter (where p.exercice = p_exercice), 0),
         coalesce(max(p.dotation) filter (where p.exercice = p_exercice), 0),
         coalesce(max(p.cumul), 0)
    into v_mois, v_dotation, v_cumul
    from app.plan_d_amortissement_au(p_asset, p_at) p;
  v_vnc := a.valeur_brute - v_cumul - v_deprec;
  if v_vnc < 0 then
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  if coalesce(p_dotation, 0) <> v_dotation or p_cumul is distinct from v_cumul then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;

  -- Les dotations inscrites ; celle de l'exercice de sortie, si elle l'est
  -- déjà (une dotation annuelle posée avant la sortie), se reprend par
  -- l'écart — une écriture nouvelle (R7), jamais une réécriture.
  select coalesce(sum(d.dotation) filter (where d.exercice = p_exercice), 0),
         bool_or(d.exercice = p_exercice)
    into v_dote_exercice, v_deja_dote
    from public.immo_dotations_v d
   where d.asset_id = p_asset;
  v_ecart := v_dotation - v_dote_exercice;
  v_resultat := coalesce(p_prix_ht, 0) - v_vnc;

  v_charge := app.compte_du_role(a.tenant_id, 'CHARGE_CESSION_IMMO', p_pack_version);

  -- L'écriture de sortie : la dotation de l'exercice, puis la sortie de l'actif.
  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                               devise, libelle, pack_version_id, status)
  values (a.tenant_id, a.entity_id, a.vis, app.journal_du_role('immo.sortie', p_pack_version), p_at, a.devise,
          case p_motif when 'cede' then 'Cession — sortie de l''actif — '
                       else 'Mise au rebut — ' end || a.label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  -- La dotation de l'exercice de sortie, ou l'écart avec celle déjà inscrite.
  if v_ecart > 0 then
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, 1, a.account_dotation,
            'Dotation de l''exercice de sortie — ' || a.label, v_ecart, 0),
           (a.tenant_id, v_ecr, 2, a.account_amort,
            'Amortissements — ' || a.label, 0, v_ecart);
    v_ordinal := 2;
  elsif v_ecart < 0 then
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, 1, a.account_amort,
            'Amortissements au-delà de la sortie — ' || a.label, -v_ecart, 0),
           (a.tenant_id, v_ecr, 2, a.account_dotation,
            'Dotation reprise au-delà de la sortie — ' || a.label, 0, -v_ecart);
    v_ordinal := 2;
  end if;
  if v_cumul > 0 then
    v_ordinal := v_ordinal + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, v_ordinal, a.account_amort,
            'Amortissements cumulés — ' || a.label, v_cumul, 0);
  end if;
  if v_deprec > 0 then
    v_ordinal := v_ordinal + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, v_ordinal, a.account_deprec,
            'Dépréciation cumulée — ' || a.label, v_deprec, 0);
  end if;
  if v_vnc > 0 then
    v_ordinal := v_ordinal + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, v_ordinal, v_charge,
            'Valeur nette comptable — ' || a.label, v_vnc, 0);
  end if;
  v_ordinal := v_ordinal + 1;
  insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                     libelle, debit, credit)
  values (a.tenant_id, v_ecr, v_ordinal, a.account_immo,
          'Valeur brute — ' || a.label, 0, a.valeur_brute);

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  -- La dotation de sortie se garde au registre quand l'exercice n'en avait
  -- pas ; sinon la ligne annuelle reste (R7), et l'écart est à l'écriture.
  if v_dotation > 0 and not coalesce(v_deja_dote, false) then
    insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul,
                                vnc, ecriture_id, pack_version_id, created_by)
    values (a.tenant_id, p_asset, p_exercice, v_mois, v_dotation, v_cumul,
            a.valeur_brute - v_cumul, v_ecr, p_pack_version, auth.uid())
    returning id into v_dot;
  end if;

  -- Le prix de cession : le débiteur, le produit, la TVA saisie.
  if p_motif = 'cede' and coalesce(p_prix_ht, 0) > 0 then
    v_produit := app.compte_du_role(a.tenant_id, 'PRODUIT_CESSION_IMMO', p_pack_version);
    v_debiteur := app.compte_du_role(a.tenant_id, 'DIVERS_DEBITEURS_CREDITEURS', p_pack_version);
    insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                                 devise, libelle, pack_version_id, status)
    values (a.tenant_id, a.entity_id, a.vis, app.journal_du_role('immo.cession_prix', p_pack_version), p_at, a.devise,
            'Cession — prix de vente — ' || a.label, p_pack_version, 'proposee')
    returning id into v_ecr_prix;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr_prix, 1, v_debiteur, 'Prix de cession — ' || a.label,
            p_prix_ht + coalesce(p_tva, 0), 0),
           (a.tenant_id, v_ecr_prix, 2, v_produit, 'Produit de cession — ' || a.label,
            0, p_prix_ht);
    if coalesce(p_tva, 0) > 0 then
      v_tva := app.compte_du_role(a.tenant_id, 'TVA_COLLECTEE', p_pack_version);
      insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                         libelle, debit, credit)
      values (a.tenant_id, v_ecr_prix, 3, v_tva, 'TVA sur cession — ' || a.label, 0, p_tva);
    end if;
    update socle.ecritures
       set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
     where id = v_ecr_prix;
  end if;

  insert into immo.cessions (tenant_id, asset_id, at, prix, vnc, resultat, ecriture_id,
                             ecriture_prix_id, motif, created_by)
  values (a.tenant_id, p_asset, p_at, coalesce(p_prix_ht, 0), v_vnc, v_resultat, v_ecr,
          v_ecr_prix, p_motif, auth.uid())
  returning id into v_sortie;

  update immo.assets set status = p_motif where id = p_asset;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (a.tenant_id, auth.uid(), 'immo.sortie', 'immo', 'cessions', v_sortie, p_pack_version,
          jsonb_build_object('asset_id', p_asset, 'motif', p_motif, 'vnc', v_vnc,
                             'resultat', v_resultat, 'dotation', v_dotation,
                             'ecart_de_dotation', v_ecart,
                             'ecriture_id', v_ecr, 'ecriture_prix_id', v_ecr_prix));

  return jsonb_build_object('sortie_id', v_sortie, 'ecriture_id', v_ecr,
                            'ecriture_prix_id', v_ecr_prix, 'dotation_id', v_dot,
                            'vnc', v_vnc, 'resultat', v_resultat);
end
$function$;

-- --- 5. Contre-passer ---------------------------------------------------------------------------------

-- La contre-passation d'une écriture vivante, à la date dite. Ses portes jugent qui et quand.
create or replace function app.contre_passer(p_ecriture uuid, p_date date, p_vis app.vis_t,
                                             p_motif uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_rev uuid;
begin
  if not app.ecriture_vivante(p_ecriture) then
    raise exception 'refus.ecriture.contre_passee'
      using errcode = 'check_violation', hint = 'ecriture.contre_passee';
  end if;
  insert into socle.ecritures (tenant_id, entity_id, piece_id, vis, journal, date_ecriture, devise,
                               libelle, pack_version_id, status, reverses_id, reversal_reason_id)
  select e.tenant_id, e.entity_id, e.piece_id, p_vis, e.journal, p_date, e.devise,
         'Contre-passation — ' || e.libelle, e.pack_version_id, 'proposee', e.id, p_motif
    from socle.ecritures e where e.id = p_ecriture
  returning id into v_rev;
  insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code, libelle, debit,
                                     credit, tax_code, devise_origine, montant_origine,
                                     taux_de_change, cours_id)
  select l.tenant_id, v_rev, row_number() over (order by l.ordinal), l.account_code,
         'Contre-passation — ' || l.libelle, l.credit, l.debit, l.tax_code, l.devise_origine,
         l.montant_origine, l.taux_de_change, l.cours_id
    from socle.ecriture_lignes l where l.ecriture_id = p_ecriture;
  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_rev;
  return v_rev;
end
$$;
revoke all on function app.contre_passer(uuid, date, app.vis_t, uuid) from public, anon;
grant execute on function app.contre_passer(uuid, date, app.vis_t, uuid) to portier;

create or replace function public.socle_ecriture_contre_passer(p_ecriture uuid, p_motif uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_date   date;
begin
  select tenant_id, date_ecriture into v_tenant, v_date
    from socle.ecritures where id = p_ecriture;
  if v_tenant is null then
    raise exception 'refus.introuvable.ecriture' using errcode = '42501';
  end if;
  -- Défaire une écriture d'un dossier tenu par un cabinet est l'acte du cabinet.
  if not app.peut_superviser(v_tenant) then
    raise exception 'refus.supervision.reservee'
      using errcode = '42501', hint = 'supervision.role';
  end if;
  -- Une écriture du registre des immobilisations s'annule avec son constat, jamais seule.
  if exists (select 1 from public.immo_dotations_v d where d.ecriture_id = p_ecriture)
     or exists (select 1 from public.immo_depreciations_v x where x.ecriture_id = p_ecriture)
     or exists (select 1 from public.immo_cessions_v c
                 where p_ecriture in (c.ecriture_id, c.ecriture_prix_id)) then
    raise exception 'refus.ecriture.d_une_immobilisation' using errcode = 'check_violation';
  end if;
  return app.contre_passer(p_ecriture, app.date_de_contre_passation(v_tenant, v_date), 'partage',
                           p_motif);
end
$$;

-- Le geste le pose lui-même : aucun écran ne le propose.
insert into ref.rejet_motifs (code, severity, requires_note, geste, preuve, usage, active, valid_from)
values ('immo_constat_annule', 'bloquant', false, 'repondre', 'aucune', 'contre_passation', false,
        date '2026-01-01');
insert into ref.labels (ns, key, locale, value) values
  ('rejet_motif', 'immo_constat_annule', 'fr', 'Constat d''immobilisation annulé'),
  ('rejet_motif', 'immo_constat_annule', 'en', 'Fixed asset record cancelled'),
  ('rejet_motif', 'immo_constat_annule', 'ar', 'إلغاء إثبات على أصل ثابت');

-- --- 6. Annuler un constat ----------------------------------------------------------------------------

-- La contre-passation porte la date de l'écriture annulée : l'exercice qu'elle chargeait en est
-- déchargé, et le constat refait n'y compte pas deux fois. Une dotation ne touche pas la TVA : son
-- mois déclaré ne la retient pas ; le prix d'une cession y est entré, lui.
create or replace function public.immo_constat_annuler(p_constat uuid, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_motif text := btrim(regexp_replace(coalesce(p_motif, ''), '\s+', ' ', 'g'));
  k record;
  e record;
  v_dernier record;
  v_exercice smallint;
  v_rev uuid;
  v_raison uuid;
  v_contre uuid[] := '{null,null}';
  v_id uuid;
begin
  if length(v_motif) not between 5 and 300 then
    raise exception 'refus.charge.motif_illisible' using errcode = '22023';
  end if;
  select * into k from (
    select c.asset_id, c.tenant_id, c.id as cession_id, null::uuid as depreciation_id,
           (select d.id from immo.dotations d
             where d.asset_id = c.asset_id and d.ecriture_id = c.ecriture_id) as dotation_id,
           array[c.ecriture_id, c.ecriture_prix_id] as ecritures
      from immo.cessions c where c.id = p_constat
    union all
    select x.asset_id, x.tenant_id, null, x.id, null, array[x.ecriture_id]
      from immo.depreciations x where x.id = p_constat
    union all
    select d.asset_id, d.tenant_id, null, null, d.id, array[d.ecriture_id]
      from immo.dotations d where d.id = p_constat) t;
  if k.asset_id is null
     or not exists (select 1 from public.immo_assets_v a where a.id = k.asset_id) then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
  end if;
  -- Qui n'inscrit pas n'annule pas : l'écriture le refuserait, un constat sans écriture non plus.
  if app.livres_tenus_par_le_cabinet(k.tenant_id) and k.tenant_id in (select app.member_orgs())
     and not app.prepare_le_dossier(k.tenant_id) then
    raise exception 'refus.inscription.reservee_au_cabinet'
      using errcode = '42501', hint = 'inscription.cabinet';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || k.asset_id::text, 0));
  if exists (select 1 from immo.annulations n
              where p_constat in (n.cession_id, n.depreciation_id, n.dotation_id)) then
    raise exception 'refus.immo.annulation.deja' using errcode = 'check_violation';
  end if;
  select * into v_dernier from app.dernier_constat(k.asset_id);
  if v_dernier.id is distinct from p_constat then
    raise exception '%', app.refus_avec_valeurs('refus.immo.annulation.dernier_d_abord',
                                                'date', to_char(v_dernier.au, 'DD/MM/YYYY'))
      using errcode = 'check_violation';
  end if;

  select m.id into strict v_raison from ref.rejet_motifs m where m.code = 'immo_constat_annule';
  for e in
    select o.rang, x.id, x.date_ecriture, x.vis
      from unnest(k.ecritures) with ordinality o(id, rang)
      left join socle.ecritures x on x.id = o.id
     where o.id is not null
     order by o.rang
  loop
    -- Une écriture que la personne ne lit pas ne se laisse pas de côté.
    if e.id is null then
      raise exception 'refus.introuvable.ecriture' using errcode = '42501';
    end if;
    -- Déjà contre-passée au journal : le registre la suit, sans la défaire deux fois.
    select r.id into v_rev from socle.ecritures r
     where r.reverses_id = e.id and r.status = 'booked';
    if v_rev is null then
      v_exercice := app.exercice_arrete(k.tenant_id, e.date_ecriture);
      if v_exercice is not null then
        raise exception '%', app.refus_avec_valeurs('refus.immo.annulation.exercice_arrete',
                                                    'exercice', v_exercice::text)
          using errcode = 'check_violation';
      end if;
      if e.rang = 2 and app.mois_tva_declare(k.tenant_id, e.date_ecriture) then
        raise exception '%', app.refus_avec_valeurs('refus.immo.annulation.mois_declare',
                                                    'mois', to_char(e.date_ecriture, 'MM/YYYY'))
          using errcode = 'check_violation';
      end if;
      v_rev := app.contre_passer(e.id, e.date_ecriture, e.vis, v_raison);
    end if;
    v_contre[e.rang] := v_rev;
  end loop;

  insert into immo.annulations (tenant_id, asset_id, dotation_id, depreciation_id, cession_id, motif,
                                ecriture_id, ecriture_prix_id, created_by)
  values (k.tenant_id, k.asset_id, k.dotation_id, k.depreciation_id, k.cession_id, v_motif,
          v_contre[1], v_contre[2], auth.uid())
  returning id into v_id;
  if k.cession_id is not null then
    update immo.assets set status = 'en_service' where id = k.asset_id;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (k.tenant_id, auth.uid(), 'immo.constat_annule', 'immo', 'annulations', v_id,
          jsonb_build_object('asset_id', k.asset_id, 'constat_id', p_constat, 'motif', v_motif,
                             'contre_passations', to_jsonb(array_remove(v_contre, null))));
  return jsonb_build_object('annulation_id', v_id,
                            'ecritures', to_jsonb(array_remove(v_contre, null)));
end
$$;
alter function public.immo_constat_annuler(uuid, text) owner to portier;
revoke all on function public.immo_constat_annuler(uuid, text) from public, anon;
grant execute on function public.immo_constat_annuler(uuid, text) to authenticated;

commit;
