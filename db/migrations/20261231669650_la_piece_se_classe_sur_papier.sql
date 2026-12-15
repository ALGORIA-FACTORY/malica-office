-- La pièce comptabilisée se classe sur papier (14 décembre 2026, maquette validée de la
-- bibliothèque).
--
-- Constat : le cabinet range une copie papier de chaque pièce comptabilisée. La bibliothèque ne
-- disait pas lesquelles restaient à classer, lesquelles étaient imprimées pour l'être, ni
-- lesquelles étaient rangées. « Imprimer pour classer » n'existait pas.
--
-- Règle : une pièce comptabilisée par le cabinet est « à classer » ; « Imprimer pour classer »
-- en sort une copie tamponnée, inscrite au journal des sorties, et la pièce devient
-- « imprimée » ; le comptable la marque « classée » une fois rangée. Le statut papier ne
-- touche ni à l'écriture, ni au lot d'export. Il ne se devine pas : il se lit des faits
-- inscrits, en ajout seul.
--
-- Ce que ce fichier pose :
--   1. `collab.classements_papier` : les faits papier d'une pièce, par cabinet, en ajout seul.
--   2. La porte `public.papier_inscrire` : au portier, sous les politiques de l'appelant.
--   3. `public.papier_des_pieces_v` : le dernier fait papier de chaque pièce.

begin;

-- --- 1. Les faits papier ------------------------------------------------------------------------

create table collab.classements_papier (
  id        uuid primary key default gen_random_uuid(),
  -- Le cabinet qui range la copie : le classement papier est le sien.
  tenant_id uuid not null references identity.organizations (id),
  piece_id  uuid not null references capture.pieces (id),
  etat      text not null check (etat in ('imprimee', 'classee')),
  -- La sortie qui a imprimé la copie à classer ; un classement n'en a pas.
  sortie_id uuid references collab.sorties (id),
  par       uuid not null default auth.uid(),
  par_nom   text,
  le        timestamptz not null default now(),
  check ((etat = 'imprimee') = (sortie_id is not null))
);

comment on table collab.classements_papier is
  'Les faits papier d''une pièce comptabilisée, par cabinet (14 décembre 2026) : imprimée pour '
  'classer (avec sa sortie), puis classée. En ajout seul ; écrit par public.papier_inscrire.';

create index classements_papier_piece_idx
  on collab.classements_papier (tenant_id, piece_id, le desc);

create trigger classements_papier_ajout_seulement
  before update or delete on collab.classements_papier
  for each row execute function app.deny_mutation();

alter table collab.classements_papier enable row level security;
alter table collab.classements_papier force row level security;
revoke all on table collab.classements_papier from public, anon;
grant select on table collab.classements_papier to authenticated;
create policy classements_papier_sel on collab.classements_papier
  for select to authenticated
  using (tenant_id in (select app.member_orgs()) or (select app.is_platform()));
create trigger service_hors_perimetre before insert or update or delete
  on collab.classements_papier
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on collab.classements_papier as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on collab.classements_papier
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
-- La porte s'exécute sous le portier : la politique d'insertion est signée de l'appelant.
create policy classements_papier_ins on collab.classements_papier
  for insert to authenticated
  with check (par = (select auth.uid()) and tenant_id in (select app.member_orgs()));
grant insert on collab.classements_papier to portier;

-- --- 2. Le dernier fait papier de chaque pièce ---------------------------------------------------

create view public.papier_des_pieces_v with (security_invoker = true) as
select distinct on (c.tenant_id, c.piece_id)
       c.tenant_id as cabinet_id, c.piece_id, c.etat, c.sortie_id, c.par_nom, c.le
  from collab.classements_papier c
 order by c.tenant_id, c.piece_id, c.le desc, c.id desc;

comment on view public.papier_des_pieces_v is
  'Le dernier fait papier de chaque pièce, par cabinet. Une pièce comptabilisée sans fait papier '
  'est « à classer » (lu par la bibliothèque, bibliotheque.ts).';

revoke all on public.papier_des_pieces_v from public, anon;
grant select on public.papier_des_pieces_v to authenticated;

-- --- 3. La porte --------------------------------------------------------------------------------

/*
 * Inscrit un fait papier pour des pièces du cabinet et rend leur nombre.
 *   « imprimee » : la copie vient d'une sortie d'impression du cabinet qui porte ces pièces ;
 *                  chaque pièce est comptabilisée par le cabinet et encore à classer.
 *   « classee »  : chaque pièce est imprimée pour classer, pas encore classée.
 * Une seule pièce hors règle refuse le tout : rien ne se marque à moitié.
 */
create or replace function public.papier_inscrire(
  p_cabinet uuid, p_pieces uuid[], p_etat text, p_sortie uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pieces  uuid[];
  v_par_nom text;
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  if p_cabinet is null or p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;
  if p_pieces is null or cardinality(p_pieces) = 0 or p_etat is null
     or p_etat not in ('imprimee', 'classee')
     or (p_etat = 'imprimee') <> (p_sortie is not null) then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  select array_agg(distinct x) into v_pieces from unnest(p_pieces) as x;

  -- Deux marques simultanées du même cabinet lisent le même état.
  perform pg_advisory_xact_lock(hashtextextended('collab.classements_papier:' || p_cabinet::text, 0));

  if p_etat = 'imprimee' then
    if not exists (select 1 from collab.sorties s
                    where s.id = p_sortie and s.tenant_id = p_cabinet
                      and s.nature = 'impression' and s.pieces @> v_pieces) then
      raise exception 'refus.saisie.mal_formee' using errcode = '22023';
    end if;
    if exists (select 1 from unnest(v_pieces) as x
                where not exists (select 1 from public.pieces_comptabilisees_v c
                                   where c.piece_id = x and c.cabinet_id = p_cabinet)) then
      raise exception 'refus.papier.non_comptabilisee' using errcode = '22023';
    end if;
    if exists (select 1 from public.papier_des_pieces_v v
                where v.cabinet_id = p_cabinet and v.piece_id = any(v_pieces)) then
      raise exception 'refus.papier.deja_imprimee' using errcode = '22023';
    end if;
  else
    if exists (select 1 from unnest(v_pieces) as x
                where not exists (select 1 from public.papier_des_pieces_v v
                                   where v.cabinet_id = p_cabinet and v.piece_id = x
                                     and v.etat = 'imprimee')) then
      raise exception 'refus.papier.pas_imprimee' using errcode = '22023';
    end if;
  end if;

  v_par_nom := app.nom_au_moment(auth.uid());
  insert into collab.classements_papier (tenant_id, piece_id, etat, sortie_id, par_nom)
  select p_cabinet, x, p_etat, p_sortie, v_par_nom from unnest(v_pieces) as x;
  return cardinality(v_pieces);
end
$$;

comment on function public.papier_inscrire(uuid, uuid[], text, uuid) is
  'Inscrit un fait papier (collab.classements_papier) : « imprimee » depuis une sortie '
  'd''impression du cabinet pour des pièces comptabilisées à classer, ou « classee » pour des '
  'pièces imprimées. Refuse le tout si une seule pièce sort de la règle.';

alter function public.papier_inscrire(uuid, uuid[], text, uuid) owner to portier;
revoke all on function public.papier_inscrire(uuid, uuid[], text, uuid) from public, anon;
grant execute on function public.papier_inscrire(uuid, uuid[], text, uuid) to authenticated;

commit;
