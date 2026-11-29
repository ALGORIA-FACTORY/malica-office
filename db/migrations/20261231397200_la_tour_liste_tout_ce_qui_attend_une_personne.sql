-- La tour liste tout ce qui attend une personne (lot S1, audit des silences, R8).
--
-- Cause. `plateforme.a_traiter()` ne lisait qu'une famille (les paiements reçus dont un effet reste à
-- régulariser) ; les autres états bloqués n'étaient visibles qu'à qui savait où regarder, ou nulle part.
--
-- Ce que pose cette migration : `a_traiter_resume()` (nombre, plus ancien, par
-- famille) ; ce résumé entre dans `facturation_auto_etat()` pour que le compteur de la tour se lise
-- avec le reste de l'état, sans appel de plus. Familles :
--   paiement_a_regulariser, demande_non_posee, passage_en_erreur, lien_non_constate,
--   releve_non_regle (délai de blocage atteint), descente_refusee, licence_sans_tarif, solde_crediteur.
-- Une famille sans porte (porte nulle) est une décision de la tour qui n'a pas encore de geste :
-- elle se voit, elle ne se tait pas.

begin;

create function plateforme.a_traiter_resume()
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'n', coalesce(sum(t.n), 0),
             'plus_ancien', min(t.plus_ancien),
             'par_famille', coalesce(jsonb_object_agg(t.famille, t.n), '{}'::jsonb))
      from (select a.famille, count(*)::integer as n, min(a.depuis) as plus_ancien
              from plateforme.a_traiter() a group by a.famille) t);
end
$function$;
revoke all on function plateforme.a_traiter_resume() from public, anon;
grant execute on function plateforme.a_traiter_resume() to authenticated;

create or replace function plateforme.facturation_auto_etat()
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'cabinets', plateforme.facturation_auto_etat_du_perimetre('cabinets'),
    'pme', plateforme.facturation_auto_etat_du_perimetre('pme'),
    'licences_sans_tarif', (
      select jsonb_build_object('nombre', count(distinct s.licence_id),
                                'plus_ancienne_depuis', min(s.offre_depuis))
        from facturation.licences_sans_tarif() s),
    'a_traiter', plateforme.a_traiter_resume());
end
$function$;

commit;
