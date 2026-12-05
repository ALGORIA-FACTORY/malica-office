-- L'essai prévient aussi à l'écran (maquettes G1 et G2 du 4 décembre 2026).
--
-- Les derniers jours de l'essai, la pilule de l'espace PME passe en Amber. Le seuil est celui
-- de l'avis « fin proche » (`ref.socle_params.essai.preavis_jours`, lu par
-- `notif.prevenir_les_essais`) : l'écran et l'e-mail disent la même chose le même jour, et
-- l'écran ne porte aucun nombre de jours en dur. `mon_essai` rend `preavis` : vrai quand
-- l'essai court encore et qu'on est entré dans le préavis.
--
-- Rien d'autre ne change : mêmes champs, mêmes droits.

begin;

create or replace function public.mon_essai(p_tenant uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
           'etat', case when e.converti_le is not null then 'converti'
                        when current_date >= e.fin then 'termine'
                        else 'en_cours' end,
           'debut', e.debut,
           'dernier_jour', e.fin - 1,
           'jours', e.jours,
           'jours_restants', greatest(e.fin - current_date, 0),
           'preavis', e.converti_le is null
                      and current_date < e.fin
                      and p.jours is not null
                      and current_date >= e.fin - p.jours,
           'titulaire', l.titulaire = auth.uid())
    from facturation.licence_organisations lo
    join facturation.essais e on e.licence_id = lo.licence_id
    join facturation.licences l on l.id = lo.licence_id
    left join lateral (
      select sp.value_num::integer as jours
        from ref.socle_params sp
       where sp.code = 'essai.preavis_jours'
         and sp.valid_from <= current_date
         and (sp.valid_to is null or sp.valid_to >= current_date)
       order by sp.valid_from desc
       limit 1) p on true
   where lo.tenant_id = p_tenant
     and (p_tenant in (select app.member_orgs()) or app.is_platform())
$function$;
revoke all on function public.mon_essai(uuid) from public, anon;
grant execute on function public.mon_essai(uuid) to authenticated;

commit;
