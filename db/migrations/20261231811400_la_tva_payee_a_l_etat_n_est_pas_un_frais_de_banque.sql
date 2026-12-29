-- La TVA payée à l'État n'est pas la TVA d'une commission.
--
-- « TVA SEPTEMBRE 2026 RECETTE DES FINANCES » était comptée parmi les frais bancaires, parce que
-- tout libellé qui commence par « TVA » y passait. Un libellé qui nomme l'impôt, tel que la famille
-- « Impôts » le reconnaît déjà, n'est plus un frais ; un libellé qui ne nomme qu'un mois ou une
-- période, sans parler de commission ni de frais, reste une question.
--
-- `ref.libelles_de_frais_bancaires` n'a pas de dates de validité : sa règle se met à jour, et le
-- motif des impôts est lu là où il est, jamais recopié.
--
-- REJEU (R11) : la règle ne change que si elle est encore l'ancienne.

begin;

update ref.libelles_de_frais_bancaires f
   set motif = '^\s*T\.?V\.?A\b(?=.*\b(FRAIS|COMM?\.?|COMMISSIONS?|CIONS?|AGIOS)(?!\w))'
            || '|^(?!.*(' || i.motif || '|\b(TRESOR|DECLARATIONS?)\b))'
            || '(?!\s*T\.?V\.?A\s+(DU\s+|DE\s+)?(' || m.mois || '|\d{1,2}\s*[/.-]\s*\d{2,4})\b)'
            || '\s*T\.?V\.?A\b'
  from ref.natures_d_ecriture_bancaire i
 cross join (
   select replace(p.value_text, ',', '|') as mois
     from ref.socle_params p join ref.jurisdiction_packs k on k.id = p.pack_version_id
    where p.code = 'banque.choix.mots_de_date' and k.jurisdiction = 'TN' and k.version = '2026.1'
    order by p.valid_from desc limit 1) m
 where f.code = 'tva_sur_frais' and f.motif = '^\s*T\.?V\.?A\b' and i.code = 'impots';

commit;
