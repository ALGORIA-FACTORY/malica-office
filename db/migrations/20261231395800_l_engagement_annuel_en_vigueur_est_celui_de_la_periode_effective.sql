-- L'engagement annuel en vigueur un jour est celui de la période payée effective ce jour-là
-- (règle simple du 28 novembre 2026, R2 et D4).
--
-- Avant : `annuel_de` lisait « l'engagement qui couvre le jour, le plus récent par `du` », puis la
-- dernière montée de l'engagement (`engagement_montees`). Maintenant une montée pendant l'année est
-- une période neuve de douze mois, avec son propre engagement : deux montées le même jour posent deux
-- engagements de même `du`, et le tri par `du` ne départage plus rien. La période effective, elle,
-- est unique par construction (une période qui en remplace une autre la clôt, le jour même compris).
-- `engagement_montees` n'est plus écrite ; ses lignes passées se lisent encore.
--
-- `annuel_monter` (la montée par écart de l'année) n'a plus aucun appelant : la montée pendant l'année
-- passe par `forfait_demander`, qui chiffre et fait payer la période neuve. Elle est retirée.

CREATE OR REPLACE FUNCTION facturation.annuel_de(p_licence uuid, p_le date)
 RETURNS facturation.engagements_annuels
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.id, e.licence_id, coalesce(m.offre_code, e.offre_code), e.du, e.au,
         coalesce(m.prix_mensuel_ht, e.prix_mensuel_ht), e.mois_offerts, e.montant_ht,
         e.souscrit_par, e.souscrit_le
    from facturation.periode_effective(p_licence, p_le) p
    join facturation.facture_annuels fa on fa.facture_id = p.facture_id
    join facturation.engagements_annuels e on e.id = fa.engagement_id
    left join lateral (
      select x.offre_code, x.prix_mensuel_ht
        from facturation.engagement_montees x
       where x.engagement_id = e.id and x.le <= p_le
       order by x.le desc, x.created_at desc
       limit 1) m on true
   where p.annuelle
$function$;

DROP FUNCTION IF EXISTS facturation.annuel_monter(uuid, date);

-- Un instant par période : `now()` est figé pendant toute la transaction, deux périodes passées le même
-- jour dans la même transaction portaient le même instant et l'ordre de l'histoire se perdait.
ALTER TABLE facturation.periodes_payees ALTER COLUMN cree_le SET DEFAULT clock_timestamp();
