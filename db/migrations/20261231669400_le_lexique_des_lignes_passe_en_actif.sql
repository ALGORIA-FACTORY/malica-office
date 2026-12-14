-- Les opérateurs de produit et les préfixes de taux passent de l'ombre à l'actif (Lot 2b du
-- moteur, activation décidée le 14 décembre 2026).
--
-- Joués en ombre (20261231669300), les signes « x × * @ » entre la quantité et le prix et les
-- préfixes « T » et « TVA » d'un taux de ligne n'ont changé aucune issue de pièce et n'ont
-- rien prouvé de faux. Ils retirent des désignations fausses (« x ») et font lire les taux des
-- reçus, confirmés par les bases du pied. Le moteur les applique désormais.
--
-- Seules ces six lignes changent de mode. La colonne `mode`, la vue et l'interrupteur
-- `lecture.ombre_lexique_des_lignes` restent : la passe d'ombre sert aux lots suivants.

begin;

update ref.lexique_des_lignes l
   set mode = 'actif'
  from ref.jurisdiction_packs p
 where l.pack_version_id = p.id
   and p.jurisdiction = 'TN' and p.version = '2026.1'
   and l.mode = 'ombre'
   and l.valid_from = date '2026-01-01'
   and (l.genre, l.forme) in (
     ('operateur_produit', 'x'),
     ('operateur_produit', '×'),
     ('operateur_produit', '*'),
     ('operateur_produit', '@'),
     ('prefixe_taux', 'T'),
     ('prefixe_taux', 'TVA')
   );

commit;
