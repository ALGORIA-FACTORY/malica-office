-- Le relevé bancaire se lit par le solveur, quelle que soit la banque.
--
-- ================================================================== POURQUOI
--
-- Pilote v0.2.156, 19 décembre 2026 : un relevé photographié au téléphone (cas 137 du jeu,
-- banque fictive) affiche « Pièce non lue ». Les lignes se lisaient en TypeScript
-- (`lignes-de-releve.ts`) sur une seule mise en page : en-tête d'un mot, sens « (C) » / « (D) »
-- écrit en dur, soldes datés, motifs de lecture recopiés d'un relevé d'essai. Décision du
-- dirigeant (19 décembre 2026, PR R1) : la structure et la preuve du relevé passent dans le
-- solveur Rust (`packages/sudoku/src/releve.rs`), et tout ce qui dépend d'une banque, d'une
-- langue ou d'un usage vit en base (R4).
--
-- Ce que cette migration écrit :
--
--   1. ref.grilles.pages_max          les pages d'un PDF relues en image, par grille (nul : celles
--                                     du pack, `lecture.pages_max`) ; 20 pour le relevé ;
--      releve_bancaire                lu à 2400 px, la feuille cadrée sur un fond sombre ;
--   2. lecture_tronquee               l'avertissement d'une pièce dont des pages ne sont pas lues :
--                                     rien n'y est « prouvé » (arbitrage 1 du 19 décembre) ;
--   3. ref.conventions_de_date.jours_mois_sans_annee
--                                     une date d'opération « 03-12 » se lit quand la pièce porte
--                                     son année ailleurs (date de valeur, période) ;
--   4. le sens d'un mouvement         ref.sens_des_mouvements (crédit, débit), ses libellés et ses
--                                     formes imprimées (C, CR, SC, Créditeur, دائن…) ;
--   5. la nature d'une opération      ref.natures_operations_bancaires (virement, prélèvement,
--                                     chèque, frais…), ses libellés et les abréviations FR, EN et
--                                     AR des relevés (VIR, PRLV, TPE, DAB, CHQ, T.V.A, تحويل…) ;
--   6. ref.banques                    les codes banque à deux chiffres du RIB et leurs enseignes,
--                                     et les mots qui disent une banque dans une enseigne ;
--   7. ref.identifiant_controles      l'IBAN (ISO 7064, mod 97-10) qui bloque, la clé du RIB qui
--                                     avertit (arbitrage 5) ;
--   8. la grille du relevé            deux champs (nature, montant signé), les repères anglais et
--                                     arabes des colonnes et des soldes, les preuves traduites
--                                     dans le langage du solveur (`op: releve`), P01a retirée
--                                     (P01 la contient, avec le sens des soldes) ;
--   9. les motifs 1 à 12 du relevé    retirés : ils recopiaient la mise en page du cas 136
--                                     (arbitrage 7).
--
-- ============================================================ CE QUI EST INCERTAIN
--
-- - Codes banque : la liste des 23 codes est un énoncé interne du 20 décembre 2026 ; aucun
--   texte de la BCT ni du CBF n'a pu être lu (la codification du CBF,
--   https://www.cbf.org.tn/wp-content/uploads/2022/08/Codification-des-Agences-Bancaires.pdf,
--   ne s'est pas ouverte le 19 décembre 2026). Elle diverge d'une page publique non officielle
--   (https://combium.tn/verifier-rib, 19 décembre 2026) sur Wifak (47 contre 38) et sur 00
--   (la BCT, absente ici). Chaque ligne est `incertain` et `defaut_a_valider` : un nom de banque
--   tiré du SEUL code se rend « déduit », jamais lu ; un code inconnu ou fictif (99) laisse
--   l'enseigne imprimée seule.
-- - Clé du RIB : K = 97 − ((N18 × 100) mod 97), soit N20 mod 97 = 0 (énoncé interne du
--   20 décembre 2026, cohérent avec l'IBAN TN59 + RIB) ; le texte de référence (circulaire BCT
--   n° 91-22 / norme SIBTEL, référence exacte à vérifier) n'est pas versé dans `legal.*` :
--   `effet = avertit`, `incertain`, `defaut_a_valider`.
-- - Abréviations : VT, TE et TR (transfert émis, reçu) se lisent « virement » (énoncés internes
--   des 20 et 21 décembre 2026). TSTG et TOOR,
--   relevées sur le cas 137, sont des chaînes du jeu fictif : elles ne sont pas écrites ; une
--   chaîne opaque sans mot reconnu reste un libellé brut, sans nature forcée.
-- - TVA sur les frais : commissions et frais soumis (19 % au barème en base) ; les intérêts
--   (agios) exonérés en principe, mais une ligne « agios » peut mêler intérêts et commissions :
--   elle reste `incertain`, et sa TVA n'est prouvée que par une ligne T.V.A adjacente qui ferme
--   à base × taux (P14). Le tableau A n'est pas versé dans `legal.*` au 20 décembre 2026.
--
-- _Gardé par_ packages/sudoku/tests/le_releve_se_lit_par_son_solveur.rs et
-- apps/api/src/malica/lecture/le-releve-se-lit-par-son-solveur.test.ts

begin;

-- ============================================================ 1. PAGES, BORNE, CADRAGE

alter table ref.grilles
  add column pages_max smallint check (pages_max > 0);

comment on column ref.grilles.pages_max is
  'Les premières pages d''un PDF relues en image pour une pièce de cette grille ; nul : celles '
  'du pack (`lecture.pages_max`). Au-delà, la pièce est lue tronquée (`lecture_tronquee`).';

create or replace view public.ref_grilles_v with (security_invoker = true) as
  select id, pack_version_id, code, famille, nom, document_type, statut, valid_from, valid_to,
         cote_de_lecture, cadrer_la_feuille, pages_max
    from ref.grilles;

update ref.grilles g
   set pages_max = 20, cote_de_lecture = 2400, cadrer_la_feuille = true
  from ref.jurisdiction_packs p
 where g.pack_version_id = p.id
   and p.jurisdiction = 'TN' and p.version = '2026.1'
   and g.code = 'releve_bancaire';

-- ============================================================ 2. LA LECTURE TRONQUÉE

insert into ref.avertissements_de_lecture (code) values ('lecture_tronquee');

insert into ref.labels (ns, key, locale, value) values
  ('avertissement_lecture', 'lecture_tronquee', 'fr',
   'Des pages de la pièce n''ont pas été lues : rien n''y est prouvé.'),
  ('avertissement_lecture', 'lecture_tronquee', 'en',
   'Some pages of the document were not read: nothing in it is proven.'),
  ('avertissement_lecture', 'lecture_tronquee', 'ar',
   'لم تُقرأ بعض صفحات الوثيقة: لا شيء فيها مُثبَت.');

-- La clé d'un IBAN ou d'un RIB qui ne tient pas sa règle (section 7) : la valeur se montre, et
-- n'est jamais affirmée quand la règle bloque.
insert into ref.avertissements_de_lecture (code) values ('cle_de_controle_discordante');

insert into ref.labels (ns, key, locale, value) values
  ('avertissement_lecture', 'cle_de_controle_discordante', 'fr',
   'La clé de contrôle de cet identifiant bancaire ne correspond pas : vérifiez-le.'),
  ('avertissement_lecture', 'cle_de_controle_discordante', 'en',
   'The check digits of this bank identifier do not match: please verify it.'),
  ('avertissement_lecture', 'cle_de_controle_discordante', 'ar',
   'مفتاح المراقبة لهذا المعرف البنكي غير مطابق: يرجى التثبت منه.');

-- ============================================================ 3. LE JOUR ET LE MOIS SANS ANNÉE

alter table ref.conventions_de_date
  add column jours_mois_sans_annee boolean not null default false;

comment on column ref.conventions_de_date.jours_mois_sans_annee is
  'Une date numérique sans année (« 03-12 ») se lit-elle, son année venant d''ailleurs sur la '
  'pièce (la date de valeur de la même ligne, la période) ? Jamais l''année du jour.';

update ref.conventions_de_date c
   set jours_mois_sans_annee = true
  from ref.jurisdiction_packs p
 where c.pack_version_id = p.id and p.jurisdiction = 'TN' and p.version = '2026.1';

-- ============================================================ 4. LE SENS D'UN MOUVEMENT

create table ref.sens_des_mouvements (
  code text primary key check (code in ('credit', 'debit'))
);

comment on table ref.sens_des_mouvements is
  'Le sens d''un mouvement ou d''un solde bancaire. Ses formes imprimées sont dans '
  'ref.formes_des_valeurs (domaine sens_bancaire).';

alter table ref.sens_des_mouvements enable row level security;
alter table ref.sens_des_mouvements force row level security;
grant select on ref.sens_des_mouvements to authenticated;
create policy ref_sens_des_mouvements_sel on ref.sens_des_mouvements
  for select to authenticated using (true);

insert into ref.sens_des_mouvements (code) values ('credit'), ('debit');

insert into ref.labels (ns, key, locale, value) values
  ('sens_bancaire', 'credit', 'fr', 'Crédit'),
  ('sens_bancaire', 'credit', 'en', 'Credit'),
  ('sens_bancaire', 'credit', 'ar', 'دائن'),
  ('sens_bancaire', 'debit', 'fr', 'Débit'),
  ('sens_bancaire', 'debit', 'en', 'Debit'),
  ('sens_bancaire', 'debit', 'ar', 'مدين');

update ref.concepts k
   set domaine = 'sens_bancaire'
  from ref.jurisdiction_packs p
 where k.pack_version_id = p.id and p.jurisdiction = 'TN' and p.version = '2026.1'
   and k.code in ('ligne_sens', 'solde_initial_sens', 'solde_final_sens');

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'sens_bancaire', v.code, v.forme,
       'pratique — usages des relevés bancaires (19 décembre 2026)', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('credit', 'C'), ('credit', 'CR'), ('credit', 'SC'), ('credit', 'Créd'),
   ('credit', 'Créditeur'), ('credit', 'Créditrice'), ('credit', 'Creditor'),
   ('credit', 'In credit'), ('credit', '+'),
   ('debit', 'D'), ('debit', 'DB'), ('debit', 'Dr'), ('debit', 'SD'),
   ('debit', 'Déb'), ('debit', 'Débiteur'), ('debit', 'Débitrice'), ('debit', 'Debtor'),
   ('debit', 'Overdrawn'), ('debit', '-')
 ) as v(code, forme)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict do nothing;

-- ============================================================ 5. LA NATURE D'UNE OPÉRATION

create table ref.natures_operations_bancaires (
  id uuid primary key default gen_random_uuid(),
  pack_version_id uuid not null references ref.jurisdiction_packs (id) on delete cascade,
  code text not null check (code ~ '^[a-z][a-z_]*$'),
  soumise_a_tva boolean not null,
  fondement text not null check (length(btrim(fondement)) > 0),
  source_fondement text not null check (source_fondement in ('texte', 'pratique', 'incertain')),
  statut text not null check (statut in ('defaut_a_valider', 'arrete')),
  valid_from date not null,
  valid_to date check (valid_to is null or valid_to >= valid_from),
  unique (pack_version_id, code, valid_from)
);

comment on table ref.natures_operations_bancaires is
  'La nature d''une opération d''un relevé bancaire (virement, prélèvement, chèque, frais…). '
  'Ses formes imprimées, abréviations comprises, sont dans ref.formes_des_valeurs (domaine '
  'nature_operation_bancaire). `soumise_a_tva` : la ligne de TVA qui la suit en est le produit '
  'par un taux du barème (preuve P14 du relevé).';

alter table ref.natures_operations_bancaires enable row level security;
alter table ref.natures_operations_bancaires force row level security;
grant select on ref.natures_operations_bancaires to authenticated;
create policy ref_natures_operations_bancaires_sel on ref.natures_operations_bancaires
  for select to authenticated using (true);

insert into ref.natures_operations_bancaires
  (pack_version_id, code, soumise_a_tva, fondement, source_fondement, statut, valid_from)
select p.id, v.code, v.tva, v.fondement, v.source, 'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('virement', false, 'pratique bancaire : transfert de compte à compte', 'pratique'),
   ('prelevement', false, 'pratique bancaire : débit à l''initiative du créancier', 'pratique'),
   ('paiement_carte', false, 'pratique bancaire : paiement par carte sur terminal', 'pratique'),
   ('retrait_especes', false, 'pratique bancaire : retrait au guichet automatique', 'pratique'),
   ('versement_especes', false, 'pratique bancaire : versement d''espèces au guichet', 'pratique'),
   ('cheque', false, 'pratique bancaire : chèque payé ou émis', 'pratique'),
   ('remise_cheque', false, 'pratique bancaire : remise de chèques à l''encaissement', 'pratique'),
   ('effet', false, 'pratique bancaire : lettre de change, effet de commerce', 'pratique'),
   ('impaye', false, 'pratique bancaire : rejet ou impayé d''une opération', 'pratique'),
   ('commission', true,
    'pratique : commission bancaire, soumise à la TVA au taux du barème (taux en base) ; '
    'à arrêter par l''expert', 'incertain'),
   ('frais_tenue_compte', true,
    'pratique : frais de tenue de compte, soumis à la TVA au taux du barème ; à arrêter '
    'par l''expert', 'incertain'),
   ('frais', true,
    'pratique : frais bancaires, soumis à la TVA au taux du barème ; à arrêter par l''expert',
    'incertain'),
   ('agios', false,
    'pratique : intérêts débiteurs, exonérés en principe ; une ligne « agios » peut porter des '
    'commissions taxables : incertain, la TVA ne se prouve que par une ligne T.V.A qui ferme',
    'incertain'),
   ('tva', false, 'pratique : la TVA prélevée sur une commission ou des frais', 'pratique'),
   ('cotisation_sociale', false, 'pratique : cotisation sociale prélevée (CNSS)', 'pratique'),
   ('salaire', false, 'pratique : virement de salaires', 'pratique')
 ) as v(code, tva, fondement, source)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

insert into ref.labels (ns, key, locale, value) values
  ('nature_operation_bancaire', 'virement', 'fr', 'Virement'),
  ('nature_operation_bancaire', 'virement', 'en', 'Transfer'),
  ('nature_operation_bancaire', 'virement', 'ar', 'تحويل'),
  ('nature_operation_bancaire', 'prelevement', 'fr', 'Prélèvement'),
  ('nature_operation_bancaire', 'prelevement', 'en', 'Direct debit'),
  ('nature_operation_bancaire', 'prelevement', 'ar', 'اقتطاع'),
  ('nature_operation_bancaire', 'paiement_carte', 'fr', 'Paiement par carte'),
  ('nature_operation_bancaire', 'paiement_carte', 'en', 'Card payment'),
  ('nature_operation_bancaire', 'paiement_carte', 'ar', 'دفع بالبطاقة'),
  ('nature_operation_bancaire', 'retrait_especes', 'fr', 'Retrait d''espèces'),
  ('nature_operation_bancaire', 'retrait_especes', 'en', 'Cash withdrawal'),
  ('nature_operation_bancaire', 'retrait_especes', 'ar', 'سحب نقدي'),
  ('nature_operation_bancaire', 'versement_especes', 'fr', 'Versement d''espèces'),
  ('nature_operation_bancaire', 'versement_especes', 'en', 'Cash deposit'),
  ('nature_operation_bancaire', 'versement_especes', 'ar', 'إيداع نقدي'),
  ('nature_operation_bancaire', 'cheque', 'fr', 'Chèque'),
  ('nature_operation_bancaire', 'cheque', 'en', 'Cheque'),
  ('nature_operation_bancaire', 'cheque', 'ar', 'شيك'),
  ('nature_operation_bancaire', 'remise_cheque', 'fr', 'Remise de chèques'),
  ('nature_operation_bancaire', 'remise_cheque', 'en', 'Cheque deposit'),
  ('nature_operation_bancaire', 'remise_cheque', 'ar', 'إيداع شيكات'),
  ('nature_operation_bancaire', 'effet', 'fr', 'Effet de commerce'),
  ('nature_operation_bancaire', 'effet', 'en', 'Bill of exchange'),
  ('nature_operation_bancaire', 'effet', 'ar', 'كمبيالة'),
  ('nature_operation_bancaire', 'impaye', 'fr', 'Impayé'),
  ('nature_operation_bancaire', 'impaye', 'en', 'Unpaid item'),
  ('nature_operation_bancaire', 'impaye', 'ar', 'غير مدفوع'),
  ('nature_operation_bancaire', 'commission', 'fr', 'Commission'),
  ('nature_operation_bancaire', 'commission', 'en', 'Fee'),
  ('nature_operation_bancaire', 'commission', 'ar', 'عمولة'),
  ('nature_operation_bancaire', 'frais_tenue_compte', 'fr', 'Frais de tenue de compte'),
  ('nature_operation_bancaire', 'frais_tenue_compte', 'en', 'Account maintenance fee'),
  ('nature_operation_bancaire', 'frais_tenue_compte', 'ar', 'مصاريف مسك الحساب'),
  ('nature_operation_bancaire', 'frais', 'fr', 'Frais bancaires'),
  ('nature_operation_bancaire', 'frais', 'en', 'Bank charges'),
  ('nature_operation_bancaire', 'frais', 'ar', 'مصاريف بنكية'),
  ('nature_operation_bancaire', 'agios', 'fr', 'Agios'),
  ('nature_operation_bancaire', 'agios', 'en', 'Overdraft interest'),
  ('nature_operation_bancaire', 'agios', 'ar', 'فوائد مدينة'),
  ('nature_operation_bancaire', 'tva', 'fr', 'TVA'),
  ('nature_operation_bancaire', 'tva', 'en', 'VAT'),
  ('nature_operation_bancaire', 'tva', 'ar', 'الأداء على القيمة المضافة'),
  ('nature_operation_bancaire', 'cotisation_sociale', 'fr', 'Cotisation sociale'),
  ('nature_operation_bancaire', 'cotisation_sociale', 'en', 'Social security contribution'),
  ('nature_operation_bancaire', 'cotisation_sociale', 'ar', 'مساهمة اجتماعية'),
  ('nature_operation_bancaire', 'salaire', 'fr', 'Salaire'),
  ('nature_operation_bancaire', 'salaire', 'en', 'Salary'),
  ('nature_operation_bancaire', 'salaire', 'ar', 'أجر');

-- Les formes imprimées : les mots et les abréviations des relevés, en français, en anglais et
-- en arabe. Le solveur retient la forme la plus longue qui se lit en mots entiers (« FRAIS
-- TENUE CPTE » avant « FRAIS », « REM CHQ » avant « CHQ ») ; la ponctuation ne compte pas
-- (« T.V.A » est « TVA », « VIR.ORDON » est « VIR ORDON »).
insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'nature_operation_bancaire', v.code, v.forme,
       'pratique — abréviations des relevés bancaires (19 décembre 2026)', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('virement', 'VIR'), ('virement', 'VIRT'), ('virement', 'VT'), ('virement', 'VIRINT'), ('virement', 'VIREMENT'),
   ('virement', 'VIR ORDON'), ('virement', 'VIR RECU'), ('virement', 'VIR EMIS'),
   ('virement', 'VIREMENT EMIS'), ('virement', 'VIREMENT RECU'), ('virement', 'TRANSFERT'),
   ('virement', 'TRANSFERT EMIS'), ('virement', 'TRANSFERT RECU'), ('virement', 'TE'),
   ('virement', 'TR'),
   ('virement', 'IB VIR'), ('virement', 'TRF'), ('virement', 'TRANSFER'), ('virement', 'WIRE'),
   ('virement', 'SWIFT'), ('virement', 'SEPA'), ('virement', 'STANDING ORDER'),
   ('virement', 'تحويل'),
   ('prelevement', 'PRLV'), ('prelevement', 'PLV'), ('prelevement', 'PRELEVEMENT'), ('prelevement', 'PRLV SEPA'),
   ('prelevement', 'DD'), ('prelevement', 'SDD'), ('prelevement', 'DIRECT DEBIT'),
   ('prelevement', 'اقتطاع'),
   ('paiement_carte', 'TPE'), ('paiement_carte', 'POS'), ('paiement_carte', 'CB'),
   ('paiement_carte', 'PAIEMENT CARTE'), ('paiement_carte', 'CARD PAYMENT'),
   ('paiement_carte', 'POS PURCHASE'), ('paiement_carte', 'CARTE'),
   ('retrait_especes', 'RETRAIT'), ('retrait_especes', 'RETRAIT DAB'),
   ('retrait_especes', 'DAB'), ('retrait_especes', 'GAB'), ('retrait_especes', 'ATM'),
   ('retrait_especes', 'CASH WITHDRAWAL'), ('retrait_especes', 'CASH WDL'),
   ('retrait_especes', 'سحب'),
   ('versement_especes', 'VERSEMENT'), ('versement_especes', 'VERSEMENT ESPECES'),
   ('versement_especes', 'VE GUICHET'), ('versement_especes', 'CASH DEP'),
   ('versement_especes', 'CASH DEPOSIT'), ('versement_especes', 'إيداع'),
   ('cheque', 'CHQ'), ('cheque', 'CHEQUE'), ('cheque', 'CHEQ'), ('cheque', 'CHK'),
   ('cheque', 'CHECK'), ('cheque', 'شيك'), ('cheque', 'صك'),
   ('remise_cheque', 'REM CHQ'), ('remise_cheque', 'REMISE CHQ'),
   ('remise_cheque', 'REMISE CHEQUE'), ('remise_cheque', 'REMISE CHEQUES'),
   ('effet', 'EFFET'), ('effet', 'LCN'), ('effet', 'LETTRE DE CHANGE'), ('effet', 'كمبيالة'),
   ('impaye', 'IMPAYE'), ('impaye', 'REJET'), ('impaye', 'UNPAID'),
   ('commission', 'COMMISSION'), ('commission', 'COM'), ('commission', 'COMM'),
   ('commission', 'CION'),
   ('commission', 'FEE'), ('commission', 'FEES'), ('commission', 'عمولة'),
   ('frais_tenue_compte', 'FRAIS TENUE CPTE'), ('frais_tenue_compte', 'FRAIS TENUE COMPTE'),
   ('frais_tenue_compte', 'FRAIS TENUE DE COMPTE'),
   ('frais_tenue_compte', 'FRAIS DE TENUE DE COMPTE'), ('frais_tenue_compte', 'TENUE CPTE'),
   ('frais_tenue_compte', 'ACCOUNT FEE'),
   ('frais', 'FRAIS'), ('frais', 'CHARGES'), ('frais', 'BANK CHARGES'), ('frais', 'مصاريف'),
   ('agios', 'AGIOS'), ('agios', 'INTERETS DEBITEURS'), ('agios', 'OVERDRAFT INTEREST'),
   ('tva', 'TVA'), ('tva', 'VAT'), ('tva', 'الأداء على القيمة المضافة'),
   ('cotisation_sociale', 'CNSS'), ('cotisation_sociale', 'COTIS'),
   ('cotisation_sociale', 'COTISATION'),
   ('salaire', 'SALAIRE'), ('salaire', 'SALAIRES'), ('salaire', 'PAYROLL'),
   ('salaire', 'SALARY')
 ) as v(code, forme)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict do nothing;

-- ============================================================ 6. LES BANQUES

create table ref.banques (
  id uuid primary key default gen_random_uuid(),
  pack_version_id uuid not null references ref.jurisdiction_packs (id) on delete cascade,
  code_banque text not null check (code_banque ~ '^[0-9]{2}$'),
  nom text not null check (length(btrim(nom)) > 0),
  enseignes text[] not null default '{}',
  fondement text not null check (length(btrim(fondement)) > 0),
  source_fondement text not null check (source_fondement in ('texte', 'pratique', 'incertain')),
  statut text not null check (statut in ('defaut_a_valider', 'arrete')),
  valid_from date not null,
  valid_to date check (valid_to is null or valid_to >= valid_from),
  unique (pack_version_id, code_banque, valid_from)
);

comment on table ref.banques is
  'Les banques par leur code à deux chiffres (les deux premiers chiffres du RIB), et les '
  'enseignes qu''elles impriment. Un nom tiré du seul code se rend « déduit » ; une enseigne '
  'lue sur la pièce qui le confirme le rend « conforme ».';

alter table ref.banques enable row level security;
alter table ref.banques force row level security;
grant select on ref.banques to authenticated;
create policy ref_banques_sel on ref.banques for select to authenticated using (true);

insert into ref.banques
  (pack_version_id, code_banque, nom, enseignes, fondement, source_fondement, statut, valid_from)
select p.id, v.code, v.nom, v.enseignes,
       'Code banque donné par un énoncé interne du 20 décembre 2026, sans texte officiel lu. '
       'À vérifier sur la codification SIBTEL / BCT (liste des participants) et du CBF.',
       'incertain', 'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('01', 'Arab Tunisian Bank', array['Arab Tunisian Bank', 'ATB']::text[]),
   ('02', 'Banque Franco-Tunisienne', array['Banque Franco-Tunisienne', 'BFT']::text[]),
   ('03', 'Banque Nationale Agricole', array['Banque Nationale Agricole', 'BNA']::text[]),
   ('04', 'Attijari Bank', array['Attijari Bank', 'Attijari']::text[]),
   ('05', 'Banque de Tunisie', array['Banque de Tunisie', 'BT']::text[]),
   ('07', 'Amen Bank', array['Amen Bank']::text[]),
   ('08', 'Banque Internationale Arabe de Tunisie',
    array['Banque Internationale Arabe de Tunisie', 'BIAT']::text[]),
   ('10', 'Société Tunisienne de Banque', array['Société Tunisienne de Banque', 'STB']::text[]),
   ('11', 'Union Bancaire pour le Commerce et l''Industrie', array['UBCI']::text[]),
   ('12', 'Union Internationale de Banques', array['Union Internationale de Banques', 'UIB']::text[]),
   ('14', 'BH Bank', array['BH Bank', 'Banque de l''Habitat', 'BH']::text[]),
   ('16', 'Citibank', array['Citibank']::text[]),
   ('17', 'La Poste Tunisienne', array['La Poste Tunisienne', 'CCP']::text[]),
   ('20', 'BTK Bank', array['BTK Bank', 'BTK']::text[]),
   ('21', 'Tunisian Saudi Bank', array['Tunisian Saudi Bank', 'TSB', 'STUSID']::text[]),
   ('23', 'QNB Tunisia', array['QNB Tunisia', 'QNB']::text[]),
   ('24', 'Banque Tunisienne d''Exportation', array['BTE']::text[]),
   ('25', 'Banque Zitouna', array['Banque Zitouna', 'Zitouna']::text[]),
   ('26', 'Banque Tuniso-Libyenne', array['BTL']::text[]),
   ('28', 'Bank ABC', array['Bank ABC', 'ABC']::text[]),
   ('29', 'Banque de Financement des Petites et Moyennes Entreprises', array['BFPME']::text[]),
   ('32', 'Al Baraka Bank', array['Al Baraka Bank', 'Al Baraka']::text[]),
   ('47', 'Wifak International Bank', array['Wifak International Bank', 'Wifak']::text[])
 ) as v(code, nom, enseignes)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

-- Les mots qui disent une banque dans une enseigne (« BANQUE DU JASMIN », « … BANK »,
-- « بنك … ») : l'émetteur d'un relevé qui n'imprime aucun libellé « Banque : ».
insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'mot_de_banque', 'banque', v.forme,
       'pratique — enseignes bancaires (19 décembre 2026)', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values ('Banque'), ('Bank'), ('Banca'), ('بنك'), ('مصرف')) as v(forme)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict do nothing;

-- ============================================================ 7. IBAN ET CLÉ DU RIB

alter table ref.identifiant_controles
  add column algorithme text not null default 'lettre_ponderee'
    check (algorithme in ('lettre_ponderee', 'iso7064_mod97_10', 'cle_rib_mod97'));

comment on column ref.identifiant_controles.algorithme is
  'lettre_ponderee : alphabet[(Σ poids × chiffre) mod modulo] (le matricule) ; '
  'iso7064_mod97_10 : les quatre premiers caractères en fin, les lettres en nombres (A = 10), '
  'le tout mod 97 = 1 (IBAN, ISO 13616) ; cle_rib_mod97 : les deux derniers chiffres valent '
  'modulo − (le reste × 100 mod modulo).';

alter table ref.identifiant_controles alter column poids drop not null;
alter table ref.identifiant_controles alter column alphabet drop not null;
alter table ref.identifiant_controles drop constraint identifiant_controles_check;
alter table ref.identifiant_controles drop constraint identifiant_controles_poids_check;
alter table ref.identifiant_controles add constraint identifiant_controles_lettre_ponderee check (
  (algorithme = 'lettre_ponderee'
     and poids is not null and cardinality(poids) between 1 and 20
     and alphabet is not null and length(alphabet) = modulo)
  or (algorithme <> 'lettre_ponderee' and poids is null and alphabet is null));

insert into ref.identifiant_controles
  (pack_version_id, kind, poids, modulo, alphabet, effet, statut, source_fondement, fondement,
   valid_from, algorithme)
select p.id, v.kind, null, 97, null, v.effet, 'defaut_a_valider', v.source, v.fondement,
       date '2026-01-01', v.algorithme
  from ref.jurisdiction_packs p
 cross join (values
   ('iban', 'bloque', 'texte', 'iso7064_mod97_10',
    'ISO 13616 / ISO 7064 (MOD 97-10) : algorithme public de l''IBAN. Un IBAN qui ne passe pas '
    'n''est pas un IBAN (arbitrage 5 du 19 décembre 2026).'),
   ('rib', 'avertit', 'incertain', 'cle_rib_mod97',
    'Clé K = 97 − ((N18 × 100) mod 97), soit N20 mod 97 = 0 (énoncé interne du 20 décembre '
    '2026, cohérent avec l''IBAN TN59 + RIB). Texte de référence non versé dans legal.* : '
    'circulaire BCT n° 91-22 / norme SIBTEL, référence exacte à vérifier. Elle avertit, ne '
    'bloque pas, tant que ce texte n''est pas versé.')
 ) as v(kind, effet, source, algorithme, fondement)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

-- ============================================================ 8. LA GRILLE DU RELEVÉ

insert into ref.concepts (pack_version_id, code, libelle, expert, porte_sur_une_partie, statut,
                          valid_from, domaine)
select p.id, v.code, v.libelle, v.expert, false, 'defaut_a_valider', date '2026-01-01', v.domaine
  from ref.jurisdiction_packs p
 cross join (values
   ('ligne_nature_operation', 'Nature de l''opération bancaire', 'libelle',
    'nature_operation_bancaire'),
   ('ligne_montant', 'Montant signé d''un mouvement', 'montant', null)
 ) as v(code, libelle, expert, domaine)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
   and not exists (select 1 from ref.concepts c where c.pack_version_id = p.id and c.code = v.code);

insert into ref.grille_champs (grille_id, parcelle, code, libelle, type, obligatoire, condition,
                               reperes_fr, reperes_ar, format_code, groupe, fondement,
                               source_fondement, statut, concept_id, role, repetee)
select g.id, 'Lignes d''opérations (une par mouvement)', v.code, v.libelle, v.type, 'non', null,
       v.reperes_fr, v.reperes_ar, null, null, 'pratique (relevés multi-banques, 19 décembre 2026)',
       'pratique', 'defaut_a_valider', k.id, null, true
  from ref.grilles g
 cross join (values
   ('ligne_nature', 'Nature de l''opération', 'liste', 'ligne_nature_operation',
    '{}'::text[], '{}'::text[]),
   ('ligne_montant', 'Montant (colonne unique, signée)', 'montant', 'ligne_montant',
    array['Montant', 'Mouvement', 'Mouvements', 'Amount']::text[], array['المبلغ']::text[])
 ) as v(code, libelle, type, concept, reperes_fr, reperes_ar)
  join ref.concepts k on k.pack_version_id = g.pack_version_id and k.code = v.concept
 where g.code = 'releve_bancaire'
   and not exists (select 1 from ref.grille_champs x where x.grille_id = g.id and x.code = v.code);

-- Les repères anglais (écrits avec les français : même écriture, de gauche à droite) et arabes
-- des colonnes et des soldes. Une forme déjà présente ne se répète pas.
update ref.grille_champs c
   set reperes_fr = array(select distinct unnest(c.reperes_fr || v.fr) order by 1),
       reperes_ar = array(select distinct unnest(c.reperes_ar || v.ar) order by 1)
  from ref.grilles g,
       (values
         ('ligne_debit', array['Débits', 'Debit', 'Dr', 'Mouvements débit', 'Withdrawals']::text[],
          '{}'::text[]),
         ('ligne_credit', array['Crédits', 'Credit', 'Mouvements crédit', 'Deposits']::text[],
          '{}'::text[]),
         ('ligne_solde_apres', array['Balance', 'Solde progressif']::text[], '{}'::text[]),
         ('ligne_date_operation',
          array['Date opération', 'Date d''opération', 'Transaction date', 'Posting date']::text[],
          array['التاريخ']::text[]),
         ('ligne_date_valeur', array['Date de valeur', 'Value date']::text[], '{}'::text[]),
         ('ligne_libelle',
          array['Opération', 'Opérations', 'Description', 'Details', 'Particulars']::text[],
          '{}'::text[]),
         ('solde_initial',
          array['Opening balance', 'Previous balance', 'Balance brought forward']::text[],
          '{}'::text[]),
         ('solde_final', array['Closing balance', 'New balance']::text[], '{}'::text[]),
         ('solde_intermediaire',
          array['A reporter', 'Carried forward', 'Brought forward']::text[],
          array['منقول']::text[]),
         ('total_debits', array['Total debits', 'Total debit']::text[], '{}'::text[]),
         ('total_credits', array['Total credits', 'Total credit']::text[], '{}'::text[]),
         ('date_edition', array['Date of issue']::text[], '{}'::text[]),
         -- Le numéro et le nombre d'opérations : les motifs 1 à 12 qui les lisaient sont
         -- supprimés ; leurs repères les rendent au moteur générique.
         ('releve_numero',
          array['Relevé de compte n°', 'Extrait de compte n°', 'Statement no.']::text[],
          '{}'::text[]),
         ('nombre_operations',
          array['Nombre d''opérations', 'Number of transactions']::text[], '{}'::text[])
       ) as v(code, fr, ar)
 where g.id = c.grille_id and g.code = 'releve_bancaire' and c.code = v.code;

-- Les preuves, dans le langage du solveur du relevé (`op: releve`, `releve.rs`). P12 porte la
-- STRUCTURE de la ligne : quelle cellule est quel champ. Une preuve encore `a_traduire` ne se
-- joue pas (P05, P06, P08, P09 et P10 — l'IBAN et la clé se contrôlent à la lecture de
-- l'identifiant —, P11, P13, P15).
alter table ref.grille_preuves drop constraint grille_preuves_expression_check;
alter table ref.grille_preuves add constraint grille_preuves_expression_check check (
  expression is null or (jsonb_typeof(expression) = 'object' and expression ->> 'op' = any (array[
    'somme', 'produit', 'taux', 'groupe_taux', 'charge', 'egal', 'format', 'ordre', 'lignes',
    'parties', 'lettres', 'releve'])));

delete from ref.grille_preuves p
 using ref.grilles g
 where g.id = p.grille_id and g.code = 'releve_bancaire' and p.code = 'P01a';

update ref.grille_preuves p
   set expression = v.expression::jsonb, statut = 'defaut_a_valider'
  from ref.grilles g,
       (values
         ('P01', '{"op": "releve", "regle": "fermeture"}'),
         ('P02', '{"op": "releve", "regle": "totaux"}'),
         ('P03', '{"op": "releve", "regle": "solde_progressif"}'),
         ('P04', '{"op": "releve", "regle": "report"}'),
         ('P07', '{"op": "releve", "regle": "periode"}'),
         ('P12', '{"op": "releve", "regle": "un_seul_sens",
                   "lignes": {"date_operation": "ligne_date_operation",
                              "date_valeur": "ligne_date_valeur",
                              "libelle": "ligne_libelle",
                              "complement": "ligne_libelle_complementaire",
                              "debit": "ligne_debit", "credit": "ligne_credit",
                              "montant": "ligne_montant", "solde": "ligne_solde_apres",
                              "sens": "ligne_sens", "nature": "ligne_nature",
                              "reference": "ligne_reference", "cheque": "ligne_numero_cheque",
                              "lien": "ligne_lien_piece"},
                   "soldes": {"initial": "solde_initial", "final": "solde_final",
                              "intermediaire": "solde_intermediaire",
                              "sens_initial": "solde_initial_sens",
                              "sens_final": "solde_final_sens",
                              "date_initial": "solde_initial_date",
                              "date_final": "solde_final_date"},
                   "totaux": {"debits": "total_debits", "credits": "total_credits",
                              "nombre": "nombre_operations"},
                   "periode": {"debut": "periode_debut", "fin": "periode_fin"},
                   "en_tete": {"date": "date_edition", "banque": "banque_nom",
                               "rib": "compte_rib"}}'),
         ('P14', '{"op": "releve", "regle": "tva_des_frais", "bareme": "tva",
                   "nature_tva": "tva"}')
       ) as v(code, expression)
 where g.id = p.grille_id and g.code = 'releve_bancaire' and p.code = v.code;

-- ============================================================ 9. LES MOTIFS SUR-APPRIS

delete from ref.grille_motifs m
 using ref.jurisdiction_packs p
 where m.pack_version_id = p.id and p.jurisdiction = 'TN' and p.version = '2026.1'
   and m.grille_code = 'releve_bancaire' and m.ordre between 1 and 12;

do $$
declare n int;
begin
  select count(*) into n from ref.grille_preuves p join ref.grilles g on g.id = p.grille_id
   where g.code = 'releve_bancaire' and p.expression ->> 'op' = 'releve';
  if n <> 7 then
    raise exception 'relevé : 7 preuves du solveur attendues, % trouvées', n;
  end if;
  select count(*) into n from ref.grille_motifs
   where grille_code = 'releve_bancaire' and ordre between 1 and 12;
  if n <> 0 then
    raise exception 'relevé : % motifs sur-appris restent', n;
  end if;
end $$;

commit;
