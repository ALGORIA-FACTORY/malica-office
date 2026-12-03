-- R-11 : le rattrapage de la facturation automatique a un plafond haut, posé en base.
--
-- Constat. `plateforme.facturation_auto_regler` (dernière définition : 20261231397840) ne refusait que
-- `rattrapage_mois < 1` : un opérateur pouvait régler 120 ou 100000 mois. Chaque passage du jour examine les
-- `rattrapage_mois` derniers mois : une valeur démesurée fait réexaminer des années de périodes à chaque passage
-- du robot, et laisse émettre d'office de très vieilles périodes. Le plancher (1) existait, le plafond non.
--
-- Ce que pose cette migration :
--   1. `plateforme.bornes_facturation_auto` : les bornes de la facturation automatique, en ajout seul (une
--      décision = une ligne, motivée, datée, comme `plateforme.reglages_facturation_auto` qu'elle borne). Pas
--      `ref.socle_params` : ce registre est le référentiel fiscal, que seules la lecture fiscale et ses portes
--      relisent (`la-fiscalite-ne-s-ecrit-jamais-en-dur`). Première borne : `rattrapage_mois_max`, semée à 12.
--      Aucun nombre n'est écrit dans le code ; changer le plafond = ajouter une ligne ;
--   2. `plateforme.facturation_auto_rattrapage_max()` : sa lecture (la ligne la plus récente) ; une borne absente
--      se refuse bruyamment (`refus.referentiel.manquant`), jamais « pas de plafond » ;
--   3. `facturation_auto_regler` refuse au-dessus du plafond par `refus.facturation_auto.rattrapage_trop_long`
--      (porte la valeur : `?max=12`), traduit fr/en/ar dans le socle. Les réglages déjà posés et le
--      comportement de `echeances_hors_fenetre` ne changent pas : seule la porte d'écriture se resserre.
--
-- Valeur 12 : à CONFIRMER par le CEO. Une année pleine, soit un exercice : la fenêtre habituelle d'une
-- régularisation ; le défaut posé au lancement est 1 et aucune épreuve ni réglage connu ne dépasse 2. Au-delà,
-- une période oubliée se rejoue explicitement par les portes de la tour (`facturation_rattraper`), pas par une
-- fenêtre élargie.
-- _Gardé par_ apps/api/src/facturation/le-rattrapage-a-un-plafond-en-base.test.ts.

begin;

create table plateforme.bornes_facturation_auto (
  id                  uuid primary key default gen_random_uuid(),
  rattrapage_mois_max integer not null check (rattrapage_mois_max >= 1),
  motif               text not null check (length(btrim(motif)) > 0),
  decide_par          uuid,
  decide_le           timestamptz not null default now(),
  rang                bigint generated always as identity
);

comment on table plateforme.bornes_facturation_auto is
  'Bornes de la facturation automatique, en ajout seul : la ligne la plus récente fait foi. R-11.';
comment on column plateforme.bornes_facturation_auto.rattrapage_mois_max is
  'Plafond haut de plateforme.reglages_facturation_auto.rattrapage_mois, en mois.';

create trigger bornes_facturation_auto_ne_se_reecrivent_pas
  before update or delete on plateforme.bornes_facturation_auto
  for each row execute function app.deny_mutation();

alter table plateforme.bornes_facturation_auto enable row level security;
alter table plateforme.bornes_facturation_auto force row level security;
revoke all on table plateforme.bornes_facturation_auto from public, anon, authenticated;
grant select on table plateforme.bornes_facturation_auto to authenticated;
create policy bornes_facturation_auto_lire on plateforme.bornes_facturation_auto
  for select to authenticated using ((select app.is_platform()));

insert into plateforme.bornes_facturation_auto (rattrapage_mois_max, motif)
values (12, 'Plafond initial : une année pleine de rattrapage (R-11), à confirmer par le dirigeant.');

create function plateforme.facturation_auto_rattrapage_max()
 returns integer
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_max integer;
begin
  select b.rattrapage_mois_max into v_max
    from plateforme.bornes_facturation_auto b
   order by b.decide_le desc, b.rang desc
   limit 1;
  if v_max is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
  end if;
  return v_max;
end
$function$;

-- Lue seulement par facturation_auto_regler (security definer) : aucun compte
-- ne l'appelle en direct, elle n'a donc pas à garder par app.is_platform().
revoke all on function plateforme.facturation_auto_rattrapage_max() from public, anon, authenticated;
comment on function plateforme.facturation_auto_rattrapage_max() is
  'Plafond en vigueur du rattrapage, en mois (plateforme.bornes_facturation_auto). R-11.';

do $mig$
declare
  v_def  text;
  v_neuf text;
begin
  v_def := pg_get_functiondef('plateforme.facturation_auto_regler(text,boolean,integer,text)'::regprocedure);
  v_neuf := replace(v_def,
    E'  if p_rattrapage_mois < 1 then\n' ||
    E'    raise exception ''refus.facturation_auto.rattrapage_hors_bornes'' using errcode = ''22023'';\n' ||
    E'  end if;\n',
    E'  if p_rattrapage_mois < 1 then\n' ||
    E'    raise exception ''refus.facturation_auto.rattrapage_hors_bornes'' using errcode = ''22023'';\n' ||
    E'  end if;\n' ||
    E'  -- Le plafond haut vient de la base (R-11) : une fenêtre démesurée ne se règle pas.\n' ||
    E'  v_max := plateforme.facturation_auto_rattrapage_max();\n' ||
    E'  if p_rattrapage_mois > v_max then\n' ||
    E'    raise exception ''%'', app.refus_avec_valeurs(''refus.facturation_auto.rattrapage_trop_long'',\n' ||
    E'                                                 ''max'', v_max::text)\n' ||
    E'      using errcode = ''22023'';\n' ||
    E'  end if;\n');
  v_neuf := replace(v_neuf, E'  v_manque text[];\n', E'  v_manque text[];\n  v_max    integer;\n');
  if v_neuf = v_def or position('v_max    integer;' in v_neuf) = 0
     or position('rattrapage_trop_long' in v_neuf) = 0 then
    raise exception 'facturation_auto_regler : un point d''insertion est introuvable';
  end if;
  execute v_neuf;
end
$mig$;

commit;
