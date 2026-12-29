-- ======================================================================
--  La fiche fiscale se corrige sans rien perdre (29 décembre 2026).
--
--  - Ce que l'appel ne donne pas garde sa valeur ; ce qu'il donne vide se vide.
--  - Une fiche se reprend le jour même : la précédente se ferme sur une période vide, et reste
--    lisible dans l'historique (R7).
--  - La clôture de l'exercice est un jour qui existe.
--  - Le début d'activité et le jour d'effet tiennent les bornes de `ref.bornes_de_saisie`.
--  - Le prorata suit le régime : il s'efface quand la TVA cesse d'être partielle.
--  - Six champs neufs disent ce que les échéances annuelles attendent. Tous acceptent le vide, qui
--    veut dire « la fiche ne le sait pas ».
--
--  Les fiches déjà enregistrées ne changent pas : la contrainte sur la clôture s'ajoute sans
--  relire l'existant (`not valid`) ; une fiche en cours dont la clôture n'existe pas se corrige à
--  la saisie suivante.
--
--  REJEU (R11) : aucune horloge n'écrit dans `ref`.
-- ======================================================================

begin;

-- --- 1. Les catégories de revenus d'une personne physique ----------------------------------------

create table ref.categories_irpp (
  id           uuid primary key default gen_random_uuid(),
  jurisdiction text not null check (jurisdiction ~ '^[A-Z]{2}$'),
  code         text not null,
  rang         smallint not null,
  source       text not null,
  statut       text not null default 'defaut_a_valider'
                 check (statut in ('defaut_a_valider', 'arrete')),
  valid_from   date not null,
  valid_to     date check (valid_to is null or valid_to > valid_from),
  unique (jurisdiction, code, valid_from)
);
comment on table ref.categories_irpp is
  'La catégorie de revenus d''une personne physique : elle décide de sa seule déclaration annuelle. '
  'Libellés : fiche.categorie.* du dictionnaire.';
alter table ref.categories_irpp enable row level security;
alter table ref.categories_irpp force row level security;
revoke all on table ref.categories_irpp from public, anon;
grant select on table ref.categories_irpp to authenticated;
create policy ref_categories_irpp_sel on ref.categories_irpp
  for select to authenticated using (true);

insert into ref.categories_irpp (jurisdiction, code, rang, source, valid_from) values
  ('TN', 'commerce', 1, 'Code IRPP/IS, art. 60-I-1-b', date '2026-01-01'),
  ('TN', 'services_industrie_bnc', 2, 'Code IRPP/IS, art. 60-I-1-c', date '2026-01-01'),
  ('TN', 'plusieurs', 3, 'Code IRPP/IS, art. 60-I-1-c', date '2026-01-01'),
  ('TN', 'artisanat', 4, 'Code IRPP/IS, art. 60-I-1-d', date '2026-01-01'),
  ('TN', 'agriculture_peche', 5, 'Code IRPP/IS, art. 60-I-1-e', date '2026-01-01'),
  ('TN', 'salaires_pensions', 6, 'Code IRPP/IS, art. 60-I-1-f', date '2026-01-01'),
  ('TN', 'capitaux_foncier', 7, 'Code IRPP/IS, art. 60-I-1-a', date '2026-01-01');

-- --- 2. Les formes de société : ce que chacune paie, et « autre » --------------------------------

alter table ref.formes_juridiques
  add column imposition_par_defaut text
    check (imposition_par_defaut in ('is', 'transparence')),
  add column dans_les_noms boolean not null default true;
comment on column ref.formes_juridiques.imposition_par_defaut is
  'L''impôt que cette forme paie quand la fiche ne le dit pas. Vide : la fiche doit le dire.';
comment on column ref.formes_juridiques.dans_les_noms is
  'Ses mots se lisent dans les noms de sociétés. Faux pour « autre », qui n''est pas une forme.';

update ref.formes_juridiques set imposition_par_defaut = 'is'
 where code in ('SA', 'SARL', 'SUARL', 'SCA');
insert into ref.formes_juridiques (pack_version_id, code, libelle, valid_from, dans_les_noms)
select distinct f.pack_version_id, 'AUTRE', 'Autre forme', date '2026-01-01', false
  from ref.formes_juridiques f;

-- --- 3. La fiche : ses champs neufs, sa clôture, sa période --------------------------------------

create function app.cloture_existe(p_cloture text) returns boolean
language sql
immutable parallel safe
set search_path = ''
as $$
  -- 2000 est bissextile : une clôture au 29 février existe.
  select case when p_cloture ~ '^(0[1-9]|1[0-2])-[0-3][0-9]$'
              then split_part(p_cloture, '-', 2)::int between 1 and extract(day from
                     make_date(2000, split_part(p_cloture, '-', 1)::int, 1)
                     + interval '1 month' - interval '1 day')
              else false end
$$;
comment on function app.cloture_existe(text) is
  'Le jour de clôture « MM-JJ » existe-t-il dans le calendrier ?';
revoke all on function app.cloture_existe(text) from public, anon;
grant execute on function app.cloture_existe(text) to portier;

alter table identity.fiches_fiscales
  add column categorie_irpp        text,
  add column forme_societe         text,
  add column imposition_societe    text
    constraint fiches_imposition_societe_check
      check (imposition_societe in ('is', 'transparence')),
  add column commissaire_aux_comptes boolean,
  add column prix_de_transfert     boolean,
  add column option_forfait        boolean,
  -- Chaque forme a ses champs : une personne physique n'a ni statuts ni commissaire, une société
  -- n'a pas de catégorie de revenus.
  add constraint fiches_champs_de_la_forme check (
    (forme_juridique is distinct from 'physique'
       or (forme_societe is null and imposition_societe is null
           and commissaire_aux_comptes is null))
    and (forme_juridique is distinct from 'morale'
       or (categorie_irpp is null and option_forfait is null))),
  add constraint fiches_cloture_existe
    check (valid_to is not null or cloture_exercice is null or app.cloture_existe(cloture_exercice))
    not valid,
  drop constraint fiches_periode,
  -- Une fiche reprise le jour même se ferme sur une période vide.
  add constraint fiches_periode check (valid_to is null or valid_to >= valid_from);

comment on column identity.fiches_fiscales.categorie_irpp is
  'Personne physique : sa catégorie de revenus (ref.categories_irpp). Vide : inconnue.';
comment on column identity.fiches_fiscales.forme_societe is
  'Personne morale : la forme de la société (ref.formes_juridiques). Vide : inconnue.';
comment on column identity.fiches_fiscales.imposition_societe is
  'Personne morale : is, ou transparence (les associés paient). Vide : selon sa forme.';
comment on column identity.fiches_fiscales.commissaire_aux_comptes is
  'La société est soumise à un commissaire aux comptes. Vide : inconnu.';
comment on column identity.fiches_fiscales.prix_de_transfert is
  'Chiffre d''affaires au seuil et lien avec une entreprise étrangère. Vide : inconnu.';
comment on column identity.fiches_fiscales.option_forfait is
  'L''option pour l''impôt forfaitaire est exercée. Vide : inconnu.';

-- Tout ce qui n'est pas la date de fin se garde (R7), champs à venir compris.
create or replace function identity.fiche_seule_cloture() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if to_jsonb(new) - 'valid_to' is distinct from to_jsonb(old) - 'valid_to' then
    raise exception 'R7 : une fiche fiscale ne se réécrit pas — clôturez-la et ouvrez-en une nouvelle'
      using errcode = 'restrict_violation';
  end if;
  if old.valid_to is not null then
    raise exception 'R7 : cette fiche est déjà clôturée' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;

create function identity.fiche_valeurs_connues() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_inconnue text;
begin
  select v.valeur into v_inconnue
    from identity.organizations o
    cross join lateral (
      select new.categorie_irpp as valeur
       where new.categorie_irpp is not null
         and not exists (select 1 from ref.categories_irpp c
                          where c.jurisdiction = o.jurisdiction and c.code = new.categorie_irpp)
      union all
      select new.forme_societe
       where new.forme_societe is not null
         and not exists (select 1 from ref.formes_juridiques f
                           join ref.jurisdiction_packs p on p.id = f.pack_version_id
                          where p.jurisdiction = o.jurisdiction and f.code = new.forme_societe)
    ) v
   where o.id = new.tenant_id
   limit 1;
  if v_inconnue is not null then
    raise exception '%', app.refus_avec_valeurs('refus.fiche.valeur_inconnue', 'valeur', v_inconnue)
      using errcode = 'foreign_key_violation';
  end if;
  return new;
end $$;
revoke all on function identity.fiche_valeurs_connues() from public, anon;
create trigger fiches_valeurs_connues
  before insert on identity.fiches_fiscales
  for each row execute function identity.fiche_valeurs_connues();

-- --- 4. La porte ---------------------------------------------------------------------------------

drop function public.fiche_fiscale_etablir(uuid, text, text, numeric, text, date, text, text, text,
                                           text, uuid, date);
create function public.fiche_fiscale_etablir(
  p_tenant uuid, p_champs jsonb, p_source text, p_piece uuid default null,
  p_valid_from date default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id       uuid;
  v_courante identity.fiches_fiscales%rowtype;
  v_fiche    identity.fiches_fiscales%rowtype;
  v_champs   jsonb := coalesce(p_champs, '{}'::jsonb);
  v_jour     date;
  v_effet    date;
  v_inconnu  text;
begin
  if nullif(btrim(p_source), '') is null or jsonb_typeof(v_champs) <> 'object' then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  select k into v_inconnu from jsonb_object_keys(v_champs) k
   where k <> all (array['regime_imposition', 'regime_tva', 'prorata_tva', 'secteur',
                         'debut_activite', 'cloture_exercice', 'forme_juridique', 'mode_depot',
                         'categorie_irpp', 'forme_societe', 'imposition_societe',
                         'commissaire_aux_comptes', 'prix_de_transfert', 'option_forfait'])
   limit 1;
  if v_inconnu is not null then
    raise exception '%', app.refus_avec_valeurs('refus.fiche.valeur_inconnue', 'valeur', v_inconnu)
      using errcode = '22023';
  end if;
  -- La pièce qui la prouve est une pièce de la société (revue de #149).
  if p_piece is not null
     and not exists (select 1 from public.pieces_v p where p.id = p_piece and p.tenant_id = p_tenant) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  select * into v_courante from identity.fiches_fiscales
   where tenant_id = p_tenant and valid_to is null
   order by valid_from desc limit 1
   for update;

  -- Ce que l'appel donne remplace, vide compris ; le reste vient de la fiche en cours.
  v_fiche := jsonb_populate_record(v_courante, v_champs);
  if v_fiche.regime_tva is distinct from 'partiel' then
    if v_champs ->> 'prorata_tva' is not null then
      raise exception 'refus.fiche.prorata_sans_partiel' using errcode = '22023';
    end if;
    v_fiche.prorata_tva := null;
  end if;
  -- La forme change : les champs de l'autre forme ne la suivent pas.
  if v_fiche.forme_juridique = 'physique' then
    v_fiche.forme_societe := v_champs ->> 'forme_societe';
    v_fiche.imposition_societe := v_champs ->> 'imposition_societe';
    v_fiche.commissaire_aux_comptes := (v_champs ->> 'commissaire_aux_comptes')::boolean;
  elsif v_fiche.forme_juridique = 'morale' then
    v_fiche.categorie_irpp := v_champs ->> 'categorie_irpp';
    v_fiche.option_forfait := (v_champs ->> 'option_forfait')::boolean;
  end if;
  if (v_fiche.forme_juridique = 'physique'
        and (v_fiche.forme_societe, v_fiche.imposition_societe,
             v_fiche.commissaire_aux_comptes) is distinct from (null, null, null))
     or (v_fiche.forme_juridique = 'morale'
        and (v_fiche.categorie_irpp, v_fiche.option_forfait) is distinct from (null, null)) then
    raise exception 'refus.fiche.champ_de_l_autre_forme' using errcode = '22023';
  end if;
  if v_fiche.cloture_exercice is not null
     and not app.cloture_existe(v_fiche.cloture_exercice) then
    raise exception '%', app.refus_avec_valeurs(
      'refus.fiche.cloture_inexistante', 'cloture', v_fiche.cloture_exercice)
      using errcode = '22023';
  end if;

  perform app.date_saisie_bornee(p_tenant, 'fiche.debut_activite', v_fiche.debut_activite);
  v_jour := public.jour_du_dossier(p_tenant);
  -- Une fiche en cours qui prend effet plus tard se corrige à sa propre date.
  v_effet := coalesce(p_valid_from, greatest(v_jour, v_courante.valid_from));
  if v_effet is distinct from v_courante.valid_from then
    perform app.date_saisie_bornee(p_tenant, 'fiche.effet', v_effet, v_fiche.debut_activite);
  end if;
  if v_effet < v_courante.valid_from then
    raise exception '%', app.refus_avec_valeurs('refus.fiche.effet_avant_la_courante',
      'date', to_char(v_courante.valid_from, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;

  update identity.fiches_fiscales
     set valid_to = v_effet
   where tenant_id = p_tenant and valid_to is null;
  insert into identity.fiches_fiscales
    (tenant_id, regime_imposition, regime_tva, prorata_tva, secteur, debut_activite,
     cloture_exercice, forme_juridique, mode_depot, categorie_irpp, forme_societe,
     imposition_societe, commissaire_aux_comptes, prix_de_transfert, option_forfait,
     source, piece_id, valid_from)
  values
    (p_tenant, v_fiche.regime_imposition, v_fiche.regime_tva, v_fiche.prorata_tva, v_fiche.secteur,
     v_fiche.debut_activite, v_fiche.cloture_exercice, v_fiche.forme_juridique, v_fiche.mode_depot,
     v_fiche.categorie_irpp, v_fiche.forme_societe, v_fiche.imposition_societe,
     v_fiche.commissaire_aux_comptes, v_fiche.prix_de_transfert, v_fiche.option_forfait,
     p_source, p_piece, v_effet)
  returning id into v_id;
  return v_id;
end
$$;
comment on function public.fiche_fiscale_etablir(uuid, jsonb, text, uuid, date) is
  'Établit la fiche fiscale d''un dossier. p_champs porte les seuls champs donnés : absent garde la '
  'valeur en cours, null la vide. Sans p_valid_from, l''effet est le jour du dossier.';
alter function public.fiche_fiscale_etablir(uuid, jsonb, text, uuid, date) owner to portier;
revoke all on function public.fiche_fiscale_etablir(uuid, jsonb, text, uuid, date) from public, anon;
grant execute on function public.fiche_fiscale_etablir(uuid, jsonb, text, uuid, date) to authenticated;

commit;
