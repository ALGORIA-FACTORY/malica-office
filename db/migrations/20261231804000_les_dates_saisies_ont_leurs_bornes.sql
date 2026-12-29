-- ======================================================================
--  Les dates saisies ont leurs bornes, dans une seule table (29 décembre 2026).
--
--  Une date de l'an 1, une date sans fin ou un siècle trop loin s'enregistraient. Aucun texte ne
--  fixe ces bornes : ce sont des garde-fous, tenus ici et lus par une seule fonction,
--  `app.date_saisie_bornee`. « Aujourd'hui » est le jour du dossier.
--
--  Les lignes déjà enregistrées ne changent pas.
--
--  REJEU (R11) : aucune horloge n'écrit dans `ref`.
-- ======================================================================

begin;

create table ref.bornes_de_saisie (
  id                       uuid primary key default gen_random_uuid(),
  champ                    text not null check (length(btrim(champ)) > 0),
  au_plus_tot              date not null check (isfinite(au_plus_tot)),
  des_le_debut_d_activite  boolean not null default false,
  avertir_avant_le_debut   boolean not null default false,
  mois_d_avance            smallint not null default 0 check (mois_d_avance >= 0),
  confirmer_au_dela_de_mois smallint check (confirmer_au_dela_de_mois > 0),
  source                   text not null,
  statut                   text not null default 'defaut_a_valider'
                             check (statut in ('defaut_a_valider', 'arrete')),
  valid_from               date not null,
  valid_to                 date check (valid_to is null or valid_to > valid_from),
  unique (champ, valid_from),
  check (not (des_le_debut_d_activite and avertir_avant_le_debut))
);

comment on table ref.bornes_de_saisie is
  'Entre quelles dates une saisie est possible, par champ. Lue par app.date_saisie_bornee.';
comment on column ref.bornes_de_saisie.des_le_debut_d_activite is
  'Vrai : pas avant le début d''activité du dossier, quand il est connu.';
comment on column ref.bornes_de_saisie.avertir_avant_le_debut is
  'Vrai : avant le début d''activité, la date s''admet avec un avertissement.';
comment on column ref.bornes_de_saisie.mois_d_avance is
  'De combien de mois la date peut dépasser le jour du dossier. Zéro : aujourd''hui au plus tard.';
comment on column ref.bornes_de_saisie.confirmer_au_dela_de_mois is
  'Une date plus ancienne que ce nombre de mois se confirme.';

alter table ref.bornes_de_saisie enable row level security;
alter table ref.bornes_de_saisie force row level security;
revoke all on table ref.bornes_de_saisie from public, anon;
grant select on table ref.bornes_de_saisie to authenticated;
create policy ref_bornes_de_saisie_sel on ref.bornes_de_saisie
  for select to authenticated using (true);

insert into ref.bornes_de_saisie
  (champ, au_plus_tot, des_le_debut_d_activite, avertir_avant_le_debut, mois_d_avance,
   confirmer_au_dela_de_mois, source, valid_from)
values
  ('fiche.debut_activite', date '1900-01-01', false, false, 12, null,
   'Garde-fou raisonné, sans texte : l''inscription peut précéder l''ouverture', date '2026-01-01'),
  ('fiche.effet', date '1900-01-01', true, false, 0, null,
   'Garde-fou raisonné, sans texte : une fiche future deviendrait aussitôt la fiche courante',
   date '2026-01-01'),
  ('immo.mise_en_service', date '1900-01-01', false, true, 0, null,
   'Garde-fou raisonné, sans texte : un bien apporté ou d''occasion peut précéder l''activité',
   date '2026-01-01'),
  ('pv.reunion', date '1900-01-01', true, false, 0, null,
   'Garde-fou raisonné, sans texte', date '2026-01-01'),
  ('releve.operation', date '1900-01-01', false, false, 0, 120,
   'Garde-fou raisonné, sans texte : plus de dix ans, à confirmer', date '2026-01-01'),
  ('cours.date', date '1900-01-01', false, false, 0, null,
   'NC 15 § 6 : conversion au cours du jour de l''opération ; un cours futur n''existe pas',
   date '2026-01-01');

create function app.date_saisie_bornee(
  p_dossier uuid, p_champ text, p_date date, p_debut date default null)
returns text
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_jour  date;
  v_borne ref.bornes_de_saisie%rowtype;
  v_debut date := p_debut;
  v_tot   date;
  v_tard  date;
begin
  if p_date is null then
    return null;
  end if;
  if not isfinite(p_date) then
    raise exception 'refus.date.infinie' using errcode = '22023';
  end if;
  v_jour := public.jour_du_dossier(p_dossier);
  select * into v_borne
    from ref.bornes_de_saisie b
   where b.champ = p_champ and b.valid_from <= v_jour
     and (b.valid_to is null or b.valid_to > v_jour)
   order by b.valid_from desc
   limit 1;
  if not found then
    raise exception '%', app.refus_avec_valeurs(
      'refus.referentiel.incomplet', 'manque', 'ref.bornes_de_saisie ' || coalesce(p_champ, ''))
      using errcode = '22023';
  end if;
  if v_debut is null and (v_borne.des_le_debut_d_activite or v_borne.avertir_avant_le_debut) then
    select f.debut_activite into v_debut
      from identity.fiches_fiscales f
     where f.tenant_id = p_dossier and f.valid_to is null
     order by f.valid_from desc
     limit 1;
  end if;

  -- Une société qui n'a pas encore ouvert remplit déjà sa fiche : le début attendu ne repousse
  -- pas la borne au-delà d'aujourd'hui.
  v_tot := v_borne.au_plus_tot;
  if v_borne.des_le_debut_d_activite and v_debut is not null then
    v_tot := greatest(v_tot, least(v_debut, v_jour));
  end if;
  if p_date < v_tot then
    raise exception '%', app.refus_avec_valeurs('refus.date.trop_ancienne',
      'date', to_char(p_date, 'DD/MM/YYYY'), 'borne', to_char(v_tot, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  v_tard := (v_jour + make_interval(months => v_borne.mois_d_avance))::date;
  if p_date > v_tard then
    raise exception '%', app.refus_avec_valeurs('refus.date.trop_tardive',
      'date', to_char(p_date, 'DD/MM/YYYY'), 'borne', to_char(v_tard, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;

  if v_borne.avertir_avant_le_debut and p_date < v_debut then
    return 'avant_le_debut';
  end if;
  if p_date < (v_jour - make_interval(months => v_borne.confirmer_au_dela_de_mois))::date then
    return 'ancienne';
  end if;
  return null;
end
$$;

comment on function app.date_saisie_bornee(uuid, text, date, date) is
  'La date saisie est-elle possible pour ce champ ? Refuse par refus.date.*, sinon rend null ou un '
  'avertissement : avant_le_debut, ancienne. Sans p_debut, le début d''activité vient de la fiche.';

revoke all on function app.date_saisie_bornee(uuid, text, date, date) from public, anon;
grant execute on function app.date_saisie_bornee(uuid, text, date, date) to portier;

commit;
