-- La base et la TVA de chaque taux se corrigent au crayon.
--
-- Constat (pilote du 12 décembre 2026, ticket de pharmacie à deux taux) : la base de chaque taux
-- (« TVA 7% /22,020 ») et sa TVA se lisent sur la pièce, mais aucun crayon ne les désignait. Une
-- base illisible laissait la pièce « calcul incomplet » sans geste qui la clôt.
--
-- Désormais `app.est_un_champ_de_lecture` reconnaît `lines[n].base_ht` et `lines[n].vat_amount`.
-- La porte (`capture_precision_persist`) et la forme d'une saisie (`app.precision_de_lecture` :
-- un montant aux décimales de la devise, une ligne qui existe dans la lecture) ne changent pas.
-- Le moteur rejuge la pièce avec la valeur dite (`precisions-de-lecture.ts`), comme tout champ du
-- crayon. Additif : la liste des chemins s'allonge.

create or replace function app.est_un_champ_de_lecture(p_champ text)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $function$
  select p_champ ~ ('^(totals\.(base_ht|vat|ttc|withholding)'
                    || '|other_charges\[[0-9]{1,3}\]\.amount'
                    || '|lines\[[0-9]{1,3}\]\.(base_ht|vat_amount)'
                    || '|articles\[[0-9]{1,3}\]\.(designation|quantity|unit_price_ht|total_ht|tax_code))$')
$function$;
