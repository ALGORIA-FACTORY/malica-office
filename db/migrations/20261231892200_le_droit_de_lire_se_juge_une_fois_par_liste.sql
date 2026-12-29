-- Le droit de lire se juge une fois par liste, plus une fois par pièce (29 décembre 2026).
--
-- La file de la comptabilité mettait 9 s à 300 pièces et dépassait le délai à 1 000. La cause est
-- commune à toutes les lectures lentes : `app.piece_lisible` refait, à CHAQUE pièce, la liste des
-- sociétés de la personne et celle de ses mandats (0,8 ms), et une liste la rappelle plusieurs fois
-- par pièce, dans ses fonctions et dans les politiques des tables qu'elle lit. La nature des achats
-- y ajoutait la relecture, pour chaque achat, de tous les choix déjà faits dans la société.
--
-- Rien ne change dans ce que chacun lit. Ce qui change est l'endroit où le droit se calcule :
--
--   1. `app.engaged_orgs` regarde le rôle une fois par comptabilité, et non une fois par mandat ;
--   2. la règle de lecture s'écrit pour une LISTE (`app.pieces_lisibles`) ; `app.piece_lisible` est
--      cette règle pour une pièce ;
--   3. les politiques demandent d'abord si la pièce elle-même se lit : sa propre politique le sait
--      déjà, d'un trait pour toute la requête. Une pièce qui ne se lirait que par l'archive d'un
--      mandat clos suit la règle d'avant ;
--   4. le suivi, les demandes, le référentiel et la nature des achats se lisent aussi pour une
--      liste ; la fonction d'une pièce appelle celle de la liste : une seule règle, une seule écriture.
--
-- REJEU (R11) : aucune horloge nouvelle, rien ne s'écrit dans `ref`.

begin;

-- 1. Le rôle dans la comptabilité, une fois par comptabilité.
create or replace function app.engaged_orgs()
returns setof uuid
language plpgsql
stable security definer
set search_path to ''
as $$
#variable_conflict use_column
begin
  return query
  with comptabilites as materialized (
    select m.id, app.has_org_role(m.id, array['expert']) as responsable
      from app.member_orgs() m (id)
     where (select app.service()) is null)
  select e.pme_org_id
    from identity.engagements e
    join comptabilites c on c.id = e.cabinet_org_id
   where app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
     and (
       c.responsable
       or exists (select 1 from collab.assignments a
                   where a.cabinet_tenant_id = e.cabinet_org_id
                     and a.client_tenant_id = e.pme_org_id
                     and a.collaborator_id = auth.uid()
                     and a.active)
     )
  union
  select x from app.dossiers_du_comptable_interne() x
  ;
end
$$;

-- 2. La règle de lecture, pour une liste ; pour une pièce, la même. Le plan ne dépend pas de la
-- liste : `force_generic_plan` évite de le refaire à chaque appel, ce qui coûtait plus que la règle.
create or replace function app.pieces_lisibles(p_pieces uuid[])
returns setof uuid
language plpgsql
stable security definer
set search_path to ''
set plan_cache_mode to force_generic_plan
as $$
#variable_conflict use_column
begin
  return query
  select d.id
    from (select distinct u.id from unnest(p_pieces) u (id)) d
    -- La version courante juge : une version précédente n'a pas de
    -- visibilité propre.
    join capture.pieces p on p.id = app.version_courante(d.id)
   where (p.archivee_le is null and (
              (p.vis = 'personnel'::app.vis_t and p.created_by = auth.uid())
           or (p.vis in ('entite'::app.vis_t, 'partage'::app.vis_t) and (
                 p.tenant_id in (select app.orgs_avec_droit('societe.tout_voir'))
                 or (p.tenant_id in (select app.member_orgs()) and p.created_by = auth.uid())))
           or (p.vis = 'partage'::app.vis_t and p.tenant_id in (select app.engaged_orgs()))))
      or (p.archivee_le is not null
          and p.tenant_id in (select app.engaged_orgs())
          and app.piece_connue_du_cabinet(p.id))
      -- L'exception, et elle est nommée.
      or app.plateforme_requise(p.tenant_id)
      -- Le relecteur de nuit : les pièces de son dossier, en LECTURE, tant
      -- qu'une relecture y est due ou en cours, jamais plus que l'auteur de la
      -- pièce relue n'en verrait (`app.piece_lisible_au_relecteur`) : l'analyse
      -- juge la pièce contre son dossier (doublon probable). Il n'ÉCRIT que sur
      -- la pièce qu'il relit.
      or case when app.dossier_du_service() is null then false
              else app.piece_lisible_au_relecteur(p.tenant_id, p.id, p.vis, p.created_by,
                                                  p.archivee_le) end;
end
$$;
revoke all on function app.pieces_lisibles(uuid[]) from public;
grant execute on function app.pieces_lisibles(uuid[]) to authenticated, portier;

create or replace function app.piece_lisible(p_piece uuid)
returns boolean
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  return exists (select 1 from app.pieces_lisibles(array[p_piece]));
end
$$;

-- 3. Les politiques qui suivent la pièce : sa propre politique répond d'abord.
do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as la_table, c.relname, y.polname,
           pg_get_expr(y.polqual, y.polrelid) as regle
      from pg_policy y join pg_class c on c.oid = y.polrelid
     where pg_get_expr(y.polqual, y.polrelid) like '%app.piece_lisible(piece_id)%'
  loop
    execute format('alter policy %I on %s using (%s)', r.polname, r.la_table,
      replace(r.regle, 'app.piece_lisible(piece_id)', format(
        'case when exists (select 1 from capture.pieces la_piece
                            where la_piece.id = %I.piece_id
                              and la_piece.tenant_id not in (select app.archive_orgs()))
              then true else app.piece_lisible(piece_id) end', r.relname)));
  end loop;
end
$$;

-- 4a. Le référentiel de chaque pièce.
create or replace function app.packs_des_pieces(p_pieces uuid[])
returns table (piece_id uuid, pack_version_id uuid)
language plpgsql
stable security definer
set search_path to ''
set plan_cache_mode to force_generic_plan
as $$
#variable_conflict use_column
begin
  -- Rien pour qui ne lit pas la pièce : la fonction voit sous la RLS, pas à côté.
  return query
  select l.id,
         coalesce((select a.pack_version_id from capture.analyses a
                    where a.piece_id = l.id order by a.created_at desc limit 1),
                  (select app.pack_du_dossier(p.tenant_id, current_date)
                     from capture.pieces p where p.id = l.id))
    from app.pieces_lisibles(p_pieces) l (id);
end
$$;
revoke all on function app.packs_des_pieces(uuid[]) from public;
grant execute on function app.packs_des_pieces(uuid[]) to authenticated, portier;

create or replace function app.pack_de_la_piece(p_piece uuid)
returns uuid
language sql
stable
set search_path to ''
as $$
  select k.pack_version_id from app.packs_des_pieces(array[p_piece]) k
$$;

-- 4b. Le suivi de chaque pièce.
create or replace function app.suivis_des_pieces(p_pieces uuid[])
returns table (piece_id uuid, envoyee_le timestamptz, vue_le timestamptz, vue_par text,
               corrigee_le timestamptz, prise_le timestamptz, prise text, prise_par text)
language plpgsql
stable security definer
set search_path to ''
set plan_cache_mode to force_generic_plan
as $$
#variable_conflict use_column
begin
  return query
  with pieces as materialized (
    select l.id, p.tenant_id, p.vis
      from app.pieces_lisibles(p_pieces) l (id)
      join capture.pieces p on p.id = app.version_courante(l.id)),
  -- Client SEULEMENT : membre de la société sans superviser son dossier.
  dossiers as materialized (
    select d.tenant_id,
           d.tenant_id in (select app.member_orgs())
             and not app.prepare_le_dossier(d.tenant_id) as client
      from (select distinct q.tenant_id from pieces q) d)
  select q.id,
         case when q.vis = 'partage'::app.vis_t then app.dernier_envoi(q.id) end,
         vue.vue_le, vue.name,
         app.corrigee_par_le_client(q.id),
         case when e.id is not null then pc.prise_le else c.classe_le end,
         case when e.id is not null then o.origine
              when c.classe_le is not null then 'classee' end,
         -- Le client lit « Prise en charge » ; le nom du comptable reste au cabinet.
         case when not d.client then
           case when e.id is not null then pc.par_nom else c.par_nom end
         end
    from pieces q
    join dossiers d on d.tenant_id = q.tenant_id
    left join lateral (
      select v.vue_le, o.name
        from capture.vues v
        join identity.organizations o on o.id = v.cabinet_org_id
       where v.piece_id = any(array(select app.versions_de_la_piece(q.id)))
         -- La vue d'un propriétaire (lot 4) n'est pas celle du cabinet.
         and v.cabinet_org_id <> v.tenant_id
       order by v.vue_le desc
       limit 1) vue on true
    cross join lateral (select app.ecriture_prise_en_charge_lue(q.id) as id offset 0) e
    left join lateral (
      select x.tenant_id, x.prise_le, x.par_nom
        from socle.prises_en_charge x
       where x.ecriture_id = e.id
       order by x.prise_le desc
       limit 1) pc on true
    left join lateral app.ecriture_prise_en_charge(pc.tenant_id, e.id) o on e.id is not null
    -- Sans écriture : le classement que le cabinet n'a pas défait par un retour.
    left join lateral app.classement_en_vigueur(q.id) c on e.id is null;
end
$$;
revoke all on function app.suivis_des_pieces(uuid[]) from public;
grant execute on function app.suivis_des_pieces(uuid[]) to authenticated, portier;

create or replace function app.suivi_de_la_piece(p_piece uuid)
returns table (envoyee_le timestamptz, vue_le timestamptz, vue_par text, corrigee_le timestamptz,
               prise_le timestamptz, prise text, prise_par text)
language sql
stable
set search_path to ''
as $$
  select s.envoyee_le, s.vue_le, s.vue_par, s.corrigee_le, s.prise_le, s.prise, s.prise_par
    from app.suivis_des_pieces(array[p_piece]) s
$$;

-- 4c. L'état des demandes de chaque pièce.
create or replace function app.etats_des_demandes_lisibles(p_pieces uuid[])
returns table (piece_id uuid, objet text, etape text, fait text, note text,
               created_at timestamptz, transmise boolean)
language plpgsql
stable security definer
set search_path to ''
set plan_cache_mode to force_generic_plan
as $$
#variable_conflict use_column
begin
  return query
  select l.id, e.objet, e.etape, e.fait, e.note, e.created_at, e.transmise
    from app.pieces_lisibles(p_pieces) l (id)
    join capture.pieces p on p.id = l.id
    cross join lateral app.etat_des_demandes(l.id) e
   where e.etape = 'cabinet' or p.tenant_id in (select app.member_orgs());
end
$$;
revoke all on function app.etats_des_demandes_lisibles(uuid[]) from public;
grant execute on function app.etats_des_demandes_lisibles(uuid[]) to authenticated, portier;

create or replace function app.etat_des_demandes_lisible(p_piece uuid)
returns table (objet text, etape text, fait text, note text, created_at timestamptz,
               transmise boolean)
language sql
stable
set search_path to ''
as $$
  select e.objet, e.etape, e.fait, e.note, e.created_at, e.transmise
    from app.etats_des_demandes_lisibles(array[p_piece]) e
$$;

-- 4d. Le jour qui date la nature, et le fournisseur, de chaque pièce.
create or replace function app.jours_de_la_nature(p_pieces uuid[])
returns table (piece_id uuid, jour date)
language sql
stable
set search_path to ''
as $$
  select v.id,
         coalesce(app.date_dite(v.id),
                  case when x.payload ->> 'document_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                       then (x.payload ->> 'document_date')::date end,
                  v.recue_le)
    from public.pieces_v v
    left join lateral (select z.payload from capture.extractions z
                        where z.piece_id = v.id order by z.created_at desc limit 1) x on true
   where v.id = any(p_pieces)
$$;
revoke all on function app.jours_de_la_nature(uuid[]) from public;
grant execute on function app.jours_de_la_nature(uuid[]) to authenticated;

create or replace function app.jour_de_la_nature(p_piece uuid)
returns date
language sql
stable
set search_path to ''
as $$
  select j.jour from app.jours_de_la_nature(array[p_piece]) j
$$;

create or replace function app.fournisseurs_des_pieces(p_pieces uuid[])
returns table (piece_id uuid, matricule text, nom text)
language sql
stable
set search_path to ''
as $$
  select u.id,
         nullif(upper(regexp_replace(
           coalesce(x.payload -> 'references' ->> 'matricule_fiscal', ''),
           '[^0-9A-Za-z]', '', 'g')), ''),
         nullif(lower(btrim(regexp_replace(
           coalesce(app.emetteur_dit(u.id), x.payload ->> 'issuer', ''), '\s+', ' ', 'g'))), '')
    from (select distinct z.id from unnest(p_pieces) z (id)) u
    left join lateral (select z.payload from capture.extractions z
                        where z.piece_id = u.id order by z.created_at desc limit 1) x on true
$$;
revoke all on function app.fournisseurs_des_pieces(uuid[]) from public;
grant execute on function app.fournisseurs_des_pieces(uuid[]) to authenticated;

create or replace function app.fournisseur_de_la_piece(p_piece uuid)
returns table (matricule text, nom text)
language sql
stable
set search_path to ''
as $$
  select f.matricule, f.nom from app.fournisseurs_des_pieces(array[p_piece]) f
$$;

-- 4e. L'habitude du fournisseur : ce qu'une personne a retenu, chez le même fournisseur, pour une
-- autre pièce de la société. Les choix déjà faits se lisent UNE fois, puis se rapprochent par le
-- matricule, à défaut par le nom.
create or replace function app.natures_du_fournisseur(p_pieces uuid[], p_designations text[],
                                                      p_retenue boolean)
returns table (rang bigint, famille_code text)
language sql
stable
set search_path to ''
as $$
  with demandes as materialized (
    select d.rang, p.id, p.tenant_id, f.matricule, f.nom,
           lower(btrim(coalesce(d.designation, ''))) as designation
      from unnest(p_pieces, p_designations) with ordinality d (piece, designation, rang)
      join capture.pieces p on p.id = d.piece
      join app.fournisseurs_des_pieces(p_pieces) f on f.piece_id = p.id),
  derniers as materialized (
    select distinct on (c.piece_id, c.ordinal) c.*
      from capture.familles_choisies c
     where c.tenant_id in (select d.tenant_id from demandes d)
     order by c.piece_id, c.ordinal, c.decided_at desc),
  retenus as materialized (
    select c.piece_id, c.tenant_id, c.famille_code, c.decided_at, f.matricule, f.nom,
           lower(btrim(coalesce(a.designation, ''))) as designation
      from derniers c
      join app.fournisseurs_des_pieces(array(select distinct x.piece_id from derniers x)) f
        on f.piece_id = c.piece_id
      left join capture.piece_articles a on a.piece_id = c.piece_id and a.ordinal = c.ordinal
     where c.nature_libre is null
       and (c.pour_le_fournisseur or (not p_retenue and c.origine = 'societe'))
       and not exists (select 1 from ref.charge_familles r
                        where r.code = c.famille_code and r.is_fallback)),
  rapproches as (
    select d.rang, c.famille_code, c.designation = d.designation as meme_article, c.decided_at
      from demandes d
      join retenus c on c.tenant_id = d.tenant_id and c.matricule = d.matricule
     where c.piece_id <> d.id
    union all
    -- Le nom ne parle que si l'une des deux pièces n'a pas de matricule.
    select d.rang, c.famille_code, c.designation = d.designation, c.decided_at
      from demandes d
      join retenus c on c.tenant_id = d.tenant_id and c.nom = d.nom
     where c.piece_id <> d.id and (c.matricule is null or d.matricule is null))
  select distinct on (r.rang) r.rang, r.famille_code
    from rapproches r
   order by r.rang, r.meme_article desc, r.decided_at desc
$$;
revoke all on function app.natures_du_fournisseur(uuid[], text[], boolean) from public;
grant execute on function app.natures_du_fournisseur(uuid[], text[], boolean) to authenticated;

create or replace function app.nature_du_fournisseur(p_piece uuid, p_designation text,
                                                     p_retenue boolean)
returns text
language sql
stable
set search_path to ''
as $$
  select n.famille_code
    from app.natures_du_fournisseur(array[p_piece], array[p_designation], p_retenue) n
$$;

-- 4f. La nature de chaque ligne de ces achats.
create or replace function public.natures_des_achats(p_pieces uuid[])
returns table (piece_id uuid, ordinal smallint, designation text, total_ht numeric,
               pack_version_id uuid, famille_code text, source text, origine text,
               nature_libre text, pour_le_fournisseur boolean, bien jsonb, motif text,
               en_lot boolean)
language sql
stable
set search_path to ''
as $$
  with demandees as materialized (
    select distinct u.id from unnest(p_pieces) u (id)),
  articles as materialized (
    select a.piece_id, a.ordinal, a.designation, a.total_ht, a.pack_version_id, a.famille_code,
           a.bien
      from public.piece_articles_v a where a.piece_id = any(p_pieces)),
  sans_article as materialized (
    select d.id from demandees d where not exists (select 1 from articles a where a.piece_id = d.id)),
  lues as (
    select a.piece_id, a.ordinal, a.designation, a.total_ht, a.pack_version_id, a.famille_code,
           a.bien
      from articles a
    union all
    select s.id, 0::smallint, null, null, k.pack_version_id, null, null
      from sans_article s
      left join app.packs_des_pieces(array(select x.id from sans_article x)) k
             on k.piece_id = s.id),
  datees as materialized (
    select l.*, j.jour from lues l
      left join app.jours_de_la_nature(p_pieces) j on j.piece_id = l.piece_id),
  replis as materialized (
    select r.pack_version_id, r.jour, app.famille_de_repli(r.pack_version_id, r.jour) as code
      from (select distinct d.pack_version_id, d.jour from datees d) r),
  lignes as materialized (
    select l.piece_id, l.ordinal, l.designation, l.total_ht, l.pack_version_id, l.bien, r.code as repli,
           c.famille_code as choisie, c.origine, c.nature_libre, c.pour_le_fournisseur,
           c.motif, c.en_lot,
           case when l.famille_code is distinct from r.code then l.famille_code end as reconnue
      from datees l
      left join replis r on r.pack_version_id is not distinct from l.pack_version_id
                        and r.jour is not distinct from l.jour
      left join lateral (
        select fc.famille_code, fc.origine, fc.nature_libre, fc.pour_le_fournisseur,
               fc.motif, fc.en_lot
          from capture.familles_choisies fc
         where fc.piece_id = l.piece_id and fc.ordinal in (0, l.ordinal)
         order by fc.decided_at desc limit 1) d on true
      -- Un choix défait (la famille de repli, sans un mot) ne retient plus rien.
      left join lateral (
        select d.famille_code, d.origine, d.nature_libre, d.pour_le_fournisseur,
               d.motif, d.en_lot
         where d.famille_code is distinct from r.code or d.nature_libre is not null) c on true),
  -- Pour un bien, ce qu'une personne a retenu pour ce fournisseur passe avant ce que sa valeur
  -- propose ; pour le reste, l'habitude ne parle que si aucune règle ne reconnaît la ligne.
  a_demander as materialized (
    select l.piece_id, l.ordinal, l.designation, l.pack_version_id, l.bien,
           row_number() over () as rang
      from lignes l where l.choisie is null and (l.bien is not null or l.reconnue is null)),
  habitudes as materialized (
    select q.piece_id, q.ordinal, n.famille_code
      from app.natures_du_fournisseur(
             array(select x.piece_id from a_demander x order by x.rang),
             array(select x.designation from a_demander x order by x.rang), true) n
      join a_demander q on q.rang = n.rang
     -- Au-dessus du seuil, la charge exige son motif à chaque fois : elle ne s'hérite pas.
     where not (coalesce((q.bien ->> 'auDessus')::boolean, false)
                and exists (select 1 from ref.charge_familles f
                             where f.pack_version_id = q.pack_version_id
                               and f.code = n.famille_code and f.nature_d_un_bien = 'charge')))
  select l.piece_id, l.ordinal, l.designation, l.total_ht, l.pack_version_id,
         coalesce(l.choisie, h.famille_code, l.reconnue, l.repli),
         case when l.choisie is not null then 'personne'
              when h.famille_code is not null then 'habitude'
              when l.reconnue is not null then 'regle'
              else 'repli' end,
         l.origine, l.nature_libre, coalesce(l.pour_le_fournisseur, false),
         l.bien, l.motif, coalesce(l.en_lot, false)
    from lignes l
    left join habitudes h on h.piece_id = l.piece_id and h.ordinal = l.ordinal
   order by l.piece_id, l.ordinal
$$;
revoke all on function public.natures_des_achats(uuid[]) from public, anon;
grant execute on function public.natures_des_achats(uuid[]) to authenticated;

create or replace function public.natures_de_l_achat(p_piece uuid)
returns table (ordinal smallint, designation text, total_ht numeric, pack_version_id uuid,
               famille_code text, source text, origine text, nature_libre text,
               pour_le_fournisseur boolean, bien jsonb, motif text, en_lot boolean)
language sql
stable
set search_path to ''
as $$
  select n.ordinal, n.designation, n.total_ht, n.pack_version_id, n.famille_code, n.source,
         n.origine, n.nature_libre, n.pour_le_fournisseur, n.bien, n.motif, n.en_lot
    from public.natures_des_achats(array[p_piece]) n
$$;

-- 4g. Le jour où chaque pièce est entrée au journal, et l'habitude de la vente qui s'y arrête.
create or replace function app.pieces_inscrites_le(p_pieces uuid[])
returns table (piece_id uuid, inscrite_le timestamptz)
language plpgsql
stable security definer
set search_path to ''
set plan_cache_mode to force_generic_plan
as $$
#variable_conflict use_column
begin
  return query
  select l.id, max(e.booked_at)
    from app.pieces_lisibles(p_pieces) l (id)
    cross join lateral app.versions_de_la_piece(l.id) v (id)
    join socle.ecritures e on e.piece_id = v.id
   where e.nature = 'piece' and app.ecriture_vivante(e.id)
   group by l.id;
end
$$;
revoke all on function app.pieces_inscrites_le(uuid[]) from public;
grant execute on function app.pieces_inscrites_le(uuid[]) to authenticated, portier;

create or replace function app.piece_inscrite_le(p_piece uuid)
returns timestamptz
language sql
stable
set search_path to ''
as $$
  select i.inscrite_le from app.pieces_inscrites_le(array[p_piece]) i
$$;

create or replace function public.natures_de_la_vente(p_pieces uuid[])
returns table(piece_id uuid, designation text, choisie text, pour_l_article boolean, habitude text)
language sql
stable
set search_path to ''
as $$
  with articles as (
    select a.piece_id, min(a.ordinal) as ordinal, min(btrim(a.designation)) as designation,
           app.designation_comparable(a.designation) as article
      from capture.piece_articles a
     where a.piece_id = any (p_pieces)
     group by a.piece_id, app.designation_comparable(a.designation)
    union all
    select p.id, 0, null, null
      from capture.pieces p
     where p.id = any (p_pieces)
       and not exists (select 1 from capture.piece_articles a where a.piece_id = p.id)),
  pieces as materialized (
    select p.id, p.tenant_id, coalesce(i.inscrite_le, 'infinity') as jusqu_au
      from capture.pieces p
      left join app.pieces_inscrites_le(p_pieces) i on i.piece_id = p.id
     where p.id = any (p_pieces))
  select l.piece_id, l.designation, c.nature, coalesce(c.pour_l_article, false), h.nature
    from articles l
    join pieces p on p.id = l.piece_id
    left join lateral (
      select x.nature, x.pour_l_article from capture.natures_de_vente_choisies x
       where x.piece_id = l.piece_id and (x.designation is null or x.designation = l.article)
       order by x.decided_at desc limit 1) c on true
    left join lateral (
      select x.nature from capture.natures_de_vente_choisies x
       where x.tenant_id = p.tenant_id and x.piece_id <> l.piece_id
         and x.pour_l_article and x.designation = l.article
         and x.decided_at <= p.jusqu_au
         -- Décochée ensuite sur la même vente, elle n'est plus retenue.
         and not exists (select 1 from capture.natures_de_vente_choisies y
                          where y.piece_id = x.piece_id and y.designation = x.designation
                            and y.decided_at > x.decided_at and y.decided_at <= p.jusqu_au)
       order by x.decided_at desc limit 1) h on true
   order by l.piece_id, l.ordinal
$$;

-- 5. Les faits du suivi suivent l'index de la pièce. « in (select versions) » faisait parcourir toutes
-- les précisions, et toutes les prises en charge, pour CHAQUE pièce.
--
-- La chaîne des reprises d'une photo se remonte de lien en lien, par l'index de chaque bout : écrite
-- en récursion, elle parcourait toutes les reprises de TOUTES les sociétés, jusqu'à dix-neuf fois
-- par pièce lue. En PL/pgSQL, son plan se garde.
create or replace function app.reprises_ouvertes(p_piece uuid)
returns boolean
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_tenant uuid;
  v_auteur uuid;
begin
  -- Le lien le plus ancien juge : une pièce est une reprise avant d'être reprise à son tour.
  select r.tenant_id, r.auteur into v_tenant, v_auteur
    from capture.remplacements r where r.remplacee_par = p_piece;
  if not found then
    select r.tenant_id, r.auteur into v_tenant, v_auteur
      from capture.remplacements r where r.piece_id = p_piece;
  end if;
  return found and app.chaine_ouverte(v_tenant, v_auteur);
end
$$;
revoke all on function app.reprises_ouvertes(uuid) from public;

create or replace function app.version_courante(p_piece uuid)
returns uuid
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_id uuid := p_piece;
  v_suivante uuid;
begin
  if app.reprises_ouvertes(p_piece) then
    loop
      select r.remplacee_par into v_suivante from capture.remplacements r where r.piece_id = v_id;
      exit when not found;
      v_id := v_suivante;
    end loop;
  end if;
  return v_id;
end
$$;

create or replace function app.versions_de_la_piece(p_piece uuid)
returns setof uuid
language plpgsql
stable security definer rows 2
set search_path to ''
as $$
declare
  v_id uuid;
  v_precedente uuid;
begin
  if not app.reprises_ouvertes(p_piece) then
    return next p_piece;
    return;
  end if;
  v_id := app.version_courante(p_piece);
  loop
    return next v_id;
    select r.piece_id into v_precedente from capture.remplacements r where r.remplacee_par = v_id;
    exit when not found;
    v_id := v_precedente;
  end loop;
end
$$;

create or replace function app.dernier_envoi(p_piece uuid)
returns timestamptz
language sql
stable
set search_path to ''
as $$
  select greatest(
    -- Une pièce transmise avant le 11 octobre 2026 n'a pas de date d'envoi :
    -- la file du cabinet la range à sa date de dépôt, le suivi aussi.
    (select coalesce(p.transmise_le, p.created_at) from capture.pieces p
      where p.id = app.version_courante(p_piece)),
    (select max(a.at) from audit.event_log a
      where a.object_table = 'pieces' and a.action = 'piece.renvoyee'
        and a.object_id = any(array(select app.versions_de_la_piece(p_piece)))))
$$;

create or replace function app.corrigee_par_le_client(p_piece uuid)
returns timestamptz
language sql
stable
set search_path to ''
as $$
  with p as (
    select tenant_id, coalesce(transmise_le, created_at) as envoyee_le
      from capture.pieces where id = app.version_courante(p_piece)
  ),
  c as (
    select pr.decided_at as le
      from capture.precisions pr, p
     where pr.piece_id = any(array(select app.versions_de_la_piece(p_piece)))
       and exists (select 1 from identity.memberships m
                    where m.tenant_id = p.tenant_id and m.user_id = pr.decided_by)
    union all
    select r.created_at
      from capture.remplacements r
     where r.remplacee_par = any(array(select app.versions_de_la_piece(p_piece)))
  )
  select max(c.le) from c, p where c.le > p.envoyee_le
$$;

create or replace function app.ecriture_prise_en_charge_lue(p_piece uuid)
returns uuid
language sql
stable security definer
set search_path to ''
as $$
  -- Vivante, de nature « pièce », sur toutes les versions, prise en charge par
  -- un cabinet — la plus récente prise d'abord. SANS garde : réservée aux
  -- fonctions qui ont déjà jugé la pièce lisible.
  select e.id
    from socle.ecritures e
    cross join lateral (select pc.prise_le from socle.prises_en_charge pc
                         where pc.ecriture_id = e.id order by pc.prise_le desc limit 1) prise
   where e.piece_id = any(array(select app.versions_de_la_piece(p_piece)))
     and e.nature = 'piece'
     and app.ecriture_vivante(e.id)
   order by prise.prise_le desc
   limit 1
$$;

-- 6. La piste d'une pièce. Le journal entier passait par sa politique avant qu'on n'y cherche la
-- pièce : le temps suivait la taille du journal de TOUTES les sociétés. Deux index trouvent les
-- événements, et la politique du journal juge ensuite ceux-là seulement : cette fonction ne rend que
-- des identifiants, des seuls dossiers que la personne lit.
create index if not exists event_log_objet_idx on audit.event_log (object_id);
create index if not exists event_log_piece_du_fait_idx on audit.event_log ((payload ->> 'piece_id'))
  where payload ->> 'piece_id' is not null;

create or replace function app.evenements_de_la_piece(p_piece uuid)
returns setof uuid
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  return query
  select e.id
    from audit.event_log e
   where (e.object_id = p_piece or e.payload ->> 'piece_id' = p_piece::text)
     and app.dossier_ouvert(e.tenant_id);
end
$$;
revoke all on function app.evenements_de_la_piece(uuid) from public;
grant execute on function app.evenements_de_la_piece(uuid) to authenticated;

commit;
