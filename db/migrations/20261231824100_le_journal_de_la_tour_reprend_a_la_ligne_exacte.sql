-- Le journal de la tour reprend à la ligne exacte où la page s'est arrêtée.
--
-- Cause. La page suivante reprenait strictement avant l'heure de la dernière ligne. Une opération qui
-- inscrit plusieurs gestes leur donne la même heure : ceux que la page coupait ne se montraient jamais.
--
-- La règle. Chaque ligne porte l'identifiant de son journal, et l'ordre est l'heure puis cet identifiant :
-- un ordre total. La page suivante reprend après ce couple. Sans identifiant, `p_avant` garde son sens.
--
-- REJEU (R11) : la signature et la forme rendue changent ; la fonction est retirée puis recréée, avec les
-- mêmes droits. Aucune donnée.

begin;

drop function if exists plateforme.journal_lire(timestamptz, integer, text);
drop function if exists plateforme.journal_lire(timestamptz, integer, text, uuid);
create function plateforme.journal_lire(p_avant timestamp with time zone default null::timestamp with time zone, p_limite integer default 50, p_prefixe text default null::text, p_avant_id uuid default null::uuid)
 returns table(le timestamp with time zone, source text, action text, par_email text, par_nom text, objet text, motif text, detail jsonb, id uuid)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_org uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_org := plateforme.organisation_de_la_plateforme();
  return query
    select j.le, j.source, j.action, j.par_email, j.par_nom, j.objet, j.motif, j.detail, j.id
      from (
        select e.at as le, 'tour'::text as source, e.action, u.email::text as par_email,
               pr.display_name::text as par_nom,
               (e.object_schema || '.' || e.object_table
                 || case when e.tenant_id is distinct from v_org then ' · ' || o.name else '' end) as objet,
               nullif(e.payload ->> 'motif', '') as motif, e.payload as detail, e.id
          from audit.event_log e
          left join identity.organizations o on o.id = e.tenant_id
          left join auth.users u on u.id = e.actor
          left join identity.profiles pr on pr.user_id = e.actor
         where e.par_la_tour
            or (e.par_la_tour is null and v_org is not null and e.tenant_id = v_org)
        union all
        select r.decide_le, 'tour'::text, 'factures.reglees'::text, u.email::text,
               pr.display_name::text, 'plateforme.reglages_factures'::text, r.motif,
               jsonb_build_object('serie', r.serie, 'chiffres', r.chiffres, 'valide_des', r.valide_des), r.id
          from plateforme.reglages_factures r
          left join auth.users u on u.id = r.decide_par
          left join identity.profiles pr on pr.user_id = r.decide_par
         where r.decide_par is not null
        union all
        select i.created_at, 'licence'::text, 'licence.' || i.acte, u.email::text,
               pr.display_name::text, 'licence ' || i.licence_id::text, i.motif,
               jsonb_strip_nulls(jsonb_build_object('avant', i.avant, 'valeur', i.valeur,
                                                    'valeur_text', i.valeur_text,
                                                    'effet_du', i.effet_du, 'effet_au', i.effet_au)), i.id
          from plateforme.interventions i
          left join auth.users u on u.id = i.operateur
          left join identity.profiles pr on pr.user_id = i.operateur
        union all
        select p.horodatage, 'plateforme'::text, p.acte, null::text, p.utilisateur_poste, null::text,
               nullif(p.detail ->> 'motif', ''), p.detail, p.id
          from audit.journal_plateforme p
      ) j
     where (p_avant is null or j.le < p_avant or (j.le = p_avant and j.id < p_avant_id))
       and (p_prefixe is null or p_prefixe = '' or starts_with(j.action, p_prefixe))
     order by j.le desc, j.id desc
     limit greatest(1, least(coalesce(p_limite, 50), 200));
end
$function$;

revoke all on function plateforme.journal_lire(timestamptz, integer, text, uuid) from public;
grant execute on function plateforme.journal_lire(timestamptz, integer, text, uuid) to authenticated;
comment on function plateforme.journal_lire(timestamptz, integer, text, uuid) is
  'Le journal de la tour, du plus récent. La page suivante reprend après (p_avant, p_avant_id), l''heure '
  'et l''identifiant de la dernière ligne lue : aucune ligne ne se saute ni ne revient.';

commit;
