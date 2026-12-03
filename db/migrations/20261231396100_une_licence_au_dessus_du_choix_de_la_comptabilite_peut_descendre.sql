-- Une licence qui paie un écart au-dessus du choix de sa comptabilité peut redescendre (règle 3).
--
-- `empechement_de_forfait` refusait toute offre sous celle que la comptabilité a choisie. C'est juste
-- pour une licence déjà AU choix de la comptabilité (elle ne paie rien, descendre n'aurait aucun
-- sens). Ce ne l'est pas pour une licence au-dessus : la part du titulaire est l'écart, la descente
-- la ramène à zéro à la frontière, sans facture ni crédit, la comptabilité garde ce qu'elle a choisi
-- (cas t.descente-sans-periode-hybride). Seule la condition change.

CREATE OR REPLACE FUNCTION facturation.empechement_de_forfait(p_licence uuid, p_offre text, p_le date)
 RETURNS TABLE(code text, chiffres jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_courant   record;
  v_cible     record;
  v_canal_ok  record;
  v_usage     record;
  v_choisie   record;
begin
  if p_licence is null then
    return query select 'pas_de_licence'::text, '{}'::jsonb; return;
  end if;

  select f.offre_code, f.canal into v_courant
    from facturation.forfait_courant_v f where f.licence_id = p_licence;

  if v_courant.canal is null then
    return query select 'pas_de_licence'::text, '{}'::jsonb; return;
  end if;

  -- La ligne de grille est celle qui VALAIT a la date demandee. Meme regle
  -- que partout : chacun porte SA date, et c'est la sienne qui le tarife.
  select o.* into v_cible
    from ref.offres o
   where o.code = p_offre and o.effective_from <= p_le
   order by o.effective_from desc limit 1;

  if v_cible.code is null then
    return query select 'offre_inconnue'::text, '{}'::jsonb; return;
  end if;

  if v_cible.code = v_courant.offre_code then
    return query select 'deja_courant'::text, jsonb_build_object('offre', v_cible.code); return;
  end if;

  -- La comptabilité a choisi l'abonnement : on ne descend pas sous son offre.
  select p.offre_code, p.comptabilite, (ref.offre_a(p.offre_code, p_le)).rang as rang
    into v_choisie
    from facturation.prise_en_charge_de(p_licence) p;
  -- Une licence au-dessus du choix de la comptabilité paie elle-même l'écart : elle peut redescendre
  -- (règle 3), la comptabilité continue de payer ce qu'elle a choisi. Seule une licence DÉJÀ au
  -- choix de la comptabilité ne descend pas sous lui.
  if v_choisie.offre_code is not null and v_cible.rang < v_choisie.rang
     and (ref.offre_a(v_courant.offre_code, p_le)).rang <= v_choisie.rang then
    return query select 'choisi_par_la_comptabilite'::text,
      jsonb_build_object('offre', v_choisie.offre_code, 'comptabilite', v_choisie.comptabilite);
    return;
  end if;

  select c.libre_service into v_canal_ok
    from ref.offres_par_canal c
   where c.canal = v_courant.canal and c.offre_code = p_offre and c.effective_from <= p_le
   order by c.effective_from desc limit 1;

  if v_canal_ok.libre_service is distinct from true then
    return query select 'commande_speciale'::text,
      jsonb_build_object('canal', v_courant.canal, 'offre', v_cible.code); return;
  end if;

  select co.sieges_occupes, co.organisations into v_usage
    from facturation.consommation_v co where co.licence_id = p_licence;

  -- Une descente ne met personne dehors. `sieges_max` est le plafond de
  -- l'offre visee, sieges supplementaires compris : Solo vaut zero, donc un
  -- seul collaborateur suffit a refuser.
  if coalesce(v_usage.sieges_occupes, 0) > v_cible.sieges_max then
    return query select 'sieges_occupes'::text,
      jsonb_build_object('occupes', v_usage.sieges_occupes, 'max', v_cible.sieges_max); return;
  end if;

  if coalesce(v_usage.organisations, 0) > v_cible.organisations_max then
    return query select 'organisations'::text,
      jsonb_build_object('ouvertes', v_usage.organisations, 'max', v_cible.organisations_max); return;
  end if;

  return query select null::text, '{}'::jsonb;
end;
$function$;
