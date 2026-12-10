-- Chaque type hors achats et ventes se reconnaît à son titre imprimé, quand il en a un.
--
-- Constat (9 décembre 2026, limites des écrans par type) : 42 grilles avaient un écran mais aucun
-- titre en base (`grille_du_titre`). Un bilan, une lettre de change ou un rapport du commissaire
-- aux comptes ne désignait rien : l'écran montrait le dossier choisi à la capture, ou « Autre ».
--
-- Formes ajoutées : les titres que ces pièces portent en tête en Tunisie (pratique). Les formes
-- arabes sont À RELIRE sur pièces réelles (INCERTAIN tant que non relues).
--
-- Laissées SANS titre, faute d'un titre imprimé qui les distingue sans ambiguïté :
--   - cheque, ticket_tpe : la pièce porte le nom de la banque, pas un titre ;
--   - declaration_douane_import / _export, document_dedouanement : le même titre (« Déclaration
--     en douane ») vaut pour les deux sens ; le moteur ne choisit pas ;
--   - quittance_paiement, recepisse_quittance_cnss, vignette : leur titre (« Quittance »,
--     « Récépissé ») est déjà celui du reçu, ou n'est pas établi ;
--   - contrat_acquisition_immobilisation : « Contrat de vente » ne dit pas que le bien est une
--     immobilisation.
-- Ces pièces gardent le dossier choisi à la capture ; le crayon permet de préciser.
--
-- Même garde que les formes existantes : un titre commence un bloc de la PREMIÈRE page, la forme
-- la plus longue l'emporte, deux grilles à égalité ne désignent rien. Additif.

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', f.code, f.forme,
       case when f.forme ~ '[ء-ي]'
            then 'pratique : titre imprimé en tête de la pièce (forme arabe à relire sur pièces réelles)'
            else 'pratique : titre imprimé en tête de la pièce' end,
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- comptable
   ('balance_tiers', 'Balance des tiers'),
   ('balance_tiers', 'Balance auxiliaire'),
   ('balance_tiers', 'Balance clients'),
   ('balance_tiers', 'Balance fournisseurs'),
   ('bilan', 'Bilan'),
   ('bilan', 'الموازنة'),
   ('etat_flux_tresorerie', 'État des flux de trésorerie'),
   ('etat_flux_tresorerie', 'Tableau des flux de trésorerie'),
   ('etat_flux_tresorerie', 'جدول التدفقات النقدية'),
   ('etat_resultat', 'État de résultat'),
   ('etat_resultat', 'État de résultats'),
   ('etat_resultat', 'État des résultats'),
   ('etat_resultat', 'Compte de résultat'),
   ('etat_resultat', 'قائمة النتائج'),
   ('etat_resultat', 'جدول النتائج'),
   ('grand_livre_tiers', 'Grand livre des tiers'),
   ('grand_livre_tiers', 'Grand livre auxiliaire'),
   ('grand_livre_tiers', 'Grand livre clients'),
   ('grand_livre_tiers', 'Grand livre fournisseurs'),
   ('notes_etats_financiers', 'Notes aux états financiers'),
   ('notes_etats_financiers', 'Notes annexes aux états financiers'),
   -- contrat
   ('contrat_assurance', 'Contrat d''assurance'),
   ('contrat_assurance', 'Police d''assurance'),
   ('contrat_cdd', 'Contrat de travail à durée déterminée'),
   ('contrat_cdd', 'Contrat à durée déterminée'),
   ('contrat_cdi', 'Contrat à durée indéterminée'),
   ('contrat_insertion_civp', 'Contrat d''initiation à la vie professionnelle'),
   ('contrat_insertion_civp', 'Contrat CIVP'),
   ('contrat_leasing', 'Contrat de leasing'),
   ('contrat_leasing', 'Contrat de crédit-bail'),
   -- douane
   ('certificat_origine', 'Certificat d''origine'),
   ('certificat_origine', 'Certificate of origin'),
   -- fiscal
   ('arrete_taxation_office', 'Arrêté de taxation d''office'),
   ('attestation_exoneration_non_retenue', 'Attestation de non retenue'),
   ('attestation_exoneration_non_retenue', 'Attestation d''exonération de la retenue à la source'),
   ('attestation_situation_fiscale', 'Attestation de situation fiscale'),
   ('attestation_situation_fiscale', 'شهادة في الوضعية الجبائية'),
   ('attestation_suspension_tva', 'Attestation de suspension de TVA'),
   ('attestation_suspension_tva', 'Attestation d''achat en suspension de TVA'),
   ('avis_verification', 'Avis de vérification'),
   ('declaration_employeur', 'Déclaration de l''employeur'),
   ('declaration_employeur', 'Déclaration d''employeur'),
   ('notification_resultats_verification', 'Notification des résultats de la vérification'),
   ('notification_resultats_verification', 'Notification des résultats de vérification'),
   -- gouvernance
   ('decision_associe_unique', 'Décision de l''associé unique'),
   ('decision_associe_unique', 'Décisions de l''associé unique'),
   ('feuille_presence', 'Feuille de présence'),
   ('procuration', 'Procuration'),
   ('rapport_cac', 'Rapport du commissaire aux comptes'),
   ('rapport_cac', 'Rapport général du commissaire aux comptes'),
   ('rapport_cac', 'Rapport spécial du commissaire aux comptes'),
   ('rapport_gestion', 'Rapport de gestion'),
   -- patrimoine
   ('carte_grise', 'Carte grise'),
   ('fiche_immobilisation', 'Fiche d''immobilisation'),
   ('fiche_immobilisation', 'Fiche immobilisation'),
   ('pv_inventaire_stocks', 'Procès-verbal d''inventaire'),
   ('pv_inventaire_stocks', 'PV d''inventaire'),
   -- social
   ('attestation_salaire', 'Attestation de salaire'),
   ('recu_solde_tout_compte', 'Reçu pour solde de tout compte'),
   ('recu_solde_tout_compte', 'Solde de tout compte'),
   ('registre_personnel', 'Registre du personnel'),
   ('registre_personnel', 'Registre unique du personnel'),
   -- trésorerie
   ('billet_ordre', 'Billet à ordre'),
   ('billet_ordre', 'سند لأمر'),
   ('billet_ordre', 'السند لأمر'),
   ('echeancier_leasing', 'Échéancier de leasing'),
   ('echeancier_leasing', 'Échéancier du contrat de leasing'),
   ('lettre_change', 'Lettre de change'),
   ('lettre_change', 'كمبيالة'),
   ('lettre_change', 'الكمبيالة'),
   ('tableau_amortissement_emprunt', 'Tableau d''amortissement du prêt'),
   ('tableau_amortissement_emprunt', 'Tableau d''amortissement de l''emprunt'),
   ('tableau_amortissement_emprunt', 'Tableau d''amortissement du crédit')
 ) as f(code, forme)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;
