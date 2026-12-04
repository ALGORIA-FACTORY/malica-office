-- Le journal de la tour montre les gestes de la tour (G-01, recette du 3 décembre 2026 ; revu au retest).
--
-- `plateforme.journal_lire` lisait `audit.event_log` sous le seul tenant de l'émetteur en vigueur. Or un
-- geste de la tour sur une société (archivage, réactivation, désignation de l'émetteur, renvoi d'une
-- facture…) s'écrit sous le tenant de CETTE société : le journal ne le montrait pas. À la place, il montrait
-- comme « tour » les actes métier des membres de l'émetteur (honoraires, réglages d'un cabinet). Et un
-- réglage des factures (`plateforme.reglages_factures`) n'y figurait pas du tout.
--
-- Une ligne est « tour » quand le geste PASSE PAR LA PORTE DE LA TOUR, pas parce que son auteur est
-- opérateur : sur le pilote, le dirigeant est opérateur ET membre d'une société, et ses actes de membre ne
-- sont pas des gestes de la tour (retest G-01). L'API pose, pour un appel du dépôt `tour` admis
-- (`apps/api/src/rpc.ts`), la marque de transaction `malica.porte = 'tour'` — comme `malica.origine`, un
-- client ne la pose pas. La base la lit à l'insertion, avec `app.is_platform()`.
--
--   audit.event_log.par_la_tour   vrai : passé par la porte de la tour ; faux : non ; NULL : ligne d'avant
--   cette migration, dont on ne sait pas d'où elle venait. Posée par un déclencheur avant insertion,
--   jamais par l'appelant.
--
--   plateforme.journal_lire       lit les lignes « tour » quel que soit le tenant, nomme la société visée,
--   ajoute les réglages de factures (`factures.reglees`, auteur et motif). Les lignes d'avant se lisent
--   COMME AVANT (sous le tenant de l'émetteur) : rien n'est deviné.
--
-- Gardé par apps/api/src/la-tour-lit-ses-journaux-ses-gabarits-ses-operateurs-et-son-catalogue.test.ts.

begin;

-- Sans défaut à l'ajout : les lignes d'avant restent NULL (inconnu), sans réécriture de la table.
alter table audit.event_log add column if not exists par_la_tour boolean;
comment on column audit.event_log.par_la_tour is
  'Vrai si le geste est passé par la porte de la tour (marque de transaction malica.porte = tour, posée '
  'par l''API, et app.is_platform()) ; faux sinon ; NULL pour une ligne d''avant 20261231600700. Posé par '
  'le déclencheur event_log_dit_la_tour, jamais par l''appelant.';

create or replace function audit.event_log_dit_la_tour()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.par_la_tour := coalesce(current_setting('malica.porte', true), '') = 'tour'
                     and coalesce(app.is_platform(), false);
  return new;
end
$$;
revoke all on function audit.event_log_dit_la_tour() from public, anon, authenticated;

drop trigger if exists event_log_dit_la_tour on audit.event_log;
create trigger event_log_dit_la_tour
  before insert on audit.event_log
  for each row execute function audit.event_log_dit_la_tour();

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
            or (e.par_la_tour is null and v_org is not null and e.tenant_id = v_org)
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
  'Le journal d''audit de la tour : gestes passés par la porte de la tour (quel que soit le tenant), '
  'réglages de factures, gestes sur une licence, actes sans tenant. Lecture seule, du plus récent ; '
  'opérateur seul.';

commit;
