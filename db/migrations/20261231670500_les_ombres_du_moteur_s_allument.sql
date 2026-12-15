-- Les passes d'ombre des Lots 4 à 7 du moteur de lecture s'allument (décision du
-- 15 décembre 2026, après le banc de clôture du Lot 8).
--
-- Les rangées candidates (Lot 4), les taux implicites (Lot 5), la réconciliation globale
-- (Lot 6) et le sudoku complexe (Lot 7) se jouent désormais à chaque lecture, en ombre : leur
-- sortie va dans `ombre` et ne change jamais la décision active. Banc du moteur, les quatre
-- allumées ensemble : scans 89/100 et photos 81/100 en actif, inchangés, 0 valeur fausse ou
-- inventée dans l'ombre promue. Coût mesuré sur les 144 plans du banc local : p95 +25 % par
-- pièce, +34 % par appel du moteur. La recherche relâchée des Lots 6 et 7 reste bornée par
-- `lecture.plafond_recherche_relachee` (20).
--
-- Restent éteintes : `lecture.ombre_lexique_des_lignes` (ses formes sont passées en actif,
-- 20261231669400) et `lecture.ombre_decoupe_multiple` (jamais mesurée avec les quatre autres).
-- Pour éteindre une passe : remettre son interrupteur à 0, sans autre changement.

begin;

update ref.socle_params s
   set value_num = 1
  from ref.jurisdiction_packs p
 where s.pack_version_id = p.id
   and p.jurisdiction = 'TN' and p.version = '2026.1'
   and s.valid_from = date '2026-01-01'
   and s.code in ('lecture.ombre_rangees_candidates',
                  'lecture.ombre_taux_implicites',
                  'lecture.ombre_reconciliation_globale',
                  'lecture.ombre_sudoku_complexe');

do $$
begin
  if (select count(distinct s.code)
        from ref.socle_params s
        join ref.jurisdiction_packs p on p.id = s.pack_version_id
       where p.jurisdiction = 'TN' and p.version = '2026.1'
         and s.code in ('lecture.ombre_rangees_candidates',
                        'lecture.ombre_taux_implicites',
                        'lecture.ombre_reconciliation_globale',
                        'lecture.ombre_sudoku_complexe')
         and s.value_num = 1) <> 4 then
    raise exception 'les quatre passes d''ombre du moteur ne sont pas toutes allumées';
  end if;
end $$;

commit;
