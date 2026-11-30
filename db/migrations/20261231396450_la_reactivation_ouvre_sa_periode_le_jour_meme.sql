-- Une réactivation le jour même de la fermeture ouvre la période neuve CE jour-là (R1, D2).
--
-- `facturer_sur_le_champ` lisait l'heure de la base par un second chemin (`now()` au fuseau de la
-- plateforme) alors que le geste (`abonnement_reactiver`, `abonnement_resilier`...) lit le jour par
-- `facturation.jour_de_la_plateforme()`. Les deux donnent le même jour en production ; mais la demande
-- à payer posée « sur le champ » par une réactivation ne voyait pas le jour du geste quand celui-ci
-- était daté (rejeu, reprise), et la période neuve attendait le passage du robot, donc le lendemain :
-- un jour de service sans période (I2/I3). Un seul point de lecture du jour : la période neuve naît au
-- jour de la réactivation, fermeture le même jour comprise, année comprise. Les jours de fermeture
-- strictement antérieurs restent gratuits (D2) : `periode_due` pose l'ancre neuve au jour demandé.

CREATE OR REPLACE FUNCTION facturation.facturer_sur_le_champ(p_licence uuid, p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('pme');
  v_jour    date;
  v_cle     text;
begin
  if p_licence is null or not coalesce(v_reglage.actif, false) then
    return null;
  end if;
  begin
    v_jour := facturation.jour_de_la_plateforme();
    if p_jour is not null and p_jour > v_jour then
      return null;
    end if;
    -- D7 : un changement ne facture pas ; ce qu'il rend dû devient une demande à payer.
    return facturation.du_a_payer(p_licence, v_jour, v_reglage.decide_par);
  exception when others then
    -- Jamais un silence : le geste qui a rendu la période due n'est pas défait, l'échec est écrit
    -- à l'audit et le robot réessaiera au passage suivant.
    v_cle := left(split_part(sqlerrm, '?', 1), 200);
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    select facturation.societe_facturee(p_licence), v_reglage.decide_par, 'facturation.demande_en_echec',
           'facturation', 'licences', p_licence, jsonb_build_object('cle', v_cle, 'etat', sqlstate)
     where facturation.societe_facturee(p_licence) is not null;
    raise warning 'facturation.facturer_sur_le_champ(%) : %', p_licence, sqlerrm;
    return null;
  end;
end $function$;
