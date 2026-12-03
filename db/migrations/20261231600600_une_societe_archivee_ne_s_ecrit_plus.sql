-- Une société archivée ne s'écrit plus (recette famille F, 3 décembre 2026, F-03).
--
-- CE QUI ÉTAIT FAUX. L'archivage (`plateforme_organisation_archiver`) ne touche pas aux
-- adhésions : la société archivée restait modifiable par ses membres. Constaté :
-- `identite.poserAdresse` répondait 200 sur une société archivée, et l'adresse modifiée
-- réapparaissait à la réactivation. Rien, côté base, ne figeait une société archivée.
--
-- CE QUE POSE CETTE MIGRATION. Un seul garde, commun à toutes les écritures d'une
-- organisation :
--
--   1. `app.une_societe_archivee_ne_s_ecrit_plus()` : déclencheur de ligne. Une écriture
--      (insertion, modification, suppression) faite au nom d'une personne ou d'une clé
--      d'API sur une ligne d'une société archivée est refusée par `refus.societe.archivee`
--      (dit en fr, en et ar). Ne sont pas visés : l'opérateur de la plateforme (il archive et
--      réactive), les tâches du serveur et les comptes de service (ni personne ni clé
--      derrière l'appel : migrations, passes de nuit). La lecture n'est pas touchée.
--   2. `app.tables_qu_une_archive_fige()` : les tables d'une organisation, lues au
--      catalogue (une colonne `tenant_id`), plus `identity.organizations` elle-même. Hors
--      champ, par schéma : `audit` et `observabilite` (les journaux enregistrent aussi les
--      gestes refusés), `notif` (la cloche de la personne), `plateforme` et `fabrique` (la
--      Tour), `facturation` (ses propres règles d'archivage, SOC-05 : la place libérée, aucun
--      remboursement) ; et trois tables qui gardent la trace d'une LECTURE : `capture.vues`,
--      `collab.exports` et `collab.exports_pieces` (un export ou une impression de l'archive
--      reste permis).
--   3. Le déclencheur est posé sur chacune. Une table ajoutée plus tard entre d'elle-même
--      dans la liste : l'épreuve `une-societe-archivee-se-lit-et-ne-s-ecrit-plus` échoue tant
--      qu'une migration ne lui a pas posé le garde.
--
-- REJEU (R11) : `create or replace`, `drop trigger if exists`. Aucune donnée écrite.

begin;

create or replace function app.tables_qu_une_archive_fige()
returns setof regclass
language sql
stable
set search_path = ''
as $$
  select 'identity.organizations'::regclass
  union
  select c.oid::regclass
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid
   where c.relkind in ('r', 'p')
     and not c.relispartition
     and a.attname = 'tenant_id' and not a.attisdropped
     and n.nspname not in ('audit', 'observabilite', 'notif', 'plateforme', 'fabrique',
                           'facturation', 'pg_catalog', 'information_schema')
     and (n.nspname, c.relname) not in (('capture', 'vues'), ('collab', 'exports'),
                                        ('collab', 'exports_pieces'))
$$;

revoke all on function app.tables_qu_une_archive_fige() from public, anon, authenticated;

create or replace function app.une_societe_archivee_ne_s_ecrit_plus()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_avant uuid;
  v_apres uuid;
begin
  if tg_table_schema = 'identity' and tg_table_name = 'organizations' then
    if tg_op <> 'INSERT' then v_avant := old.id; end if;
  else
    if tg_op <> 'INSERT' then v_avant := old.tenant_id; end if;
    if tg_op <> 'DELETE' then v_apres := new.tenant_id; end if;
  end if;
  -- Ni personne ni clé derrière l'appel (une tâche du serveur, une migration), un compte de
  -- service, ou l'opérateur de la plateforme : rien à juger. La société d'abord : c'est le
  -- seul test que paie chaque écriture d'une société vivante.
  if exists (select 1 from identity.organizations o
              where o.id in (v_avant, v_apres) and o.archived_at is not null)
     and (auth.uid() is not null or app.api_tenant() is not null)
     and (select app.service()) is null
     and not app.is_platform() then
    raise exception 'refus.societe.archivee'
      using errcode = '42501', hint = 'organisation.archivee';
  end if;
  return coalesce(new, old);
end
$$;

revoke all on function app.une_societe_archivee_ne_s_ecrit_plus() from public, anon, authenticated;

do $$
declare
  v_table regclass;
begin
  for v_table in select t from app.tables_qu_une_archive_fige() t loop
    execute format('drop trigger if exists une_societe_archivee_ne_s_ecrit_plus on %s', v_table);
    execute format(
      'create trigger une_societe_archivee_ne_s_ecrit_plus
         before insert or update or delete on %s
         for each row execute function app.une_societe_archivee_ne_s_ecrit_plus()', v_table);
  end loop;
end
$$;

commit;
