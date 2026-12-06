-- Une facture en suspension de TVA se prouve : son TTC retire la TVA suspendue.
--
-- ================================================================== POURQUOI
--
-- 6 décembre 2026, banc sans IA (jeu des 100 factures tunisiennes) : les ventes en
-- suspension de TVA (attestation d'achat en suspension) impriment la TVA de chaque taux, puis
-- la « TVA suspendue » qui l'annule, et un TTC égal au HT plus le droit de timbre. Aucune
-- variante de la grille ne retirait la TVA suspendue : HT, TVA et TTC restaient muets sur
-- toutes ces pièces (FACT_006, 009, 034, 059, 071, …).
--
-- ================================================================== CE QUI CHANGE
--
-- Une variante « ttc_avec_timbre_suspendue » de chaque grille facture : total TTC = total HT
-- + TVA par taux + FODEC + droit de timbre − TVA suspendue. La variante ne vaut que sur une
-- pièce qui IMPRIME le libellé de la TVA suspendue (`si_annoncee`) : sans lui, le moteur
-- trouverait à loger un autre montant dans la TVA suspendue pour fermer la somme (essai du
-- 6 décembre 2026, FACT_055 : le TTC logé là, un timbre et un TTC faux).
--
-- R4 : aucun montant ici, le droit de timbre et les taux viennent du pack. R10 : défaut livré
-- (`defaut_a_valider`), que l'expertise corrige. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

insert into ref.grille_preuves (grille_id, code, regle, genre, expression, statut, variante, partielle)
select g.id, 'M14',
       'Variante suspension de TVA : total_ttc = total HT + TVA par taux + FODEC + droit de timbre − TVA suspendue — ajoutée par Malica',
       'arithmetique',
       '{"op": "somme", "role": "ttc", "total": "total_ttc", "parties": ["total_ht", "montant_tva_par_taux", "montant_fodec?", "droit_timbre?", "-montant_tva_suspendue"], "si_annoncee": "montant_tva_suspendue"}'::jsonb,
       'defaut_a_valider', 'ttc_avec_timbre_suspendue', false
  from ref.grilles g
 where g.code = 'facture'
   and not exists (select 1 from ref.grille_preuves x where x.grille_id = g.id and x.code = 'M14');

do $$
begin
  if (select count(*) from ref.grilles g join ref.grille_preuves p on p.grille_id = g.id and p.code = 'M14'
       where g.code = 'facture') <> (select count(*) from ref.grilles where code = 'facture') then
    raise exception 'grille facture : la variante de la suspension de TVA manque';
  end if;
end $$;

commit;
