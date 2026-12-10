-- La note de frais est un DÉBOURS (dirigeant, 10 décembre 2026, 07 h 40).
--
-- Une somme avancée pour le compte d'un tiers, puis remboursée à l'identique : elle n'est ni une
-- charge ni du chiffre d'affaires, et se suit en compte de tiers. Le fondement porté jusqu'ici
-- (« justification des charges déductibles ») disait le contraire.
--
-- Ce qui ne change pas, et le reflète déjà :
--   - `porte_ecriture` reste faux, et aucune ligne de `ref.account_mappings` ne la vise : Malica
--     ne passe aucune écriture de charge ni de vente pour elle ; le comptable l'impute ;
--   - elle se range dans « Tickets et reçus », hors des Achats (charges) et des Ventes (chiffre
--     d'affaires) : les totaux du mois ne la comptent pas (`engines/pieces/par-mois.ts`).
-- Le traitement en TVA d'un débours refacturé (hors base sous conditions) reste à l'expert :
-- INCERTAIN, aucun article n'est écrit ici.

update ref.document_types
   set fondement = 'Débours : somme avancée pour le compte d''un tiers et remboursée à l''identique, '
                || 'suivie en compte de tiers ; ni charge ni chiffre d''affaires. Traitement en TVA '
                || 'du débours refacturé : article à préciser par l''expert.'
 where code = 'note_frais';
