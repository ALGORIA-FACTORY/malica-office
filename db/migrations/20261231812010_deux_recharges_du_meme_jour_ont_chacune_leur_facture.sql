-- Deux recharges payées séparément le même jour ont chacune leur facture.
--
-- L'unicité « une facture par payeur, nature et début » protège les périodes : deux factures pour un même
-- jour servi sont une anomalie. Une recharge n'est pas une période : on en achète autant qu'on veut, et
-- `facture_recharges` (une recharge, une facture) la protège déjà d'une double facturation. Le second
-- paiement du jour restait à régulariser ; il s'y reprend, une fois l'index juste.

begin;

drop index facturation.factures_une_par_payeur_nature_et_debut;
create unique index factures_une_par_payeur_nature_et_debut
  on facturation.factures (licence_id, payeur_type, coalesce(payeur_tenant_id, payeur_personne), nature, couvre_du)
  where avoir_de is null and nature not in ('montee', 'recharge');

commit;
