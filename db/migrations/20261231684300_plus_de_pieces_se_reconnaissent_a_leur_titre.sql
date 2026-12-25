-- Des pièces que leur titre ne désignait pas, ou seulement en français.
--
-- 1. Six grilles restées sans titre reçoivent celui qui les nomme sans ambiguïté : une déclaration en
--    douane qui dit son sens, un bon à enlever, une quittance qui dit de quoi. Restent sans titre, parce
--    qu'aucun ne les distingue : le chèque et le ticket de terminal (nom de la banque), l'acte
--    d'acquisition (« Contrat de vente » ne dit pas l'immobilisation), et les trois variantes de la
--    facture (électronique, de service public, d'immobilisation), dont le titre est « Facture ».
-- 2. Vingt-trois grilles reçoivent leur titre arabe. Aucune forme n'a été relevée sur une pièce réelle :
--    la source le dit. Une forme fausse ne désigne rien, elle ne change donc aucune lecture.
--
-- _Gardé par_ apps/api/src/malica/lecture/hors-facture/chaque-titre-designe-une-seule-grille.test.ts.

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', f.code, f.forme, f.source, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('declaration_douane_import', 'Déclaration en douane à l''importation', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('declaration_douane_import', 'Déclaration d''importation', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('declaration_douane_export', 'Déclaration en douane à l''exportation', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('declaration_douane_export', 'Déclaration d''exportation', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('document_dedouanement', 'Bon à enlever', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('document_dedouanement', 'Quittance de douane', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('document_dedouanement', 'Quittance des droits de douane', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('recepisse_quittance_cnss', 'Quittance CNSS', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('recepisse_quittance_cnss', 'Quittance de paiement des cotisations', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('recepisse_quittance_cnss', 'Récépissé de dépôt CNSS', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('quittance_paiement', 'Quittance de la recette des finances', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('quittance_paiement', 'Reçu de télépaiement', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('quittance_paiement', 'Quittance de télépaiement', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('vignette', 'Taxe de circulation', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('vignette', 'Quittance de la taxe de circulation', 'pratique : titre qui nomme la pièce sans ambiguïté, à relire sur pièces réelles'),
   ('vignette', 'معلوم الجولان', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('acompte_provisionnel', 'التصريح بالقسط الاحتياطي', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('declaration_mensuelle', 'التصريح الشهري', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('declaration_mensuelle', 'التصريح الشهري بالأداءات', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('declaration_employeur', 'تصريح المؤجر', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('declaration_annuelle_is_irpp', 'التصريح السنوي بالضريبة على الشركات', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('certificat_retenue_source', 'شهادة خصم من المورد', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('certificat_retenue_source', 'شهادة في الخصم من المورد', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('arrete_taxation_office', 'قرار التوظيف الإجباري للأداء', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('arrete_taxation_office', 'قرار في التوظيف الإجباري للأداء', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('notification_resultats_verification', 'إعلام بنتائج المراجعة الجبائية', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('attestation_travail', 'شهادة عمل', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('attestation_salaire', 'شهادة أجر', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('attestation_salaire', 'شهادة في الأجر', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('contrat_cdi', 'عقد شغل لمدة غير معينة', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('contrat_cdd', 'عقد شغل لمدة معينة', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('contrat_assurance', 'عقد تأمين', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('contrat_leasing', 'عقد إيجار مالي', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('certificat_origine', 'شهادة منشأ', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('certificat_origine', 'شهادة المنشأ', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('virement', 'أمر بالتحويل', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('virement', 'أمر تحويل', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('carte_grise', 'البطاقة الرمادية', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('procuration', 'توكيل', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('pv_conseil_administration', 'محضر مجلس الإدارة', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('pv_conseil_administration', 'محضر اجتماع مجلس الإدارة', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('rapport_cac', 'تقرير مراقب الحسابات', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('rapport_gestion', 'تقرير التصرف', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('decision_gerant', 'قرار الوكيل', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire'),
   ('decision_associe_unique', 'قرار الشريك الوحيد', 'pratique supposée : forme arabe usuelle, non relevée sur une pièce réelle ; à relire')
 ) as f(code, forme, source)
 where p.jurisdiction = 'TN'
on conflict do nothing;
