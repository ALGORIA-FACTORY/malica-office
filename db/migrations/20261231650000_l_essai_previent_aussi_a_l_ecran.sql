-- L'essai prévient aussi à l'écran (maquettes G1 et G2 du 4 décembre 2026).
--
-- Les derniers jours de l'essai, la pilule de l'espace PME passe en Amber. Le seuil est celui
-- de l'avis « fin proche » (`essai.preavis_jours`, que `notif.prevenir_les_essais` lit déjà) :
-- l'écran et l'e-mail disent la même chose le même jour, et l'écran ne porte aucun nombre de
-- jours en dur.
--
--   - `notif.preavis_de_l_essai(date)` lit ce seuil à un jour donné. Elle vit avec les avis : la
--     facturation et les portes publiques ne relisent pas le référentiel elles-mêmes
--     (`la-fiscalite-ne-s-ecrit-jamais-en-dur`).
--   - `public.mon_essai` rend en plus `preavis` : vrai quand l'essai court encore et qu'on est
--     entré dans le préavis. Le reste est la définition en vigueur depuis 20261231398197 : le
--     jour lu est celui de la plateforme (lecteur tolérant), mêmes champs, mêmes droits.

begin;

create function notif.preavis_de_l_essai(p_jour date)
 returns integer
 language sql
 stable
 set search_path to ''
as $function$
  select sp.value_num::integer
    from ref.socle_params sp
   where sp.code = 'essai.preavis_jours'
     and sp.valid_from <= p_jour
     and (sp.valid_to is null or sp.valid_to >= p_jour)
   order by sp.valid_from desc
   limit 1
$function$;
revoke all on function notif.preavis_de_l_essai(date) from public, anon, authenticated;

create or replace function public.mon_essai(p_tenant uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
           'etat', case when e.converti_le is not null then 'converti'
                        when plateforme.jour_de_la_plateforme() >= e.fin then 'termine'
                        else 'en_cours' end,
           'debut', e.debut,
           'dernier_jour', e.fin - 1,
           'jours', e.jours,
           'jours_restants', greatest(e.fin - plateforme.jour_de_la_plateforme(), 0),
           'preavis', coalesce(
                        e.converti_le is null
                        and plateforme.jour_de_la_plateforme() < e.fin
                        and plateforme.jour_de_la_plateforme()
                            >= e.fin - notif.preavis_de_l_essai(plateforme.jour_de_la_plateforme()),
                        false),
           'titulaire', l.titulaire = auth.uid())
    from facturation.licence_organisations lo
    join facturation.essais e on e.licence_id = lo.licence_id
    join facturation.licences l on l.id = lo.licence_id
   where lo.tenant_id = p_tenant
     and (p_tenant in (select app.member_orgs()) or app.is_platform())
$function$;
revoke all on function public.mon_essai(uuid) from public, anon;
grant execute on function public.mon_essai(uuid) to authenticated;

commit;
