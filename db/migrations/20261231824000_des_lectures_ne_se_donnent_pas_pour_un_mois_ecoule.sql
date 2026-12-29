-- Des lectures ne se donnent pas pour un mois écoulé.
--
-- Cause. `plateforme.accorder_lectures` inscrivait toute fenêtre, même finie : des lectures données pour un
-- mois passé ne servent à personne, et rien ne le disait à l'opérateur.
--
-- La règle. Une fenêtre qui se ferme avant le jour de la plateforme est refusée. Le mois en cours et les
-- mois à venir restent ouverts. Le refus vaut pour l'aperçu comme pour le geste : ils passent par ici.
--
-- REJEU (R11) : la fonction est remplacée, droits et propriétaire inchangés ; aucune donnée de référence.

begin;

create or replace function plateforme.accorder_lectures(p_licence uuid, p_nombre integer, p_motif text, p_du date default null::date, p_au date default null::date)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_jour date := plateforme.jour_de_la_plateforme();
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_nombre <= 0 then
    raise exception 'refus.lecture.supplement_positif'
      using errcode = 'check_violation';
  end if;
  if p_au < v_jour then
    raise exception 'refus.avantage.mois_passe' using errcode = 'check_violation';
  end if;

  insert into plateforme.interventions
    (licence_id, acte, motif, valeur, effet_du, effet_au)
  values (p_licence, 'supplement_lectures', p_motif, p_nombre,
          coalesce(p_du, date_trunc('month', v_jour)::date),
          p_au);

  return jsonb_build_object('licence_id', p_licence, 'lectures_accordees', p_nombre);
end
$function$;

commit;
