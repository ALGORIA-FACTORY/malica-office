-- Le total d'un avoir se lit comme un total TTC (23 décembre 2026).
--
-- Un avoir imprime son total sous « Total de l'avoir » (ou « Montant de l'avoir ») : c'est le
-- montant toutes taxes que l'avoir déduit. Aucun repère de la grille ne le reconnaissait, le TTC
-- se citait alors sur le plus bas montant égal. La grille de l'avoir connaissait « Total avoir »,
-- pas « Total de l'avoir » ; un avoir sans titre se lit sur la grille facture : les deux
-- l'apprennent. Les deux formes de l'apostrophe sont écrites, la
-- couche de texte d'un PDF rendant souvent l'apostrophe typographique.

begin;

update ref.grille_champs c
   set reperes_fr = coalesce(c.reperes_fr, '{}')
                    || array(select r from unnest(array['Total de l''avoir', 'Total de l’avoir',
                                                        'Montant de l''avoir', 'Montant de l’avoir']) r
                              where not (r = any (coalesce(c.reperes_fr, '{}'))))
  from ref.grilles g
 where g.id = c.grille_id and g.code in ('facture', 'avoir') and c.code = 'total_ttc';

commit;
