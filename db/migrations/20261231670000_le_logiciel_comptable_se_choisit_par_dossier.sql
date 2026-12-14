-- Le logiciel comptable se choisit par dossier, et ses codes se traduisent (14 décembre 2026).
--
-- Constat (confrontation Malica → Odoo du 14 décembre 2026) : un lot sorti dans le format du
-- logiciel du cabinet portait les codes de Malica. Odoo nomme ses journaux autrement (INV,
-- BILL, BNK1, MISC), ses comptes ont six chiffres, et il crée un compte qu'il ne trouve pas :
-- l'import était faux sans qu'aucune ligne ne le dise.
--
-- Règle (décisions du dirigeant, 14 décembre 2026) :
--   * Le Responsable choisit, une fois : un seul plan pour tous les clients (avec son logiciel),
--     ou un plan par client. Le logiciel d'un client se choisit dans son dossier, daté : un
--     client qui change de comptabilité, ou une comptabilité qui passe d'Odoo à Sage, garde
--     l'historique de ses choix.
--   * Le plan du logiciel (comptes, journaux) s'exporte du logiciel et s'importe ici. Chaque
--     import est une version : un lot sorti garde la sienne.
--   * Chaque code de Malica se traduit dans le logiciel : choisi par l'équipe, sinon le même
--     code, sinon l'unique code du logiciel qui le prolonge (comptes) ou l'unique journal de
--     même nature (journaux). Plusieurs candidats, ou aucun : l'équipe choisit. Rien n'est
--     deviné.
--   * Un lot au format du logiciel refuse un code non traduit, et fige ses traductions.
--
-- Ce que ce fichier pose :
--   0. ref.logiciels_comptables, ref.natures_de_journal (et la nature de chaque journal),
--      ref.types_de_journal_lus, ref.colonnes_des_contacts.
--   1. collab.logiciels_choisis : le mode du plan et le logiciel de chaque dossier, datés.
--   2. collab.referentiels_importes, collab.elements_des_referentiels : le plan importé.
--   3. collab.correspondances : les codes choisis par l'équipe.
--   4. Les fonctions de résolution (logiciel du dossier, référentiel, traduction d'un code).
--   5. Les portes : logiciel_choisir, referentiel_importer, correspondance_choisir.
--   6. La lecture : correspondances_lire, traductions_du_lot.
--   7. Le lot fige son référentiel et ses traductions ; lot_ecritures_generer les exige.
--
-- REJEU (R11) : aucune date du jour dans le référentiel semé.

begin;

-- --- 0. Le référentiel ------------------------------------------------------------------------

create table ref.logiciels_comptables (
  code text primary key,
  rang integer not null unique
);

comment on table ref.logiciels_comptables is
  'Les logiciels comptables vers lesquels un lot sort (14 décembre 2026) ; libellés dans '
  'ref.labels, ns logiciel_comptable.';

insert into ref.logiciels_comptables (code, rang) values ('odoo', 10), ('sage', 20);

create table ref.natures_de_journal (
  code text primary key,
  rang integer not null unique
);

comment on table ref.natures_de_journal is
  'La nature d''un journal (achats, ventes, banque, caisse, divers), qui rapproche un journal '
  'de Malica d''un journal du logiciel (14 décembre 2026) ; ns nature_de_journal.';

insert into ref.natures_de_journal (code, rang) values
  ('achat', 10), ('vente', 20), ('banque', 30), ('caisse', 40), ('divers', 50);

alter table ref.journals add column nature text references ref.natures_de_journal (code);
update ref.journals set nature = case code
  when 'ACH' then 'achat' when 'VEN' then 'vente' when 'BQ' then 'banque'
  when 'CA' then 'caisse' when 'OD' then 'divers' end;
create index journals_nature_idx on ref.journals (nature);

/*
 * Le type d'un journal tel que le logiciel l'écrit dans son export, et sa nature. Odoo écrit
 * le libellé de son type dans la langue de l'utilisateur, ou sa clé technique : les deux se
 * lisent. Un type absent d'ici ne se rapproche de rien : l'équipe choisit.
 */
create table ref.types_de_journal_lus (
  logiciel text not null references ref.logiciels_comptables (code),
  libelle  text not null check (libelle = lower(btrim(libelle))),
  nature   text not null references ref.natures_de_journal (code),
  primary key (logiciel, libelle)
);

create index types_de_journal_lus_nature_idx on ref.types_de_journal_lus (nature);

insert into ref.types_de_journal_lus (logiciel, libelle, nature) values
  ('odoo', 'sale', 'vente'), ('odoo', 'sales', 'vente'), ('odoo', 'vente', 'vente'),
  ('odoo', 'ventes', 'vente'),
  ('odoo', 'purchase', 'achat'), ('odoo', 'achat', 'achat'), ('odoo', 'achats', 'achat'),
  ('odoo', 'bank', 'banque'), ('odoo', 'banque', 'banque'),
  ('odoo', 'cash', 'caisse'), ('odoo', 'espèces', 'caisse'), ('odoo', 'caisse', 'caisse'),
  ('odoo', 'general', 'divers'), ('odoo', 'miscellaneous', 'divers'),
  ('odoo', 'divers', 'divers');

/*
 * Les colonnes du fichier des contacts qu'un logiciel importe : `nom` et `matricule` viennent
 * du tiers, `fixe` écrit `valeur`. Un logiciel sans colonnes ici n'a pas de fichier de contacts.
 */
create table ref.colonnes_des_contacts (
  logiciel text not null references ref.logiciels_comptables (code),
  rang     integer not null,
  entete   text not null,
  champ    text not null check (champ in ('nom', 'matricule', 'fixe')),
  valeur   text,
  primary key (logiciel, rang),
  unique (logiciel, entete),
  check ((champ = 'fixe') = (valeur is not null))
);

insert into ref.colonnes_des_contacts (logiciel, rang, entete, champ, valeur) values
  ('odoo', 10, 'name', 'nom', null),
  ('odoo', 20, 'vat', 'matricule', null),
  ('odoo', 30, 'is_company', 'fixe', '1');

insert into ref.labels (ns, key, locale, value) values
  ('logiciel_comptable', 'odoo', 'fr', 'Odoo'),
  ('logiciel_comptable', 'odoo', 'en', 'Odoo'),
  ('logiciel_comptable', 'odoo', 'ar', 'أودو'),
  ('logiciel_comptable', 'sage', 'fr', 'Sage'),
  ('logiciel_comptable', 'sage', 'en', 'Sage'),
  ('logiciel_comptable', 'sage', 'ar', 'ساج'),
  ('nature_de_journal', 'achat', 'fr', 'Achats'),
  ('nature_de_journal', 'achat', 'en', 'Purchases'),
  ('nature_de_journal', 'achat', 'ar', 'المشتريات'),
  ('nature_de_journal', 'vente', 'fr', 'Ventes'),
  ('nature_de_journal', 'vente', 'en', 'Sales'),
  ('nature_de_journal', 'vente', 'ar', 'المبيعات'),
  ('nature_de_journal', 'banque', 'fr', 'Banque'),
  ('nature_de_journal', 'banque', 'en', 'Bank'),
  ('nature_de_journal', 'banque', 'ar', 'البنك'),
  ('nature_de_journal', 'caisse', 'fr', 'Caisse'),
  ('nature_de_journal', 'caisse', 'en', 'Cash'),
  ('nature_de_journal', 'caisse', 'ar', 'الخزينة'),
  ('nature_de_journal', 'divers', 'fr', 'Opérations diverses'),
  ('nature_de_journal', 'divers', 'en', 'Miscellaneous'),
  ('nature_de_journal', 'divers', 'ar', 'عمليات مختلفة');

do $$
declare
  t text;
begin
  foreach t in array array['logiciels_comptables', 'natures_de_journal', 'types_de_journal_lus',
                           'colonnes_des_contacts'] loop
    execute format('alter table ref.%I enable row level security', t);
    execute format('alter table ref.%I force row level security', t);
    execute format('revoke all on table ref.%I from public, anon', t);
    execute format('grant select on table ref.%I to authenticated', t);
    execute format('create policy %I on ref.%I for select to authenticated using (true)',
                   t || '_sel', t);
  end loop;
end
$$;

create view public.logiciels_comptables_v with (security_invoker = true) as
select l.code, l.rang,
       exists (select 1 from ref.colonnes_des_contacts c where c.logiciel = l.code) as contacts
  from ref.logiciels_comptables l;
revoke all on public.logiciels_comptables_v from public, anon;
grant select on public.logiciels_comptables_v to authenticated;

-- --- 1. Le mode du plan et le logiciel de chaque dossier --------------------------------------

/*
 * En ajout seul. Une ligne sans client dit le mode du plan : avec un logiciel, un seul plan
 * pour tous les clients ; sans logiciel, un plan par client. Une ligne avec un client dit le
 * logiciel de ce dossier à partir de `effet_le`. La plus récente fait foi.
 */
create table collab.logiciels_choisis (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references identity.organizations (id),
  client_tenant_id uuid references identity.organizations (id),
  logiciel         text references ref.logiciels_comptables (code),
  effet_le         date not null,
  cree_par         uuid not null default auth.uid(),
  par_nom          text,
  cree_le          timestamptz not null default now(),
  check (logiciel is not null or client_tenant_id is null)
);

comment on table collab.logiciels_choisis is
  'Le mode du plan (ligne sans client) et le logiciel comptable de chaque dossier, datés '
  '(14 décembre 2026). En ajout seul ; écrit par public.logiciel_choisir.';

create index logiciels_choisis_tenant_idx
  on collab.logiciels_choisis (tenant_id, client_tenant_id, effet_le desc, cree_le desc);
create index logiciels_choisis_client_idx on collab.logiciels_choisis (client_tenant_id);
create index logiciels_choisis_logiciel_idx on collab.logiciels_choisis (logiciel);

-- --- 2. Le plan importé ------------------------------------------------------------------------

create table collab.referentiels_importes (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references identity.organizations (id),
  client_tenant_id uuid references identity.organizations (id),
  logiciel         text not null references ref.logiciels_comptables (code),
  version          integer not null check (version > 0),
  comptes          integer not null check (comptes >= 0),
  journaux         integer not null check (journaux >= 0),
  nature_importee  text not null check (nature_importee in ('compte', 'journal')),
  nom_de_fichier   text,
  empreinte        text,
  cree_par         uuid not null default auth.uid(),
  par_nom          text,
  cree_le          timestamptz not null default now(),
  unique nulls not distinct (tenant_id, client_tenant_id, logiciel, version)
);

comment on table collab.referentiels_importes is
  'Une version du plan d''un logiciel comptable, importée pour tous les clients (sans client) '
  'ou pour un dossier (14 décembre 2026). En ajout seul ; écrit par '
  'public.referentiel_importer.';

create index referentiels_importes_client_idx on collab.referentiels_importes (client_tenant_id);
create index referentiels_importes_logiciel_idx on collab.referentiels_importes (logiciel);

create table collab.elements_des_referentiels (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references identity.organizations (id),
  referentiel_id uuid not null references collab.referentiels_importes (id),
  nature         text not null check (nature in ('compte', 'journal')),
  code           text not null check (length(btrim(code)) between 1 and 40),
  libelle        text not null default '',
  type           text not null default '',
  unique (referentiel_id, nature, code)
);

comment on table collab.elements_des_referentiels is
  'Les comptes et les journaux d''une version du plan d''un logiciel (14 décembre 2026). En '
  'ajout seul.';

create index elements_des_referentiels_tenant_idx on collab.elements_des_referentiels (tenant_id);

-- --- 3. Les codes choisis ----------------------------------------------------------------------

create table collab.correspondances (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references identity.organizations (id),
  referentiel_id uuid not null references collab.referentiels_importes (id),
  nature         text not null check (nature in ('compte', 'journal')),
  code_malica    text not null check (length(btrim(code_malica)) between 1 and 40),
  code_logiciel  text not null,
  cree_par       uuid not null default auth.uid(),
  par_nom        text,
  cree_le        timestamptz not null default now(),
  foreign key (referentiel_id, nature, code_logiciel)
    references collab.elements_des_referentiels (referentiel_id, nature, code)
);

comment on table collab.correspondances is
  'Le code du logiciel qu''une équipe choisit pour un code de Malica, dans une version du '
  'plan importé (14 décembre 2026). En ajout seul : la plus récente fait foi ; écrit par '
  'public.correspondance_choisir.';

create index correspondances_code_idx
  on collab.correspondances (referentiel_id, nature, code_malica, cree_le desc);
create index correspondances_tenant_idx on collab.correspondances (tenant_id);

-- Les quatre tables : ajout seul, RLS par le cabinet, écrites par les portes.
do $$
declare
  t text;
begin
  foreach t in array array['logiciels_choisis', 'referentiels_importes',
                           'elements_des_referentiels', 'correspondances'] loop
    execute format('create trigger %I before update or delete on collab.%I '
                   'for each row execute function app.deny_mutation()', t || '_ajout_seulement', t);
    execute format('alter table collab.%I enable row level security', t);
    execute format('alter table collab.%I force row level security', t);
    execute format('revoke all on table collab.%I from public, anon', t);
    execute format('grant select on table collab.%I to authenticated', t);
    execute format('create policy %I on collab.%I for select to authenticated '
                   'using (tenant_id in (select app.member_orgs()) or (select app.is_platform()))',
                   t || '_sel', t);
    execute format('create trigger service_hors_perimetre before insert or update or delete '
                   'on collab.%I for each statement execute function app.service_hors_perimetre()', t);
    execute format('create policy service_hors_perimetre on collab.%I as restrictive '
                   'for select to authenticated using ((select app.service()) is null)', t);
    execute format('create trigger une_societe_archivee_ne_s_ecrit_plus before insert or update '
                   'or delete on collab.%I for each row execute function '
                   'app.une_societe_archivee_ne_s_ecrit_plus()', t);
    execute format('create policy %I on collab.%I for insert to authenticated '
                   'with check (tenant_id in (select app.member_orgs()))', t || '_ins', t);
    execute format('grant insert on collab.%I to portier', t);
  end loop;
end
$$;

-- --- 4. La résolution --------------------------------------------------------------------------

/*
 * Le mode du plan au jour dit : 'un' (un seul plan, `logiciel` le dit), 'par_client', ou rien
 * tant que le Responsable n'a pas choisi.
 */
create or replace function app.mode_du_plan(p_cabinet uuid, p_jour date)
returns table (mode text, logiciel text, effet_le date)
language sql
stable
set search_path = ''
as $$
  select case when c.logiciel is null then 'par_client' else 'un' end, c.logiciel, c.effet_le
    from collab.logiciels_choisis c
   where c.tenant_id = p_cabinet and c.client_tenant_id is null and c.effet_le <= p_jour
   order by c.effet_le desc, c.cree_le desc, c.id desc
   limit 1
$$;

/*
 * Le logiciel d'un dossier au jour dit, et la portée de son plan : le client, ou rien (le
 * plan unique de tous les clients).
 */
create or replace function app.logiciel_du_dossier(p_cabinet uuid, p_client uuid, p_jour date)
returns table (logiciel text, portee uuid)
language sql
stable
set search_path = ''
as $$
  with m as (select * from app.mode_du_plan(p_cabinet, p_jour))
  select m.logiciel, null::uuid from m where m.mode = 'un'
  union all
  select * from (
    select c.logiciel, p_client
      from collab.logiciels_choisis c
     where c.tenant_id = p_cabinet and c.client_tenant_id = p_client and c.effet_le <= p_jour
       and not exists (select 1 from m where m.mode = 'un')
     order by c.effet_le desc, c.cree_le desc, c.id desc
     limit 1) d
$$;

/* La dernière version du plan importé pour une portée et un logiciel. */
create or replace function app.referentiel_courant(p_cabinet uuid, p_portee uuid, p_logiciel text)
returns uuid
language sql
stable
set search_path = ''
as $$
  select r.id from collab.referentiels_importes r
   where r.tenant_id = p_cabinet and r.client_tenant_id is not distinct from p_portee
     and r.logiciel = p_logiciel
   order by r.version desc
   limit 1
$$;

/* Les codes du logiciel qui peuvent traduire un code de Malica : le rapprochement, sans choix. */
create or replace function app.candidats_du_code(p_referentiel uuid, p_nature text, p_code text)
returns setof text
language sql
stable
set search_path = ''
as $$
  select e.code from collab.elements_des_referentiels e
   where e.referentiel_id = p_referentiel and e.nature = p_nature
     and case when p_nature = 'compte' then e.code like p_code || '%'
              else (select t.nature
                      from collab.referentiels_importes r
                      join ref.types_de_journal_lus t
                        on t.logiciel = r.logiciel and t.libelle = lower(btrim(e.type))
                     where r.id = p_referentiel)
                   = (select j.nature from ref.journals j where j.code = p_code) end
   order by e.code
$$;

/*
 * Le code du logiciel pour un code de Malica, et d'où il vient : 'choisi' par l'équipe, 'meme'
 * code dans le logiciel, 'unique' candidat. Rien quand il faut choisir.
 */
create or replace function app.code_traduit(p_referentiel uuid, p_nature text, p_code text)
returns table (code text, origine text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_code text;
  v_n    integer;
begin
  select c.code_logiciel into v_code from collab.correspondances c
   where c.referentiel_id = p_referentiel and c.nature = p_nature and c.code_malica = p_code
   order by c.cree_le desc, c.id desc limit 1;
  if v_code is not null then
    return query select v_code, 'choisi'::text;
    return;
  end if;
  if exists (select 1 from collab.elements_des_referentiels e
              where e.referentiel_id = p_referentiel and e.nature = p_nature
                and e.code = p_code) then
    return query select p_code, 'meme'::text;
    return;
  end if;
  select min(x), count(*) into v_code, v_n from app.candidats_du_code(p_referentiel, p_nature, p_code) x;
  if v_n = 1 then
    return query select v_code, 'unique'::text;
  end if;
end
$$;

/*
 * Les traductions d'un ensemble de codes (journaux et comptes) dans un référentiel :
 * { "journal": {"ACH": "BILL"}, "compte": {"601": "601000"}, "manquants": [...] }.
 */
create or replace function app.traductions(p_referentiel uuid, p_journaux text[], p_comptes text[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  with codes as (
    select 'journal'::text as nature, j as code from unnest(p_journaux) j
    union
    select 'compte', c from unnest(p_comptes) c),
  t as (
    select c.nature, c.code, (select x.code from app.code_traduit(p_referentiel, c.nature, c.code) x) as traduit
      from codes c)
  select jsonb_build_object(
    'journal', coalesce((select jsonb_object_agg(t.code, t.traduit) from t
                          where t.nature = 'journal' and t.traduit is not null), '{}'::jsonb),
    'compte', coalesce((select jsonb_object_agg(t.code, t.traduit) from t
                         where t.nature = 'compte' and t.traduit is not null), '{}'::jsonb),
    'manquants', coalesce((select jsonb_agg(jsonb_build_object('nature', t.nature, 'code', t.code)
                                            order by t.nature desc, t.code)
                             from t where t.traduit is null), '[]'::jsonb))
$$;

/*
 * Les traductions d'un lot : le logiciel du dossier au dernier jour du lot, son référentiel
 * courant, et la traduction de chaque journal et compte de ses écritures. Rien (null) quand
 * le dossier n'a ni logiciel ni plan importé.
 */
create or replace function app.traductions_du_lot(
  p_cabinet uuid, p_client uuid, p_au date, p_ecritures uuid[])
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_logiciel text;
  v_portee   uuid;
  v_ref      uuid;
begin
  select l.logiciel, l.portee into v_logiciel, v_portee
    from app.logiciel_du_dossier(p_cabinet, p_client, p_au) l;
  if v_logiciel is null then
    return null;
  end if;
  v_ref := app.referentiel_courant(p_cabinet, v_portee, v_logiciel);
  if v_ref is null then
    return jsonb_build_object('logiciel', v_logiciel, 'referentiel', null);
  end if;
  return jsonb_build_object('logiciel', v_logiciel, 'referentiel', v_ref)
         || app.traductions(
              v_ref,
              array(select distinct e.journal from socle.ecritures e
                     where e.id = any(p_ecritures) and e.tenant_id = p_client),
              array(select distinct l.account_code from socle.ecriture_lignes l
                     where l.ecriture_id = any(p_ecritures) and l.tenant_id = p_client));
end
$$;

revoke all on function app.mode_du_plan(uuid, date) from public, anon;
revoke all on function app.logiciel_du_dossier(uuid, uuid, date) from public, anon;
revoke all on function app.referentiel_courant(uuid, uuid, text) from public, anon;
revoke all on function app.candidats_du_code(uuid, text, text) from public, anon;
revoke all on function app.code_traduit(uuid, text, text) from public, anon;
revoke all on function app.traductions(uuid, text[], text[]) from public, anon;
revoke all on function app.traductions_du_lot(uuid, uuid, date, uuid[]) from public, anon;
grant execute on function app.mode_du_plan(uuid, date) to portier;
grant execute on function app.logiciel_du_dossier(uuid, uuid, date) to portier;
grant execute on function app.referentiel_courant(uuid, uuid, text) to portier;
grant execute on function app.candidats_du_code(uuid, text, text) to portier;
grant execute on function app.code_traduit(uuid, text, text) to portier;
grant execute on function app.traductions(uuid, text[], text[]) to portier;
grant execute on function app.traductions_du_lot(uuid, uuid, date, uuid[]) to portier;

/*
 * Qui règle une portée : le plan de tous les clients, le Responsable (droit de paramétrer) ;
 * le plan d'un dossier, l'équipe qui exporte ce dossier (le mandat actif, comme les lots).
 */
create or replace function app.exiger_la_portee_du_plan(p_cabinet uuid, p_client uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if auth.uid() is null or p_cabinet is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  if p_client is null then
    if not app.a_le_droit(p_cabinet, 'cabinet.parametrer') then
      raise exception 'refus.logiciel.reserve' using errcode = '42501';
    end if;
  elsif p_client not in (select app.export_mandats(p_cabinet, p_client)) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;
end
$$;

revoke all on function app.exiger_la_portee_du_plan(uuid, uuid) from public, anon;
grant execute on function app.exiger_la_portee_du_plan(uuid, uuid) to portier;

-- --- 5. Les portes -----------------------------------------------------------------------------

/*
 * Choisit le mode du plan (sans client : un logiciel pour tous, ou rien pour un plan par
 * client) ou le logiciel d'un dossier, à partir d'un jour. Un dossier ne choisit pas son
 * logiciel quand le plan est unique.
 */
create or replace function public.logiciel_choisir(
  p_cabinet uuid, p_client uuid, p_logiciel text, p_effet date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.exiger_la_portee_du_plan(p_cabinet, p_client);
  if p_effet is null
     or (p_logiciel is not null
         and p_logiciel not in (select l.code from ref.logiciels_comptables l))
     or (p_client is not null and p_logiciel is null) then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  if p_client is not null
     and exists (select 1 from app.mode_du_plan(p_cabinet, p_effet) m where m.mode = 'un') then
    raise exception 'refus.logiciel.plan_unique' using errcode = '42501';
  end if;

  insert into collab.logiciels_choisis (tenant_id, client_tenant_id, logiciel, effet_le, par_nom)
  values (p_cabinet, p_client, p_logiciel, p_effet, app.nom_au_moment(auth.uid()))
  returning id into v_id;

  insert into audit.event_log
    (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'logiciel.choisi', 'collab', 'logiciels_choisis', v_id,
          jsonb_build_object('client', p_client, 'logiciel', p_logiciel, 'effet', p_effet));
  return v_id;
end
$$;

alter function public.logiciel_choisir(uuid, uuid, text, date) owner to portier;
revoke all on function public.logiciel_choisir(uuid, uuid, text, date) from public, anon;
grant execute on function public.logiciel_choisir(uuid, uuid, text, date) to authenticated;

/*
 * Importe les comptes ou les journaux du logiciel de la portée (le dernier choisi) : une
 * nouvelle version du plan, qui reprend de la précédente l'autre nature et les codes choisis
 * dont la cible existe encore. `p_elements` : [{ "code", "libelle", "type" }, …].
 */
create or replace function public.referentiel_importer(
  p_cabinet uuid, p_client uuid, p_nature text, p_elements jsonb, p_nom_de_fichier text,
  p_empreinte text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_logiciel  text;
  v_precedent uuid;
  v_version   integer;
  v_id        uuid;
  v_nom       text;
  v_comptes   integer;
  v_journaux  integer;
begin
  perform app.exiger_la_portee_du_plan(p_cabinet, p_client);
  select c.logiciel into v_logiciel from collab.logiciels_choisis c
   where c.tenant_id = p_cabinet and c.client_tenant_id is not distinct from p_client
   order by c.cree_le desc, c.id desc limit 1;
  if v_logiciel is null then
    raise exception 'refus.logiciel.absent' using errcode = '22023';
  end if;
  if p_nature is null or p_nature not in ('compte', 'journal')
     or p_elements is null or jsonb_typeof(p_elements) <> 'array'
     or jsonb_array_length(p_elements) = 0 or jsonb_array_length(p_elements) > 20000
     or exists (select 1 from jsonb_array_elements(p_elements) x
                 where jsonb_typeof(x) <> 'object'
                    or length(btrim(coalesce(x ->> 'code', ''))) not between 1 and 40
                    or length(coalesce(x ->> 'libelle', '')) > 200
                    or length(coalesce(x ->> 'type', '')) > 80)
     or (select count(distinct btrim(x ->> 'code')) from jsonb_array_elements(p_elements) x)
        <> jsonb_array_length(p_elements) then
    raise exception 'refus.referentiel.fichier' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'collab.referentiels_importes:' || p_cabinet::text || ':' || coalesce(p_client::text, ''), 0));
  v_precedent := app.referentiel_courant(p_cabinet, p_client, v_logiciel);
  select coalesce(max(r.version), 0) + 1 into v_version from collab.referentiels_importes r
   where r.tenant_id = p_cabinet and r.client_tenant_id is not distinct from p_client
     and r.logiciel = v_logiciel;
  v_nom := app.nom_au_moment(auth.uid());
  -- Les comptes de la version : la nature importée, et l'autre reprise de la précédente.
  select case when p_nature = 'compte' then jsonb_array_length(p_elements)
              else (select count(*) from collab.elements_des_referentiels e
                     where e.referentiel_id = v_precedent and e.nature = 'compte') end,
         case when p_nature = 'journal' then jsonb_array_length(p_elements)
              else (select count(*) from collab.elements_des_referentiels e
                     where e.referentiel_id = v_precedent and e.nature = 'journal') end
    into v_comptes, v_journaux;

  insert into collab.referentiels_importes
    (tenant_id, client_tenant_id, logiciel, version, comptes, journaux, nature_importee,
     nom_de_fichier, empreinte, par_nom)
  values (p_cabinet, p_client, v_logiciel, v_version, v_comptes, v_journaux, p_nature,
          nullif(btrim(coalesce(p_nom_de_fichier, '')), ''), p_empreinte, v_nom)
  returning id into v_id;

  insert into collab.elements_des_referentiels (tenant_id, referentiel_id, nature, code, libelle, type)
  select p_cabinet, v_id, p_nature, btrim(x ->> 'code'), btrim(coalesce(x ->> 'libelle', '')),
         btrim(coalesce(x ->> 'type', ''))
    from jsonb_array_elements(p_elements) x;
  insert into collab.elements_des_referentiels (tenant_id, referentiel_id, nature, code, libelle, type)
  select p_cabinet, v_id, e.nature, e.code, e.libelle, e.type
    from collab.elements_des_referentiels e
   where e.referentiel_id = v_precedent and e.nature <> p_nature;

  insert into collab.correspondances
    (tenant_id, referentiel_id, nature, code_malica, code_logiciel, cree_par, par_nom)
  select p_cabinet, v_id, d.nature, d.code_malica, d.code_logiciel, d.cree_par, d.par_nom
    from (select distinct on (c.nature, c.code_malica) c.*
            from collab.correspondances c
           where c.referentiel_id = v_precedent
           order by c.nature, c.code_malica, c.cree_le desc, c.id desc) d
   where exists (select 1 from collab.elements_des_referentiels e
                  where e.referentiel_id = v_id and e.nature = d.nature
                    and e.code = d.code_logiciel);

  insert into audit.event_log
    (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'referentiel.importe', 'collab', 'referentiels_importes', v_id,
          jsonb_build_object('client', p_client, 'logiciel', v_logiciel, 'version', v_version,
                             'nature', p_nature, 'elements', jsonb_array_length(p_elements),
                             'comptes', v_comptes, 'journaux', v_journaux,
                             'empreinte', p_empreinte));
  return jsonb_build_object('id', v_id, 'version', v_version, 'logiciel', v_logiciel,
                            'comptes', v_comptes, 'journaux', v_journaux,
                            'nomDeFichier', nullif(btrim(coalesce(p_nom_de_fichier, '')), ''),
                            'parNom', v_nom, 'creeLe', now());
end
$$;

alter function public.referentiel_importer(uuid, uuid, text, jsonb, text, text) owner to portier;
revoke all on function public.referentiel_importer(uuid, uuid, text, jsonb, text, text)
  from public, anon;
grant execute on function public.referentiel_importer(uuid, uuid, text, jsonb, text, text)
  to authenticated;

/* Choisit le code du logiciel d'un code de Malica, dans la version courante d'un plan. */
create or replace function public.correspondance_choisir(
  p_referentiel uuid, p_nature text, p_code_malica text, p_code_logiciel text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref collab.referentiels_importes;
begin
  select * into v_ref from collab.referentiels_importes r where r.id = p_referentiel;
  if v_ref.id is null or v_ref.tenant_id not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.referentiel' using errcode = '42501';
  end if;
  perform app.exiger_la_portee_du_plan(v_ref.tenant_id, v_ref.client_tenant_id);
  if app.referentiel_courant(v_ref.tenant_id, v_ref.client_tenant_id, v_ref.logiciel)
     <> p_referentiel then
    raise exception 'refus.referentiel.ancien' using errcode = '22023';
  end if;
  if p_nature is null or p_nature not in ('compte', 'journal')
     or length(btrim(coalesce(p_code_malica, ''))) = 0
     or (p_nature = 'journal'
         and p_code_malica not in (select j.code from ref.journals j))
     or (p_nature = 'compte'
         and not exists (select 1 from public.plan_comptable_v a
                          where a.account_code = p_code_malica
                            and (a.tenant_id is null or a.tenant_id = v_ref.tenant_id))) then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  if not exists (select 1 from collab.elements_des_referentiels e
                  where e.referentiel_id = p_referentiel and e.nature = p_nature
                    and e.code = p_code_logiciel) then
    raise exception 'refus.introuvable.code_du_logiciel' using errcode = '22023';
  end if;

  insert into collab.correspondances
    (tenant_id, referentiel_id, nature, code_malica, code_logiciel, par_nom)
  values (v_ref.tenant_id, p_referentiel, p_nature, p_code_malica, p_code_logiciel,
          app.nom_au_moment(auth.uid()));

  insert into audit.event_log
    (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_ref.tenant_id, auth.uid(), 'correspondance.choisie', 'collab',
          'referentiels_importes', p_referentiel,
          jsonb_build_object('nature', p_nature, 'malica', p_code_malica,
                             'logiciel', p_code_logiciel));
end
$$;

alter function public.correspondance_choisir(uuid, text, text, text) owner to portier;
revoke all on function public.correspondance_choisir(uuid, text, text, text) from public, anon;
grant execute on function public.correspondance_choisir(uuid, text, text, text) to authenticated;

-- --- 6. La lecture -----------------------------------------------------------------------------

/*
 * Le plan d'une portée tel que l'écran le montre : le mode, le logiciel et ses choix datés,
 * la version courante du plan importé, et chaque code de Malica en face de sa traduction. Les
 * codes sont ceux qu'emploient les écritures comptabilisées et transmises de la portée (un
 * dossier, ou tous les mandats), et tous les journaux.
 */
create or replace function public.plan_du_logiciel_lire(p_cabinet uuid, p_client uuid, p_jour date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mode     record;
  v_logiciel text;
  v_portee   uuid;
  v_ref      collab.referentiels_importes;
  v_mandats  uuid[];
begin
  if auth.uid() is null or p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;
  v_mandats := array(select app.export_mandats(p_cabinet, p_client));
  select * into v_mode from app.mode_du_plan(p_cabinet, p_jour);
  if p_client is null then
    select c.logiciel into v_logiciel from collab.logiciels_choisis c
     where c.tenant_id = p_cabinet and c.client_tenant_id is null
     order by c.cree_le desc, c.id desc limit 1;
    v_portee := null;
  else
    select l.logiciel, l.portee into v_logiciel, v_portee
      from app.logiciel_du_dossier(p_cabinet, p_client, p_jour) l;
    if v_logiciel is null then
      -- Un logiciel choisi pour plus tard : la portée est déjà le dossier.
      select c.logiciel, p_client into v_logiciel, v_portee from collab.logiciels_choisis c
       where c.tenant_id = p_cabinet and c.client_tenant_id = p_client
       order by c.cree_le desc, c.id desc limit 1;
    end if;
  end if;
  if v_logiciel is not null then
    select * into v_ref from collab.referentiels_importes r
     where r.id = app.referentiel_courant(p_cabinet, v_portee, v_logiciel);
  end if;

  return jsonb_build_object(
    'mode', v_mode.mode,
    'logicielDuPlan', v_mode.logiciel,
    'logiciel', v_logiciel,
    'portee', v_portee,
    'choix', coalesce((
      select jsonb_agg(jsonb_build_object('logiciel', c.logiciel, 'effetLe', c.effet_le,
                                          'parNom', c.par_nom, 'creeLe', c.cree_le)
                       order by c.cree_le desc, c.id desc)
        from collab.logiciels_choisis c
       where c.tenant_id = p_cabinet and c.client_tenant_id is not distinct from p_client),
      '[]'::jsonb),
    'referentiel', case when v_ref.id is null then null else jsonb_build_object(
      'id', v_ref.id, 'version', v_ref.version, 'logiciel', v_ref.logiciel,
      'comptes', v_ref.comptes, 'journaux', v_ref.journaux,
      'nomDeFichier', v_ref.nom_de_fichier, 'parNom', v_ref.par_nom, 'creeLe', v_ref.cree_le)
      end,
    'codes', case when v_ref.id is null then '[]'::jsonb else coalesce((
      with codes as (
        select 'journal'::text as nature, j.code, j.libelle, j.nature as nature_de_journal
          from ref.journals j
        union all
        select 'compte', u.code,
               coalesce((select a.label from public.plan_comptable_v a
                          where a.account_code = u.code
                            and (a.tenant_id is null or a.tenant_id = p_cabinet)
                          order by a.tenant_id nulls last limit 1), ''), null
          from (select distinct l.account_code as code
                  from socle.ecritures e
                  join socle.ecriture_lignes l on l.ecriture_id = e.id and l.tenant_id = e.tenant_id
                 where e.tenant_id = any(v_mandats) and e.status = 'booked'
                   and e.vis = 'partage'::app.vis_t) u)
      select jsonb_agg(jsonb_build_object(
               'nature', c.nature, 'code', c.code, 'libelle', c.libelle,
               'natureDeJournal', c.nature_de_journal,
               'traduit', t.code, 'origine', t.origine,
               'libelleTraduit', (select e.libelle from collab.elements_des_referentiels e
                                   where e.referentiel_id = v_ref.id and e.nature = c.nature
                                     and e.code = t.code),
               'candidats', coalesce((
                 select jsonb_agg(jsonb_build_object('code', e.code, 'libelle', e.libelle)
                                  order by e.code)
                   from collab.elements_des_referentiels e
                  where e.referentiel_id = v_ref.id and e.nature = c.nature
                    and e.code in (select app.candidats_du_code(v_ref.id, c.nature, c.code))),
                 '[]'::jsonb))
             order by c.nature desc, c.code)
        from codes c
        left join lateral (select x.code, x.origine
                             from app.code_traduit(v_ref.id, c.nature, c.code) x) t on true),
      '[]'::jsonb) end);
end
$$;

alter function public.plan_du_logiciel_lire(uuid, uuid, date) owner to portier;
revoke all on function public.plan_du_logiciel_lire(uuid, uuid, date) from public, anon;
grant execute on function public.plan_du_logiciel_lire(uuid, uuid, date) to authenticated;

/* Les éléments d'une version du plan importé, d'une nature : la liste où l'on choisit. */
create view public.elements_des_referentiels_v with (security_invoker = true) as
select e.referentiel_id, e.tenant_id, e.nature, e.code, e.libelle, e.type
  from collab.elements_des_referentiels e;
revoke all on public.elements_des_referentiels_v from public, anon;
grant select on public.elements_des_referentiels_v to authenticated;

/*
 * Les traductions d'un lot avant sa génération : l'API construit le fichier avec elles, la
 * porte les recalcule sous verrou et refuse tout écart.
 */
create or replace function public.traductions_du_lot_lire(
  p_cabinet uuid, p_client uuid, p_au date, p_ecritures uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_client is null or p_client not in (select app.export_mandats(p_cabinet, p_client)) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;
  return app.traductions_du_lot(p_cabinet, p_client, p_au, p_ecritures);
end
$$;

alter function public.traductions_du_lot_lire(uuid, uuid, date, uuid[]) owner to portier;
revoke all on function public.traductions_du_lot_lire(uuid, uuid, date, uuid[]) from public, anon;
grant execute on function public.traductions_du_lot_lire(uuid, uuid, date, uuid[]) to authenticated;

/*
 * Le logiciel de chaque dossier suivi, au jour dit : les pastilles des clients le montrent
 * (Odoo, Sage), d'une seule lecture. Un dossier sans logiciel rend `null`.
 */
create or replace function public.logiciels_des_dossiers_lire(p_cabinet uuid, p_jour date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'client', m.client,
             'logiciel', (select l.logiciel from app.logiciel_du_dossier(p_cabinet, m.client, p_jour) l))
           order by m.client)
      from (select distinct x as client from app.export_mandats(p_cabinet, null) x) m), '[]'::jsonb);
end
$$;

alter function public.logiciels_des_dossiers_lire(uuid, date) owner to portier;
revoke all on function public.logiciels_des_dossiers_lire(uuid, date) from public, anon;
grant execute on function public.logiciels_des_dossiers_lire(uuid, date) to authenticated;

-- --- 7. Le lot fige son référentiel et ses traductions ----------------------------------------

alter table collab.lots_d_ecritures
  add column referentiel_id uuid references collab.referentiels_importes (id),
  add column traductions jsonb,
  add constraint lots_d_ecritures_traductions_check
    check ((referentiel_id is null) = (traductions is null));
create index lots_d_ecritures_referentiel_idx on collab.lots_d_ecritures (referentiel_id);

/*
 * Inscrit le fichier d'un lot (voir 20261231669000). Au format du logiciel, quand le dossier a
 * un logiciel, le format doit être celui de ce logiciel, son plan doit être importé et chaque
 * code doit se traduire : le lot fige alors la version du plan et ses traductions.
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
  v_trad   jsonb;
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

  if v_def is not null then
    v_trad := app.traductions_du_lot(p_cabinet, p_client, p_au, p_ecritures);
    if v_trad is not null then
      if v_def ->> 'logiciel' <> v_trad ->> 'logiciel' then
        raise exception 'refus.lot.format_du_logiciel' using errcode = '22023';
      end if;
      if v_trad -> 'referentiel' = 'null'::jsonb then
        raise exception 'refus.lot.plan_absent' using errcode = '22023';
      end if;
      if jsonb_array_length(v_trad -> 'manquants') > 0 then
        raise exception 'refus.lot.code_non_traduit' using errcode = '22023';
      end if;
    end if;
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
                                       format_d_import_id, definition, par_nom,
                                       referentiel_id, traductions)
  values (p_cabinet, p_client, v_export, v_numero, p_format_d_import, v_def, v_nom,
          (v_trad ->> 'referentiel')::uuid,
          case when v_trad is not null then v_trad - 'manquants' end)
  returning id into v_lot;

  insert into audit.event_log
    (tenant_id, actor, action, object_schema, object_table, object_id, pack_version_id, payload)
  values (p_cabinet, auth.uid(), 'lot.genere', 'collab', 'lots_d_ecritures', v_lot, p_pack,
          jsonb_build_object('numero', v_numero, 'client', p_client, 'format', p_format,
                             'ecritures', cardinality(p_ecritures), 'lignes', p_lignes,
                             'empreinte', p_empreinte, 'export', v_export,
                             'referentiel', v_trad ->> 'referentiel'));

  return jsonb_build_object('lot', v_lot, 'export', v_export, 'numero', v_numero,
                            'definition', v_def,
                            'traductions', case when v_trad is not null then v_trad - 'manquants' end);
end
$$;

-- La vue du lot dit son logiciel et la version du plan qu'il a suivie.
create or replace view public.lots_d_ecritures_v with (security_invoker = true) as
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
            else 'partielle' end as statut,
       l.referentiel_id,
       l.traductions,
       r.logiciel,
       r.version as version_du_plan
  from collab.lots_d_ecritures l
  join collab.exports x on x.id = l.export_id
  left join collab.referentiels_importes r on r.id = l.referentiel_id
  left join lateral (
         select i.lot_id,
                count(*) filter (where i.accepte)::integer as acceptees,
                count(*) filter (where not i.accepte)::integer as rejetees,
                max(i.constate_le) as constate_le
           from collab.imports_de_lots i
          where i.lot_id = l.id
          group by i.lot_id) i on true;

/* Les colonnes du fichier des contacts d'un logiciel, dans l'ordre. */
create view public.colonnes_des_contacts_v with (security_invoker = true) as
select c.logiciel, c.rang, c.entete, c.champ, c.valeur from ref.colonnes_des_contacts c;
revoke all on public.colonnes_des_contacts_v from public, anon;
grant select on public.colonnes_des_contacts_v to authenticated;

commit;
