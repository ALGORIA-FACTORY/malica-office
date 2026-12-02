-- Un titre double « Bon de Livraison/Facture » est une facture (OCR-16, pilote du 27 novembre 2026).
--
-- ================================================================= LE DÉFAUT
--
-- Un magasin imprime « Bon de Livraison/Facture » en tête de sa pièce : elle porte son numéro
-- (FAC-…), ses montants, sa TVA, son timbre et les matricules, c'est une facture d'achat. Le
-- motif du bon de livraison de `ref.titres_de_piece` (`bon\s+de\s+livraison`) ne regardait que
-- ces trois mots : la pièce se jugeait « à rejeter », et la personne ne pouvait pas la
-- comptabiliser. Le jeu de données du pilote pose ce titre exprès (gabarit A, outils/jeu-algoria).
--
-- ================================================================ CE QUI CHANGE
--
-- Le motif du bon de livraison ne retient plus un titre qui se dit AUSSI facture : « bon de
-- livraison » suivi, ou précédé, de « facture » à travers « / », « - », « – », « — », « + », « & »,
-- « et ». La pièce suit alors le chemin d'une facture : les autres contrôles (mentions, montants,
-- parties) la jugent comme n'importe quelle facture, et rien n'est proposé que ce qu'ils prouvent.
--
-- Ce qui reste rejeté, par construction du motif :
--   - un bon de livraison seul, ou suivi d'un mot qui n'est pas « facture » (« facturable ») ;
--   - un titre double dont la « facture » est une proforma (la ligne de la proforma, plus haut, le
--     rejette) ou une facture d'avoir (le bon de livraison continue de le rejeter) ;
--   - un titre double dont la page porte une marque d'avoir sans équivoque : les lignes d'avoir
--     (rangs 5 à 10) s'appliquent désormais, la pièce est à saisir par la comptabilité, jamais un achat.
--
-- INCERTAIN : les séparateurs sont ceux des modèles usuels relevés sans pièce réelle ; une autre
-- forme (« BL/Fact. ») garde le rejet, qui se voit et se corrige, jamais silencieux. À confirmer
-- sur des pièces réelles du pilote avant d'en ajouter.
--
-- REJEU (R11) : la mise à jour ne trouve plus l'ancien motif au second passage ; aucune date.

begin;

update ref.titres_de_piece
   set motif = '(?<!facture\b\s*(?:[/\\–—+&-]|\s+et\s+)\s*)bon\s+de\s+livraison(?!\s*(?:[/\\–—+&-]|\s+et\s+)\s*facture\b(?!\s*(?:pro\s*-?\s*forma|d[''’]\s*avoir)))'
 where motif = 'bon\s+de\s+livraison';

commit;
