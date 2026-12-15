-- Le sudoku complexe, en mode ombre (Lot 7 du moteur de lecture, 15 décembre 2026).
--
-- La réconciliation globale (Lot 6) étendue aux modificateurs du pied. Des lignes lues
-- attendent un total : le moteur rejoue la pièce avec, pour total HT net, la somme des lignes
-- moins la remise globale lue sous son libellé (aucune remise lue : la somme seule). Une taxe
-- annexe proportionnelle assise sur le total HT (le FODEC) est cherchée même sans libellé lu :
-- son montant doit être un jeton lu que sa base × son taux redonne, et la base de TVA du
-- seul taux doit valoir Σ lignes + cette taxe. Aucune valeur n'est posée pour fermer : chaque
-- lecture est rejouée, et la pièce n'est rendue (`ombre.sudoku_complexe`) que si toutes les
-- lectures qui se prouvent donnent une seule et même sortie. Deux sorties : un doute, rien.
-- La décision active ne change pas.
--
-- Éteint par défaut : la passe rejoue la pièce plusieurs fois. Les bancs l'allument sur leur base.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.ombre_sudoku_complexe', null, 0::numeric,
       'Convention de lecture — 1 : le sudoku complexe (Lot 7) se joue en ombre, sans changer la décision ; 0 : rien',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
