-- Le relevé nomme la facture qu'il règle : le repère « FACT » de `ligne_lien_piece`.
--
-- Les relevés du jeu mensuel 2026 (banque fictive) impriment sous le mouvement « FACT <numéro de
-- facture> ». Le repère est une donnée du champ, comme les autres : le lecteur des lignes
-- (`lignes-de-releve.ts`) le lit en base. Un autre libellé (« FACTURE N° », « RÈGLEMENT FACT ») est
-- INCERTAIN : à relever sur un relevé réel avant de l'ajouter ; il s'ajoute ici, sans déploiement.
-- Additif : un repère de plus sur un champ qui n'en portait aucun.

update ref.grille_champs c
   set reperes_fr = array['FACT']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'releve_bancaire' and c.code = 'ligne_lien_piece'
   and cardinality(c.reperes_fr) = 0;
