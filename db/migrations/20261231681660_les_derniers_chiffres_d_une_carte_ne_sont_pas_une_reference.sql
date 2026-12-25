-- The last digits of a card are not the reference of an operation (25 December 2026).
--
-- WHAT WAS WRONG : on a statement line « CARTE 0417 <shop> », the number printed after the
-- nature was read as the operation's reference. It is the end of the card number : the same on
-- every payment of that card. The number of a cash machine (« RETRAIT DAB 0412 ») stays one.
--
-- WHAT THIS MIGRATION SETS : `chiffres_de_carte`, on the nature of an operation : a number too
-- short for a reference, printed right after it, belongs to the card. Read by the statement
-- solver (`packages/sudoku/src/releve.rs`). Default to validate. REPLAY (R11) : no clock.

begin;

alter table ref.natures_operations_bancaires
  add column if not exists chiffres_de_carte boolean not null default false;

comment on column ref.natures_operations_bancaires.chiffres_de_carte is
  'Un nombre court imprimé juste derrière cette nature est la fin du numéro de la carte '
  '(« CARTE 0417 »), jamais la référence de l''opération.';

update ref.natures_operations_bancaires
   set chiffres_de_carte = true
 where code = 'paiement_carte'
   and not chiffres_de_carte;

commit;
