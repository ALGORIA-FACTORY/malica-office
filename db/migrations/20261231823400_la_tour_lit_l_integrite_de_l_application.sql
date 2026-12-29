-- La tour lit l'intégrité de l'application Android (29 décembre 2026).
--
-- 1. L'étape `integrite` du journal gardait six clés. Le serveur rend aussi
--    l'activité récente de l'appareil, sa version d'Android, le verdict de Play
--    Protect et le risque d'accès : `observabilite.detail_borne` écartait sans
--    bruit ces quatre clés, que l'étape n'autorisait pas. Elle les garde.
--
-- 2. `plateforme.integrite_de_l_application()` : ce que la tour en montre, à
--    l'opérateur seul. Le journal reste fermé à tout client ; la fonction n'en
--    rend que l'étape `integrite`, sur la durée que le journal conserve
--    (`observabilite.reglages`, jamais recopiée ici) : le compte par issue et
--    les derniers verdicts (quand, la société, la version, le verdict résumé).
--    Jamais l'acteur, jamais un jeton : le détail est borné à l'écriture.
--
-- 3. Un index partiel, pour ne pas relire tout le journal à chaque ouverture.
--
-- REJEU (R11) : clés posées à l'identique, index s'il manque, fonction remplacée.

begin;

update observabilite.etapes
   set cles_autorisees = '{concorde,motif,appareil,application,licence,activite,android,play_protect,risque_d_acces,erreur}'
 where code = 'integrite';

create index if not exists evenements_integrite_idx
  on observabilite.evenements (debut desc) where etape = 'integrite';

create or replace function plateforme.integrite_de_l_application()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_jours integer;
  v_depuis timestamptz;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_jours := (observabilite.reglage_en_vigueur()).retention_jours;
  v_depuis := now() - make_interval(days => v_jours);
  return jsonb_build_object(
    'jours', v_jours,
    'compte', (
      select jsonb_build_object(
               'ok', count(*) filter (where e.issue = 'ok'),
               'refus', count(*) filter (where e.issue = 'refus'),
               'erreur', count(*) filter (where e.issue = 'erreur'))
        from observabilite.evenements e
       where e.etape = 'integrite'
         and e.debut >= v_depuis),
    'derniers', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', d.id, 'le', d.debut, 'issue', d.issue, 'societe', d.societe,
               'version', d.version, 'detail', d.detail)
               order by d.debut desc, d.id desc), '[]'::jsonb)
        from (select e.id, e.debut, e.issue, o.name as societe, t.version, e.detail
                from observabilite.evenements e
                join observabilite.traces t on t.id = e.trace_id
                left join identity.organizations o on o.id = t.tenant_id
               where e.etape = 'integrite'
                 and e.debut >= v_depuis
               order by e.debut desc, e.id desc
               limit 50) d));
end
$function$;

revoke all on function plateforme.integrite_de_l_application() from public, anon;
grant execute on function plateforme.integrite_de_l_application() to authenticated;

comment on function plateforme.integrite_de_l_application() is
  'L''intégrité de l''application Android vue de la tour : compte par issue et 50 derniers verdicts, sur la durée que le journal conserve, à l''opérateur seul.';

commit;
