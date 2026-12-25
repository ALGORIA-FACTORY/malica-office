-- ======================================================================
--  Une recette sert après cinquante pièces, sans aucune erreur (25 décembre 2026).
--
--  L'activation se mesurait en taux : 98 % d'exactitude, atteints aussi bien par
--  UNE pièce juste que par cent. Deux seuils s'ajoutent à ceux du référentiel :
--    - `pieces_validees` : combien de pièces DISTINCTES, dont la comptabilité a
--      validé les valeurs, la recette a relues ;
--    - `champs_faux` : combien de champs elle y a désignés ailleurs que là où la
--      valeur validée se trouve. S'abstenir n'est pas se tromper : c'est le
--      seuil `taux_abstention`, inchangé, qui le borne.
--
--  `fabrique.verifier_promotion()` les applique sans changer : elle lit tous les
--  seuils `fabrique.seuil.promotion.*`, et refuse aussi quand une mesure manque.
--  Une recette déjà active le reste ; toute reprise repasse par ces seuils.
-- ======================================================================

begin;

insert into ref.socle_params
  (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, c.code, c.v, 'Politique de fabrique de lecteurs ALGORIA', date '2026-12-25'
  from ref.jurisdiction_packs p
  cross join (values
    ('fabrique.seuil.promotion.min.pieces_validees', 50::numeric),
    ('fabrique.seuil.promotion.max.champs_faux',      0)
  ) as c(code, v);

commit;
