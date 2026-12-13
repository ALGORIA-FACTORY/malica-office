-- Le nombre de boîtes que la relecture HD lit par pièce, pour les cellules DÉDUITES et les
-- DUELS : une règle de la base (12 décembre 2026, lot 2.3 du réveil du sudoku).
--
-- La relecture des cellules déduites (la case où le calcul dit qu'une cellule devrait être
-- imprimée) et des jetons en duel (deux valeurs d'un même champ entre les solutions restantes)
-- relit chaque boîte seule, à la borne de relecture (`lecture.cote_de_relecture`). Chaque boîte
-- coûte une lecture du second lecteur : `lecture.relecture_cases_max` les plafonne par pièce.
-- 12 : défaut livré (R10), que l'expertise corrige ; le temps se mesure au banc.
--
-- REJEU (R11) : date de validité en littéral.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.relecture_cases_max', null, 12,
       'Convention technique de lecture (12 décembre 2026) — boîtes au plus que la relecture HD '
       'lit par pièce pour les cellules déduites et les duels (`relecture.ts`)',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

do $$
begin
  if not exists (select 1 from ref.socle_params where code = 'lecture.relecture_cases_max') then
    raise exception 'lecture.relecture_cases_max : le pack tunisien est introuvable';
  end if;
end $$;

commit;
