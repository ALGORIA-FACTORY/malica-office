-- La dépréciation d'un stock a ses comptes : 391 à 397, 68173 et 78173.
--
-- NC 01 ne livre que « 39 Provisions pour dépréciation des stocks (à ventiler selon la nomenclature
-- de cette classe) ». Les catégories de stock nommaient déjà 391, 392, 393, 395 et 397, absents du
-- plan : aucune dépréciation ne pouvait s'inscrire. Le numéro se construit comme la norme le
-- demande : 39 suivi du deuxième chiffre du compte de stock.
--
-- DÉFAUT À VALIDER par l'expert-comptable (R10) : ces libellés reprennent ceux des comptes 31 à 37
-- derrière celui du 39, ils ne figurent pas mot pour mot dans la norme. `is_official = false` : le
-- cabinet les renomme ou les renumérote sans migration. Un compte que le cabinet avait déjà ouvert
-- à la main reste le sien.
--
-- La dotation et la reprise descendent au compte des stocks (68173, 78173, « Stocks et en-cours »),
-- déjà au plan officiel, au lieu du compte de regroupement (6817, 7817). La catégorie se versionne,
-- comme celles des immobilisations (20261024160000) : la ligne du 1er janvier est close, une ligne
-- nouvelle prend sa suite.
--
-- Rejouable (R11) : dates en littéral, insertions sans doublon.
begin;

insert into ref.accounts
  (pack_version_id, account_code, label, parent_code, account_class, normal_side,
   is_collective, requires_auxiliary, is_official, source_ref)
select p.id, v.code, v.label, '39', '3', 'credit', false, false, false,
       'Subdivision ouverte selon NC 01, compte 39 « à ventiler selon la nomenclature de cette classe ». Libellé à valider par l''expert-comptable.'
  from ref.jurisdiction_packs p
 cross join (values
   ('391', 'Provisions pour dépréciation des matières premières et fournitures liées'),
   ('392', 'Provisions pour dépréciation des autres approvisionnements'),
   ('393', 'Provisions pour dépréciation des en-cours de production de biens'),
   ('394', 'Provisions pour dépréciation des en-cours de production de services'),
   ('395', 'Provisions pour dépréciation des stocks de produits'),
   ('397', 'Provisions pour dépréciation des stocks de marchandises')
 ) v(code, label)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, account_code) do nothing;

update ref.stock_categories c
   set valid_to = date '2026-12-28'
  from ref.jurisdiction_packs p
 where c.pack_version_id = p.id and p.jurisdiction = 'TN' and p.version = '2026.1'
   and c.valid_from = date '2026-01-01' and c.valid_to is null;

insert into ref.stock_categories
  (pack_version_id, code, label, account_stock, account_variation, account_provision,
   account_provision_dotation, account_provision_reprise, legal_reference, valid_from)
select c.pack_version_id, c.code, c.label, c.account_stock, c.account_variation,
       c.account_provision, '68173', '78173',
       coalesce(c.legal_reference || ' ; ', '') || 'NC 01 : comptes 39, 68173 et 78173',
       date '2026-12-29'
  from ref.stock_categories c
  join ref.jurisdiction_packs p on p.id = c.pack_version_id
 where p.jurisdiction = 'TN' and p.version = '2026.1'
   and c.valid_from = date '2026-01-01'
on conflict (pack_version_id, code, valid_from) do nothing;

-- Le compte de la provision se lit à la catégorie : le rôle ne garde que le regroupement.
update ref.account_roles set resolution = 'par_nature'
 where code = 'PROVISION_DEPRECIATION_STOCKS';
update ref.role_bindings
   set perimetre = '39',
       justification = 'Compte de regroupement : la catégorie de stock donne la feuille (391 à 397).'
 where role_code = 'PROVISION_DEPRECIATION_STOCKS';

-- Une catégorie ne peut plus nommer un compte absent de son plan.
alter table ref.stock_categories
  add constraint stock_categorie_plan_account_stock
    foreign key (pack_version_id, account_stock) references ref.accounts (pack_version_id, account_code),
  add constraint stock_categorie_plan_account_variation
    foreign key (pack_version_id, account_variation) references ref.accounts (pack_version_id, account_code),
  add constraint stock_categorie_plan_account_provision
    foreign key (pack_version_id, account_provision) references ref.accounts (pack_version_id, account_code),
  add constraint stock_categorie_plan_account_provision_dotation
    foreign key (pack_version_id, account_provision_dotation) references ref.accounts (pack_version_id, account_code),
  add constraint stock_categorie_plan_account_provision_reprise
    foreign key (pack_version_id, account_provision_reprise) references ref.accounts (pack_version_id, account_code);

commit;
