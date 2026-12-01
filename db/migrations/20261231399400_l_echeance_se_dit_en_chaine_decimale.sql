-- L'échéance se dit en chaîne décimale, aux décimales de sa devise (recette ABO-31).
--
-- `public.mon_echeance` mettait `montant_ttc` et `credit_deduit` dans le jsonb comme des
-- NOMBRES : le JSON qui voyage perd l'échelle (23.610 devient 23.61) et le bandeau écrivait
-- « 23.61 TND ». Les montants voyagent en chaînes décimales exactes ; l'exposant vient de
-- `ref.devises` (R4 : aucune décimale en dur). Même signature, mêmes droits.
create or replace function public.mon_echeance(p_tenant uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
           'etat', case when d.ferme_le <= current_date then 'ferme' else 'a_payer' end,
           'due_depuis', d.due_depuis,
           'dernier_jour', d.ferme_le - 1,
           'jours_restants', greatest(d.ferme_le - current_date, 0),
           'paiement_id', d.paiement_id,
           'montant_ttc', round(d.montant_ttc, dv.exposant)::text,
           'credit_deduit', (select round(p.credit_deduit, dv.exposant)::text
                               from facturation.paiements_en_ligne p
                              where p.id = d.paiement_id),
           'devise', d.devise,
           'titulaire', l.titulaire = auth.uid())
    from facturation.licence_organisations lo
    join facturation.licences l on l.id = lo.licence_id
    cross join lateral facturation.demande_due_ouverte(lo.licence_id) d
    join ref.devises dv on dv.code = d.devise
   where lo.tenant_id = p_tenant
     and (p_tenant in (select app.member_orgs()) or app.is_platform())
$function$;
