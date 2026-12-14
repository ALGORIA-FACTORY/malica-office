-- Les taux implicites, en mode ombre (Lot 5 du moteur de lecture, 14 décembre 2026).
--
-- Un reçu n'imprime pas le taux de chaque article : seul le pied le dit (le taux et
-- sa base). La ligne est lue, mais sans taux. Allumé, le moteur rejoue la pièce où une ligne
-- sans taux imprimé reçoit le taux que ses montants lus imposent seuls : son montant TTC lu
-- sur sa rangée (un seul taux du barème le redonne), ou la seule répartition des lignes
-- entre les taux du pied qui redonne chaque base lue. Ambigu : rien. Un taux déduit ne
-- contredit jamais les bases lues au pied, et il se dit déduit. Cette sortie est rendue à
-- part (`ombre.taux_implicites`) : la décision active ne change pas.
--
-- Éteint par défaut : la passe rejoue la pièce entière. Les bancs l'allument sur leur base.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.ombre_taux_implicites', null, 0::numeric,
       'Convention de lecture — 1 : les taux implicites (Lot 5) se jouent en ombre, sans changer la décision ; 0 : rien',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
