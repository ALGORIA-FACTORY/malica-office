-- Le titre se lit en tête d'un BLOC, et chaque type courant a le sien, en français et en arabe
-- (audit OCR du 8 décembre 2026, E-05 à E-08).
--
-- CE QUI CASSAIT. La grille était choisie par une forme qui commençait une LIGNE entière : un
-- titre imprimé à droite de la raison sociale (« ALGORIA FACTORY SARL … BULLETIN DE PAIE ») ne se
-- reconnaissait pas. 22 grilles sur 77 avaient un titre, aucun en arabe ; rien pour l'avoir, le
-- bon de livraison, le devis, le ticket, le bon de commande. Ces pièces se lisaient par la grille
-- facture, et certaines sortaient « prouvées sans IA » comme des factures (avoir 126 du jeu
-- d'ALGORIA ; avoirs, bons de livraison et de commande du jeu du dirigeant).
--
-- CE QUE POSE CETTE MIGRATION.
--
--   1. Deux réglages de lecture (`ref.socle_params`, comme `lecture.confiance_du_texte`) :
--      - `lecture.ecart_des_blocs_du_titre` : un blanc horizontal plus large que tant de hauteurs
--        de ligne coupe la ligne en deux blocs (2,5 : les mots d'un titre sont à moins d'une
--        hauteur, la raison sociale et le titre à plus de dix, sur les deux jeux) ;
--      - `lecture.tolerance_de_hauteur_du_titre` : le titre est imprimé le plus grand ; un bloc
--        dont la hauteur est à moins de 10 % de la plus grande concourt encore. « FACTURE » en
--        tête l'emporte sur « Bon de livraison N° 45 » cité en petit dans le corps.
--      Le code (`le-titre-designe-la-grille.ts`) exige les deux : sans eux, la lecture lève.
--   2. Des titres pour les types courants, en français et en arabe. Une forme qui n'est que le
--      début d'une autre (« Facture » et « Facture d'avoir ») cède à la plus longue.
--
-- Défauts à valider (R10) : des titres de pratique, que le cabinet complète sans déploiement.
-- REJEU (R11) : dates de validité en littéral.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, s.code, null, s.valeur, s.reference, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('lecture.ecart_des_blocs_du_titre', 2.5::numeric,
    'Convention de lecture — un blanc plus large que tant de hauteurs de ligne coupe la ligne en '
    'deux blocs ; un titre commence un bloc'),
   ('lecture.tolerance_de_hauteur_du_titre', 0.1::numeric,
    'Convention de lecture — un titre est imprimé le plus grand ; un bloc à moins de cette part '
    'de la plus grande hauteur concourt encore')
 ) as s (code, valeur, reference)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', f.code, f.forme, 'pratique : titre imprimé en tête de la pièce',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- l'avoir
   ('avoir', 'Avoir'),
   ('avoir', 'Facture d''avoir'),
   ('avoir', 'Facture avoir'),
   ('avoir', 'Note d''avoir'),
   ('avoir', 'Note de crédit'),
   ('avoir', 'Credit note'),
   ('avoir', 'إشعار دائن'),
   ('avoir', 'فاتورة تعديلية'),
   -- le bon de livraison, de commande, de réception
   ('bon_livraison', 'Bon de livraison'),
   ('bon_livraison', 'وصل تسليم'),
   ('bon_livraison', 'سند تسليم'),
   ('bon_commande', 'Bon de commande'),
   ('bon_commande', 'Purchase order'),
   ('bon_commande', 'سند طلب'),
   ('bon_commande', 'طلب شراء'),
   ('bon_reception', 'Bon de réception'),
   ('bon_reception', 'وصل استلام'),
   -- le devis, la facture pro forma
   ('devis_proforma', 'Devis'),
   ('devis_proforma', 'Facture proforma'),
   ('devis_proforma', 'Facture pro forma'),
   ('devis_proforma', 'Proforma'),
   ('devis_proforma', 'Pro forma'),
   ('devis_proforma', 'Offre de prix'),
   ('devis_proforma', 'Quotation'),
   ('devis_proforma', 'فاتورة أولية'),
   ('devis_proforma', 'عرض سعر'),
   -- le ticket, le reçu
   ('ticket_caisse', 'Ticket de caisse'),
   ('ticket_caisse', 'Ticket de vente'),
   ('ticket_caisse', 'Ticket client'),
   ('recu_quittance', 'Reçu'),
   ('recu_quittance', 'Reçu de paiement'),
   ('recu_quittance', 'وصل خلاص'),
   ('recu_quittance', 'وصل دفع'),
   -- la déclaration trimestrielle des salaires (CNSS) : au titre libre
   ('declaration_cnss_trimestrielle', 'Déclaration des salaires'),
   ('declaration_cnss_trimestrielle', 'Déclaration de salaires'),
   ('declaration_cnss_trimestrielle', 'Déclaration trimestrielle de salaires'),
   ('declaration_cnss_trimestrielle', 'Déclaration trimestrielle des salaires et des salariés'),
   ('declaration_cnss_trimestrielle', 'Bordereau de déclaration des salaires'),
   ('declaration_cnss_trimestrielle', 'Bordereau CNSS'),
   ('declaration_cnss_trimestrielle', 'CNSS Déclaration trimestrielle'),
   ('declaration_cnss_trimestrielle', 'CNSS Déclaration des salaires'),
   ('declaration_cnss_trimestrielle', 'التصريح الثلاثي بالأجور'),
   ('declaration_cnss_trimestrielle', 'التصريح بالأجور'),
   ('declaration_cnss_trimestrielle', 'تصريح بالأجور'),
   -- les autres titres, en arabe
   ('releve_bancaire', 'كشف حساب'),
   ('releve_bancaire', 'كشف الحساب'),
   ('bulletin_paie', 'بطاقة خلاص'),
   ('bulletin_paie', 'بطاقة الخلاص'),
   ('bulletin_paie', 'بطاقة الأجر'),
   ('pv_ago', 'محضر الجلسة العامة العادية'),
   ('pv_age', 'محضر الجلسة العامة الخارقة للعادة'),
   ('carte_identification_fiscale', 'بطاقة التعريف الجبائي'),
   ('avis_debit', 'إشعار بالخصم'),
   ('note_frais', 'Note de dépenses')
 ) as f (code, forme)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;

commit;
