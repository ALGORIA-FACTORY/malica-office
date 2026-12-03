-- Les voix d'une résolution se ferment sur les titres présents ou représentés.
--
-- P06 (« pour + contre + abstentions = titres présents ou représentés ») était « a_traduire » :
-- aucune expression. Sa première partie est une SOMME, que le lecteur des phrases évalue
-- (`lecture-typee.ts`) par rangée : le total vient de l'en-tête (les titres présents), les parties
-- de la résolution. Les voix exclues (conflit d'intérêts, art. 200 CSC) ne sont pas imprimées par
-- le jeu fictif : INCERTAIN, à ajouter en partie facultative quand une pièce les imprime.
-- Additif : une preuve de plus (P06v) ; P06 reste telle qu'elle est.

insert into ref.grille_preuves (grille_id, code, regle, genre, expression, statut, variante)
select g.id, 'P06v',
       'Voix d''une résolution : votes pour + votes contre + abstentions = titres présents ou représentés (partie de P06) — ajouté par Malica',
       'arithmetique',
       '{"op": "somme", "total": "titres_presents_representes", "parties": ["votes_pour", "votes_contre", "abstentions"]}'::jsonb,
       'defaut_a_valider', null
  from ref.grilles g
 where g.code = 'pv_ago'
   and not exists (select 1 from ref.grille_preuves x where x.grille_id = g.id and x.code = 'P06v');
