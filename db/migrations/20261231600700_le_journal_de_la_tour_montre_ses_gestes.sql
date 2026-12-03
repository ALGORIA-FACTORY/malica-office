-- Le journal de la tour montre les gestes de la tour (G-01, recette du 3 décembre 2026).
--
-- `plateforme.journal_lire` lisait `audit.event_log` sous le seul tenant de l'émetteur en vigueur. Or un
-- geste de la tour sur une société (archivage, réactivation, désignation de l'émetteur, renvoi d'une
-- facture…) s'écrit sous le tenant de CETTE société : le journal ne le montrait pas. À la place, il montrait
-- comme « tour » les actes métier des membres de l'émetteur (honoraires, réglages d'un cabinet). Et un
-- réglage des factures (`plateforme.reglages_factures`) n'y figurait pas du tout.
--
-- La cause se corrige à l'écriture : une ligne d'audit dit, quand elle naît, si elle naît d'une session de la
-- tour (`app.is_platform()` : un opérateur, hors de tout tenant et hors service). C'est la même règle qui
-- ouvre chaque porte de la tour : aucune liste d'actions à tenir à jour.
--
--   audit.event_log.par_la_tour   posée par un déclencheur avant insertion, jamais par l'appelant.
--   Lignes d'avant : sont marquées celles dont l'auteur est opérateur de la plateforme. Approximation
--   assumée de l'histoire (un opérateur aussi membre d'une société a pu y agir en membre) ; la règle exacte
--   vaut pour toute ligne nouvelle.
--
--   plateforme.journal_lire       lit `event_log` où `par_la_tour`, quel que soit le tenant, nomme la
--   société visée, et ajoute les réglages de factures (`factures.reglees`, auteur et motif).
--
-- Gardé par apps/api/src/la-tour-lit-ses-journaux-ses-gabarits-ses-operateurs-et-son-catalogue.test.ts.

begin;

alter table audit.event_log add column if not exists par_la_tour boolean not null default false;
comment on column audit.event_log.par_la_tour is
  'Vrai si la ligne est née d''une session de la tour (app.is_platform() à l''insertion). Posé par le '
  'déclencheur event_log_dit_la_tour, jamais par l''appelant.';

create or replace function audit.event_log_dit_la_tour()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.par_la_tour := coalesce(app.is_platform(), false);
  return new;
end
$$;
revoke all on function audit.event_log_dit_la_tour() from public, anon, authenticated;

drop trigger if exists event_log_dit_la_tour on audit.event_log;
create trigger event_log_dit_la_tour
  before insert on audit.event_log
  for each row execute function audit.event_log_dit_la_tour();

update audit.event_log e
   set par_la_tour = true
 where not e.par_la_tour
   and exists (select 1 from app.platform_operators po where po.user_id = e.actor);

create index if not exists event_log_par_la_tour_idx on audit.event_log (at desc) where par_la_tour;

create or replace function plateforme.journal_lire(
  p_avant timestamptz default null,
  p_limite integer default 50,
  p_prefixe text default null)
returns table (le timestamptz, source text, action text, par_email text, par_nom text,
               objet text, motif text, detail jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_org := plateforme.organisation_de_la_plateforme();
  return query
    select j.le, j.source, j.action, j.par_email, j.par_nom, j.objet, j.motif, j.detail
      from (
        select e.at as le, 'tour'::text as source, e.action, u.email::text as par_email,
               pr.display_name::text as par_nom,
               (e.object_schema || '.' || e.object_table
                 || case when e.tenant_id is distinct from v_org then ' · ' || o.name else '' end) as objet,
               nullif(e.payload ->> 'motif', '') as motif, e.payload as detail
          from audit.event_log e
          left join identity.organizations o on o.id = e.tenant_id
          left join auth.users u on u.id = e.actor
          left join identity.profiles pr on pr.user_id = e.actor
         where e.par_la_tour
        union all
        select r.decide_le, 'tour'::text, 'factures.reglees'::text, u.email::text,
               pr.display_name::text, 'plateforme.reglages_factures'::text, r.motif,
               jsonb_build_object('serie', r.serie, 'chiffres', r.chiffres, 'valide_des', r.valide_des)
          from plateforme.reglages_factures r
          left join auth.users u on u.id = r.decide_par
          left join identity.profiles pr on pr.user_id = r.decide_par
         where r.decide_par is not null
        union all
        select i.created_at, 'licence'::text, 'licence.' || i.acte, u.email::text,
               pr.display_name::text, 'licence ' || i.licence_id::text, i.motif,
               jsonb_strip_nulls(jsonb_build_object('avant', i.avant, 'valeur', i.valeur,
                                                    'valeur_text', i.valeur_text,
                                                    'effet_du', i.effet_du, 'effet_au', i.effet_au))
          from plateforme.interventions i
          left join auth.users u on u.id = i.operateur
          left join identity.profiles pr on pr.user_id = i.operateur
        union all
        select p.horodatage, 'plateforme'::text, p.acte, null::text, p.utilisateur_poste, null::text,
               nullif(p.detail ->> 'motif', ''), p.detail
          from audit.journal_plateforme p
      ) j
     where (p_avant is null or j.le < p_avant)
       and (p_prefixe is null or p_prefixe = '' or starts_with(j.action, p_prefixe))
     order by j.le desc, j.action
     limit greatest(1, least(coalesce(p_limite, 50), 200));
end
$$;
comment on function plateforme.journal_lire(timestamptz, integer, text) is
  'Le journal d''audit de la tour : gestes nés d''une session de la tour (quel que soit le tenant), '
  'réglages de factures, gestes sur une licence, actes sans tenant. Lecture seule, du plus récent ; '
  'opérateur seul.';

commit;
