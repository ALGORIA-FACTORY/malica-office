-- Chaque sortie de la bibliothèque se numérote et s'inscrit au journal.
--
-- Constat (13 décembre 2026, maquette validée de l'espace comptabilité) : une copie imprimée
-- ou téléchargée par l'équipe comptable ne laissait aucune trace côté cabinet. L'archive ZIP
-- ne s'inscrivait nulle part ; l'impression n'avait qu'une ligne d'audit par société. Une
-- copie papier ne disait ni d'où elle venait, ni si c'était la première.
--
-- Règle : toute sortie (impression, téléchargement) reçoit un numéro du cabinet, « S-0001 »,
-- dans l'ordre, et s'inscrit en ajout seul : les pièces, qui, quand, combien. Une impression
-- tamponne chaque copie de ce numéro (`impression-pdf.ts`) ; une pièce déjà imprimée par le
-- cabinet sort en DUPLICATA. L'archive téléchargée garde les originaux intacts (leur valeur
-- probante) : elle n'est pas tamponnée, elle est inscrite.
--
-- Ce que ce fichier pose :
--   1. `collab.sorties` : le journal des sorties, en ajout seul.
--   2. `app.reference_de_sortie` : « S-0042 », écrit à un seul endroit.
--   3. La porte `public.sortie_inscrire` : au portier, sous les politiques de l'appelant.
--   4. `public.sorties_v` : le journal lu par l'écran, avec la référence.
--   5. Les mentions du tampon (ns `mention_d_impression`), en fr, en et ar.

begin;

-- --- 1. Le journal des sorties ------------------------------------------------------------------

create table collab.sorties (
  id         uuid primary key default gen_random_uuid(),
  -- Le cabinet qui sort les copies : le numéro est le sien.
  tenant_id  uuid not null references identity.organizations (id),
  numero     integer not null check (numero > 0),
  nature     text not null check (nature in ('impression', 'telechargement')),
  pieces     uuid[] not null check (cardinality(pieces) > 0),
  -- Les sociétés des pièces, relevées par la porte.
  societes   uuid[] not null check (cardinality(societes) > 0),
  -- Les pièces que le cabinet avait déjà imprimées : leur copie est un duplicata.
  duplicatas uuid[] not null default '{}',
  -- Les pages composées (impression) ; une archive ne compte que ses octets.
  pages      integer check (pages > 0),
  octets     bigint not null check (octets > 0),
  par        uuid not null default auth.uid(),
  par_nom    text,
  le         timestamptz not null default now(),
  unique (tenant_id, numero)
);

comment on table collab.sorties is
  'Le journal des sorties de la bibliothèque (13 décembre 2026) : impression ou téléchargement, '
  'numéroté par cabinet, en ajout seul. Écrit par public.sortie_inscrire.';

create index sorties_tenant_idx on collab.sorties (tenant_id, le desc);
create index sorties_pieces_idx on collab.sorties using gin (pieces);
create index sorties_societes_idx on collab.sorties using gin (societes);

create trigger sorties_ajout_seulement
  before update or delete on collab.sorties
  for each row execute function app.deny_mutation();

alter table collab.sorties enable row level security;
alter table collab.sorties force row level security;
revoke all on table collab.sorties from public, anon;
grant select on table collab.sorties to authenticated;
create policy sorties_sel on collab.sorties
  for select to authenticated
  using (tenant_id in (select app.member_orgs()) or (select app.is_platform()));
create trigger service_hors_perimetre before insert or update or delete on collab.sorties
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on collab.sorties as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on collab.sorties
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
-- La porte s'exécute sous le portier : la politique d'insertion est signée de l'appelant.
create policy sorties_ins on collab.sorties
  for insert to authenticated
  with check (par = (select auth.uid()) and tenant_id in (select app.member_orgs()));
grant insert on collab.sorties to portier;

-- --- 2. La référence d'une sortie ---------------------------------------------------------------

create or replace function app.reference_de_sortie(p_numero integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'S-' || lpad(p_numero::text, 4, '0')
$$;
revoke all on function app.reference_de_sortie(integer) from public, anon;
grant execute on function app.reference_de_sortie(integer) to authenticated;

-- --- 3. La porte --------------------------------------------------------------------------------

/*
 * Inscrit une sortie et rend son numéro, avant que la copie ne parte : une impression se
 * tamponne de ce numéro. On ne sort que ce qu'on voit (RLS de l'appelant, jamais l'espace
 * privé), et seulement des sociétés que le cabinet tient (mandat en vigueur, ou son archive
 * en lecture seule) ou le cabinet lui-même.
 */
create or replace function public.sortie_inscrire(
  p_cabinet uuid, p_nature text, p_pieces uuid[], p_pages integer, p_octets bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vues       integer;
  v_societes   uuid[];
  v_duplicatas uuid[];
  v_numero     integer;
  v_id         uuid;
  v_par_nom    text;
  v_le         timestamptz;
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  if p_cabinet is null or p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;
  if p_pieces is null or cardinality(p_pieces) = 0
     or p_nature is null or p_nature not in ('impression', 'telechargement')
     or (p_pages is not null and p_pages <= 0) or p_octets is null or p_octets <= 0 then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;

  select count(*), array_agg(distinct p.tenant_id) into v_vues, v_societes
    from capture.pieces p
   where p.id = any(p_pieces) and p.vis <> 'personnel';
  if v_vues <> (select count(distinct x) from unnest(p_pieces) as x) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(v_societes) as s(id)
              where s.id <> p_cabinet
                and not exists (select 1 from identity.engagements e
                                 where e.pme_org_id = s.id and e.cabinet_org_id = p_cabinet
                                   and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on))
                and not exists (select 1 from app.mes_archives() a
                                 where a.pme = s.id and a.cabinet = p_cabinet)) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;

  -- Les numéros se suivent, sans trou ni doublon, même à deux clics simultanés.
  perform pg_advisory_xact_lock(hashtextextended('collab.sorties:' || p_cabinet::text, 0));

  if p_nature = 'impression' then
    select coalesce(array_agg(x order by x), '{}') into v_duplicatas
      from (select distinct x from unnest(p_pieces) as x) d
     where exists (select 1 from collab.sorties s
                    where s.tenant_id = p_cabinet and s.nature = 'impression'
                      and s.pieces @> array[d.x]);
  else
    v_duplicatas := '{}';
  end if;

  select coalesce(max(s.numero), 0) + 1 into v_numero
    from collab.sorties s where s.tenant_id = p_cabinet;
  v_par_nom := app.nom_au_moment(auth.uid());

  insert into collab.sorties
    (tenant_id, numero, nature, pieces, societes, duplicatas, pages, octets, par_nom)
  values (p_cabinet, v_numero, p_nature, p_pieces, v_societes, v_duplicatas, p_pages, p_octets,
          v_par_nom)
  returning id, le into v_id, v_le;

  return jsonb_build_object('id', v_id,
                            'reference', app.reference_de_sortie(v_numero),
                            'le', v_le,
                            'parNom', v_par_nom,
                            'duplicatas', to_jsonb(v_duplicatas));
end
$$;

comment on function public.sortie_inscrire(uuid, text, uuid[], integer, bigint) is
  'Inscrit une sortie de la bibliothèque (collab.sorties) et rend sa référence S-0000 ; refuse '
  'une pièce que l''appelant ne voit pas, de l''espace privé, ou d''une société hors mandat.';

alter function public.sortie_inscrire(uuid, text, uuid[], integer, bigint) owner to portier;
revoke all on function public.sortie_inscrire(uuid, text, uuid[], integer, bigint)
  from public, anon;
grant execute on function public.sortie_inscrire(uuid, text, uuid[], integer, bigint)
  to authenticated;

-- --- 4. Le journal lu par l'écran ---------------------------------------------------------------

create view public.sorties_v with (security_invoker = true) as
select s.id,
       s.tenant_id,
       s.numero,
       app.reference_de_sortie(s.numero) as reference,
       s.nature,
       s.pieces,
       s.societes,
       s.duplicatas,
       s.pages,
       s.octets,
       s.par_nom,
       s.le
  from collab.sorties s;

revoke all on public.sorties_v from public, anon;
grant select on public.sorties_v to authenticated;

-- --- 5. Les mentions du tampon ------------------------------------------------------------------

insert into ref.mentions_d_impression (code) values
  ('tampon_imprimee'), ('tampon_duplicata'), ('tampon_piece');

insert into ref.labels (ns, key, locale, value) values
  ('mention_d_impression', 'tampon_imprimee', 'fr', 'IMPRIMÉE'),
  ('mention_d_impression', 'tampon_imprimee', 'en', 'PRINTED'),
  ('mention_d_impression', 'tampon_imprimee', 'ar', 'مطبوعة'),
  ('mention_d_impression', 'tampon_duplicata', 'fr', 'DUPLICATA'),
  ('mention_d_impression', 'tampon_duplicata', 'en', 'DUPLICATE'),
  ('mention_d_impression', 'tampon_duplicata', 'ar', 'نسخة مكررة'),
  ('mention_d_impression', 'tampon_piece', 'fr', 'Pièce'),
  ('mention_d_impression', 'tampon_piece', 'en', 'Document'),
  ('mention_d_impression', 'tampon_piece', 'ar', 'الوثيقة');

commit;
