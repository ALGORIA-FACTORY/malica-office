-- Une TVA sans commission le même jour n'est pas un frais de banque.
--
-- « TVA T3 2026 », « TVA 112026 », « T.V.A. 10 2026 », « TVA RECETTE TUNIS » et « TVA A PAYER »
-- comptaient encore parmi les frais : tout ce que la règle n'écartait pas y entrait. La règle
-- s'inverse.
--
--   1. Un libellé qui nomme la commission (« TVA SUR COMMISSIONS ») se suffit, comme avant.
--   2. Une TVA qui n'en nomme aucune n'est un frais qu'à côté d'une commission du même jour, et
--      moindre qu'elle (`avec_un_frais_du_jour`, lu par le moteur des frais). Un libellé qui dit une
--      période ou l'administration ne l'est jamais : la ligne reste une question.
--
-- Le motif des impôts et les mots de période se lisent là où ils sont, jamais recopiés.
--
-- REJEU (R11) : `if not exists`, `on conflict do nothing`, et une mise à jour qui rend la même valeur.

begin;

alter table ref.libelles_de_frais_bancaires
  add column if not exists avec_un_frais_du_jour boolean not null default false;
comment on column ref.libelles_de_frais_bancaires.avec_un_frais_du_jour is
  'Le libellé ne suffit pas : la ligne n''est un frais qu''à côté de commissions ou d''agios du même '
  'jour, et moindre qu''eux. Sinon elle reste une question.';

update ref.libelles_de_frais_bancaires
   set motif = '^\s*T\.?V\.?A\b(?=.*\b(FRAIS|COMM?\.?|COMMISSIONS?|CIONS?|AGIOS)(?!\w))'
 where code = 'tva_sur_frais';

insert into ref.libelles_de_frais_bancaires
  (code, rang, motif, grandeur, nature_code, avec_un_frais_du_jour)
select 'tva_du_jour', (select max(rang) + 1 from ref.libelles_de_frais_bancaires),
       '^(?!.*(' || i.motif || '|\b(TRESOR|TRESORERIE\s+GENERALE|RECETTES?|DECLARATIONS?|A\s+PAYER)\b|\bD\.?G\.?I\b))'
         || '(?!\s*T\.?V\.?A\b\.?\s*(DU\s+|DE\s+|D\s*[''’]\s*)?(' || m.mois
         || '|T\s?[1-4]|[1-4]\s?(T|ER|E|EME)|\d{1,2}[\s/.-]*\d{4}|\d{4}[\s/.-]*\d{1,2}|\d{1,2}\s*[/.-]\s*\d{2})\b)'
         || '\s*T\.?V\.?A\b',
       t.grandeur, t.nature_code, true
  from ref.libelles_de_frais_bancaires t
  join ref.natures_d_ecriture_bancaire i on i.code = 'impots'
 cross join (
   select replace(p.value_text, ',', '|') as mois
     from ref.socle_params p join ref.jurisdiction_packs k on k.id = p.pack_version_id
    where p.code = 'banque.choix.mots_de_date' and k.jurisdiction = 'TN' and k.version = '2026.1'
    order by p.valid_from desc limit 1) m
 where t.code = 'tva_sur_frais'
on conflict (code) do nothing;

commit;
