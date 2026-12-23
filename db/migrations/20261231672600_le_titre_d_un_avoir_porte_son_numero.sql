-- Le titre d'un avoir porte son numéro (23 décembre 2026).
--
-- Pilote : un avoir imprime « Avoir » en grand titre et son numéro juste dessous, sans libellé
-- (pas de « N° »). La règle du numéro imprimé après le titre (20261231601300) ne connaissait que
-- les titres d'une facture : le numéro de l'avoir restait à saisir. Un avoir se lit sur la grille
-- facture ; ses titres imprimés en sont donc.

begin;

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'titre_de_la_grille', 'facture', f.forme,
       'pratique : titre imprimé en tête de la pièce', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values ('Avoir'), ('Facture d''avoir')) f(forme)
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;

commit;
