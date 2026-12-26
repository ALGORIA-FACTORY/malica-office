-- Les cases du matricule portent leur rang imprimé.
--
-- ================================================================== POURQUOI
--
-- La carte d'identification fiscale imprime le numéro PAR-DESSUS l'intitulé de sa case. La
-- relecture du 19 décembre 2026 situait la case par cet intitulé : là où le numéro le couvre,
-- il ne se lit plus (« Mofiscal »), et rien n'était relu. Le numéro se lit désormais dans
-- l'encre noire de la carte, le formulaire de couleur effacé (`/relire`, `encre_noire`). Une
-- valeur s'attache alors à sa case par sa PLACE dans la rangée, même sans aucun intitulé
-- lisible : c'est ce rang, de gauche à droite, qui manquait.
--
-- _Gardé par_ apps/api/src/malica/lecture/la-carte-relit-les-cases-de-son-matricule.test.ts

begin;

alter table ref.grille_cases add column rang smallint check (rang >= 1);

comment on column ref.grille_cases.rang is
  'La place de la case dans le tableau imprimé, de gauche à droite, à partir de 1 : une valeur '
  'lue dans la rangée s''attache à sa case même quand l''intitulé est illisible.';

update ref.grille_cases c
   set rang = v.rang
  from ref.grilles g, (values
   ('numero_etablissement', 1),
   ('code_categorie', 2),
   ('code_tva', 3),
   ('identifiant_unique', 4)
 ) as v (champ, rang)
 where g.id = c.grille_id
   and g.code = 'carte_identification_fiscale'
   and c.champ_code = v.champ;

-- Une case sans rang arrête la migration ici.
alter table ref.grille_cases alter column rang set not null;
alter table ref.grille_cases
  add constraint grille_cases_grille_rang_key unique (grille_id, identifiant, rang);

commit;
