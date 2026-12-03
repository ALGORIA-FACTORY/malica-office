-- Un jour non servi ne se facture jamais ; la résiliation a sa porte ; la réactivation repart
-- d'une ancre neuve (CEO, 28 novembre 2026 ; recette, lot C, point 2 ; inventaire T11, T12).
--
-- Cause. Rien ne datait l'arrêt d'une licence. `facturation.licences.statut` dit l'état du jour,
-- jamais « depuis quand » : ni `periodes_v` ni `facturation_du_titulaire` ne pouvaient donc
-- retirer un jour suspendu ou résilié de ce qui se facture. Et aucune fonction ne posait
-- `statut = 'resiliee'` (CHECK de 20261018090000, jamais atteint) : l'inventaire T11. Mesuré,
-- licence Solo payée d'avance sur [1er déc., 1er janv.) :
--   - résiliée le 2 décembre (écriture directe), réactivée le 6 janvier : la base
--     [1er janv., 1er févr.) se facturait en ENTIER à la réactivation, jours d'arrêt compris
--     (+21,452 HT face aux jours servis, dont 3,065 HT de jours non servis facturés après
--     l'arrêt) ;
--   - suspendue sept jours : l'échéance suivante se facturait comme si rien n'était arrivé
--     (+4,290 HT sur deux échéances de 31 jours).
--
-- Règle (CEO) : un jour non servi (suspendu, résilié) n'est jamais facturé APRÈS l'arrêt ; une
-- réactivation repart d'une ancre neuve, sans jour double ni trou ; aucun avoir, aucun
-- remboursement. Ce qui a été PAYÉ D'AVANCE avant l'arrêt n'est ni rendu ni prolongé ici : c'est
-- une décision commerciale, laissée au CEO (prolonger la période de la durée de l'arrêt, créditer,
-- rembourser). La résiliation prend effet à la fin de la période payée (CGV, art. 8) : par la
-- porte, elle ne laisse donc aucun jour payé non servi.
--
-- Correctif.
--   1. `facturation.service_de_licence` : le journal, en ajout seul, des arrêts et des reprises,
--      datés. Le statut l'inscrit lui-même (déclencheur), à la date du jour ; la porte de
--      résiliation y inscrit sa date d'effet, qui peut être à venir.
--   2. `facturation.periodes_v` : un jour non servi n'a ni part de la PME ni part de la
--      comptabilité (colonne `non_servi`). La suite de jours où le titulaire paie s'interrompt :
--      `debut_de_la_suite` donne alors au jour de reprise une ancre neuve. Rien d'autre ne change :
--      `facturation_du_titulaire` n'est pas touchée.
--   3. Les portes : `public.abonnement_resilier` (le titulaire seul ; effet à la fin de la période
--      payée, mensuelle ou annuelle ; le jour même sans période payée ; se redemande sans
--      effet), `public.abonnement_resiliation_annuler` (avant l'effet) et
--      `public.abonnement_reactiver` (la demande à payer de la suite neuve naît sur le champ).
--      La résiliation à effet ferme la licence à son jour (`fabrique.cycle_de_vie_du_jour`, appelé
--      par le passage du jour).
--
-- REJEU (R11) : tables neuves, vue reprise de sa définition EN VIGUEUR (`pg_get_viewdef` d'une
-- base migrée), fonctions neuves ou reprises de leur définition en vigueur.
-- _Gardé par_ apps/api/src/facturation/un-jour-non-servi-ne-se-facture-jamais.test.ts.

begin;

-- ---------------------------------------------------------------- 1. Le journal du service
create table facturation.service_de_licence (
  id          uuid primary key default gen_random_uuid(),
  rang        bigint generated always as identity,
  licence_id  uuid not null references facturation.licences (id),
  le          date not null,
  servie      boolean not null,
  cause       text not null check (cause in
                ('suspension', 'resiliation', 'reprise', 'reactivation', 'resiliation_annulee')),
  cree_le     timestamptz not null default now(),
  check (servie = (cause in ('reprise', 'reactivation', 'resiliation_annulee')))
);
comment on table facturation.service_de_licence is
  'Quand une licence a cessé d''être servie (suspension, résiliation) et quand elle l''a été de '
  'nouveau. Ajout seul : l''état d''un jour est celui du dernier événement daté de ce jour ou '
  'd''avant (`le`, puis `rang`). Une licence sans événement est servie. Un jour non servi ne se '
  'facture jamais après l''arrêt (`periodes_v.non_servi`).';
create index service_de_licence_licence_idx on facturation.service_de_licence (licence_id, le, rang);
create trigger service_de_licence_ajout_seul before update or delete on facturation.service_de_licence
  for each row execute function app.deny_mutation();

alter table facturation.service_de_licence enable row level security;
create policy service_de_licence_lire on facturation.service_de_licence
  for select to authenticated
  using (facturation.titulaire_de(licence_id) or (select app.is_platform()));
revoke all on facturation.service_de_licence from public, anon, authenticated;
grant select on facturation.service_de_licence to authenticated;

-- Le jour de la plateforme. Sans émetteur désigné aucune facture ne naît : le jour se lit alors
-- en UTC, pour que l'état d'une licence puisse changer (la tour, une migration) sans lui.
create function facturation.jour_de_la_plateforme()
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_fuseau text;
begin
  begin
    v_fuseau := plateforme.fuseau_de_la_plateforme();
  exception when others then
    v_fuseau := 'UTC';
  end;
  return (now() at time zone v_fuseau)::date;
end
$$;
revoke all on function facturation.jour_de_la_plateforme() from public, anon, authenticated;

-- L'état d'un jour : servie (vrai) ou non. Une licence sans événement est servie.
create function facturation.licence_servie_le(p_licence uuid, p_le date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select x.servie from facturation.service_de_licence x
      where x.licence_id = p_licence and x.le <= p_le
      order by x.le desc, x.rang desc limit 1),
    true)
$$;
revoke all on function facturation.licence_servie_le(uuid, date) from public, anon, authenticated;

-- Le statut inscrit lui-même ce qu'il change. `malica.service_le` : la date d'effet qu'une porte
-- du moteur pose avant d'écrire le statut (une résiliation échue prend effet le jour prévu, pas
-- le jour où le passage la ferme) ; sans elle, le jour de la plateforme. Aucun client n'écrit le
-- statut : seules les portes ci-dessous et la tour le font.
create function facturation.le_statut_inscrit_le_service()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_le     date := coalesce(nullif(current_setting('malica.service_le', true), '')::date,
                            facturation.jour_de_la_plateforme());
  v_servie boolean := new.statut = 'active';
  v_cause  text;
begin
  if new.statut = old.statut then
    return new;
  end if;
  v_cause := case when v_servie and old.statut = 'resiliee' then 'reactivation'
                  when v_servie then 'reprise'
                  when new.statut = 'suspendue' then 'suspension'
                  else 'resiliation' end;
  -- Déjà dit par l'événement daté que la porte a posé (une résiliation à effet).
  if facturation.licence_servie_le(new.id, v_le) is not distinct from v_servie
     and exists (select 1 from facturation.service_de_licence x
                  where x.licence_id = new.id and x.le <= v_le) then
    return new;
  end if;
  if v_servie and not exists (select 1 from facturation.service_de_licence x
                               where x.licence_id = new.id) then
    return new;   -- jamais arrêtée : rien à reprendre.
  end if;
  insert into facturation.service_de_licence (licence_id, le, servie, cause)
  values (new.id, v_le, v_servie, v_cause);
  return new;
end
$$;
revoke all on function facturation.le_statut_inscrit_le_service() from public, anon, authenticated;
create trigger licences_statut_inscrit_le_service after update of statut on facturation.licences
  for each row execute function facturation.le_statut_inscrit_le_service();

-- Les arrêts déjà en base : la date que la base garde (la suspension), ou la dernière écriture de
-- la licence (la résiliation, qu'aucune fonction ne posait : le jour est INCERTAIN, à relire).
insert into facturation.service_de_licence (licence_id, le, servie, cause)
select l.id,
       (coalesce(l.suspendue_le, l.updated_at) at time zone 'UTC')::date,
       false,
       case when l.statut = 'suspendue' then 'suspension' else 'resiliation' end
  from facturation.licences l
 where l.statut in ('suspendue', 'resiliee');

-- ---------------------------------------------------------------- 2. Un jour non servi n'a pas de payeur
create or replace view facturation.periodes_v with (security_invoker = true) as
 WITH bornes AS (
         SELECT h_1.licence_id,
            h_1.effet_du AS jour
           FROM facturation.forfait_historique h_1
        UNION
         SELECT h_1.licence_id,
            h_1.effet_au
           FROM facturation.forfait_historique h_1
          WHERE h_1.effet_au IS NOT NULL
        UNION
         SELECT h_1.licence_id,
            h_1.garde_jusqu_au
           FROM facturation.forfait_historique h_1
          WHERE h_1.garde_jusqu_au IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.effet_du
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.effet_du IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.effet_au
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.effet_au IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.franchise_jusqu_au
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.franchise_jusqu_au IS NOT NULL
        UNION
         SELECT e.licence_id,
            e.debut
           FROM facturation.essais e
        UNION
         SELECT e.licence_id,
            e.converti_le
           FROM facturation.essais e
          WHERE e.converti_le IS NOT NULL
        UNION
         SELECT x.licence_id,
            x.le
           FROM facturation.service_de_licence x
        ), segments AS (
         SELECT b.licence_id,
            b.jour AS du,
            lead(b.jour) OVER (PARTITION BY b.licence_id ORDER BY b.jour) AS au_exclu
           FROM bornes b
        )
 SELECT s.licence_id,
    s.du,
    s.au_exclu,
    s.au_exclu - 1 AS au,
    l.titulaire,
    l.origine,
    l.origine_cabinet,
    h.id AS forfait_id,
    COALESCE(g.offre_code, h.offre_code) AS offre_code,
    COALESCE(g.offre_depuis, h.offre_depuis) AS offre_depuis,
    h.canal,
    h.motif AS forfait_motif,
    o.libelle AS offre_libelle,
    o.rang AS offre_rang,
    p.organisations,
    p.sieges_occupes,
    o.prix_mensuel_ht AS prix_offre_ht,
    t.prix_total_ht,
    ca.acces_id,
    ca.acces_reference,
    ca.reference_vivante,
    ca.cabinet_tenant_id,
    ca.acces_offre_code,
    ca.plancher_rang,
    ca.plancher_offre_code,
        CASE
            WHEN COALESCE(ns.arret, false) THEN 0::numeric
            ELSE LEAST(COALESCE(ca.base_cabinet, 0::numeric), t.prix_total_ht::numeric)
        END::app.money_t AS part_cabinet_ht,
        CASE
            WHEN es.licence_id IS NOT NULL OR COALESCE(ns.arret, false) THEN 0::numeric
            ELSE t.prix_total_ht::numeric - LEAST(COALESCE(ca.base_cabinet, 0::numeric), t.prix_total_ht::numeric)
        END::app.money_t AS part_pme_ht,
    COALESCE(ca.vivants, 0::bigint) > 0 OR l.titulaire IS NOT NULL AS facturable,
    es.licence_id IS NOT NULL AS en_essai,
    COALESCE(ns.arret, false) AS non_servi
   FROM segments s
     JOIN facturation.licences l ON l.id = s.licence_id
     JOIN facturation.forfait_historique h ON h.licence_id = s.licence_id AND h.effet_du <= s.du AND (h.effet_au IS NULL OR h.effet_au > s.du)
     LEFT JOIN facturation.forfait_historique g ON g.id = h.garde_forfait_id AND h.garde_jusqu_au > s.du
     CROSS JOIN LATERAL ref.offre_a(COALESCE(g.offre_code, h.offre_code), COALESCE(g.offre_depuis, h.offre_depuis)) o(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses)
     JOIN facturation.places_v p ON p.licence_id = s.licence_id
     CROSS JOIN LATERAL ( SELECT (o.prix_mensuel_ht::numeric + o.prix_siege_sup::numeric * GREATEST(0, p.sieges_occupes - o.sieges_inclus)::numeric + o.prix_organisation_sup::numeric * GREATEST(0, p.organisations - o.organisations_incluses)::numeric)::app.money_t AS prix_total_ht) t
     LEFT JOIN LATERAL ( SELECT count(*) AS vivants,
            sum(oa.prix_mensuel_ht::numeric -
                CASE
                    WHEN a.franchise_jusqu_au > s.du THEN a.franchise_ht::numeric
                    ELSE 0::numeric
                END) FILTER (WHERE a.canal = 'cabinet'::text) AS base_cabinet,
            max(oa.rang) FILTER (WHERE a.canal = 'cabinet'::text) AS plancher_rang,
            (array_agg(a.offre_code ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS plancher_offre_code,
            (array_agg(a.offre_code ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_offre_code,
            (array_agg(a.cabinet_tenant_id ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS cabinet_tenant_id,
            (array_agg(a.id ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_id,
            (array_agg(a.reference ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_reference,
            (array_agg(a.reference ORDER BY oa.rang DESC))[1] AS reference_vivante
           FROM facturation.acces a
             CROSS JOIN LATERAL ref.offre_a(a.offre_code, a.offre_depuis) oa(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses)
          WHERE a.licence_id = s.licence_id AND a.effet_du IS NOT NULL AND a.effet_du <= s.du AND (a.effet_au IS NULL OR a.effet_au > s.du)) ca ON true
     LEFT JOIN facturation.essais es ON es.licence_id = s.licence_id AND es.debut <= s.du AND (es.converti_le IS NULL OR es.converti_le > s.du)
     LEFT JOIN LATERAL ( SELECT NOT x.servie AS arret
           FROM facturation.service_de_licence x
          WHERE x.licence_id = s.licence_id AND x.le <= s.du
          ORDER BY x.le DESC, x.rang DESC
         LIMIT 1) ns ON true
  WHERE s.au_exclu IS NULL OR s.au_exclu > s.du;

-- ---------------------------------------------------------------- 3. Les résiliations
create table facturation.resiliations (
  id          uuid primary key default gen_random_uuid(),
  licence_id  uuid not null references facturation.licences (id),
  effet_le    date not null,
  demandee_par uuid not null,
  demandee_le timestamptz not null default now(),
  statut      text not null default 'programmee'
              check (statut in ('programmee', 'appliquee', 'annulee')),
  traitee_le  timestamptz,
  check ((statut = 'programmee') = (traitee_le is null))
);
comment on table facturation.resiliations is
  'La résiliation d''un abonnement (CGV, art. 8) : à tout moment, sans frais, elle prend effet à '
  'la fin de la période payée. Une seule programmée par licence ; elle s''annule avant son effet.';
create unique index resiliations_une_programmee on facturation.resiliations (licence_id)
  where statut = 'programmee';
create index resiliations_dues_idx on facturation.resiliations (effet_le) where statut = 'programmee';
alter table facturation.resiliations enable row level security;
create policy resiliations_lire on facturation.resiliations
  for select to authenticated
  using (facturation.titulaire_de(licence_id) or (select app.is_platform()));
revoke all on facturation.resiliations from public, anon, authenticated;
grant select on facturation.resiliations to authenticated;

-- Ferme la licence : le statut, à la date d'effet. L'événement de service existe déjà.
create function facturation.resiliation_appliquer(p_licence uuid, p_effet date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('malica.service_le', p_effet::text, true);
  update facturation.licences
     set statut = 'resiliee', suspendue_le = null, motif_suspension = null, updated_at = now()
   where id = p_licence and statut <> 'resiliee';
  perform set_config('malica.service_le', '', true);
end
$$;
revoke all on function facturation.resiliation_appliquer(uuid, date) from public, anon, authenticated;

create function public.abonnement_resilier(p_tenant uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_jour    date := facturation.jour_de_la_plateforme();
  v_statut  text;
  v_prog    facturation.resiliations;
  v_fin     date;
  v_annee   date;
  v_effet   date;
  v_id      uuid;
begin
  if v_licence is null or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  select l.statut into v_statut from facturation.licences l where l.id = v_licence for update;
  if v_statut = 'resiliee' then
    return jsonb_build_object(
      'resiliee', true, 'immediate', true,
      'effet_le', (select r.effet_le from facturation.resiliations r
                    where r.licence_id = v_licence and r.statut = 'appliquee'
                    order by r.effet_le desc limit 1));
  end if;
  select r.* into v_prog from facturation.resiliations r
   where r.licence_id = v_licence and r.statut = 'programmee';
  if v_prog.id is not null then
    return jsonb_build_object('resiliee', false, 'immediate', false, 'effet_le', v_prog.effet_le);
  end if;

  -- Elle prend effet à la fin de ce qui est payé : la période mensuelle d'avance, ou l'année
  -- engagée. Sans rien de payé qui court, elle prend effet le jour même.
  v_fin := (facturation.periode_payee_d_avance(v_licence, v_jour)).fin;
  select max(e.au) + 1 into v_annee from facturation.engagements_annuels e
   where e.licence_id = v_licence and e.au >= v_jour;
  v_effet := greatest(coalesce(v_fin, v_jour), coalesce(v_annee, v_jour), v_jour);

  insert into facturation.resiliations (licence_id, effet_le, demandee_par)
  values (v_licence, v_effet, auth.uid())
  returning id into v_id;
  insert into facturation.service_de_licence (licence_id, le, servie, cause)
  values (v_licence, v_effet, false, 'resiliation');
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(p_tenant, facturation.societe_facturee(v_licence)), auth.uid(), 'abonnement.resiliation',
          'facturation', 'resiliations', v_id,
          jsonb_build_object('effet_le', v_effet, 'immediate', v_effet <= v_jour));

  if v_effet <= v_jour then
    perform facturation.resiliation_appliquer(v_licence, v_effet);
    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = v_id;
  end if;
  return jsonb_build_object('resiliee', v_effet <= v_jour, 'immediate', v_effet <= v_jour,
                            'effet_le', v_effet);
end
$$;
revoke all on function public.abonnement_resilier(uuid) from public, anon;
grant execute on function public.abonnement_resilier(uuid) to authenticated;
comment on function public.abonnement_resilier(uuid) is
  'Résilier son abonnement (CGV, art. 8) : le titulaire seul ; effet à la fin de la période payée '
  '(mensuelle ou annuelle), le jour même sans période payée ; la redemander ne change rien. Ni avoir '
  'ni remboursement : le client garde ce qu''il a payé jusqu''à l''effet.';

create function public.abonnement_resiliation_annuler(p_tenant uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_prog    facturation.resiliations;
begin
  if v_licence is null or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  select r.* into v_prog from facturation.resiliations r
   where r.licence_id = v_licence and r.statut = 'programmee' for update;
  if v_prog.id is null then
    if exists (select 1 from facturation.licences l where l.id = v_licence and l.statut = 'resiliee') then
      raise exception 'refus.resiliation.deja_effective' using errcode = 'check_violation';
    end if;
    return jsonb_build_object('annulee', false);
  end if;
  update facturation.resiliations set statut = 'annulee', traitee_le = now() where id = v_prog.id;
  insert into facturation.service_de_licence (licence_id, le, servie, cause)
  values (v_licence, v_prog.effet_le, true, 'resiliation_annulee');
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(p_tenant, facturation.societe_facturee(v_licence)), auth.uid(),
          'abonnement.resiliation_annulee', 'facturation', 'resiliations', v_prog.id,
          jsonb_build_object('effet_le', v_prog.effet_le));
  return jsonb_build_object('annulee', true, 'effet_le', v_prog.effet_le);
end
$$;
revoke all on function public.abonnement_resiliation_annuler(uuid) from public, anon;
grant execute on function public.abonnement_resiliation_annuler(uuid) to authenticated;

create function public.abonnement_reactiver(p_tenant uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_jour    date := facturation.jour_de_la_plateforme();
begin
  if v_licence is null or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if not exists (select 1 from facturation.licences l where l.id = v_licence and l.statut = 'resiliee') then
    raise exception 'refus.resiliation.pas_resiliee' using errcode = 'check_violation';
  end if;
  perform set_config('malica.service_le', v_jour::text, true);
  update facturation.licences
     set statut = 'active', updated_at = now()
   where id = v_licence;
  perform set_config('malica.service_le', '', true);
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(p_tenant, facturation.societe_facturee(v_licence)), auth.uid(), 'abonnement.reactivation',
          'facturation', 'licences', v_licence, jsonb_build_object('le', v_jour));
  -- La suite est neuve : son premier jour est celui-ci, et ce qu'elle doit devient une demande à
  -- payer (la facture naît au paiement).
  return jsonb_build_object(
    'reactivee', true, 'le', v_jour,
    'demande', facturation.facturer_sur_le_champ(v_licence, null));
end
$$;
revoke all on function public.abonnement_reactiver(uuid) from public, anon;
grant execute on function public.abonnement_reactiver(uuid) to authenticated;
comment on function public.abonnement_reactiver(uuid) is
  'Réactiver un abonnement résilié : la suite repart d''une ancre neuve, ce jour ; les jours de '
  'résiliation ne se facturent pas ; la première période se paie (demande à payer).';

-- ---------------------------------------------------------------- 4. Le cycle de vie du jour
-- Les résiliations échues ferment leur licence. Appelé par le passage du jour, qu'un périmètre
-- de facturation soit ouvert ou non : fermer une licence résiliée n'est pas facturer.
create function fabrique.cycle_de_vie_du_jour(p_jour date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_n integer := 0;
begin
  for r in
    select x.id, x.licence_id, x.effet_le, x.demandee_par,
           facturation.societe_facturee(x.licence_id) as tenant
      from facturation.resiliations x
     where x.statut = 'programmee' and x.effet_le <= p_jour
     order by x.effet_le, x.id
     for update of x skip locked
  loop
    perform facturation.resiliation_appliquer(r.licence_id, r.effet_le);
    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = r.id;
    if r.tenant is not null then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (r.tenant, r.demandee_par, 'abonnement.resiliee', 'facturation', 'resiliations', r.id,
              jsonb_build_object('effet_le', r.effet_le, 'jour', p_jour));
    end if;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('resiliations_appliquees', v_n);
end
$$;
revoke all on function fabrique.cycle_de_vie_du_jour(date) from public, anon, authenticated;

create or replace function fabrique.facturation_du_jour(p_jour date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cab   jsonb;
  v_pme   jsonb;
  v_cycle jsonb;
begin
  if p_jour is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  -- Deux appels concurrents ne se croisent pas : le second attend, puis voit
  -- que le jour est passé.
  perform pg_advisory_xact_lock(hashtext('fabrique.facturation_du_jour.emission')::bigint);
  if not (plateforme.facturation_auto_ouverte('cabinets')
          or plateforme.facturation_auto_ouverte('pme')) then
    return jsonb_build_object('etat', 'coupee', 'jour', p_jour);
  end if;
  -- La date d'émission des factures du cabinet (`current_date` de son corps)
  -- est celle de la plateforme, pour la fin de cette transaction.
  perform set_config('TimeZone', plateforme.fuseau_de_la_plateforme(), true);

  -- Les résiliations échues ferment leur licence avant toute facture du jour.
  v_cycle := fabrique.cycle_de_vie_du_jour(p_jour);
  -- Les descentes dues s'appliquent avant toute facture du jour (CGV, art. 8).
  if plateforme.facturation_auto_ouverte('pme') then
    perform facturation.descentes_dues_appliquer(null, p_jour);
  end if;
  v_cab := fabrique.facturation_des_cabinets(p_jour);
  v_pme := fabrique.facturation_des_pme(p_jour);
  return jsonb_build_object(
    'etat', case when 'passee' in (v_cab ->> 'etat', v_pme ->> 'etat') then 'passee'
                 else 'deja_passee' end,
    'jour', p_jour,
    'cabinets', v_cab,
    'pme', v_pme,
    'cycle_de_vie', v_cycle);
end
$$;

commit;
