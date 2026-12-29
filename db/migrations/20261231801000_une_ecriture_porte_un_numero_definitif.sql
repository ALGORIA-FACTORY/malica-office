-- Une écriture porte un numéro définitif, donné à son inscription.
--
-- Constat du 28 décembre 2026 : l'export numérotait par rang dans la période demandée. La même
-- écriture sortait sous 7, puis 1, puis 9 ; un lot retéléchargé changeait de numéros dès qu'une
-- écriture antérieure s'inscrivait.
--
-- Le numéro est un entier continu par dossier, exercice et journal, tiré au passage de
-- « proposée » à « inscrite », sous le verrou de son compteur : une transaction annulée rend son
-- numéro (une séquence laisserait un trou). L'exercice N est celui qui se clôt en N, à la date de
-- l'écriture ; sans clôture saisie, l'année civile (loi n° 96-112 du 30 décembre 1996, art. 22).
-- Exercice et numéro sont figés avec l'écriture : une clôture corrigée ensuite ne les change pas.
-- Rien ne renumérote.
--
-- Les écritures déjà inscrites sont numérotées ici, une fois, dans l'ordre de leur inscription.

begin;

alter table socle.ecritures
  add column exercice smallint,
  add column numero   bigint;
comment on column socle.ecritures.exercice is
  'L''exercice du numéro : l''année où il se clôt. Posé à l''inscription, puis figé.';
comment on column socle.ecritures.numero is
  'Le numéro définitif, continu par dossier, exercice et journal. Posé à l''inscription, puis figé.';

create table socle.compteurs_d_ecritures (
  tenant_id uuid     not null references identity.organizations(id) on delete cascade,
  exercice  smallint not null,
  journal   text     not null,
  dernier   bigint   not null check (dernier > 0),
  primary key (tenant_id, exercice, journal)
);
comment on table socle.compteurs_d_ecritures is
  'Le dernier numéro donné, par dossier, exercice et journal. Seul le déclencheur '
  'd''inscription (app.une_ecriture_inscrite_prend_son_numero) le lit et l''avance.';
alter table socle.compteurs_d_ecritures enable row level security;
alter table socle.compteurs_d_ecritures force row level security;
revoke all on table socle.compteurs_d_ecritures from public, anon, authenticated;
create trigger service_hors_perimetre before insert or update or delete on socle.compteurs_d_ecritures
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on socle.compteurs_d_ecritures
  as restrictive for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus before insert or update or delete on socle.compteurs_d_ecritures
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

create function app.exercice_de_la_date(p_dossier uuid, p_date date) returns smallint
language plpgsql stable security definer set search_path = '' as $$
declare
  v_annee integer := extract(year from p_date)::integer;
  v_cloture text;
begin
  select f.cloture_exercice into v_cloture
    from identity.fiches_fiscales f
   where f.tenant_id = p_dossier and f.valid_to is null
   order by f.valid_from desc
   limit 1;
  if v_cloture is not null and p_date > app.cloture_de_l_exercice(p_dossier, v_annee) then
    v_annee := v_annee + 1;
  end if;
  return v_annee::smallint;
end
$$;
comment on function app.exercice_de_la_date(uuid, date) is
  'L''exercice d''une date : l''année où il se clôt (app.cloture_de_l_exercice) ; sans clôture '
  'saisie, l''année civile (loi n° 96-112, art. 22).';
revoke all on function app.exercice_de_la_date(uuid, date) from public, anon, authenticated;

create function app.numero_complet_d_ecriture(p_journal text, p_exercice smallint, p_numero bigint)
returns text
language sql immutable set search_path = '' as $$
  -- Six chiffres au moins, sans rien couper au-delà.
  select p_journal || '-' || p_exercice || '-'
         || lpad(p_numero::text, greatest(6, length(p_numero::text)), '0')
$$;
comment on function app.numero_complet_d_ecriture(text, smallint, bigint) is
  'Le numéro d''une écriture tel qu''il se lit et s''exporte : journal, exercice, numéro.';
revoke all on function app.numero_complet_d_ecriture(text, smallint, bigint)
  from public, anon, authenticated;

create function app.une_ecriture_inscrite_prend_son_numero() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'booked' then
    new.exercice := null;
    new.numero := null;
  elsif tg_op = 'INSERT' or old.status <> 'booked' then
    new.exercice := app.exercice_de_la_date(new.tenant_id, new.date_ecriture);
    insert into socle.compteurs_d_ecritures as c (tenant_id, exercice, journal, dernier)
    values (new.tenant_id, new.exercice, new.journal, 1)
    on conflict (tenant_id, exercice, journal) do update set dernier = c.dernier + 1
    returning c.dernier into new.numero;
  end if;
  return new;
end
$$;
revoke all on function app.une_ecriture_inscrite_prend_son_numero() from public, anon, authenticated;

create function app.une_contre_passation_cite_l_annulee() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.reverses_id is not null then
    select new.libelle || ' (' || app.numero_complet_d_ecriture(o.journal, o.exercice, o.numero) || ')'
      into new.libelle
      from socle.ecritures o where o.id = new.reverses_id and o.status = 'booked';
    if not found then
      raise exception 'refus.introuvable.ecriture' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;
revoke all on function app.une_contre_passation_cite_l_annulee() from public, anon, authenticated;

-- Le numéro et l'exercice se figent avec le reste de l'écriture.
create or replace function socle.freeze_booked()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.status = 'booked' then
    if new.tenant_id     is distinct from old.tenant_id
    or new.entity_id     is distinct from old.entity_id
    or new.piece_id      is distinct from old.piece_id
    or new.journal       is distinct from old.journal
    or new.date_ecriture is distinct from old.date_ecriture
    or new.devise        is distinct from old.devise
    or new.libelle       is distinct from old.libelle
    or new.pack_version_id is distinct from old.pack_version_id
    or new.status        is distinct from old.status
    or new.booked_by     is distinct from old.booked_by
    or new.booked_at     is distinct from old.booked_at
    or new.reverses_id   is distinct from old.reverses_id
    or new.nature        is distinct from old.nature
    or new.paiement_id   is distinct from old.paiement_id
    or new.exercice      is distinct from old.exercice
    or new.numero        is distinct from old.numero
    then
      raise exception 'R7 : ecriture comptabilisee immuable — une correction est une contre-passation'
        using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end
$function$;


-- La reprise : l'ordre de l'inscription, appliqué au passé. Le premier numéro tiré ensuite
-- continue la suite. Les gardes de la table jugent un geste, pas cette numérotation : elles se
-- lèvent le temps de la pose (« updated_at » compris, qui ne doit pas bouger).
alter table socle.ecritures disable trigger user;
with rangees as (
  select e.id, e.tenant_id, e.journal, e.booked_at, e.date_ecriture, e.created_at,
         app.exercice_de_la_date(e.tenant_id, e.date_ecriture) as exercice
    from socle.ecritures e where e.status = 'booked'
), numerotees as (
  select r.id, r.exercice,
         row_number() over (partition by r.tenant_id, r.exercice, r.journal
                            order by r.booked_at, r.date_ecriture, r.created_at, r.id) as numero
    from rangees r
)
update socle.ecritures e
   set exercice = n.exercice, numero = n.numero
  from numerotees n where n.id = e.id;
alter table socle.ecritures enable trigger user;

insert into socle.compteurs_d_ecritures (tenant_id, exercice, journal, dernier)
select tenant_id, exercice, journal, max(numero)
  from socle.ecritures where status = 'booked'
 group by tenant_id, exercice, journal;

do $$
begin
  if exists (select 1 from socle.ecritures where status = 'booked'
              group by tenant_id, exercice, journal having count(*) <> max(numero)) then
    raise exception 'la reprise des numéros laisse un trou';
  end if;
end $$;

alter table socle.ecritures
  add constraint ecritures_numerotee_a_l_inscription
    check ((status = 'booked') = (numero is not null) and (numero is null) = (exercice is null)),
  add constraint ecritures_numero_unique unique (tenant_id, exercice, journal, numero);

-- Une ligne d'audit par dossier. L'acteur est obligatoire et aucune session n'en porte pendant une
-- migration : la dernière personne qui a inscrit une écriture du dossier tient la ligne.
insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, payload)
select e.tenant_id, (array_agg(e.booked_by order by e.booked_at desc))[1],
       'ecritures.numerotees', 'socle', 'ecritures',
       jsonb_build_object('regularisation', '20261231801000', 'ecritures', count(*))
  from socle.ecritures e where e.status = 'booked'
 group by e.tenant_id;

create trigger une_contre_passation_cite_l_annulee
  before insert on socle.ecritures
  for each row execute function app.une_contre_passation_cite_l_annulee();
-- Les déclencheurs d'un même instant se suivent par ordre alphabétique : celui-ci vient en
-- dernier, une fois tous les contrôles passés.
create trigger zz_une_ecriture_inscrite_prend_son_numero
  before insert or update of status on socle.ecritures
  for each row execute function app.une_ecriture_inscrite_prend_son_numero();

commit;
