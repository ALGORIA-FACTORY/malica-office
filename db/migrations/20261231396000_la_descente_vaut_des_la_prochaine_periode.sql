-- Une descente ne coûte rien et ne change jamais le dû de la période en cours (règle 3, C21, C22).
--
-- `descente_programmer` (appelée par `forfait_demander`, seule porte des clients) avait trois trous :
--   1. un engagement annuel fermait la descente d'un refus : or l'année payée est une période comme
--      une autre, la descente prend effet à sa fin (la fin effective de la période payée) ;
--   2. sans période payée en cours (retard de paiement, licence fermée), la descente s'ouvrait
--      sans laisser de trace : aucune ligne dans `descentes_programmees`, donc rien à dire à la
--      Tour ni au titulaire. Elle vaut dès la prochaine période, sans facture : l'historique
--      d'offre change au début de la période due (celle que le titulaire va payer, à l'offre
--      basse), la ligne `descentes_programmees` s'écrit « appliquee » au jour de la demande ;
--   3. elle lisait le jour du serveur, pas celui de la plateforme.
--
-- Une descente est refusée à la demande si l'usage dépasse l'offre visée (`empechement_de_forfait`),
-- et re-vérifiée à la frontière par `descentes_dues_appliquer`, qui la dit « refusee » au titulaire.
-- Rien d'autre ne change : la fonction garde sa signature ; `null` = rien de programmé, l'appelant
-- change l'offre à l'instant (porte fermée). `forfait_demander` n'est touchée que pour dire « changée »
-- quand la descente s'est appliquée d'elle-même (une seule branche).

CREATE OR REPLACE FUNCTION facturation.descente_programmer(p_licence uuid, p_offre text, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_jour    date;
  v_fin     date;
  v_courant text;
  v_emp     record;
  v_id      uuid;
  v_effet   date;
begin
  if p_licence is null or not facturation.titulaire_de(p_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if not plateforme.facturation_auto_ouverte('pme') then
    return null;
  end if;
  v_jour := plateforme.jour_de_la_plateforme();
  select c.offre_code into v_courant
    from facturation.forfait_courant_v c where c.licence_id = p_licence;

  if p_offre = v_courant then
    perform facturation.descente_annuler_pour(p_licence, 'retour_a_l_offre');
    return jsonb_build_object('annulee', true, 'offre', v_courant);
  end if;

  -- Les refus se disent d'abord, que la descente attende la frontière ou vaille tout de suite.
  select e.code, e.chiffres into v_emp
    from facturation.empechement_de_forfait(p_licence, p_offre, v_jour) e;
  if v_emp.code is not null then
    raise exception '%', app.refus_avec_valeurs('refus.forfait.empeche', 'motif', (v_emp.code)::text,
                                                'chiffres', (v_emp.chiffres)::text)
      using errcode = 'check_violation';
  end if;

  v_fin := (facturation.periode_payee_d_avance(p_licence, v_jour)).fin;
  if v_fin is null or v_fin <= v_jour then
    -- Aucune période payée en cours : la descente vaut dès la prochaine période, sans facture. La
    -- période due (celle que le titulaire va payer) s'ouvrira à l'offre basse : l'historique d'offre
    -- change à son premier jour, jamais avant le dernier changement déjà écrit.
    select greatest(least(v_jour, coalesce((facturation.periode_due(p_licence, v_jour) ->> 'le')::date, v_jour)),
                    f.effet_du)
      into v_effet
      from facturation.forfait_courant_v f where f.licence_id = p_licence;
    perform facturation.descente_annuler_pour(p_licence, 'remplacee');
    perform public.forfait_changer(p_offre, p_tenant, v_effet);
    insert into facturation.descentes_programmees
      (licence_id, offre_code, effet_le, demandee_par, statut, traitee_le)
    values (p_licence, p_offre, v_jour, auth.uid(), 'appliquee', now())
    returning id into v_id;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (p_tenant, auth.uid(), 'forfait.descente_appliquee', 'facturation',
            'descentes_programmees', v_id,
            jsonb_build_object('avant', v_courant, 'offre', p_offre, 'effet_le', v_jour,
                               'historique_des', v_effet));
    return jsonb_build_object('offre', p_offre, 'le', v_effet, 'applique', true);
  end if;

  perform facturation.descente_annuler_pour(p_licence, 'remplacee');
  insert into facturation.descentes_programmees (licence_id, offre_code, effet_le, demandee_par)
  values (p_licence, p_offre, v_fin, auth.uid())
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_tenant, auth.uid(), 'forfait.descente_programmee', 'facturation',
          'descentes_programmees', v_id,
          jsonb_build_object('avant', v_courant, 'offre', p_offre, 'effet_le', v_fin));
  return jsonb_build_object('offre', p_offre, 'le', v_fin);
end
$function$;

CREATE OR REPLACE FUNCTION public.forfait_demander(p_offre text, p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_courant text;
  v_auto    boolean := plateforme.facturation_auto_ouverte('pme');
  v_jour    date := case when exists (select 1 from facturation.emetteurs em where em.valide_des <= plateforme.jour_de_la_plateforme())
                         then plateforme.jour_de_la_plateforme() end;
  v_devis   jsonb;
  v_sim     jsonb;
  v_libelle text;
  v_programmee jsonb;
begin
  select c.offre_code into v_courant
    from facturation.forfait_courant_v c where c.licence_id = v_licence;

  -- EN ESSAI : passer à l'abonnement se paie d'abord, quelle que soit l'offre. L'essai se clôt au
  -- paiement, pas avant ; la première période commence le jour de la demande (D1).
  if facturation.essai_ouvert(v_licence) then
    if not v_auto
       or not exists (select 1 from facturation.emetteurs em where em.valide_des <= plateforme.jour_de_la_plateforme()) then
      raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
    end if;
    v_devis := facturation.devis_de_periode(v_licence, 'conversion_essai', v_jour,
                                            jsonb_build_object('offre', p_offre, 'ancre', v_jour));
    if v_devis ? 'rien' then
      raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
    end if;
    return facturation.montee_demandee_ouvrir(
      v_licence, p_tenant, v_devis,
      facturation.libelle_d_abonnement(p_offre, v_jour, (v_devis -> 'periode' ->> 'au_exclu')::date - 1),
      auth.uid(), null, 0);
  end if;

  -- Une descente ne se paie pas : elle attend la fin de la période payée (CGV, art. 8, règle 3).
  if v_licence is null or v_courant is null
     or (ref.offre_a(p_offre, plateforme.jour_de_la_plateforme())).rang is null
     or (ref.offre_a(p_offre, plateforme.jour_de_la_plateforme())).rang <= (ref.offre_a(v_courant, plateforme.jour_de_la_plateforme())).rang then
    if v_licence is not null and v_courant is not null
       and (ref.offre_a(p_offre, plateforme.jour_de_la_plateforme())).rang is not null then
      v_programmee := facturation.descente_programmer(v_licence, p_offre, p_tenant);
      if v_programmee is not null then
        -- Sans période payée en cours, la descente s'est appliquée d'elle-même (période due à l'offre
        -- basse) : l'offre a changé, et ce qui est dû se paie au nouveau prix.
        if coalesce((v_programmee ->> 'applique')::boolean, false) then
          return jsonb_build_object('change', true, 'paiement', public.paiement_montee_preparer(p_tenant));
        end if;
        return jsonb_build_object('change', false, 'paiement', null, 'descente', v_programmee);
      end if;
    end if;
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', public.paiement_montee_preparer(p_tenant));
  end if;

  -- Une montée annule la descente qui attendait l'échéance : le client a changé d'avis.
  perform facturation.descente_annuler_pour(v_licence, 'montee');

  -- Rien que la société paie elle-même (sa comptabilité la prend entièrement en charge) : l'offre
  -- s'ouvre tout de suite.
  if (select m.prix_mensuel_ht from public.mes_offres(p_tenant) m where m.code = p_offre) is null then
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', null);
  end if;

  -- Aucun paiement possible : aucune montée gratuite (20261231150000), et aucune montée silencieuse.
  if not exists (select 1 from facturation.emetteurs em where em.valide_des <= plateforme.jour_de_la_plateforme()) then
    raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
  end if;
  -- Le périmètre des sociétés est coupé : la montée ne se paie nulle part, elle se refuse (nommée).
  if not v_auto then
    raise exception 'refus.forfait.perimetre_coupe' using errcode = 'check_violation';
  end if;
  -- D12 : une résiliation programmée refuse la montée, qui la contredirait.
  if exists (select 1 from facturation.resiliations r
              where r.licence_id = v_licence and r.statut = 'programmee') then
    raise exception 'refus.forfait.resiliation_programmee' using errcode = 'check_violation';
  end if;

  -- Les refus du changement (la porte, l'empêchement) se disent AVANT de faire payer.
  begin
    perform public.forfait_changer(p_offre, p_tenant);
    raise exception using errcode = 'MLM01';
  exception when sqlstate 'MLM01' then
    null;
  end;

  v_devis := facturation.devis_de_periode(v_licence, 'montee', v_jour,
                                          jsonb_build_object('offre', p_offre));
  if v_devis ? 'rien' then
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', null);
  end if;
  v_libelle := 'Passage ' || initcap(v_courant) || ' → ' || initcap(p_offre)
    || ' — du ' || to_char((v_devis -> 'periode' ->> 'du')::date, 'DD/MM/YYYY')
    || ' au ' || to_char((v_devis -> 'periode' ->> 'au_exclu')::date - 1, 'DD/MM/YYYY');
  return facturation.montee_demandee_ouvrir(v_licence, p_tenant, v_devis, v_libelle, auth.uid(),
                                            null, 0);
end $function$;
