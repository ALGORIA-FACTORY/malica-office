-- Une violation d'exclusion reste un échec nommé : le robot de la PME ne la prend plus pour « déjà fait ».
--
-- `fabrique.facturation_des_pme` rangeait `unique_violation` ET `exclusion_violation` sous « déjà » :
-- un refus d'exclusion (deux périodes ou deux factures qui couvrent un même jour) comptait alors comme
-- une demande déjà ouverte et disparaissait du compte rendu du passage, avec un mois sans couverture
-- (c'est ce qui masquait C33, voir 20261231396460). Seule `unique_violation` dit qu'une demande existe
-- déjà (clé d'idempotence). Une exclusion violée est une anomalie : elle tombe dans la branche des
-- échecs (R8), nommée par sa clé, comptée dans `erreurs` et lisible dans `detail` (la tour).
--
-- Le corps est celui de 20261231360000, seule la clause d'exception change.

CREATE OR REPLACE FUNCTION fabrique.facturation_des_pme(p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage  plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('pme');
  v_depuis   date;
  r          record;
  v_res      jsonb;
  v_cle      text;
  v_emises   integer := 0;
  v_deja     integer := 0;
  v_rien     integer := 0;
  v_demandes integer := 0;
  v_factures jsonb := '[]'::jsonb;
  v_erreurs  jsonb := '[]'::jsonb;
begin
  if not coalesce(v_reglage.actif, false) then
    return jsonb_build_object('etat', 'coupee');
  end if;
  if exists (select 1 from fabrique.facturations_du_jour x
              where x.jour = p_jour and x.decision_id = v_reglage.id) then
    return jsonb_build_object('etat', 'deja_passee', 'decision', v_reglage.id);
  end if;

  v_depuis := (p_jour - make_interval(months => v_reglage.rattrapage_mois))::date;
  for r in
    select distinct pv.licence_id
      from facturation.payeurs_v pv
      join facturation.licences l on l.id = pv.licence_id and l.statut <> 'resiliee'
     where pv.payeur_type = 'titulaire'
       and pv.du <= p_jour
       and (pv.au_exclu is null or pv.au_exclu > v_depuis)
     order by 1
  loop
    begin
      -- D7 (25 novembre 2026) : le passage n'émet plus de facture au titulaire. Ce qui est dû
      -- devient une demande à payer ; la facture naît au paiement.
      v_res := facturation.du_a_payer(r.licence_id, p_jour, v_reglage.decide_par);
      if v_res is null then
        v_rien := v_rien + 1;
      elsif coalesce((v_res ->> 'deja')::boolean, false) then
        v_deja := v_deja + 1;
      elsif coalesce((v_res ->> 'par_acompte')::boolean, false) then
        v_emises := v_emises + 1;   -- réglée par un acompte d'avant D7 : la facture est née.
      else
        v_demandes := v_demandes + 1;
        v_factures := v_factures || jsonb_build_object(
          'licence', r.licence_id, 'paiement', v_res -> 'paiement' -> 'paiement_id');
      end if;
    exception
      when unique_violation then
        v_deja := v_deja + 1;
      when others then
        v_cle := split_part(sqlerrm, '?', 1);
        v_erreurs := v_erreurs || jsonb_build_object(
          'licence', r.licence_id, 'periode', p_jour, 'cle', left(v_cle, 200), 'etat', sqlstate);
    end;
  end loop;

  insert into fabrique.facturations_du_jour
    (perimetre, jour, decision_id, emises, deja_emises, rien_a_facturer, erreurs, demandes, detail)
  values ('pme', p_jour, v_reglage.id, v_emises, v_deja, v_rien, jsonb_array_length(v_erreurs),
          v_demandes,
          jsonb_build_object('demandes', v_factures, 'erreurs', v_erreurs, 'depuis', v_depuis));

  return jsonb_build_object(
    'etat', 'passee', 'decision', v_reglage.id,
    'emises', v_emises, 'deja_emises', v_deja, 'rien_a_facturer', v_rien,
    'demandes', v_demandes, 'a_payer', v_factures,
    'erreurs', jsonb_array_length(v_erreurs), 'detail_erreurs', v_erreurs);
end
$function$;
