-- Le titre imprimé d'une pièce désigne la grille de son type.
--
-- Constat (recette du 27 novembre 2026, OCR-26, OCR-27, OCR-38) : la production ne lisait que
-- la grille « facture ». Le type que la personne déclare (la nature du dossier) est GROSSIER :
-- « Gouvernance », « Tickets et reçus », un relevé de compte. Un procès-verbal, un relevé, une
-- quittance passaient donc par la grille d'une facture et rendaient « je n'ai pas lu ».
--
-- Le titre IMPRIMÉ en tête de la pièce désigne la grille de sa famille. Les titres sont des
-- formes du référentiel (domaine `grille_du_titre`, code = code de la grille) : le cabinet en
-- ajoute sans déploiement. Un titre qui ne désigne rien, ou deux grilles à la fois, ne désigne
-- RIEN : la pièce se lit comme avant, par la grille « facture ».
--
-- Additif : aucune table, aucune colonne ; que des formes, lues par `ref_valeurs_des_domaines_v`.
-- Titres arabes : INCERTAIN, non semés (à relever sur une pièce arabe réelle avant d'en ajouter).

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', f.code, f.forme, 'pratique : titre imprimé en tête de la pièce', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('releve_bancaire', 'Relevé de compte'),
   ('releve_bancaire', 'Relevé bancaire'),
   ('releve_bancaire', 'Extrait de compte'),
   ('pv_ago', 'Procès-verbal de l''assemblée générale ordinaire'),
   ('pv_ago', 'Procès verbal de l''assemblée générale ordinaire'),
   ('pv_age', 'Procès-verbal de l''assemblée générale extraordinaire'),
   ('pv_age', 'Procès verbal de l''assemblée générale extraordinaire'),
   ('pv_conseil_administration', 'Procès-verbal du conseil d''administration'),
   ('recu_quittance', 'Quittance')
 ) as f(code, forme)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;
