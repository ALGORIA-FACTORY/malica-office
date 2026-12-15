-- La réconciliation globale, en mode ombre (Lot 6 du moteur de lecture, 15 décembre 2026).
--
-- Des lignes lues et justes (quantité × prix = montant) attendent un total prouvé : le pied
-- ne se résout pas, faute d'un libellé qui ancre ses montants. Allumé, le moteur rejoue la
-- pièce avec, pour total HT, la somme de ses lignes lue au pied ; le TTC et ce qui y entre
-- prennent tout jeton lu, et seules les équations du pied les fixent, à une seule solution,
-- chaque garde tenue. La pièce rejouée n'est rendue (`ombre.reconciliation_globale`) que si
-- elle se prouve toute. La décision active ne change pas.
--
-- Éteint par défaut : la passe rejoue la pièce entière. Les bancs l'allument sur leur base.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.ombre_reconciliation_globale', null, 0::numeric,
       'Convention de lecture — 1 : la réconciliation globale (Lot 6) se joue en ombre, sans changer la décision ; 0 : rien',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
