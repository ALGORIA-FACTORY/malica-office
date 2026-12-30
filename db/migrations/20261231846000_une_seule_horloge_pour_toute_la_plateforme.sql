/*
 * Une seule horloge pour toute la plateforme.
 *
 * Le serveur vit en temps universel ; la plateforme, dans le fuseau de son émetteur. Les portes qui
 * disent « aujourd'hui » par `current_date` lisent le jour de la SESSION : à Tunis, entre minuit et
 * une heure, c'était encore la veille. Un mandat accepté à minuit et demi commençait donc un jour
 * trop tôt, alors que la fin du précédent, datée au jour de la plateforme, tombait le bon jour.
 *
 * Le moteur de facturation règle déjà ce cas pour lui-même : il donne à sa transaction le fuseau de
 * la plateforme. Cette porte rend le même geste commun ; l'API l'appelle à l'ouverture de CHAQUE
 * transaction, et `current_date` y est partout le jour de la plateforme.
 *
 * La porte rend le fuseau posé : le programme date « aujourd'hui » avec le même.
 *
 * Sans émetteur en vigueur (une base neuve), le fuseau est celui de la juridiction, s'il n'y en a
 * qu'un au référentiel. S'il y en a plusieurs, aucun ne se devine : la session garde le sien.
 */
create or replace function plateforme.prendre_l_heure_de_la_plateforme()
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_fuseau text;
begin
  begin
    v_fuseau := plateforme.fuseau_de_la_plateforme();
  exception when no_data_found then
    select min(c.fuseau) into v_fuseau
      from ref.calendrier_juridiction c
    having count(distinct c.fuseau) = 1;
  end;
  if v_fuseau is not null then
    perform set_config('TimeZone', v_fuseau, true);
  end if;
  return current_setting('TimeZone');
end
$function$;

comment on function plateforme.prendre_l_heure_de_la_plateforme() is
  'Donne à la transaction en cours le fuseau de la plateforme, et le rend : current_date y est son jour.';

revoke all on function plateforme.prendre_l_heure_de_la_plateforme() from public;
grant execute on function plateforme.prendre_l_heure_de_la_plateforme() to malica_api;
