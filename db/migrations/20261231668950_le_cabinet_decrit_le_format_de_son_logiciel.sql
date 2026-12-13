-- L'équipe comptable décrit le format d'import de son logiciel (Sage, Odoo, autre).
--
-- Décision du dirigeant (13 décembre 2026) : les colonnes d'un import Sage ou Odoo ne sont
-- pas supposées ni livrées pré-remplies. Elles varient selon la version et le paramétrage de
-- chaque logiciel (« format paramétrable » de Sage, modèle d'import d'Odoo). L'équipe les
-- décrit une fois, d'après le modèle de son propre logiciel : séparateur, décimale, format de
-- date, ligne d'en-tête, et l'ordre des colonnes, chacune liée à un champ de l'écriture.
-- Les lots d'écritures sortent ensuite dans ce format (`public.lot_ecritures_generer`).
--
-- Ce que ce fichier pose :
--   1. `ref.champs_d_import` : les champs d'une écriture qu'un format peut placer, et leur
--      niveau (l'écriture ou la ligne), libellés en fr, en et ar.
--   2. `parametrage.formats_d_import` : les formats du cabinet.
--   3. Les portes `public.format_d_import_enregistrer` et `public.format_d_import_archiver`,
--      à qui a le droit de paramétrer (`cabinet.parametrer`).

begin;

-- --- 1. Les champs qu'un format place -----------------------------------------------------------

create table ref.champs_d_import (
  code   text primary key,
  -- « ecriture » : le même pour toutes les lignes d'une écriture (un import qui ne l'écrit
  -- qu'à la première ligne le laisse vide ensuite) ; « ligne » : propre à chaque ligne.
  niveau text not null check (niveau in ('ecriture', 'ligne', 'aucun')),
  rang   integer not null unique
);

comment on table ref.champs_d_import is
  'Les champs d''une écriture qu''un format d''import place en colonne (13 décembre 2026) ; '
  'libellés dans ref.labels, ns champ_d_import.';

insert into ref.champs_d_import (code, niveau, rang) values
  ('journal', 'ecriture', 10),
  ('journal_libelle', 'ecriture', 20),
  ('numero', 'ecriture', 30),
  ('date', 'ecriture', 40),
  ('piece', 'ecriture', 50),
  ('date_piece', 'ecriture', 60),
  ('libelle', 'ecriture', 70),
  ('compte', 'ligne', 80),
  ('compte_libelle', 'ligne', 90),
  ('tiers_num', 'ligne', 100),
  ('tiers_lib', 'ligne', 110),
  ('libelle_ligne', 'ligne', 120),
  ('debit', 'ligne', 130),
  ('credit', 'ligne', 140),
  ('code_taxe', 'ligne', 150),
  ('devise', 'ligne', 160),
  ('vide', 'aucun', 170);

insert into ref.labels (ns, key, locale, value) values
  ('champ_d_import', 'journal', 'fr', 'Code journal'),
  ('champ_d_import', 'journal', 'en', 'Journal code'),
  ('champ_d_import', 'journal', 'ar', 'رمز اليومية'),
  ('champ_d_import', 'journal_libelle', 'fr', 'Libellé du journal'),
  ('champ_d_import', 'journal_libelle', 'en', 'Journal name'),
  ('champ_d_import', 'journal_libelle', 'ar', 'تسمية اليومية'),
  ('champ_d_import', 'numero', 'fr', 'Numéro d''écriture'),
  ('champ_d_import', 'numero', 'en', 'Entry number'),
  ('champ_d_import', 'numero', 'ar', 'رقم القيد'),
  ('champ_d_import', 'date', 'fr', 'Date d''écriture'),
  ('champ_d_import', 'date', 'en', 'Entry date'),
  ('champ_d_import', 'date', 'ar', 'تاريخ القيد'),
  ('champ_d_import', 'piece', 'fr', 'Référence de la pièce'),
  ('champ_d_import', 'piece', 'en', 'Document reference'),
  ('champ_d_import', 'piece', 'ar', 'مرجع الوثيقة'),
  ('champ_d_import', 'date_piece', 'fr', 'Date de la pièce'),
  ('champ_d_import', 'date_piece', 'en', 'Document date'),
  ('champ_d_import', 'date_piece', 'ar', 'تاريخ الوثيقة'),
  ('champ_d_import', 'libelle', 'fr', 'Libellé de l''écriture'),
  ('champ_d_import', 'libelle', 'en', 'Entry label'),
  ('champ_d_import', 'libelle', 'ar', 'تسمية القيد'),
  ('champ_d_import', 'compte', 'fr', 'Compte général'),
  ('champ_d_import', 'compte', 'en', 'General account'),
  ('champ_d_import', 'compte', 'ar', 'الحساب العام'),
  ('champ_d_import', 'compte_libelle', 'fr', 'Libellé du compte'),
  ('champ_d_import', 'compte_libelle', 'en', 'Account name'),
  ('champ_d_import', 'compte_libelle', 'ar', 'تسمية الحساب'),
  ('champ_d_import', 'tiers_num', 'fr', 'Compte tiers (matricule)'),
  ('champ_d_import', 'tiers_num', 'en', 'Third-party account (tax ID)'),
  ('champ_d_import', 'tiers_num', 'ar', 'حساب الطرف (المعرف الجبائي)'),
  ('champ_d_import', 'tiers_lib', 'fr', 'Nom du tiers'),
  ('champ_d_import', 'tiers_lib', 'en', 'Third-party name'),
  ('champ_d_import', 'tiers_lib', 'ar', 'اسم الطرف'),
  ('champ_d_import', 'libelle_ligne', 'fr', 'Libellé de la ligne'),
  ('champ_d_import', 'libelle_ligne', 'en', 'Line label'),
  ('champ_d_import', 'libelle_ligne', 'ar', 'تسمية السطر'),
  ('champ_d_import', 'debit', 'fr', 'Débit'),
  ('champ_d_import', 'debit', 'en', 'Debit'),
  ('champ_d_import', 'debit', 'ar', 'مدين'),
  ('champ_d_import', 'credit', 'fr', 'Crédit'),
  ('champ_d_import', 'credit', 'en', 'Credit'),
  ('champ_d_import', 'credit', 'ar', 'دائن'),
  ('champ_d_import', 'code_taxe', 'fr', 'Code taxe'),
  ('champ_d_import', 'code_taxe', 'en', 'Tax code'),
  ('champ_d_import', 'code_taxe', 'ar', 'رمز الأداء'),
  ('champ_d_import', 'devise', 'fr', 'Devise'),
  ('champ_d_import', 'devise', 'en', 'Currency'),
  ('champ_d_import', 'devise', 'ar', 'العملة'),
  ('champ_d_import', 'vide', 'fr', 'Colonne vide'),
  ('champ_d_import', 'vide', 'en', 'Empty column'),
  ('champ_d_import', 'vide', 'ar', 'عمود فارغ');

alter table ref.champs_d_import enable row level security;
alter table ref.champs_d_import force row level security;
revoke all on table ref.champs_d_import from public, anon;
grant select on table ref.champs_d_import to authenticated;
create policy champs_d_import_sel on ref.champs_d_import for select to authenticated using (true);

create view public.champs_d_import_v with (security_invoker = true) as
select c.code, c.niveau, c.rang from ref.champs_d_import c;
revoke all on public.champs_d_import_v from public, anon;
grant select on public.champs_d_import_v to authenticated;

-- --- 2. Les formats du cabinet ------------------------------------------------------------------

create table parametrage.formats_d_import (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references identity.organizations (id),
  libelle           text not null check (length(btrim(libelle)) between 1 and 80),
  logiciel          text not null check (logiciel in ('sage', 'odoo', 'autre')),
  separateur        text not null check (separateur in (';', ',', '|', 'tab')),
  decimale          text not null check (decimale in ('.', ',')),
  format_date       text not null check (format_date in ('AAAAMMJJ', 'JJMMAAAA', 'JJ/MM/AAAA',
                                                         'AAAA-MM-JJ', 'JJ/MM/AA')),
  entete            boolean not null,
  -- Les champs de niveau « ecriture » ne s'écrivent qu'à la première ligne de l'écriture.
  ecriture_une_fois boolean not null,
  -- [{ "entete": "Code journal", "champ": "journal" }, …], dans l'ordre du fichier.
  colonnes          jsonb not null check (jsonb_typeof(colonnes) = 'array'
                                          and jsonb_array_length(colonnes) between 1 and 60),
  modifie_par       uuid not null default auth.uid(),
  modifie_le        timestamptz not null default now(),
  archive_le        timestamptz
);

comment on table parametrage.formats_d_import is
  'Le format d''import du logiciel d''un cabinet (13 décembre 2026), décrit par l''équipe '
  'd''après le modèle de son propre Sage ou Odoo. Écrit par public.format_d_import_enregistrer.';

create index formats_d_import_tenant_idx on parametrage.formats_d_import (tenant_id);

alter table parametrage.formats_d_import enable row level security;
alter table parametrage.formats_d_import force row level security;
revoke all on table parametrage.formats_d_import from public, anon;
grant select on table parametrage.formats_d_import to authenticated;
create policy formats_d_import_sel on parametrage.formats_d_import
  for select to authenticated
  using (tenant_id in (select app.member_orgs()) or (select app.is_platform()));
create trigger service_hors_perimetre before insert or update or delete
  on parametrage.formats_d_import
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on parametrage.formats_d_import as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on parametrage.formats_d_import
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
create policy formats_d_import_ins on parametrage.formats_d_import
  for insert to authenticated
  with check (modifie_par = (select auth.uid())
              and app.a_le_droit(tenant_id, 'cabinet.parametrer'));
create policy formats_d_import_upd on parametrage.formats_d_import
  for update to authenticated
  using (app.a_le_droit(tenant_id, 'cabinet.parametrer'))
  with check (modifie_par = (select auth.uid())
              and app.a_le_droit(tenant_id, 'cabinet.parametrer'));
grant insert on parametrage.formats_d_import to portier;
grant update (libelle, logiciel, separateur, decimale, format_date, entete, ecriture_une_fois,
              colonnes, modifie_par, modifie_le, archive_le)
  on parametrage.formats_d_import to portier;

create view public.formats_d_import_v with (security_invoker = true) as
select f.id, f.tenant_id, f.libelle, f.logiciel, f.separateur, f.decimale, f.format_date,
       f.entete, f.ecriture_une_fois, f.colonnes, f.modifie_le
  from parametrage.formats_d_import f
 where f.archive_le is null;
revoke all on public.formats_d_import_v from public, anon;
grant select on public.formats_d_import_v to authenticated;

-- --- 3. Les portes ------------------------------------------------------------------------------

create or replace function public.format_d_import_enregistrer(
  p_cabinet uuid, p_id uuid, p_libelle text, p_logiciel text, p_separateur text,
  p_decimale text, p_format_date text, p_entete boolean, p_ecriture_une_fois boolean,
  p_colonnes jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or p_cabinet is null
     or not app.a_le_droit(p_cabinet, 'cabinet.parametrer') then
    raise exception 'refus.format_d_import.reserve' using errcode = '42501';
  end if;
  if p_colonnes is null or jsonb_typeof(p_colonnes) <> 'array'
     or jsonb_array_length(p_colonnes) = 0 or jsonb_array_length(p_colonnes) > 60
     or exists (select 1 from jsonb_array_elements(p_colonnes) c
                 where jsonb_typeof(c) <> 'object'
                    or (c ->> 'champ') is null
                    or (c ->> 'champ') not in (select x.code from ref.champs_d_import x)
                    or length(coalesce(c ->> 'entete', '')) > 80
                    or (p_entete and length(btrim(coalesce(c ->> 'entete', ''))) = 0)) then
    raise exception 'refus.format_d_import.colonnes' using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_array_elements(p_colonnes) c
                  where c ->> 'champ' in ('debit', 'credit'))
     or not exists (select 1 from jsonb_array_elements(p_colonnes) c
                     where c ->> 'champ' = 'compte') then
    raise exception 'refus.format_d_import.montants' using errcode = '22023';
  end if;

  if p_id is null then
    insert into parametrage.formats_d_import
      (tenant_id, libelle, logiciel, separateur, decimale, format_date, entete,
       ecriture_une_fois, colonnes)
    values (p_cabinet, btrim(p_libelle), p_logiciel, p_separateur, p_decimale, p_format_date,
            p_entete, p_ecriture_une_fois,
            (select jsonb_agg(jsonb_build_object('entete', btrim(coalesce(c ->> 'entete', '')),
                                                 'champ', c ->> 'champ') order by n)
               from jsonb_array_elements(p_colonnes) with ordinality as t(c, n)))
    returning id into v_id;
  else
    update parametrage.formats_d_import
       set libelle = btrim(p_libelle), logiciel = p_logiciel, separateur = p_separateur,
           decimale = p_decimale, format_date = p_format_date, entete = p_entete,
           ecriture_une_fois = p_ecriture_une_fois,
           colonnes = (select jsonb_agg(jsonb_build_object(
                                 'entete', btrim(coalesce(c ->> 'entete', '')),
                                 'champ', c ->> 'champ') order by n)
                         from jsonb_array_elements(p_colonnes) with ordinality as t(c, n)),
           modifie_par = auth.uid(), modifie_le = now()
     where id = p_id and tenant_id = p_cabinet and archive_le is null
    returning id into v_id;
    if v_id is null then
      raise exception 'refus.introuvable.format_d_import' using errcode = '42501';
    end if;
  end if;

  insert into audit.event_log
    (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'format_d_import.enregistre', 'parametrage',
          'formats_d_import', v_id,
          jsonb_build_object('libelle', btrim(p_libelle), 'logiciel', p_logiciel,
                             'colonnes', jsonb_array_length(p_colonnes)));
  return v_id;
end
$$;

alter function public.format_d_import_enregistrer(uuid, uuid, text, text, text, text, text,
  boolean, boolean, jsonb) owner to portier;
revoke all on function public.format_d_import_enregistrer(uuid, uuid, text, text, text, text,
  text, boolean, boolean, jsonb) from public, anon;
grant execute on function public.format_d_import_enregistrer(uuid, uuid, text, text, text,
  text, text, boolean, boolean, jsonb) to authenticated;

create or replace function public.format_d_import_archiver(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  select f.tenant_id into v_tenant from parametrage.formats_d_import f
   where f.id = p_id and f.archive_le is null;
  if auth.uid() is null or v_tenant is null
     or not app.a_le_droit(v_tenant, 'cabinet.parametrer') then
    raise exception 'refus.introuvable.format_d_import' using errcode = '42501';
  end if;
  update parametrage.formats_d_import
     set archive_le = now(), modifie_par = auth.uid(), modifie_le = now()
   where id = p_id;
  insert into audit.event_log
    (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, auth.uid(), 'format_d_import.archive', 'parametrage', 'formats_d_import',
          p_id, '{}'::jsonb);
end
$$;

alter function public.format_d_import_archiver(uuid) owner to portier;
revoke all on function public.format_d_import_archiver(uuid) from public, anon;
grant execute on function public.format_d_import_archiver(uuid) to authenticated;

commit;
