-- ======================================================================
--  Une recherche arrêtée avant la fin se dit sur les champs qu'elle laisse sans preuve.
--
--  Le moteur essaie un nombre borné de combinaisons. Le plafond atteint, il n'affirme rien et rend
--  son motif (`hors_budget`). Ce motif n'allait qu'au journal de la lecture : à l'écran, un champ
--  non prouvé faute d'avoir tout essayé ressemblait à un champ contredit par la pièce.
--
--  Un avertissement de plus au référentiel, posé par `sudoku.ts` et montré par la même jointure
--  que les autres (« ce que le lecteur a lu »).
-- ======================================================================

begin;

insert into ref.avertissements_de_lecture (code) values ('recherche_interrompue');

insert into ref.labels (ns, key, locale, value) values
  ('avertissement_lecture', 'recherche_interrompue', 'fr',
   'Le calcul s''est arrêté avant d''avoir tout essayé : cette valeur n''est ni prouvée ni contredite.'),
  ('avertissement_lecture', 'recherche_interrompue', 'en',
   'The calculation stopped before trying everything: this value is neither proven nor contradicted.'),
  ('avertissement_lecture', 'recherche_interrompue', 'ar',
   'توقّف الحساب قبل تجربة كل الاحتمالات: هذه القيمة لم تُثبَت ولم تُنفَ.');

commit;
