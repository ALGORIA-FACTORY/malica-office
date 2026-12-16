-- Les quatre passes du moteur de lecture des factures passent en actif (16 décembre 2026,
-- demande du dirigeant : « bascule du moteur »).
--
-- Les rangées candidates (Lot 4), les taux implicites (Lot 5), la réconciliation globale
-- (Lot 6) et le sudoku complexe (Lot 7) se jouent en ombre depuis 20261231670500. Promue, une
-- passe voit sa sortie tenir lieu de la sortie active, par la règle que le banc a mesurée
-- (`promouvoirLOmbre`, apps/api/src/malica/lecture/ombre-promue.ts) : les passes qui prouvent
-- doivent dire la même chose, sinon l'actif reste. Banc de clôture du Lot 8, les quatre
-- promues ensemble : scans 89/100, photos 81 → 82/100, 0 valeur fausse ou inventée.
--
-- Ce qui ne change pas : la garde du jeton partagé (`jeton_partage`) parle toujours en
-- dernier, et la recherche relâchée reste bornée par `lecture.plafond_recherche_relachee` (20).
-- Une passe promue doit rester allumée (`lecture.ombre_<passe>` à 1) : sinon elle ne rejoue
-- rien et l'actif reste.
--
-- Pour revenir en arrière : remettre `lecture.promue_<passe>` à 0, sans autre changement.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, v.code, null, 1::numeric, v.reference, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('lecture.promue_rangees_candidates',
    'Convention de lecture — la passe des rangées candidates (Lot 4) tient lieu de la décision active quand elle rejoue (1) ; 0 : ombre seule'),
   ('lecture.promue_taux_implicites',
    'Convention de lecture — la passe des taux implicites (Lot 5) tient lieu de la décision active quand elle rejoue (1) ; 0 : ombre seule'),
   ('lecture.promue_reconciliation_globale',
    'Convention de lecture — la passe de réconciliation globale (Lot 6) tient lieu de la décision active quand elle rejoue (1) ; 0 : ombre seule'),
   ('lecture.promue_sudoku_complexe',
    'Convention de lecture — la passe du sudoku complexe (Lot 7) tient lieu de la décision active quand elle rejoue (1) ; 0 : ombre seule')
 ) as v(code, reference)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do update set value_num = excluded.value_num;

do $$
begin
  if (select count(distinct s.code)
        from ref.socle_params s
        join ref.jurisdiction_packs p on p.id = s.pack_version_id
       where p.jurisdiction = 'TN' and p.version = '2026.1'
         and s.code in ('lecture.ombre_rangees_candidates', 'lecture.ombre_taux_implicites',
                        'lecture.ombre_reconciliation_globale', 'lecture.ombre_sudoku_complexe',
                        'lecture.promue_rangees_candidates', 'lecture.promue_taux_implicites',
                        'lecture.promue_reconciliation_globale', 'lecture.promue_sudoku_complexe')
         and s.value_num = 1) <> 8 then
    raise exception 'les quatre passes du moteur ne sont pas toutes allumées et promues';
  end if;
  if (select s.value_num
        from ref.socle_params s
        join ref.jurisdiction_packs p on p.id = s.pack_version_id
       where p.jurisdiction = 'TN' and p.version = '2026.1'
         and s.code = 'lecture.plafond_recherche_relachee') is distinct from 20 then
    raise exception 'le plafond de la recherche relâchée n''est plus 20';
  end if;
end $$;

commit;
