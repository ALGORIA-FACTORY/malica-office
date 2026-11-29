-- La proposition annuelle est le devis de la période de douze mois (règle simple du 28 novembre 2026).
--
-- Avant : `mon_annuel` proposait l'année à l'ÉCHÉANCE SUIVANTE, au prix de 12 - n mois, sans lien avec
-- le devis réel. Maintenant (D5) passer à l'annuel en cours de période est une montée : l'année repart
-- le jour de la demande, et la valeur non utilisée de la période en cours se déduit. La proposition
-- rend donc le devis lui-même (du, au, montant HT, TTC) : ce qui s'affiche est ce qui se paie.
-- Les clés restent celles que l'écran lit ; `deduction_ht` s'ajoute. Sans paiement possible (périmètre
-- coupé, aucun émetteur), l'année est fermée avec le motif nommé `paiement_indisponible` : jamais un prix
-- qui ne se paierait nulle part.

CREATE OR REPLACE FUNCTION public.mon_annuel(p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence  uuid;
  v_regle    jsonb := public.abonnement_reglage();
  v_offerts  smallint := (v_regle ->> 'annuel_mois_offerts')::smallint;
  v_courant  record;
  v_en_cours facturation.engagements_annuels;
  v_devis    jsonb;
  v_prix     numeric;
  v_ferme    text;
begin
  -- T8 : la licence du titulaire, sans hasard ; titulaire de plusieurs, il dit laquelle (21000).
  v_licence := facturation.ma_licence(p_tenant);
  if v_licence is null then
    return null;   -- seul le propriétaire principal voit l'année : c'est lui qui paie.
  end if;

  -- L'engagement en cours, ou celui qui commencera à la prochaine échéance.
  select e.* into v_en_cours from facturation.engagements_annuels e
   where e.licence_id = v_licence and e.au >= (now() at time zone plateforme.fuseau_de_la_plateforme())::date
   order by e.du desc limit 1;
  if v_en_cours.id is not null then
    return jsonb_build_object(
      'en_cours', jsonb_build_object(
        'du', v_en_cours.du, 'au', v_en_cours.au,
        'offre', (facturation.annuel_de(v_licence, greatest((now() at time zone plateforme.fuseau_de_la_plateforme())::date, v_en_cours.du))).offre_code,
        'montant_ht', v_en_cours.montant_ht, 'mois_offerts', v_en_cours.mois_offerts,
        'ttc', coalesce(
          (select p.montant_ttc::numeric from facturation.paiements_en_ligne p
            where p.engagement_id = v_en_cours.id),
          (public.prix_ttc(v_en_cours.montant_ht, v_en_cours.souscrit_le::date) ->> 'ttc')::numeric)));
  end if;

  select h.offre_code, h.offre_depuis into v_courant
    from facturation.forfait_courant_v h where h.licence_id = v_licence;
  select o.prix_mensuel_ht into v_prix from ref.offre_a(v_courant.offre_code, v_courant.offre_depuis) o;

  v_ferme := case
    when not coalesce((v_regle ->> 'annuel_ouvert')::boolean, false) then 'annuel_ferme'
    when v_prix is null or v_prix <= 0 then 'offre_sans_prix'
    when exists (select 1 from facturation.payeurs_v pv
                  where pv.licence_id = v_licence and pv.payeur_type = 'cabinet'
                    and (pv.au_exclu is null or pv.au_exclu > (now() at time zone plateforme.fuseau_de_la_plateforme())::date)) then 'paye_par_un_cabinet'
    when exists (select 1 from facturation.licences l
                  where l.id = v_licence and l.statut <> 'active') then 'licence_inactive'
    when not plateforme.facturation_auto_ouverte('pme')
         or not exists (select 1 from facturation.emetteurs em where em.valide_des <= (now() at time zone plateforme.fuseau_de_la_plateforme())::date)
      then 'paiement_indisponible'
    else null end;

  -- La comptabilité paie : aucune proposition, donc aucun prix.
  if v_ferme = 'paye_par_un_cabinet' then
    return jsonb_build_object('en_cours', null, 'ferme', v_ferme, 'proposition', null);
  end if;

  -- La proposition est le devis de la période annuelle : elle repart aujourd'hui (règle simple du
  -- 28 novembre 2026, D5), moins la valeur non utilisée de la période en cours (R2). Un devis qui ne
  -- se chiffre pas ne propose rien, jamais zéro (R9).
  if v_prix is not null and v_ferme is null then
    v_devis := facturation.devis_de_periode(v_licence, 'annuel',
                 (now() at time zone plateforme.fuseau_de_la_plateforme())::date,
                 jsonb_build_object('annuel', true, 'offre', v_courant.offre_code));
  end if;
  return jsonb_build_object(
    'en_cours', null,
    'ferme', v_ferme,
    'proposition', case when v_devis is null or v_devis ? 'rien' then null else jsonb_build_object(
      'offre', v_courant.offre_code,
      'du', v_devis -> 'periode' ->> 'du',
      'au', (v_devis -> 'periode' ->> 'au_exclu')::date - 1,
      'prix_mensuel_ht', v_prix,
      'mois_offerts', v_offerts,
      'montant_ht', v_devis -> 'ht',
      'deduction_ht', coalesce(v_devis -> 'deduction' -> 'vnu', to_jsonb(0)),
      'ttc', v_devis -> 'ttc') end);
end
$function$;
