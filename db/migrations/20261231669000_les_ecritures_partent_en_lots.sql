-- Les écritures partent en lots numérotés, et leur import se confirme.
--
-- Constat (13 décembre 2026, maquette validée de l'espace comptabilité) : l'export du cabinet
-- sortait une période entière, sans dire quelles écritures étaient déjà parties ni si le
-- logiciel du cabinet les avait acceptées. Une écriture rejetée à l'import se perdait.
--
-- Règle : le comptable coche des écritures (les déjà exportées sont exclues par défaut) et
-- génère un LOT, numéroté par cabinet (« Lot 042 »). Le fichier reste celui des exports
-- (`collab.exports`, ses écritures dans `ecritures`) : le lot ajoute le numéro et l'issue de
-- l'import. Le comptable confirme l'import : tout accepté, ou certaines écritures rejetées
-- (import partiel). Le lot se lit « Exportée » tant que rien n'est confirmé, puis
-- « Confirmée », « Rejetée » ou « Import partiel ». Une écriture acceptée est comptabilisée
-- dans le logiciel du cabinet ; une rejetée se corrige et repart dans un nouveau lot.
--
-- Ce que ce fichier pose :
--   0. `collab.exports` accepte le format d'import décrit par le cabinet (`format_d_import`).
--   1. `collab.lots_d_ecritures` : le numéro d'un export d'écritures, en ajout seul, avec la
--      définition du format d'import figée au moment du lot (un format modifié ensuite ne
--      change pas le fichier d'un lot passé).
--   2. `collab.imports_de_lots` : l'issue de l'import, écriture par écriture, en ajout seul.
--   3. La porte `public.lot_ecritures_generer` : le fichier, son lot, son audit.
--   4. La porte `public.lot_import_confirmer` : l'issue, une fois par lot.
--   5. `public.lots_d_ecritures_v` : le lot et son statut, calculé.
--   6. `public.ecritures_exportees_v` : pour chaque écriture, son dernier lot et son issue.

begin;

-- --- 0. Le format d'import du cabinet, dans le relevé des exports -------------------------------

alter table collab.exports drop constraint exports_format_check;
alter table collab.exports add constraint exports_format_check check (format in (
  'fec', 'csv_ecritures', 'csv_plan', 'journal_csv', 'journal_xlsx', 'bibliotheque_zip',
  'bibliotheque_xlsx', 'format_d_import'));

-- --- 1. Le lot ----------------------------------------------------------------------------------

create table collab.lots_d_ecritures (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references identity.organizations (id),
  client_tenant_id uuid not null references identity.organizations (id),
  export_id        uuid not null unique references collab.exports (id),
  numero           integer not null check (numero > 0),
  -- Le format d'import du cabinet, et sa définition telle qu'elle était au moment du lot.
  format_d_import_id uuid references parametrage.formats_d_import (id),
  definition       jsonb,
  cree_par         uuid not null default auth.uid(),
  par_nom          text,
  cree_le          timestamptz not null default now(),
  unique (tenant_id, numero),
  check ((format_d_import_id is null) = (definition is null))
);

comment on table collab.lots_d_ecritures is
  'Un lot d''écritures exporté par le cabinet (13 décembre 2026) : le numéro d''un export de '
  'collab.exports dont `ecritures` dit le contenu. En ajout seul ; écrit par '
  'public.lot_ecritures_generer.';

create index lots_d_ecritures_client_idx on collab.lots_d_ecritures (client_tenant_id, numero desc);
create index lots_d_ecritures_format_idx on collab.lots_d_ecritures (format_d_import_id);

create trigger lots_d_ecritures_ajout_seulement
  before update or delete on collab.lots_d_ecritures
  for each row execute function app.deny_mutation();

alter table collab.lots_d_ecritures enable row level security;
alter table collab.lots_d_ecritures force row level security;
revoke all on table collab.lots_d_ecritures from public, anon;
grant select on table collab.lots_d_ecritures to authenticated;
create policy lots_d_ecritures_sel on collab.lots_d_ecritures
  for select to authenticated
  using (tenant_id in (select app.member_orgs()) or (select app.is_platform()));
create trigger service_hors_perimetre before insert or update or delete
  on collab.lots_d_ecritures
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on collab.lots_d_ecritures as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on collab.lots_d_ecritures
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
create policy lots_d_ecritures_ins on collab.lots_d_ecritures
  for insert to authenticated
  with check (cree_par = (select auth.uid()) and tenant_id in (select app.member_orgs()));
grant insert on collab.lots_d_ecritures to portier;

-- --- 2. L'issue de l'import ---------------------------------------------------------------------

create table collab.imports_de_lots (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references identity.organizations (id),
  lot_id      uuid not null references collab.lots_d_ecritures (id),
  ecriture_id uuid not null references socle.ecritures (id),
  accepte     boolean not null,
  motif       text,
  constate_par uuid not null default auth.uid(),
  par_nom     text,
  constate_le timestamptz not null default now(),
  unique (lot_id, ecriture_id),
  check (accepte or length(btrim(coalesce(motif, ''))) > 0)
);

comment on table collab.imports_de_lots is
  'L''issue de l''import d''un lot dans le logiciel du cabinet, écriture par écriture '
  '(13 décembre 2026) : acceptée, ou rejetée avec son motif. En ajout seul ; écrit par '
  'public.lot_import_confirmer.';

create index imports_de_lots_ecriture_idx on collab.imports_de_lots (ecriture_id);
create index imports_de_lots_tenant_idx on collab.imports_de_lots (tenant_id);

create trigger imports_de_lots_ajout_seulement
  before update or delete on collab.imports_de_lots
  for each row execute function app.deny_mutation();

alter table collab.imports_de_lots enable row level security;
alter table collab.imports_de_lots force row level security;
revoke all on table collab.imports_de_lots from public, anon;
grant select on table collab.imports_de_lots to authenticated;
create policy imports_de_lots_sel on collab.imports_de_lots
  for select to authenticated
  using (tenant_id in (select app.member_orgs()) or (select app.is_platform()));
create trigger service_hors_perimetre before insert or update or delete
  on collab.imports_de_lots
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on collab.imports_de_lots as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on collab.imports_de_lots
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
create policy imports_de_lots_ins on collab.imports_de_lots
  for insert to authenticated
  with check (constate_par = (select auth.uid()) and tenant_id in (select app.member_orgs()));
grant insert on collab.imports_de_lots to portier;

-- --- 3. Générer un lot --------------------------------------------------------------------------

/*
 * Inscrit le fichier d'un lot (collab.exports, avec ses écritures) et son numéro, sous le mandat
 * du cabinet (`app.export_mandats` : mandat actif, licence d'export). Chaque écriture doit être
 * comptabilisée, transmise et du client. Le numéro suit le dernier du cabinet, sans trou.
 */
create or replace function public.lot_ecritures_generer(
  p_cabinet uuid, p_client uuid, p_format text, p_format_d_import uuid, p_ecritures uuid[],
  p_du date, p_au date, p_lignes integer, p_taille bigint, p_empreinte text, p_pack uuid,
  p_nom_de_fichier text, p_type_mime text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_export uuid;
  v_lot    uuid;
  v_numero integer;
  v_nom    text;
  v_def    jsonb;
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  if p_client is null or p_client not in (select app.export_mandats(p_cabinet, p_client)) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;
  if p_format is null or p_format not in ('fec', 'csv_ecritures', 'format_d_import')
     or (p_format = 'format_d_import') <> (p_format_d_import is not null)
     or p_ecritures is null or cardinality(p_ecritures) = 0 then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  if p_format_d_import is not null then
    select to_jsonb(f) - 'id' - 'tenant_id' - 'modifie_par' - 'archive_le' into v_def
      from parametrage.formats_d_import f
     where f.id = p_format_d_import and f.tenant_id = p_cabinet and f.archive_le is null;
    if v_def is null then
      raise exception 'refus.introuvable.format_d_import' using errcode = '42501';
    end if;
  end if;
  if (select count(*) from socle.ecritures e
       where e.id = any(p_ecritures) and e.tenant_id = p_client and e.status = 'booked'
         and e.vis = 'partage'::app.vis_t
         and e.date_ecriture between p_du and p_au)
     <> (select count(distinct x) from unnest(p_ecritures) as x) then
    raise exception 'refus.introuvable.ecriture' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('collab.lots_d_ecritures:' || p_cabinet::text, 0));
  select coalesce(max(l.numero), 0) + 1 into v_numero
    from collab.lots_d_ecritures l where l.tenant_id = p_cabinet;
  v_nom := app.nom_au_moment(auth.uid());

  insert into collab.exports
    (tenant_id, client_tenant_id, format, du, au, lignes, taille_octets, empreinte,
     pack_version_id, ecritures, nom_de_fichier, type_mime)
  values (p_cabinet, p_client, p_format, p_du, p_au, p_lignes, p_taille, p_empreinte, p_pack,
          array(select distinct x from unnest(p_ecritures) as x order by x),
          p_nom_de_fichier, p_type_mime)
  returning id into v_export;

  insert into collab.lots_d_ecritures (tenant_id, client_tenant_id, export_id, numero,
                                       format_d_import_id, definition, par_nom)
  values (p_cabinet, p_client, v_export, v_numero, p_format_d_import, v_def, v_nom)
  returning id into v_lot;

  insert into audit.event_log
    (tenant_id, actor, action, object_schema, object_table, object_id, pack_version_id, payload)
  values (p_cabinet, auth.uid(), 'lot.genere', 'collab', 'lots_d_ecritures', v_lot, p_pack,
          jsonb_build_object('numero', v_numero, 'client', p_client, 'format', p_format,
                             'ecritures', cardinality(p_ecritures), 'lignes', p_lignes,
                             'empreinte', p_empreinte, 'export', v_export));

  return jsonb_build_object('lot', v_lot, 'export', v_export, 'numero', v_numero,
                            'definition', v_def);
end
$$;

alter function public.lot_ecritures_generer(uuid, uuid, text, uuid, uuid[], date, date,
  integer, bigint, text, uuid, text, text) owner to portier;
revoke all on function public.lot_ecritures_generer(uuid, uuid, text, uuid, uuid[], date,
  date, integer, bigint, text, uuid, text, text) from public, anon;
grant execute on function public.lot_ecritures_generer(uuid, uuid, text, uuid, uuid[], date,
  date, integer, bigint, text, uuid, text, text) to authenticated;

-- --- 4. Confirmer l'import ----------------------------------------------------------------------

/*
 * Constate l'issue de l'import d'un lot, une fois : chaque écriture du lot est acceptée, sauf
 * celles que le comptable dit rejetées, avec leur motif. Une écriture rejetée qui n'est pas
 * du lot est refusée. Rejouer la même confirmation ne change rien.
 */
create or replace function public.lot_import_confirmer(
  p_lot uuid, p_rejetees uuid[], p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lot        collab.lots_d_ecritures;
  v_ecritures  uuid[];
  v_rejetees   uuid[] := coalesce(p_rejetees, '{}');
  v_nom        text;
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  select * into v_lot from collab.lots_d_ecritures l where l.id = p_lot;
  if v_lot.id is null then
    raise exception 'refus.introuvable.lot' using errcode = '42501';
  end if;
  select x.ecritures into v_ecritures from collab.exports x where x.id = v_lot.export_id;
  if exists (select 1 from unnest(v_rejetees) r where r <> all(v_ecritures)) then
    raise exception 'refus.introuvable.ecriture' using errcode = '42501';
  end if;
  if cardinality(v_rejetees) > 0 and length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.lot.motif' using errcode = '22023';
  end if;
  if exists (select 1 from collab.imports_de_lots i where i.lot_id = p_lot) then
    return jsonb_build_object('deja', true);
  end if;

  v_nom := app.nom_au_moment(auth.uid());
  insert into collab.imports_de_lots
    (tenant_id, lot_id, ecriture_id, accepte, motif, par_nom)
  select v_lot.tenant_id, p_lot, e, not (e = any(v_rejetees)),
         case when e = any(v_rejetees) then btrim(p_motif) end, v_nom
    from unnest(v_ecritures) as e;

  insert into audit.event_log
    (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_lot.tenant_id, auth.uid(), 'lot.import_confirme', 'collab', 'lots_d_ecritures',
          p_lot, jsonb_build_object('numero', v_lot.numero,
                                    'acceptees', cardinality(v_ecritures) - cardinality(v_rejetees),
                                    'rejetees', cardinality(v_rejetees)));
  return jsonb_build_object('deja', false);
end
$$;

alter function public.lot_import_confirmer(uuid, uuid[], text) owner to portier;
revoke all on function public.lot_import_confirmer(uuid, uuid[], text) from public, anon;
grant execute on function public.lot_import_confirmer(uuid, uuid[], text) to authenticated;

-- --- 5. Le lot et son statut --------------------------------------------------------------------

create view public.lots_d_ecritures_v with (security_invoker = true) as
select l.id,
       l.tenant_id,
       l.client_tenant_id,
       l.numero,
       l.export_id,
       x.format,
       l.format_d_import_id,
       l.definition,
       x.du,
       x.au,
       x.ecritures,
       cardinality(x.ecritures) as nombre,
       x.lignes,
       x.taille_octets,
       x.empreinte,
       x.nom_de_fichier,
       l.par_nom,
       l.cree_le,
       i.acceptees,
       i.rejetees,
       i.constate_le,
       case when i.lot_id is null then 'exportee'
            when i.rejetees = 0 then 'confirmee'
            when i.acceptees = 0 then 'rejetee'
            else 'partielle' end as statut
  from collab.lots_d_ecritures l
  join collab.exports x on x.id = l.export_id
  left join lateral (
         select i.lot_id,
                count(*) filter (where i.accepte)::integer as acceptees,
                count(*) filter (where not i.accepte)::integer as rejetees,
                max(i.constate_le) as constate_le
           from collab.imports_de_lots i
          where i.lot_id = l.id
          group by i.lot_id) i on true;

revoke all on public.lots_d_ecritures_v from public, anon;
grant select on public.lots_d_ecritures_v to authenticated;

-- --- 6. Chaque écriture, son dernier lot --------------------------------------------------------

create view public.ecritures_exportees_v with (security_invoker = true) as
select distinct on (e.ecriture_id)
       e.ecriture_id,
       l.tenant_id,
       l.client_tenant_id,
       l.id as lot_id,
       l.numero,
       i.accepte,
       i.motif
  from collab.lots_d_ecritures l
  join collab.exports x on x.id = l.export_id
  cross join lateral unnest(x.ecritures) as e(ecriture_id)
  left join collab.imports_de_lots i on i.lot_id = l.id and i.ecriture_id = e.ecriture_id
 order by e.ecriture_id, l.numero desc;

revoke all on public.ecritures_exportees_v from public, anon;
grant select on public.ecritures_exportees_v to authenticated;

commit;
