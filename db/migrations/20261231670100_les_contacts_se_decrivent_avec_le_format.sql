-- Les contacts d'un lot se décrivent avec le format d'import du logiciel (15 décembre 2026).
--
-- Odoo importe ses contacts dans des colonnes relevées sur une base d'essai
-- (`ref.colonnes_des_contacts`). Pour Sage, aucune colonne n'est supposée : le modèle d'import
-- des tiers varie selon la version et le paramétrage de chaque Sage (format paramétrable), comme
-- celui des écritures (décision du 13 décembre 2026). L'équipe le décrit donc dans le même
-- format d'import que ses écritures : mêmes séparateur, décimale et dates, et ses propres
-- colonnes de contacts, chacune liée à un champ du tiers. Le lot fige le format entier
-- (`to_jsonb` dans `public.lot_ecritures_generer`) : ses contacts se refont à l'identique.
--
-- Ce que ce fichier pose :
--   1. `ref.champs_d_import.pour_les_contacts` : les champs qu'une colonne de contacts porte.
--   2. `parametrage.formats_d_import.colonnes_des_contacts`, et la vue qui la lit.
--   3. La porte `public.format_d_import_enregistrer`, qui reçoit et valide ces colonnes.

begin;

-- --- 1. Les champs d'un contact -------------------------------------------------------------------

alter table ref.champs_d_import add column pour_les_contacts boolean not null default false;

comment on column ref.champs_d_import.pour_les_contacts is
  'Le champ peut former une colonne du fichier des contacts : le numéro du tiers, son nom, '
  'son compte (dans les codes du logiciel), ou une colonne vide.';

update ref.champs_d_import set pour_les_contacts = true
 where code in ('tiers_num', 'tiers_lib', 'compte', 'vide');

create or replace view public.champs_d_import_v with (security_invoker = true) as
select c.code, c.niveau, c.rang, c.pour_les_contacts from ref.champs_d_import c;

-- --- 2. Les colonnes des contacts d'un format ------------------------------------------------------

alter table parametrage.formats_d_import
  add column colonnes_des_contacts jsonb
    check (colonnes_des_contacts is null
           or (jsonb_typeof(colonnes_des_contacts) = 'array'
               and jsonb_array_length(colonnes_des_contacts) between 1 and 60));

comment on column parametrage.formats_d_import.colonnes_des_contacts is
  'Les colonnes du fichier des contacts, dans l''ordre du fichier '
  '([{ "entete": "Numéro", "champ": "tiers_num" }, …]) ; nul : le format ne décrit pas de '
  'contacts.';

grant update (colonnes_des_contacts) on parametrage.formats_d_import to portier;

create or replace view public.formats_d_import_v with (security_invoker = true) as
select f.id, f.tenant_id, f.libelle, f.logiciel, f.separateur, f.decimale, f.format_date,
       f.entete, f.ecriture_une_fois, f.colonnes, f.modifie_le, f.colonnes_des_contacts
  from parametrage.formats_d_import f
 where f.archive_le is null;

-- --- 3. La porte ------------------------------------------------------------------------------------

drop function public.format_d_import_enregistrer(uuid, uuid, text, text, text, text, text,
  boolean, boolean, jsonb);

create or replace function public.format_d_import_enregistrer(
  p_cabinet uuid, p_id uuid, p_libelle text, p_logiciel text, p_separateur text,
  p_decimale text, p_format_date text, p_entete boolean, p_ecriture_une_fois boolean,
  p_colonnes jsonb, p_colonnes_des_contacts jsonb)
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
  -- Les contacts : facultatifs ; des champs du tiers seulement, et au moins son numéro ou son
  -- nom.
  if p_colonnes_des_contacts is not null
     and (jsonb_typeof(p_colonnes_des_contacts) <> 'array'
          or jsonb_array_length(p_colonnes_des_contacts) = 0
          or jsonb_array_length(p_colonnes_des_contacts) > 60
          or exists (select 1 from jsonb_array_elements(p_colonnes_des_contacts) c
                      where jsonb_typeof(c) <> 'object'
                         or (c ->> 'champ') is null
                         or (c ->> 'champ') not in (select x.code from ref.champs_d_import x
                                                     where x.pour_les_contacts)
                         or length(coalesce(c ->> 'entete', '')) > 80
                         or (p_entete and length(btrim(coalesce(c ->> 'entete', ''))) = 0))
          or not exists (select 1 from jsonb_array_elements(p_colonnes_des_contacts) c
                          where c ->> 'champ' in ('tiers_num', 'tiers_lib'))) then
    raise exception 'refus.format_d_import.contacts' using errcode = '22023';
  end if;

  if p_id is null then
    insert into parametrage.formats_d_import
      (tenant_id, libelle, logiciel, separateur, decimale, format_date, entete,
       ecriture_une_fois, colonnes, colonnes_des_contacts)
    values (p_cabinet, btrim(p_libelle), p_logiciel, p_separateur, p_decimale, p_format_date,
            p_entete, p_ecriture_une_fois,
            (select jsonb_agg(jsonb_build_object('entete', btrim(coalesce(c ->> 'entete', '')),
                                                 'champ', c ->> 'champ') order by n)
               from jsonb_array_elements(p_colonnes) with ordinality as t(c, n)),
            (select jsonb_agg(jsonb_build_object('entete', btrim(coalesce(c ->> 'entete', '')),
                                                 'champ', c ->> 'champ') order by n)
               from jsonb_array_elements(p_colonnes_des_contacts) with ordinality as t(c, n)))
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
           colonnes_des_contacts = (
             select jsonb_agg(jsonb_build_object(
                      'entete', btrim(coalesce(c ->> 'entete', '')),
                      'champ', c ->> 'champ') order by n)
               from jsonb_array_elements(p_colonnes_des_contacts) with ordinality as t(c, n)),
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
                             'colonnes', jsonb_array_length(p_colonnes),
                             'contacts', coalesce(jsonb_array_length(p_colonnes_des_contacts),
                                                  0)));
  return v_id;
end
$$;

alter function public.format_d_import_enregistrer(uuid, uuid, text, text, text, text, text,
  boolean, boolean, jsonb, jsonb) owner to portier;
revoke all on function public.format_d_import_enregistrer(uuid, uuid, text, text, text, text,
  text, boolean, boolean, jsonb, jsonb) from public, anon;
grant execute on function public.format_d_import_enregistrer(uuid, uuid, text, text, text,
  text, text, boolean, boolean, jsonb, jsonb) to authenticated;

commit;
