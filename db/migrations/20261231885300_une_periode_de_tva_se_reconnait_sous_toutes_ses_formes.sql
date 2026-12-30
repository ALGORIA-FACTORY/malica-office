-- Une période de TVA se reconnaît sous toutes ses formes.
--
-- « TVA NOV26 », « TVA T32026 », « TVA/11/2026 » et « TVA 11 26 » disent une période, collée, séparée
-- ou abrégée : la TVA d'un mois ou d'un trimestre se paie à l'État, elle n'est pas celle d'une
-- commission, même un jour de commission. Un taux (« TVA 19.00 % ») n'est pas une période.
--
-- Le motif des impôts et les mots de période se lisent là où ils sont, jamais recopiés.
--
-- REJEU (R11) : la mise à jour rend la même valeur.

begin;

update ref.libelles_de_frais_bancaires f
   set motif = '^(?!.*(' || i.motif || '|\b(TRESOR|TRESORERIE\s+GENERALE|RECETTES?|DECLARATIONS?|A\s+PAYER)\b|\bD\.?G\.?I\b))'
         || '(?!\s*T\.?V\.?A\b[\s./-]*(DU\s+|DE\s+|D\s*[''’]\s*)?('
         || '(' || m.mois || ')[\s./-]*\d{0,4}\b'
         || '|(T\s?[1-4]|[1-4]\s?(T|ER|E|EME))([\s./-]*\d{2,4})?\b'
         || '|\d{1,2}[\s./-]*\d{4}\b|\d{4}[\s./-]*\d{1,2}\b|20\d{2}\b'
         || '|(\d{1,2}\s*[/.-]\s*\d{2}|(0?[1-9]|1[0-2])\s+2\d|(0[1-9]|1[0-2])2\d)\b(?!\s*%)))'
         || '\s*T\.?V\.?A\b'
  from ref.natures_d_ecriture_bancaire i
 cross join (
   select replace(p.value_text, ',', '|') as mois
     from ref.socle_params p join ref.jurisdiction_packs k on k.id = p.pack_version_id
    where p.code = 'banque.choix.mots_de_date' and k.jurisdiction = 'TN' and k.version = '2026.1'
    order by p.valid_from desc limit 1) m
 where f.code = 'tva_du_jour' and i.code = 'impots';

commit;
