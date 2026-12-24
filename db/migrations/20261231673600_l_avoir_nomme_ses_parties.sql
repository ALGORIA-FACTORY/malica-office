-- L'avoir nomme ses parties et son numéro, comme la facture.
--
-- Pilote, 23 décembre 2026 : un avoir lu sur sa grille (`avoir`, que son titre désigne) prouvait
-- ses montants mais jamais son émetteur, son client, son numéro ni son sens : la grille n'avait
-- pas de preuve `parties` (E01), que la facture et la quittance ont. Son numéro, imprimé sous le
-- titre « Avoir » sans libellé, n'était cherché que par cette preuve.
--
-- 1. Les repères des parties de l'avoir prennent, en plus des leurs, ceux de la facture : un avoir
--    imprime ses parties comme une facture. Copiés de la grille facture en vigueur, sans liste
--    écrite ici ; l'ordre des repères de l'avoir est gardé, ceux de la facture suivent.
-- 2. Le numéro de l'avoir prend « N° » et « Numéro ».
-- 3. La preuve E01 de l'avoir : celle de la facture, avec le numéro de l'avoir.
--
-- Additif et idempotent : des unions de tableaux, une ligne gardée par `not exists`.

begin;

update ref.grille_champs a
   set reperes_fr = a.reperes_fr || array(
         select r from unnest(f.reperes_fr) with ordinality as u(r, n)
          where r <> all (a.reperes_fr) order by n)
  from ref.grilles ga, ref.grille_champs f, ref.grilles gf
 where ga.id = a.grille_id and ga.code = 'avoir' and ga.valid_to is null
   and gf.id = f.grille_id and gf.code = 'facture' and gf.valid_to is null
   and f.code = a.code
   and a.code in ('matricule_fiscal_emetteur', 'matricule_fiscal_client',
                  'raison_sociale_emetteur', 'nom_client', 'adresse_client')
   and not f.reperes_fr <@ a.reperes_fr;

update ref.grille_champs c
   set reperes_fr = c.reperes_fr || array(
         select r from unnest(array['N°', 'Numéro']::text[]) as r where r <> all (c.reperes_fr))
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'avoir' and g.valid_to is null and c.code = 'numero_avoir'
   and not array['N°', 'Numéro']::text[] <@ c.reperes_fr;

insert into ref.grille_preuves (grille_id, code, regle, genre, expression, statut, variante)
select g.id, 'E01',
       'Parties de l''avoir : un seul des matricules lus est celui du dossier ; il dit le sens, l''autre est la contrepartie — ajouté par Malica, non bloquant',
       'recoupement',
       '{"op": "parties", "client": "matricule_fiscal_client", "numero": "numero_avoir", "emetteur": "matricule_fiscal_emetteur", "nom_client": "nom_client", "nom_emetteur": "raison_sociale_emetteur", "adresse_client": "adresse_client"}'::jsonb,
       'defaut_a_valider', null
  from ref.grilles g
 where g.code = 'avoir' and g.valid_to is null
   and not exists (select 1 from ref.grille_preuves x where x.grille_id = g.id and x.code = 'E01');

commit;
