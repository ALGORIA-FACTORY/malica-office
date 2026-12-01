-- La retenue à la source imprimée se lit dans les quatre mises en page de la facture (1er décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Recette du 27 novembre (OCR-22, OCR-35, OCR-43) : sur les pièces qui déduisent une retenue
-- (« Retenue à la source 1,5 % 145,882 » puis « Net à payer 9 579,617 »), la retenue et le net
-- n'étaient jamais lus ; la colonne « Retenue » de la bibliothèque restait « — » et le « Net à payer »
-- valait le TTC.
--
-- Cause, mesurée sur des fixtures synthétiques (`la-retenue-imprimee-se-lit.test.ts`) : la grille
-- `facture` ne prouvait la retenue que dans UNE mise en page — M04, variante `ttc_hors_timbre` :
-- TTC imprimé AVANT le timbre, retenue imprimée en NÉGATIF (la note d'honoraires de MAP). Une
-- facture dont le TTC contient déjà le timbre (P04), ou dont la retenue est imprimée sans signe
-- (la forme courante), se prouvait par son TTC seul : le net et la retenue étaient ignorés.
--
-- ================================================================== CE QUI CHANGE
--
-- Trois variantes de plus (huit preuves), additives — les variantes existantes ne changent pas. Chacune est le
-- noyau de sa mise en page (une copie de M03 ou de P04, sans rôle) et une somme qui ferme le net
-- à payer par la retenue, la retenue nommée comme en M04 (`"retenue"`) :
--
--   ttc_avec_timbre_retenue         net = TTC − retenue − acomptes   (TTC avec timbre, retenue sans signe)
--   ttc_avec_timbre_retenue_signee  net = TTC + retenue + acomptes   (TTC avec timbre, retenue en négatif)
--   ttc_hors_timbre_retenue         net = TTC + timbre − retenue − acomptes   (TTC hors timbre, sans signe)
--
-- (la quatrième, TTC hors timbre et retenue en négatif, est M04.)
--
-- Une retenue imprimée SANS signe a un jumeau arithmétique : « net = TTC − retenue » se ferme aussi
-- avec les deux montants échangés (le net pris pour la retenue). Le signe ne les départage plus ; le
-- taux, si. Les deux variantes sans signe portent donc une preuve « taux » de plus (M12, M13) : la
-- retenue est le TTC × l'un des taux de retenue du référentiel (barème `retenue` du pack, lu dans
-- `ref.retenues_au_reglement`, base TTC). Un taux que le référentiel ne connaît pas : la retenue
-- n'est pas lue — silence honnête, jamais une valeur devinée. (Retenue en négatif : le signe suffit,
-- aucun taux n'est exigé.)
--
-- La retenue et les acomptes restent
-- FACULTATIFS (`?`) : ils ne sont présents que si leur libellé est lu sur une rangée chiffrée, et le
-- moteur ne retient une retenue que si le net la ferme — il prouve, il ne devine pas (R2). Sans
-- retenue imprimée, ces variantes prouvent la même chose que `ttc_avec_timbre` / `ttc_hors_timbre` :
-- à preuve égale, l'adaptateur garde celle qui lit la retenue (`sudoku.ts`). Les noms prolongent ceux des
-- variantes qu'elles doublent (`ttc_hors_timbre` puis `ttc_hors_timbre_retenue`) : à retenue absente, l'ordre
-- des noms laisse la variante d'origine gagner, comme avant.
--
-- Chaque preuve porte `si_annoncee` : le champ dont le libellé doit être lu sur la pièce pour que la
-- variante serve. Sans « Retenue » imprimée, ces variantes prouveraient la même chose que leurs jumelles
-- (`ttc_avec_timbre`, `ttc_hors_timbre`) : l'adaptateur ne les joue pas (`sudoku.ts`) — le résultat est
-- identique, le temps de résolution ne double pas. Le moteur ignore la clé.
--
-- R4 : aucun taux ici — le taux de la retenue se reconnaît au référentiel (`ref.retenues_au_reglement`).
-- REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

insert into ref.grille_preuves (grille_id, code, regle, genre, expression, statut, variante)
select g.id, v.code, v.regle, 'arithmetique', v.expression::jsonb, 'defaut_a_valider', v.variante
  from ref.grilles g
 cross join (values
   ('M06', 'ttc_avec_timbre_retenue',
    'Variante retenue, TTC avec timbre : total_ttc = total HT + TVA + FODEC + droit de timbre — noyau de la mise en page, ajouté par Malica',
    '{"op": "somme", "total": "total_ttc", "parties": ["total_ht", "montant_tva_par_taux", "montant_fodec?", "droit_timbre?"], "si_annoncee": "montant_retenue_source"}'),
   ('M07', 'ttc_avec_timbre_retenue',
    'Variante retenue, TTC avec timbre : net à payer = total TTC − retenue à la source − acomptes (imprimés sans signe) — ajouté par Malica',
    '{"op": "somme", "role": "ttc", "total": "net_a_payer", "parties": ["total_ttc", "-montant_retenue_source?", "-acomptes_deduits?"], "retenue": "montant_retenue_source", "si_annoncee": "montant_retenue_source"}'),
   ('M08', 'ttc_avec_timbre_retenue_signee',
    'Variante retenue signée, TTC avec timbre : total_ttc = total HT + TVA + FODEC + droit de timbre — noyau de la mise en page, ajouté par Malica',
    '{"op": "somme", "total": "total_ttc", "parties": ["total_ht", "montant_tva_par_taux", "montant_fodec?", "droit_timbre?"], "si_annoncee": "montant_retenue_source"}'),
   ('M09', 'ttc_avec_timbre_retenue_signee',
    'Variante retenue signée, TTC avec timbre : net à payer = total TTC + retenue à la source + acomptes (imprimés en négatif) — ajouté par Malica',
    '{"op": "somme", "role": "ttc", "total": "net_a_payer", "parties": ["total_ttc", "montant_retenue_source?", "acomptes_deduits?"], "retenue": "montant_retenue_source", "si_annoncee": "montant_retenue_source"}'),
   ('M10', 'ttc_hors_timbre_retenue',
    'Variante retenue, TTC hors timbre : total_ttc = total HT + TVA + FODEC — noyau de la mise en page, ajouté par Malica',
    '{"op": "somme", "total": "total_ttc", "parties": ["total_ht", "montant_tva_par_taux", "montant_fodec?"], "si_annoncee": "montant_retenue_source"}'),
   ('M11', 'ttc_hors_timbre_retenue',
    'Variante retenue, TTC hors timbre : net à payer = total TTC + droit de timbre − retenue à la source − acomptes (imprimés sans signe) — ajouté par Malica',
    '{"op": "somme", "role": "ttc", "total": "net_a_payer", "parties": ["total_ttc", "droit_timbre?", "-montant_retenue_source?", "-acomptes_deduits?"], "retenue": "montant_retenue_source", "si_annoncee": "montant_retenue_source"}')
   ,
   ('M12', 'ttc_avec_timbre_retenue',
    'Variante retenue, TTC avec timbre : retenue à la source = total TTC × un taux de retenue du référentiel — ajouté par Malica',
    '{"op": "taux", "montant": "montant_retenue_source?", "base": "total_ttc", "bareme": "retenue", "si_annoncee": "montant_retenue_source"}'),
   ('M13', 'ttc_hors_timbre_retenue',
    'Variante retenue, TTC hors timbre : retenue à la source = total TTC × un taux de retenue du référentiel — ajouté par Malica',
    '{"op": "taux", "montant": "montant_retenue_source?", "base": "total_ttc", "bareme": "retenue", "si_annoncee": "montant_retenue_source"}')
 ) as v(code, variante, regle, expression)
 where g.code = 'facture';

do $$
declare n integer;
begin
  select count(*) into n from ref.grille_preuves p join ref.grilles g on g.id = p.grille_id
   where g.code = 'facture' and p.code in ('M06', 'M07', 'M08', 'M09', 'M10', 'M11', 'M12', 'M13');
  if n <> 8 * (select count(*) from ref.grilles where code = 'facture') then
    raise exception 'grille facture : % preuve(s) de retenue, 8 par grille attendues', n;
  end if;
end $$;

commit;
