-- Le libellé d'une retenue au règlement est celui du référentiel (audit de durcissement du
-- 16 décembre 2026, dette R4-4).
--
-- `ref.retenues_au_reglement` lisait bien le taux et le seuil dans `ref.fiscal_parameters`,
-- mais gardait dans son catalogue des libellés figés qui répétaient le taux et l'article
-- (« Retenue à la source 1,5 % (acquisitions, art. 52-I-g) »…). Le jour où le référentiel
-- change un taux, l'écriture aurait affiché l'ancien. Le libellé vient désormais de la même
-- ligne du référentiel que le taux. Les écrans gardent leurs libellés traduits
-- (ref_labels_v, espace « retenue_au_reglement »), qui ne citent aucun taux.
--
-- Signature, colonnes et ordre inchangés : seuls les libellés des nouvelles écritures
-- changent ; les écritures passées gardent le leur.

begin;

CREATE OR REPLACE FUNCTION ref.retenues_au_reglement(p_jurisdiction text, p_le date)
 RETURNS TABLE(code text, taux numeric, libelle text, seuil numeric, base text, famille text, sens text, rang integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with vigueur as (
    select p.code, p.valeur_num, p.libelle
      from ref.fiscal_parameters p
     where p.jurisdiction = p_jurisdiction
       and p.valid_from <= p_le
       and (p.valid_to is null or p.valid_to > p_le)
       and p.confiance = 'confirme'),
  seuil_marches as (select valeur_num from vigueur where code = 'RAS_MARCHES_SEUIL'),
  seuil_tva     as (select valeur_num from vigueur where code = 'rs_tva_publique_seuil'),
  -- Le catalogue des retenues qui se règlent sur une facture : sa base, sa famille, son
  -- sens et son seuil. Le taux, le seuil et le LIBELLÉ viennent du référentiel
  -- (ref.fiscal_parameters) : un libellé figé ici aurait affiché l'ancien taux le jour où
  -- le référentiel change.
  catalogue (code, base, famille, sens, a_seuil, rang) as (values
    ('RAS_MARCHES_ACQUISITIONS', 'ttc', 'ir', 'tous', 'marches', 1),
    ('RAS_MARCHES_TAUX_REDUIT_1', 'ttc', 'ir', 'tous', 'marches', 2),
    ('RAS_MARCHES_TAUX_REDUIT_05', 'ttc', 'ir', 'tous', 'marches', 3),
    ('RAS_HONORAIRES_COMMISSIONS_COURTAGES_LOYERS', 'ttc', 'ir', 'tous', null, 4),
    ('RAS_HONORAIRES_REEL', 'ttc', 'ir', 'tous', null, 5),
    ('RAS_LOYERS_HOTELS', 'ttc', 'ir', 'tous', null, 6),
    ('RAS_NON_RESIDENTS_GENERAL', 'ttc', 'ir', 'achat', null, 7),
    ('rs_tva_publique', 'tva', 'tva', 'vente', 'tva', 8))
  select c.code, v.valeur_num, v.libelle,
         case c.a_seuil when 'marches' then (select valeur_num from seuil_marches)
                        when 'tva'     then (select valeur_num from seuil_tva)
                        else null end,
         c.base, c.famille, c.sens, c.rang
    from catalogue c
    join vigueur v on v.code = c.code
   where v.valeur_num is not null
   order by c.rang;
$function$;

commit;
