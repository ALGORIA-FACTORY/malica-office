-- La revue de la comptabilité montre les champs d'une pièce dont la grille n'a pas de vue (un bail,
-- un virement, un extrait du registre) : maquette du 24 décembre 2026.
--
-- `ref.grille_vue.masque` dit ce qui se masque, champ par champ, pour les grilles qui ont une vue.
-- Sans vue, la règle se lit sur le CONCEPT du champ : un numéro de compte ou une pièce d'identité
-- se masque de la même façon partout. Le serveur masque avant de rendre la valeur.
alter table ref.concepts add column if not exists masque smallint
  check (masque is null or masque between 0 and 8);
comment on column ref.concepts.masque is
  'Nul : la valeur se rend en clair. n : seuls ses n derniers caractères restent visibles ; 0 : masquée entière. Pour un champ qu''aucune vue de grille ne nomme.';

update ref.concepts c
   set masque = m.visibles
  from (values ('rib', 4), ('iban', 4), ('numero_compte', 4), ('numero_cnss', 3), ('cin', 0))
       as m(code, visibles)
 where c.code = m.code
   and c.masque is distinct from m.visibles;
