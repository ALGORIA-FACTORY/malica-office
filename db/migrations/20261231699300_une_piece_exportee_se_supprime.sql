-- Une pièce déjà exportée se supprime comme une autre (27 décembre 2026).
--
-- CE QUI ÉTAIT FAUX. `collab.exports_pieces` (quelle pièce est partie dans quel export) suit la
-- pièce : sa clé cascade. Mais son garde était le garde STRICT, `app.deny_mutation()`, qui refuse
-- aussi la cascade d'une suppression validée par `capture_piece_supprimer`. Une pièce exportée une
-- seule fois ne se supprimait donc plus jamais, et l'écran ne pouvait dire que « Une erreur est
-- survenue ». C'est le défaut du 27 octobre 2026 (`fabrique.executions`), sur une table née après.
--
-- CE QUE POSE CETTE MIGRATION. Le garde des tables qui suivent une pièce,
-- `app.deny_mutation_hors_effacement_de_piece()` : hors de l'effacement validé de CETTE pièce, une
-- ligne ne se modifie ni ne s'efface toujours pas (R7). L'export lui-même garde sa trace.
--
-- REJEU (R11) : le déclencheur est retiré s'il existe, puis posé.

begin;

drop trigger if exists collab_exports_pieces_no_upd on collab.exports_pieces;
create trigger collab_exports_pieces_no_upd
  before update or delete on collab.exports_pieces
  for each row execute function app.deny_mutation_hors_effacement_de_piece();

commit;
