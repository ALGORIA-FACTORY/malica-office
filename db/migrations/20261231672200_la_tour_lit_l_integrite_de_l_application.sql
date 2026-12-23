-- La tour lit l'intégrité de l'application Android (23 décembre 2026).
--
-- 1. L'étape `integrite` gardait six clés. Depuis le 22 décembre, le serveur
--    rend aussi l'activité récente de l'appareil, sa version d'Android, le
--    verdict de Play Protect et le risque d'accès : `detail_borne` écartait
--    sans bruit ces quatre clés, qu'aucune étape n'autorisait. Elles le sont
--    désormais, en minuscules comme le veut le vocabulaire des clés.
--
-- 2. `plateforme.integrite_de_l_application()` : ce que la tour en montre, à
--    l'opérateur seul. Le journal d'observabilité reste fermé à tout client ;
--    la fonction, propriété du superutilisateur comme ses voisines de la tour,
--    n'en rend que l'étape `integrite` des 30 derniers jours : le compte par
--    issue et les 50 derniers verdicts (quand, la société, la version, le
--    verdict résumé). Jamais l'acteur, jamais un jeton : le détail est déjà
--    borné à l'écriture.
--
-- REJEU (R11) : clés posées à l'identique, fonction remplacée.

begin;

update observabilite.etapes
   set cles_autorisees = '{concorde,motif,appareil,application,licence,activite,android,play_protect,risque_d_acces,erreur}'
 where code = 'integrite';

create or replace function plateforme.integrite_de_l_application()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'compte', (
      select jsonb_build_object(
               'ok', count(*) filter (where e.issue = 'ok'),
               'refus', count(*) filter (where e.issue = 'refus'),
               'erreur', count(*) filter (where e.issue = 'erreur'))
        from observabilite.evenements e
       where e.etape = 'integrite'
         and e.debut >= now() - interval '30 days'),
    'derniers', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'le', d.debut, 'issue', d.issue, 'societe', d.societe,
               'version', d.version, 'detail', d.detail)
               order by d.debut desc), '[]'::jsonb)
        from (select e.debut, e.issue, o.name as societe, t.version, e.detail
                from observabilite.evenements e
                join observabilite.traces t on t.id = e.trace_id
                left join identity.organizations o on o.id = t.tenant_id
               where e.etape = 'integrite'
                 and e.debut >= now() - interval '30 days'
               order by e.debut desc
               limit 50) d));
end
$function$;

revoke all on function plateforme.integrite_de_l_application() from public, anon;
grant execute on function plateforme.integrite_de_l_application() to authenticated;

comment on function plateforme.integrite_de_l_application() is
  'L''intégrité de l''application Android vue de la tour : compte par issue et 50 derniers verdicts (30 jours), à l''opérateur seul.';

commit;
