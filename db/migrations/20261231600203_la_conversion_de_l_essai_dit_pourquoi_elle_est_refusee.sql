-- En essai, « Passer à l'abonnement » dit la vraie cause d'un refus (recette B-15 du 3 décembre 2026).
--
-- Constaté : périmètre « PME » coupé, émetteur en vigueur ; la conversion de l'essai répondait
-- `refus.forfait.paiement_indisponible` (« le paiement en ligne n'est pas encore ouvert »), alors que hors
-- essai le même cas répond `refus.forfait.perimetre_coupe`. La branche de l'essai dit désormais les deux
-- causes comme la branche hors essai, dans le même ordre : sans émetteur, paiement indisponible ;
-- périmètre coupé, périmètre coupé. Aucune règle ne change : la demande reste refusée dans les deux cas.
--
-- REJEU (R11) : aucune donnée écrite ; le corps est repris de sa définition EN VIGUEUR (pg_get_functiondef),
-- seul le refus de la branche de l'essai change.
-- _Gardé par_ apps/api/src/facturation/la-conversion-de-l-essai-dit-pourquoi-elle-est-refusee.test.ts.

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
  v_jour    date := facturation.jour_de_la_plateforme_ou_null();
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
    if not facturation.emetteur_en_vigueur() then
      raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
    end if;
    if not v_auto then
      raise exception 'refus.forfait.perimetre_coupe' using errcode = 'check_violation';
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
  if not facturation.emetteur_en_vigueur() then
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
