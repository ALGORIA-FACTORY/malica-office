-- Une facture annulée ne se dit pas réglée.
--
-- Le lien « Payer la facture » d'un courriel mène à une facture annulée depuis : la porte refusait de la
-- même façon qu'une facture payée, et l'écran disait « déjà réglée, merci ». La porte dit maintenant
-- laquelle des deux c'est.
--
-- REJEU (R11) : `create or replace`, le même corps rend la même fonction.

begin;

CREATE OR REPLACE FUNCTION facturation.reste_du_payable(p_facture uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v record;
begin
  select f.payeur_type, f.licence_id, f.payeur_tenant_id, e.etat, e.reste_du into v
    from facturation.factures f
    join facturation.encours_v e on e.facture_id = f.id
   where f.id = p_facture;
  if not found
     or not facturation.peut_payer(
          case when v.payeur_type = 'titulaire' then v.licence_id end,
          case when v.payeur_type = 'cabinet' then v.payeur_tenant_id end) then
    raise exception 'refus.introuvable.facture' using errcode = '42501';
  end if;
  if v.etat = 'annulee' then
    raise exception 'refus.paiement.facture_annulee' using errcode = 'check_violation';
  end if;
  if v.etat not in ('a_echoir', 'en_retard', 'partielle') or v.reste_du <= 0 then
    raise exception 'refus.paiement.facture_rien_a_regler' using errcode = 'check_violation';
  end if;
  return v.reste_du;
end
$function$;

commit;
