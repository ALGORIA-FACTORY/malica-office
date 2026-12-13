-- Les droits du cabinet se règlent, par rôle et par membre.
--
-- Constat (13 décembre 2026, décision du dirigeant sur la « validation souple ») : les droits
-- d'un membre venaient de son seul rôle d'adhésion (`ref.droits_des_roles`), le même dans tous
-- les cabinets ; tenir un dossier (préparer, valider, retourner) était écrit dans
-- `app.supervise_le_dossier` au nom du rôle « collaborateur ». Le responsable ne pouvait ni
-- l'accorder à un assistant, ni le retirer à un collaborateur.
--
-- Ce que ce fichier pose :
--   1. `ref.droits.reglable` : les droits qu'un cabinet peut régler. Les autres restent ceux du
--      référentiel (l'équipe, les abonnements et la facture Malica, le circuit de la société).
--   2. Le droit `dossier.tenir` : préparer, valider et retourner les pièces des dossiers qui
--      vous sont confiés. Il remplace le nom du rôle dans `app.supervise_le_dossier` ; les
--      défauts gardent l'état d'avant (responsable et collaborateur oui, assistant non).
--   3. `identity.droits_regles` : les décisions du cabinet, en ajout seul. Pour un rôle entier
--      ou pour un membre ; `accorde` nul rétablit le défaut. La plus récente fait foi, celle du
--      membre passe avant celle du rôle, et le rôle qui a l'accès total (le responsable) ne se
--      règle jamais.
--   4. `app.orgs_avec_droit_de` lit ces décisions : chaque politique et chaque porte qui
--      demande un droit les suit, sans autre changement.
--   5. La porte `public.droit_regler`, au responsable seul (`cabinet.equipe`).

begin;

-- --- 1. Les droits réglables --------------------------------------------------------------------

alter table ref.droits add column reglable boolean not null default false;

comment on column ref.droits.reglable is
  'Le cabinet peut-il régler ce droit pour un rôle ou un membre (identity.droits_regles) ? '
  'Faux : le référentiel seul décide (13 décembre 2026).';

insert into ref.droits (code, sort_order, reglable) values ('dossier.tenir', 120, true);

update ref.droits set reglable = true where code in ('cabinet.indicateurs', 'cabinet.parametrer');

insert into ref.droits_des_roles (org_kind, role, droit, valid_from) values
  ('cabinet', 'expert',        'dossier.tenir', date '2026-12-13'),
  ('cabinet', 'collaborateur', 'dossier.tenir', date '2026-12-13');

-- --- 2. Les décisions du cabinet ----------------------------------------------------------------

create table identity.droits_regles (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references identity.organizations (id),
  -- Tout un rôle d'adhésion, ou un seul membre : l'un ou l'autre.
  role        text,
  membre      uuid,
  droit       text not null references ref.droits (code),
  -- Vrai : accordé ; faux : retiré ; nul : le défaut du référentiel revient.
  accorde     boolean,
  decide_par  uuid not null default auth.uid(),
  decide_le   timestamptz not null default clock_timestamp(),
  constraint droits_regles_un_sujet check ((role is null) <> (membre is null))
);

comment on table identity.droits_regles is
  'Ce que le responsable d''un cabinet règle des droits réglables, pour un rôle ou un membre, '
  'en ajout seul : la plus récente fait foi, celle du membre avant celle du rôle '
  '(13 décembre 2026). Écrit par public.droit_regler.';

create index droits_regles_role_idx
  on identity.droits_regles (tenant_id, droit, role, decide_le desc) where role is not null;
create index droits_regles_membre_idx
  on identity.droits_regles (tenant_id, droit, membre, decide_le desc) where membre is not null;
create index droits_regles_droit_fk_idx on identity.droits_regles (droit);

create trigger droits_regles_ajout_seulement
  before update or delete on identity.droits_regles
  for each row execute function app.deny_mutation();

alter table identity.droits_regles enable row level security;
alter table identity.droits_regles force row level security;
revoke all on table identity.droits_regles from public, anon;
grant select on table identity.droits_regles to authenticated;
-- Les membres du cabinet lisent ses décisions : chacun sait ce qu'il peut.
create policy droits_regles_sel on identity.droits_regles
  for select to authenticated
  using (tenant_id in (select app.member_orgs()) or (select app.is_platform()));
create trigger service_hors_perimetre before insert or update or delete
  on identity.droits_regles
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on identity.droits_regles as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on identity.droits_regles
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
-- La porte s'exécute sous le portier : la politique d'insertion est la règle de droits
-- elle-même, signée de l'appelant.
create policy droits_regles_ins on identity.droits_regles
  for insert to authenticated
  with check (decide_par = (select auth.uid())
              and app.a_le_droit(tenant_id, 'cabinet.equipe'));
grant insert on identity.droits_regles to portier;

-- --- 3. La décision qui fait foi ----------------------------------------------------------------

-- Le défaut du référentiel, daté : ce que le rôle tient sans décision du cabinet.
create or replace function app.droit_par_defaut(p_kind text, p_role text, p_droit text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from ref.droits_des_roles d
     where d.org_kind = p_kind and d.role = p_role and d.droit = p_droit
       and d.valid_from <= current_date
       and (d.valid_to is null or d.valid_to > current_date))
$$;

revoke all on function app.droit_par_defaut(text, text, text) from public, anon;
grant execute on function app.droit_par_defaut(text, text, text) to authenticated;

-- Les organisations où cette personne tient ce droit, aujourd'hui. Le rôle qui a l'accès total
-- (le responsable, le dirigeant) et l'accès total de la Tour gardent le référentiel seul.
-- La décision qui fait foi est celle du membre, sinon celle de son rôle ; nulle quand rien n'est
-- réglé ou que le défaut a été rétabli. Elle sert chaque politique de lecture : elle reste en
-- PL/pgSQL (plans gardés pour la session, 20261231350000), un droit verrouillé garde la seule
-- jointure d'avant, et rien n'appelle `droit_par_defaut` (une fonction `security definer` se
-- replanifie à chaque appel).
create or replace function app.orgs_avec_droit_de(p_personne uuid, p_droit text)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_reglable boolean;
begin
  select d.reglable into v_reglable from ref.droits d where d.code = p_droit;

  if not coalesce(v_reglable, false) then
    return query
    select m.tenant_id
      from app.adhesions_de(p_personne) m
      join identity.organizations o on o.id = m.tenant_id
      join ref.droits_des_roles d
        on d.org_kind = o.kind and d.role = m.role and d.droit = p_droit
       and d.valid_from <= current_date
       and (d.valid_to is null or d.valid_to > current_date);
    return;
  end if;

  -- Réglable : la décision du cabinet, sinon le référentiel. Le rôle qui a l'accès total (le
  -- responsable, le dirigeant) et l'accès total de la Tour gardent le référentiel seul.
  return query
  select m.tenant_id
    from app.adhesions_de(p_personne) m
    join identity.organizations o on o.id = m.tenant_id
    join ref.types_d_organisation t on t.code = o.kind
   where coalesce(
           case when not m.par_acces_total and m.role is distinct from t.role_d_acces_total then
             coalesce(
               (select r.accorde from identity.droits_regles r
                 where r.tenant_id = m.tenant_id and r.droit = p_droit
                   and r.membre = p_personne
                 order by r.decide_le desc limit 1),
               (select r.accorde from identity.droits_regles r
                 where r.tenant_id = m.tenant_id and r.droit = p_droit
                   and r.role = m.role
                 order by r.decide_le desc limit 1))
           end,
           exists (select 1 from ref.droits_des_roles d
                    where d.org_kind = o.kind and d.role = m.role and d.droit = p_droit
                      and d.valid_from <= current_date
                      and (d.valid_to is null or d.valid_to > current_date)));
end
$$;

-- --- 4. Tenir un dossier suit le droit, plus le nom du rôle -------------------------------------

-- Repris à l'identique de 20261221090000, sauf le collaborateur affecté : c'est désormais tout
-- membre affecté qui tient `dossier.tenir` dans le cabinet.
create or replace function app.supervise_le_dossier(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from identity.engagements e
     where e.pme_org_id = p_tenant
       and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
       -- `case` fixe l'ordre : le droit, plus coûteux, ne se lit que pour un membre affecté.
       and case
             when app.has_org_role(e.cabinet_org_id, array['expert']) then true
             when exists (select 1 from collab.assignments a
                           where a.cabinet_tenant_id = e.cabinet_org_id
                             and a.client_tenant_id = p_tenant
                             and a.collaborator_id = auth.uid()
                             and a.active)
               then app.a_le_droit(e.cabinet_org_id, 'dossier.tenir')
             else false
           end)
  or (p_tenant in (select app.dossiers_du_comptable_interne())
      and not app.mandat_externe_en_vigueur(p_tenant))
$$;

-- --- 5. La porte --------------------------------------------------------------------------------

create or replace function public.droit_regler(
  p_cabinet uuid, p_role text, p_membre uuid, p_droit text, p_accorde boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind  text;
  v_total text;
  v_id    uuid;
begin
  if not app.a_le_droit(p_cabinet, 'cabinet.equipe') then
    raise exception 'refus.droits.reserve' using errcode = '42501';
  end if;
  if not coalesce((select d.reglable from ref.droits d where d.code = p_droit), false) then
    raise exception 'refus.droits.verrouille' using errcode = '42501';
  end if;
  select o.kind, t.role_d_acces_total into v_kind, v_total
    from identity.organizations o
    join ref.types_d_organisation t on t.code = o.kind
   where o.id = p_cabinet;
  if (p_role is null) = (p_membre is null)
     or (p_role is not null and (p_role = v_total or not exists (
           select 1 from ref.roles_d_adhesion r where r.org_kind = v_kind and r.role = p_role)))
     or (p_membre is not null and not exists (
           select 1 from identity.memberships m
            where m.tenant_id = p_cabinet and m.user_id = p_membre
              and m.role is distinct from v_total)) then
    raise exception 'refus.droits.saisie' using errcode = '22023';
  end if;

  insert into identity.droits_regles (tenant_id, role, membre, droit, accorde)
  values (p_cabinet, p_role, p_membre, p_droit, p_accorde)
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_cabinet, auth.uid(), 'droit.regle', 'identity', 'droits_regles', v_id,
          jsonb_build_object('role', p_role, 'membre', p_membre, 'droit', p_droit,
                             'accorde', p_accorde));
  return v_id;
end
$$;

alter function public.droit_regler(uuid, text, uuid, text, boolean) owner to portier;
revoke all on function public.droit_regler(uuid, text, uuid, text, boolean) from public, anon;
grant execute on function public.droit_regler(uuid, text, uuid, text, boolean) to authenticated;

commit;
