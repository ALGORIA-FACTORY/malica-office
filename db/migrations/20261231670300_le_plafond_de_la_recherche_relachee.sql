-- Le plafond dur de la recherche relâchée (Lots 6 et 7 du moteur de lecture, 15 décembre 2026).
--
-- La réconciliation globale (Lot 6) et le sudoku complexe (Lot 7) rejouent une pièce où les
-- champs du pied liés au total HT peuvent prendre un montant lu sans libellé. Ce montant est
-- pris parmi les montants du pied seulement : lus forts, sur la page du total HT, sur sa
-- rangée ou plus bas. Quand le pied en offre plus que ce plafond, la passe s'abstient. Le
-- moteur n'a aucune valeur de repli : sans ce paramètre, les deux passes s'abstiennent.
--
-- 20 : au 15 décembre 2026, aucun pied des bancs fictifs (144 plans, 120 pièges, 606
-- mutations adverses, FACT_065) n'en compte plus de 18 ; le plafond ne change aucune de leurs
-- sorties et coupe un pied pathologique.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.plafond_recherche_relachee', null, 20::numeric,
       'Convention de lecture — nombre de montants du pied au plus que la recherche relâchée des passes d''ombre du pied (Lots 6 et 7) peut prendre ; au-delà, elles s''abstiennent',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
