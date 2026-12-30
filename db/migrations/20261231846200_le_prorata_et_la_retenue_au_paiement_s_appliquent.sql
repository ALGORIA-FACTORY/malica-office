-- Deux réglages comptables disent enfin qu'ils s'appliquent.
--
-- Le prorata se calcule sur l'année, ligne par ligne, et se régularise en janvier
-- (20261231802060, 20261231802100) ; la TVA d'un fournisseur non établi se retient à son paiement et
-- se déclare à part (20261231802050). L'écran des réglages les annonçait encore « pas encore
-- appliqués ». Les deux autres options (prorata global, retenue dès la facture) ne sont pas suivies
-- par le Socle : elles le disent toujours.
--
-- Le libellé de la retenue promettait une attestation que Malica n'édite pas : il dit ce qui est fait.
-- Et le seuil d'un bien de faible valeur se valide par la comptabilité qui tient le dossier.

begin;

update ref.reglages_comptables
   set applique = true
 where code in ('prorata.methode', 'non_residents.retenue');

update ref.reglages_comptables_options
   set applique = true
 where (reglage, code) in (('prorata.methode', 'affectation_puis_prorata'),
                           ('non_residents.retenue', 'au_paiement'));

update ref.labels l
   set value = v.value
  from (values
    ('reglage_comptable_option', 'non_residents.retenue:au_paiement', 'fr',
     'Toute la TVA d''un fournisseur non établi en Tunisie, retenue à son paiement et déclarée à part'),
    ('reglage_comptable_option', 'non_residents.retenue:au_paiement', 'en',
     'All the VAT of a supplier not established in Tunisia, withheld on payment and declared separately'),
    ('reglage_comptable_option', 'non_residents.retenue:au_paiement', 'ar',
     'كامل الأداء على القيمة المضافة لمزوّد غير مستقر بتونس، يُخصم عند الخلاص ويُصرَّح به على حدة')
  ) as v(ns, key, locale, value)
 where (l.ns, l.key, l.locale) = (v.ns, v.key, v.locale);

update ref.labels
   set value = case locale
     when 'fr' then replace(value, 'À valider par votre expert-comptable', 'À valider par votre comptabilité')
     when 'en' then replace(value, 'by your chartered accountant', 'by your accounting team')
     when 'ar' then replace(value, 'خبيركم المحاسب', 'محاسبتكم')
   end
 where ns = 'reglage_sujet_incertain' and key = 'immobilisation';

commit;
