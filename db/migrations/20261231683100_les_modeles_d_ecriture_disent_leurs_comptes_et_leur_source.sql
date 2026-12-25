-- Les modèles d'écriture portent leurs comptes au plan de NC 01, et leur source (25 décembre 2026).
--
-- ================================================================== POURQUOI
--
-- La relecture des 182 modèles au regard des textes en a repris 37, dont un compte, une ligne ou un
-- moment n'était pas le bon : une retenue à la source créditée à la facture alors qu'elle naît au
-- paiement (code de l'IRPP et de l'IS, article 52), une TVA suspendue inscrite en dette, un escompte
-- d'effet en emprunt, l'impôt sur les sociétés dans les autres impôts. Chacun est repris ici.
--
-- ================================================================== CE QUE CELA CHANGE À L'ÉCRAN
--
-- L'application ne lit que les modèles de la banque (`ref.natures_d_ecriture_bancaire`) :
--
--   - les agios vont aux intérêts bancaires, les intérêts d'un prêt aux intérêts des emprunts, les
--     frais aux autres frais et commissions ;
--   - une échéance de prêt propose d'abord la part reclassée à moins d'un an à la dernière clôture.
--     Ses montants se saisissent, comme avant ; une ligne sans objet se retire.
--
-- Les autres modèles n'ont aujourd'hui aucun lecteur à l'écran. Aucune écriture, inscrite ou proposée,
-- n'est recalculée (R7). Les deux modèles de cession d'immobilisation ne changent pas.
--
-- ================================================================== LA SOURCE
--
-- Chaque modèle repris dit son texte, son article, sa date d'effet et ce qui a été lu : l'original
-- (`officielle`), une copie (`copie` : original à relire), ou les deux (`mixte`). `statut` suit :
-- seule une source officielle est opposable, le reste est une lecture.
--
-- ================================================================== CE QU'UN CABINET A ARRÊTÉ RESTE
--
-- Un cabinet ou un dossier qui a choisi son compte pour les services bancaires ou les intérêts le
-- garde : son choix se reporte sur les rôles plus précis que la banque lit désormais (R10).
--
-- REJEU (R11) : colonnes `if not exists`, insertions `on conflict do nothing`, lignes réécrites à
-- l'identique ; aucune horloge.

begin;

alter table ref.entry_templates
  add column if not exists source_texte   text,
  add column if not exists source_article text,
  add column if not exists source_effet   date,
  add column if not exists source_lue     text;

alter table ref.entry_templates drop constraint if exists entry_templates_source_check;
alter table ref.entry_templates add constraint entry_templates_source_check check (
  (source_lue is null and source_texte is null and source_article is null and source_effet is null)
  or (source_lue in ('officielle', 'copie', 'mixte')
      and source_texte is not null and source_article is not null and source_effet is not null));

comment on column ref.entry_templates.source_lue is
  'Ce qui a été lu : officielle (l''original), copie (original à relire), mixte (les deux). Nul : '
  'modèle que la relecture du 25 décembre 2026 n''a pas repris.';

insert into ref.account_roles (code, libelle, famille, classes_admises, resolution, auxiliaire) values
  ('AUTRES_FRAIS_BANCAIRES', 'Autres frais et commissions bancaires', 'charge', '{6}', 'fixe', null),
  ('FRAIS_SUR_EFFETS', 'Frais sur effets', 'charge', '{6}', 'fixe', null),
  ('FRAIS_SUR_EMPRUNTS', 'Commissions et frais sur émission d''emprunts', 'charge', '{6}', 'fixe', null),
  ('FRAIS_SUR_TITRES', 'Frais sur titres', 'charge', '{6}', 'fixe', null),
  ('LOCATION_DE_COFFRES', 'Location de coffres', 'charge', '{6}', 'fixe', null),
  ('INTERETS_BANCAIRES', 'Intérêts bancaires et sur opérations de financement', 'charge', '{6}', 'fixe', null),
  ('INTERETS_DES_EMPRUNTS', 'Intérêts des emprunts', 'charge', '{6}', 'fixe', null),
  ('INTERETS_DES_COMPTES_COURANTS', 'Intérêts des comptes courants', 'charge', '{6}', 'fixe', null),
  ('EMPRUNT_COURANT', 'Emprunts, part à moins d''un an', 'passif_courant', '{5}', 'fixe', null),
  ('ASSOCIE_OPERATIONS_EN_COMMUN', 'Associés - opérations faites en commun', 'tiers', '{4}', 'fixe', 'associe'),
  ('QUOTE_PART_OPERATIONS_EN_COMMUN', 'Quotes-parts de résultat sur opérations faites en commun', 'produit', '{7}', 'fixe', null),
  ('INDEMNITE_DE_LICENCIEMENT', 'Indemnités de préavis et de licenciement', 'charge', '{6}', 'par_nature', null),
  ('IS_A_LIQUIDER', 'Impôt sur les bénéfices à liquider', 'etat', '{4}', 'fixe', null),
  ('TVA_DEDUCTIBLE_IMMOBILISATIONS', 'TVA déductible sur immobilisations', 'etat', '{4}', 'fixe', null),
  ('DOTATION_DEPRECIATION_IMMOBILISATIONS', 'Dotations aux provisions pour dépréciation des immobilisations', 'charge', '{6}', 'par_nature', null),
  ('REPRISE_DEPRECIATION_IMMOBILISATIONS', 'Reprises sur provisions pour dépréciation des immobilisations', 'produit', '{7}', 'fixe', null),
  ('PRIME_EMISSION', 'Primes d''émission', 'capitaux_propres', '{1}', 'fixe', null),
  ('AUTRES_COMPLEMENTS_APPORT', 'Autres compléments d''apport', 'capitaux_propres', '{1}', 'fixe', null),
  ('VARIATION_STOCK_MARCHANDISES', 'Variation des stocks de marchandises', 'charge', '{6}', 'fixe', null),
  ('TRANSFERTS_DE_CHARGES', 'Transferts de charges', 'produit', '{7}', 'fixe', null)
on conflict (code) do nothing;

insert into ref.role_bindings (pack_version_id, role_code, account_code, perimetre, justification)
select p.id, v.role_code, v.account_code, v.perimetre,
       'NC 01, nomenclature des comptes (copie : original à relire).'
  from ref.jurisdiction_packs p
 cross join (values
   ('AUTRES_FRAIS_BANCAIRES', '6278', null),
   ('FRAIS_SUR_EFFETS', '6275', null),
   ('FRAIS_SUR_EMPRUNTS', '6272', null),
   ('FRAIS_SUR_TITRES', '6271', null),
   ('LOCATION_DE_COFFRES', '6276', null),
   ('INTERETS_BANCAIRES', '6516', null),
   ('INTERETS_DES_EMPRUNTS', '65116', null),
   ('INTERETS_DES_COMPTES_COURANTS', '6515', null),
   ('EMPRUNT_COURANT', '505', null),
   ('ASSOCIE_OPERATIONS_EN_COMMUN', '448', null),
   ('QUOTE_PART_OPERATIONS_EN_COMMUN', '735', null),
   ('INDEMNITE_DE_LICENCIEMENT', '64602', '646'),
   ('IS_A_LIQUIDER', '4343', null),
   ('TVA_DEDUCTIBLE_IMMOBILISATIONS', '43662', null),
   ('DOTATION_DEPRECIATION_IMMOBILISATIONS', '68162', '6816'),
   ('REPRISE_DEPRECIATION_IMMOBILISATIONS', '7816', null),
   ('PRIME_EMISSION', '1171', null),
   ('AUTRES_COMPLEMENTS_APPORT', '1178', null),
   ('VARIATION_STOCK_MARCHANDISES', '6037', null),
   ('TRANSFERTS_DE_CHARGES', '79', null)
 ) as v (role_code, account_code, perimetre)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, role_code) do nothing;

-- Ce qu'un cabinet ou un dossier a arrêté se reporte, avec son auteur, sa date et son motif.
insert into parametrage.role_bindings
  (tenant_id, portee, portee_id, role_code, account_code, motif, decide_par, decide_le)
select b.tenant_id, b.portee, b.portee_id, v.nouveau, b.account_code, b.motif, b.decide_par, b.decide_le
  from parametrage.role_bindings b
  join (values
    ('SERVICES_BANCAIRES', 'AUTRES_FRAIS_BANCAIRES'),
    ('SERVICES_BANCAIRES', 'FRAIS_SUR_EFFETS'),
    ('SERVICES_BANCAIRES', 'FRAIS_SUR_EMPRUNTS'),
    ('SERVICES_BANCAIRES', 'FRAIS_SUR_TITRES'),
    ('SERVICES_BANCAIRES', 'LOCATION_DE_COFFRES'),
    ('INTERETS_EMPRUNTS', 'INTERETS_BANCAIRES'),
    ('INTERETS_EMPRUNTS', 'INTERETS_DES_EMPRUNTS')
  ) as v (ancien, nouveau) on v.ancien = b.role_code
on conflict (portee, portee_id, role_code) do nothing;

-- Trois cas que le catalogue ne portait pas.
insert into ref.entry_templates (code, libelle, journal_code, cycle) values
  ('ACTIONS_PROPRES_REVENTE_A_PERTE', 'Revente d''actions propres au-dessous de leur coût', 'BQ', 'financement'),
  ('CHARGES_REPORTEES_TRANSFERT', 'Charges reportées - dépense déjà passée en charges', 'OD', 'immobilisations'),
  ('ACHAT_NON_RESIDENT_REGLEMENT', 'Règlement d''un prestataire non résident', 'BQ', 'tresorerie')
on conflict (code) do nothing;

create temporary table modeles_repris (
  code text primary key, texte text, article text, lue text, effet date
) on commit drop;
insert into modeles_repris (code, texte, article, lue, effet) values
  ('FRAIS_BANCAIRES', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 6271, 6272, 6275, 6276, 6278, 65116, 6515, 6516, 6518', 'copie', date '2026-01-01'),
  ('AGIOS_DECOUVERT', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 6271, 6272, 6275, 6276, 6278, 65116, 6515, 6516, 6518', 'copie', date '2026-01-01'),
  ('EMPRUNT_ECHEANCE', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'comptes 505 et 508', 'copie', date '2026-01-01'),
  ('EMPRUNT_INTERETS_COURUS', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 6271, 6272, 6275, 6276, 6278, 65116, 6515, 6516, 6518', 'copie', date '2026-01-01'),
  ('COMPTE_COURANT_INTERETS', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 6271, 6272, 6275, 6276, 6278, 65116, 6515, 6516, 6518', 'copie', date '2026-01-01'),
  ('OPERATION_EN_COMMUN', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 635, 6351, 6355, 733, 735, 448', 'copie', date '2026-01-01'),
  ('PAIE_INDEMNITE_LICENCIEMENT', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 64602, 64622, 64652, 649', 'mixte', date '2026-01-01'),
  ('IS_CONSTATATION', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 434', 'copie', date '2026-01-01'),
  ('IS_MINIMUM_IMPOT', 'Code IRPP/IS, édition 2026',
   '49-II', 'mixte', date '2026-01-01'),
  ('EFFET_ESCOMPTE', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 413', 'copie', date '2026-01-01'),
  ('AVOIR_FOURNISSEUR_RETOUR', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 401', 'copie', date '2026-01-01'),
  ('AVOIR_CLIENT_RETOUR', 'NC 03',
   '§ 06', 'copie', date '2026-01-01'),
  ('IMMO_DEPRECIATION', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 6815, 6816, 68161, 68162, 637, 292', 'copie', date '2021-01-01'),
  ('IMMO_REPRISE_DEPRECIATION', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 6815, 6816, 68161, 68162, 637, 292', 'copie', date '2021-01-01'),
  ('CAPITAL_AUGMENTATION_NUMERAIRE', 'NC 02',
   '§ 05', 'copie', date '1997-01-01'),
  ('ACTIONS_PROPRES_REVENTE', 'NC 02',
   '§ 13', 'copie', date '1997-01-01'),
  ('ACTIONS_PROPRES_REVENTE_A_PERTE', 'NC 02',
   '§ 13', 'copie', date '1997-01-01'),
  ('LEASING_REDEVANCE', 'NC 41 Contrats de location',
   '§ 22', 'copie', date '2008-01-01'),
  ('VENTE_FACTURE_A_ETABLIR', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 418', 'copie', date '2026-01-01'),
  ('STOCK_ENTREE_MARCHANDISES', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'classe 3, inventaire permanent', 'copie', date '2026-01-01'),
  ('STOCK_SORTIE_MARCHANDISES', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'classe 3, inventaire permanent', 'copie', date '2026-01-01'),
  ('IMMO_ACQUISITION_CORPORELLE', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 43662, 43666', 'copie', date '2026-01-01'),
  ('IMMO_ACQUISITION_INCORPORELLE', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 43662, 43666', 'copie', date '2026-01-01'),
  ('ACHAT_SERVICES', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 611, 612, 613, 614, 615, 616, 617, 618', 'copie', date '2026-01-01'),
  ('ACHAT_PRORATA', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 611, 612, 613, 614, 615, 616, 617, 618', 'copie', date '2026-01-01'),
  ('ACHAT_TVA_NON_RECUPERABLE_SERVICE', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 611, 612, 613, 614, 615, 616, 617, 618', 'copie', date '2026-01-01'),
  ('ACHAT_CHARGE_CONSTATEE_AVANCE', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'nomenclature, 611, 612, 613, 614, 615, 616, 617, 618', 'copie', date '2026-01-01'),
  ('ACHAT_NON_RESIDENT', 'Code de l''IRPP et de l''IS, édition 2026',
   '52-I-b', 'officielle', date '2026-01-01'),
  ('ACHAT_NON_RESIDENT_REGLEMENT', 'Code de l''IRPP et de l''IS, édition 2026',
   '52-I-b', 'officielle', date '2026-01-01'),
  ('IMMO_CHARGES_EMPRUNT', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 22', 'copie', date '2026-01-01'),
  ('CHARGES_REPORTEES_ACTIVATION', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 79', 'copie', date '2026-01-01'),
  ('CHARGES_REPORTEES_TRANSFERT', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 79', 'copie', date '2026-01-01'),
  ('EFFET_IMPAYE', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 413', 'copie', date '2026-01-01'),
  ('DIVIDENDES_DISTRIBUTION', 'NC 01 Norme comptable générale, nomenclature et fonctionnement des comptes',
   'compte 13', 'copie', date '2026-01-01'),
  ('ACTIONS_PROPRES_ANNULATION', 'NC 02',
   '§ 10', 'copie', date '1997-01-01'),
  ('ACHAT_IMPORT', 'Code de la TVA, édition 2021',
   '6-II', 'officielle', date '2026-01-01'),
  ('ACHAT_HONORAIRES_RS', 'Code de l''IRPP et de l''IS, édition 2026',
   '52-I-a', 'officielle', date '2026-01-01'),
  ('DECAISSEMENT_FOURNISSEUR', 'Code de l''IRPP et de l''IS, édition 2026',
   '52-I-a', 'officielle', date '2026-01-01'),
  ('VENTE_MARCHE_PUBLIC_RS', 'Code de l''IRPP et de l''IS, édition 2026',
   '52-I-a', 'officielle', date '2026-01-01'),
  ('VENTE_SUSPENSION_TVA', 'Code de la TVA, édition 2023',
   '18-II', 'officielle', date '2026-01-01');

update ref.entry_templates t
   set source_texte = m.texte, source_article = m.article, source_effet = m.effet,
       source_lue = m.lue,
       statut = case when m.lue = 'officielle' then 'texte' else 'lecture' end
  from modeles_repris m
 where t.code = m.code;

-- Les lignes se remplacent d'un bloc : un modèle se lit entier.
delete from ref.entry_template_lines where template_code in (select code from modeles_repris);
insert into ref.entry_template_lines (template_code, ordre, role_code, sens, grandeur, note) values
  ('FRAIS_BANCAIRES', 1, 'AUTRES_FRAIS_BANCAIRES', 'debit', 'commission',
   'Le libellé reconnu peut dire un compte plus précis : ref.libelles_de_frais_bancaires.role_code.'),
  ('FRAIS_BANCAIRES', 2, 'TVA_DEDUCTIBLE', 'debit', 'tva',
   null),
  ('FRAIS_BANCAIRES', 3, 'BANQUE', 'credit', 'total',
   null),
  ('AGIOS_DECOUVERT', 1, 'INTERETS_BANCAIRES', 'debit', 'agios',
   null),
  ('AGIOS_DECOUVERT', 2, 'BANQUE', 'credit', 'agios',
   null),
  ('EMPRUNT_ECHEANCE', 1, 'EMPRUNT_COURANT', 'debit', 'part_principal_reclassee',
   'La part reclassée à la dernière clôture.'),
  ('EMPRUNT_ECHEANCE', 2, 'EMPRUNT', 'debit', 'part_principal',
   'Seulement la part jamais reclassée : un emprunt de l''année.'),
  ('EMPRUNT_ECHEANCE', 3, 'INTERETS_DES_EMPRUNTS', 'debit', 'part_interets',
   null),
  ('EMPRUNT_ECHEANCE', 4, 'BANQUE', 'credit', 'echeance',
   null),
  ('EMPRUNT_INTERETS_COURUS', 1, 'INTERETS_DES_EMPRUNTS', 'debit', 'interets_courus',
   null),
  ('EMPRUNT_INTERETS_COURUS', 2, 'INTERETS_COURUS_EMPRUNTS', 'credit', 'interets_courus',
   null),
  ('COMPTE_COURANT_INTERETS', 1, 'INTERETS_DES_COMPTES_COURANTS', 'debit', 'interets',
   null),
  ('COMPTE_COURANT_INTERETS', 2, 'RETENUE_SOURCE_OPEREE', 'credit', 'rs',
   null),
  ('COMPTE_COURANT_INTERETS', 3, 'ASSOCIE_COMPTE_COURANT', 'credit', 'net',
   null),
  ('OPERATION_EN_COMMUN', 1, 'ASSOCIE_OPERATIONS_EN_COMMUN', 'debit_ou_credit', 'quote_part',
   null),
  ('OPERATION_EN_COMMUN', 2, 'QUOTE_PART_OPERATIONS_EN_COMMUN', 'credit', 'quote_part',
   'Une quote-part de bénéfice. Une perte supportée se débite en 635.'),
  ('PAIE_INDEMNITE_LICENCIEMENT', 1, 'INDEMNITE_DE_LICENCIEMENT', 'debit', 'indemnite',
   'Selon la catégorie : salaires, appointements (64622) ou rémunération de dirigeant (64652).'),
  ('PAIE_INDEMNITE_LICENCIEMENT', 2, 'RETENUE_SOURCE_OPEREE', 'credit', 'rs',
   'Sur la part au-delà de la limite exonérée.'),
  ('PAIE_INDEMNITE_LICENCIEMENT', 3, 'PERSONNEL_REMUNERATIONS_DUES', 'credit', 'net',
   null),
  ('IS_CONSTATATION', 1, 'IS_CHARGE', 'debit', 'is_exercice',
   null),
  ('IS_CONSTATATION', 2, 'ACOMPTES_PROVISIONNELS', 'credit', 'acomptes_verses',
   null),
  ('IS_CONSTATATION', 3, 'RETENUE_SOURCE_SUBIE', 'credit', 'retenues_subies',
   null),
  ('IS_CONSTATATION', 4, 'IS_A_LIQUIDER', 'debit_ou_credit', 'solde_a_payer',
   'Au débit quand acomptes et retenues dépassent l''impôt.'),
  ('IS_MINIMUM_IMPOT', 1, 'IS_CHARGE', 'debit', 'minimum_impot',
   null),
  ('IS_MINIMUM_IMPOT', 2, 'ACOMPTES_PROVISIONNELS', 'credit', 'acomptes_verses',
   null),
  ('IS_MINIMUM_IMPOT', 3, 'RETENUE_SOURCE_SUBIE', 'credit', 'retenues_subies',
   null),
  ('IS_MINIMUM_IMPOT', 4, 'IS_A_LIQUIDER', 'debit_ou_credit', 'solde_a_payer',
   'Au débit quand acomptes et retenues dépassent l''impôt.'),
  ('EFFET_ESCOMPTE', 1, 'BANQUE', 'debit', 'net',
   null),
  ('EFFET_ESCOMPTE', 2, 'INTERETS_BANCAIRES', 'debit', 'agios',
   null),
  ('EFFET_ESCOMPTE', 3, 'FRAIS_SUR_EFFETS', 'debit', 'commission',
   null),
  ('EFFET_ESCOMPTE', 4, 'TVA_DEDUCTIBLE_AUTRES_BIENS', 'debit', 'tva_commission',
   null),
  ('EFFET_ESCOMPTE', 5, 'CLIENT_EFFETS_A_RECEVOIR', 'credit', 'nominal',
   'L''effet sort à la date de l''escompte. S''il est déjà passé en valeurs à l''encaissement, c''est ce compte qui se crédite.'),
  ('AVOIR_FOURNISSEUR_RETOUR', 1, 'FOURNISSEUR_COLLECTIF', 'debit', 'ttc',
   null),
  ('AVOIR_FOURNISSEUR_RETOUR', 2, 'ACHAT_MARCHANDISES', 'credit', 'montant_ht',
   'Le compte d''achat de la facture d''origine.'),
  ('AVOIR_FOURNISSEUR_RETOUR', 3, 'TVA_DEDUCTIBLE', 'credit', 'tva',
   null),
  ('AVOIR_CLIENT_RETOUR', 1, 'VENTE_MARCHANDISES', 'debit', 'montant_ht',
   'Le compte de vente de la facture d''origine.'),
  ('AVOIR_CLIENT_RETOUR', 2, 'TVA_COLLECTEE', 'debit', 'tva',
   null),
  ('AVOIR_CLIENT_RETOUR', 3, 'CLIENT_COLLECTIF', 'credit', 'ttc',
   null),
  ('IMMO_DEPRECIATION', 1, 'DOTATION_DEPRECIATION_IMMOBILISATIONS', 'debit', 'depreciation',
   '68161 pour une immobilisation incorporelle.'),
  ('IMMO_DEPRECIATION', 2, 'DEPRECIATION_IMMOBILISATION', 'credit', 'depreciation',
   null),
  ('IMMO_REPRISE_DEPRECIATION', 1, 'DEPRECIATION_IMMOBILISATION', 'debit', 'reprise',
   null),
  ('IMMO_REPRISE_DEPRECIATION', 2, 'REPRISE_DEPRECIATION_IMMOBILISATIONS', 'credit', 'reprise',
   null),
  ('CAPITAL_AUGMENTATION_NUMERAIRE', 1, 'ASSOCIE_OPERATIONS_CAPITAL', 'debit', 'souscription',
   null),
  ('CAPITAL_AUGMENTATION_NUMERAIRE', 2, 'CAPITAL_SOCIAL', 'credit', 'nominal',
   null),
  ('CAPITAL_AUGMENTATION_NUMERAIRE', 3, 'PRIME_EMISSION', 'credit', 'prime_emission',
   'Prime liée au capital : complément d''apport.'),
  ('ACTIONS_PROPRES_REVENTE', 1, 'BANQUE', 'debit', 'prix_revente',
   null),
  ('ACTIONS_PROPRES_REVENTE', 2, 'ACTIONS_PROPRES', 'credit', 'cout_acquisition',
   null),
  ('ACTIONS_PROPRES_REVENTE', 3, 'AUTRES_COMPLEMENTS_APPORT', 'credit', 'excedent',
   'Gains et pertes sur actions propres n''entrent jamais dans le résultat de l''exercice.'),
  ('ACTIONS_PROPRES_REVENTE_A_PERTE', 1, 'BANQUE', 'debit', 'prix_revente',
   null),
  ('ACTIONS_PROPRES_REVENTE_A_PERTE', 2, 'AUTRES_COMPLEMENTS_APPORT', 'debit', 'perte_sur_complement',
   'Dans la limite du disponible.'),
  ('ACTIONS_PROPRES_REVENTE_A_PERTE', 3, 'RESULTATS_REPORTES', 'debit', 'perte_sur_reports',
   'Ensuite, dans la limite du disponible.'),
  ('ACTIONS_PROPRES_REVENTE_A_PERTE', 4, 'AUTRES_RESERVES', 'debit', 'perte_sur_reserves',
   'Ensuite, dans la limite du disponible ; le reste au choix de la comptabilité.'),
  ('ACTIONS_PROPRES_REVENTE_A_PERTE', 5, 'ACTIONS_PROPRES', 'credit', 'cout_acquisition',
   null),
  ('LEASING_REDEVANCE', 1, 'DETTE_LOCATION_FINANCEMENT_COURANTE', 'debit', 'part_principal_reclassee',
   'La part reclassée à la dernière clôture.'),
  ('LEASING_REDEVANCE', 2, 'DETTE_LOCATION_FINANCEMENT', 'debit', 'part_principal',
   'Seulement la part jamais reclassée : un contrat de l''année.'),
  ('LEASING_REDEVANCE', 3, 'INTERETS_EMPRUNTS', 'debit', 'part_interets',
   'Taux actuariel : taux périodique constant sur le capital restant dû. Jamais linéaire.'),
  ('LEASING_REDEVANCE', 4, 'TVA_DEDUCTIBLE_AUTRES_BIENS', 'debit', 'tva',
   null),
  ('LEASING_REDEVANCE', 5, 'BANQUE', 'credit', 'redevance_ttc',
   null),
  ('VENTE_FACTURE_A_ETABLIR', 1, 'CLIENT_FACTURES_A_ETABLIR', 'debit', 'ttc',
   'Se contre-passe à l''émission de la facture.'),
  ('VENTE_FACTURE_A_ETABLIR', 2, 'VENTE_MARCHANDISES', 'credit', 'montant_ht',
   null),
  ('VENTE_FACTURE_A_ETABLIR', 3, 'TVA_COLLECTEE', 'credit', 'tva',
   'Compte 43671. Le compte de TVA en attente ne sert que si la TVA attend l''encaissement.'),
  ('STOCK_ENTREE_MARCHANDISES', 1, 'STOCK_MARCHANDISES', 'debit', 'cout_acquisition',
   null),
  ('STOCK_ENTREE_MARCHANDISES', 2, 'ACHAT_MARCHANDISES', 'credit', 'cout_acquisition',
   'Inventaire permanent.'),
  ('STOCK_SORTIE_MARCHANDISES', 1, 'VARIATION_STOCK_MARCHANDISES', 'debit', 'cout_sortie',
   null),
  ('STOCK_SORTIE_MARCHANDISES', 2, 'STOCK_MARCHANDISES', 'credit', 'cout_sortie',
   null),
  ('IMMO_ACQUISITION_CORPORELLE', 1, 'IMMOBILISATION_CORPORELLE', 'debit', 'montant_ht',
   null),
  ('IMMO_ACQUISITION_CORPORELLE', 2, 'TVA_DEDUCTIBLE_IMMOBILISATIONS', 'debit', 'tva',
   null),
  ('IMMO_ACQUISITION_CORPORELLE', 3, 'FOURNISSEUR_IMMOBILISATIONS', 'credit', 'ttc',
   null),
  ('IMMO_ACQUISITION_INCORPORELLE', 1, 'IMMOBILISATION_INCORPORELLE', 'debit', 'montant_ht',
   null),
  ('IMMO_ACQUISITION_INCORPORELLE', 2, 'TVA_DEDUCTIBLE_IMMOBILISATIONS', 'debit', 'tva',
   null),
  ('IMMO_ACQUISITION_INCORPORELLE', 3, 'FOURNISSEUR_IMMOBILISATIONS', 'credit', 'ttc',
   null),
  ('ACHAT_SERVICES', 1, 'ACHAT_SERVICES_EXTERIEURS', 'debit', 'montant_ht',
   'Le compte de la nature de la ligne ; le regroupement seul ne s''inscrit pas.'),
  ('ACHAT_SERVICES', 2, 'TVA_DEDUCTIBLE', 'debit', 'tva',
   null),
  ('ACHAT_SERVICES', 3, 'FOURNISSEUR_COLLECTIF', 'credit', 'ttc',
   null),
  ('ACHAT_PRORATA', 1, 'ACHAT_SERVICES_EXTERIEURS', 'debit', 'montant_ht + tva * (1 - prorata)',
   'Le compte de la nature de la ligne ; le regroupement seul ne s''inscrit pas.'),
  ('ACHAT_PRORATA', 2, 'TVA_DEDUCTIBLE', 'debit', 'tva * prorata',
   null),
  ('ACHAT_PRORATA', 3, 'FOURNISSEUR_COLLECTIF', 'credit', 'ttc',
   null),
  ('ACHAT_TVA_NON_RECUPERABLE_SERVICE', 1, 'ACHAT_SERVICES_EXTERIEURS', 'debit', 'montant_ht',
   'Le compte de la nature de la ligne ; le regroupement seul ne s''inscrit pas.'),
  ('ACHAT_TVA_NON_RECUPERABLE_SERVICE', 2, 'TVA_NON_RECUPERABLE_CHARGE', 'debit', 'tva_nd',
   'La TVA non récupérable sur une charge est elle-même une charge.'),
  ('ACHAT_TVA_NON_RECUPERABLE_SERVICE', 3, 'FOURNISSEUR_COLLECTIF', 'credit', 'ttc',
   null),
  ('ACHAT_CHARGE_CONSTATEE_AVANCE', 1, 'CHARGES_CONSTATEES_AVANCE', 'debit', 'part_exercice_suivant',
   null),
  ('ACHAT_CHARGE_CONSTATEE_AVANCE', 2, 'ACHAT_SERVICES_EXTERIEURS', 'credit', 'part_exercice_suivant',
   'Le compte de la facture d''origine.'),
  ('ACHAT_NON_RESIDENT', 1, 'ACHAT_SERVICES_EXTERIEURS', 'debit', 'montant_ht',
   'Le compte de la nature de la ligne ; le regroupement seul ne s''inscrit pas.'),
  ('ACHAT_NON_RESIDENT', 2, 'FOURNISSEUR_COLLECTIF', 'credit', 'montant_ht',
   'Retenue et TVA naissent au paiement : ACHAT_NON_RESIDENT_REGLEMENT.'),
  ('ACHAT_NON_RESIDENT_REGLEMENT', 1, 'FOURNISSEUR_COLLECTIF', 'debit', 'dette_soldee',
   null),
  ('ACHAT_NON_RESIDENT_REGLEMENT', 2, 'TVA_DEDUCTIBLE', 'debit', 'tva_retenue',
   'Déductible le mois du paiement.'),
  ('ACHAT_NON_RESIDENT_REGLEMENT', 3, 'RETENUE_SOURCE_OPEREE', 'credit', 'rs',
   null),
  ('ACHAT_NON_RESIDENT_REGLEMENT', 4, 'RETENUE_SOURCE_OPEREE', 'credit', 'tva_retenue',
   'TVA retenue en totalité par le client ; ce n''est pas une TVA collectée.'),
  ('ACHAT_NON_RESIDENT_REGLEMENT', 5, 'BANQUE', 'credit', 'net_a_payer',
   null),
  ('IMMO_CHARGES_EMPRUNT', 1, 'IMMOBILISATION_EN_COURS', 'debit', 'interets_nets',
   'Intérêts encourus nets des produits de placement temporaire de l''emprunt.'),
  ('IMMO_CHARGES_EMPRUNT', 2, 'TRANSFERTS_DE_CHARGES', 'credit', 'interets_nets',
   'Les intérêts restent visibles en charges financières.'),
  ('CHARGES_REPORTEES_ACTIVATION', 1, 'CHARGES_REPORTEES', 'debit', 'montant',
   '271, 272 ou 273 selon la nature.'),
  ('CHARGES_REPORTEES_ACTIVATION', 2, 'FOURNISSEUR_COLLECTIF', 'credit', 'montant',
   'Seuls des frais externes identifiés : les frais internes ne sont pas activables.'),
  ('CHARGES_REPORTEES_TRANSFERT', 1, 'CHARGES_REPORTEES', 'debit', 'montant',
   '271, 272 ou 273 selon la nature.'),
  ('CHARGES_REPORTEES_TRANSFERT', 2, 'TRANSFERTS_DE_CHARGES', 'credit', 'montant',
   'Quand la dépense est déjà passée en charges. Seuls des frais externes identifiés.'),
  ('EFFET_IMPAYE', 1, 'CLIENT_COLLECTIF', 'debit', 'nominal + frais',
   'La créance d''origine est rétablie ; elle ne devient douteuse que si le client l''est.'),
  ('EFFET_IMPAYE', 2, 'BANQUE', 'credit', 'nominal + frais',
   null),
  ('DIVIDENDES_DISTRIBUTION', 1, 'RESULTAT_EXERCICE', 'debit', 'dividendes_sur_resultat',
   'Selon la résolution de l''assemblée.'),
  ('DIVIDENDES_DISTRIBUTION', 2, 'RESULTATS_REPORTES', 'debit', 'dividendes_sur_reports',
   null),
  ('DIVIDENDES_DISTRIBUTION', 3, 'AUTRES_RESERVES', 'debit', 'dividendes_sur_reserves',
   null),
  ('DIVIDENDES_DISTRIBUTION', 4, 'ASSOCIE_DIVIDENDES_A_PAYER', 'credit', 'dividendes',
   null),
  ('ACTIONS_PROPRES_ANNULATION', 1, 'CAPITAL_SOCIAL', 'debit', 'valeur_nominale',
   null),
  ('ACTIONS_PROPRES_ANNULATION', 2, 'AUTRES_COMPLEMENTS_APPORT', 'debit', 'reliquat_sur_complement',
   'D''abord le complément d''apport de même catégorie.'),
  ('ACTIONS_PROPRES_ANNULATION', 3, 'PRIME_EMISSION', 'debit', 'reliquat_sur_primes',
   'Ensuite les primes, en proportion des actions rachetées.'),
  ('ACTIONS_PROPRES_ANNULATION', 4, 'RESULTATS_REPORTES', 'debit', 'reliquat_sur_reports',
   'Ensuite, dans la limite du disponible.'),
  ('ACTIONS_PROPRES_ANNULATION', 5, 'AUTRES_RESERVES', 'debit', 'reliquat_sur_reserves',
   'Ensuite, dans la limite du disponible.'),
  ('ACTIONS_PROPRES_ANNULATION', 6, 'ACTIONS_PROPRES', 'credit', 'cout_acquisition',
   null),
  ('ACHAT_IMPORT', 1, 'ACHAT_MARCHANDISES', 'debit', 'valeur_douane + droits_douane',
   'Les droits de douane et les taxes non récupérables entrent dans le coût d''acquisition.'),
  ('ACHAT_IMPORT', 2, 'TVA_DEDUCTIBLE_AUTRES_BIENS', 'debit', 'tva_import',
   'Déductible sur la quittance de la douane.'),
  ('ACHAT_IMPORT', 3, 'FOURNISSEUR_COLLECTIF', 'credit', 'du_fournisseur',
   null),
  ('ACHAT_IMPORT', 4, 'FOURNISSEUR_COLLECTIF', 'credit', 'droits_douane + tva_import',
   'Le transitaire qui les avance ; la banque s''ils sont payés directement ; les autres impôts à payer s''ils sont encore dus.'),
  ('ACHAT_HONORAIRES_RS', 1, 'HONORAIRES', 'debit', 'montant_ht',
   null),
  ('ACHAT_HONORAIRES_RS', 2, 'TVA_DEDUCTIBLE', 'debit', 'tva',
   null),
  ('ACHAT_HONORAIRES_RS', 3, 'FOURNISSEUR_COLLECTIF', 'credit', 'ttc',
   'La retenue naît au paiement : DECAISSEMENT_FOURNISSEUR.'),
  ('DECAISSEMENT_FOURNISSEUR', 1, 'FOURNISSEUR_COLLECTIF', 'debit', 'dette_soldee',
   null),
  ('DECAISSEMENT_FOURNISSEUR', 2, 'RETENUE_SOURCE_OPEREE', 'credit', 'rs',
   'Quand le paiement est soumis à la retenue, à chaque paiement partiel.'),
  ('DECAISSEMENT_FOURNISSEUR', 3, 'BANQUE', 'credit', 'montant_decaisse',
   null),
  ('VENTE_MARCHE_PUBLIC_RS', 1, 'CLIENT_COLLECTIF', 'debit', 'ttc',
   'La retenue subie se constate à l''encaissement : ENCAISSEMENT_CLIENT_RS.'),
  ('VENTE_MARCHE_PUBLIC_RS', 2, 'VENTE_MARCHANDISES', 'credit', 'montant_ht',
   null),
  ('VENTE_MARCHE_PUBLIC_RS', 3, 'TVA_COLLECTEE', 'credit', 'tva',
   null),
  ('VENTE_SUSPENSION_TVA', 1, 'CLIENT_COLLECTIF', 'debit', 'montant_ht + timbre',
   'La TVA suspendue se mentionne sur la facture ; elle ne se réclame pas au client et ne s''écrit pas.'),
  ('VENTE_SUSPENSION_TVA', 2, 'VENTE_MARCHANDISES', 'credit', 'montant_ht',
   null),
  ('VENTE_SUSPENSION_TVA', 3, 'TIMBRE_COLLECTE', 'credit', 'timbre',
   null);

commit;
