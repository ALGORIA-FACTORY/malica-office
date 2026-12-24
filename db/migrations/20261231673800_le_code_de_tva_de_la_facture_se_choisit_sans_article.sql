-- ======================================================================
--  Le code de TVA de la facture entière se choisit, même sans article lu (24 décembre 2026).
--
--  Pilote, une facture en devise, TVA nulle, sans tableau d'articles lu : EXO et EXPORT la font
--  tenir tous les deux, aucune mention ne les sépare, et le choix du comptable se posait sur
--  chaque article (`articles[0].tax_code`). Sans article, la porte refusait
--  (`refus.precision.ligne_inconnue`), l'écran n'offrait rien, et aucune écriture n'était
--  possible.
--
--  Le choix vaut pour la FACTURE : il se pose à `totals.tax_code`. Même porte, même table, même
--  règle (R7) ; la valeur est bornée par `app.precision_de_lecture`, qui juge déjà tout chemin
--  finissant par `tax_code` : un code du référentiel en vigueur à la date de la pièce (R4).
--  Seule la liste des chemins admis change.
-- ======================================================================

begin;

create or replace function app.est_un_champ_de_lecture(p_champ text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_champ ~ ('^(totals\.(base_ht|vat|ttc|withholding|tax_code)'
                    || '|other_charges\[[0-9]{1,3}\]\.amount'
                    || '|lines\[[0-9]{1,3}\]\.(base_ht|vat_amount)'
                    || '|articles\[[0-9]{1,3}\]\.(designation|quantity|unit_price_ht|total_ht|tax_code))$')
$$;

commit;
