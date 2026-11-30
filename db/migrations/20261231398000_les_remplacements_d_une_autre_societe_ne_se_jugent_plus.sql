-- Les remplacements d'une autre société ne se jugent plus (la bibliothèque, F3).
--
-- ================================================================== POURQUOI
--
-- La politique de lecture de `capture.remplacements` s'écrit
--
--     (société à moi OU comptabilité engagée OU plateforme)  ET  piece_lisible(remplacee_par)
--
-- dans l'intention de ne juger la pièce que pour les remplacements qui sont à moi. Mais
-- PostgreSQL range les conditions d'une politique par COÛT estimé, pas par ordre d'écriture :
-- la parenthèse du « OU » contient `plateforme_requise` (100) et deux sous-requêtes, elle
-- coûte plus que `piece_lisible` (100), et `piece_lisible` passe en PREMIER. Un seul balayage
-- de `capture.remplacements` appelle donc `piece_lisible` pour CHAQUE ligne de la base, celles
-- des autres sociétés comprises — alors que la ligne d'une autre société sera cachée de toute
-- façon. Et `piece_lisible` coûte cher : elle résout à chaque appel les accès de la personne.
--
-- Constat (29 novembre 2026, `la-bibliotheque-de-cent-societes-s-ouvre-vite.test.ts`) : le
-- test était vert sur une base neuve (0 remplacement, 108 000 pages) et rouge sur la base
-- d'une suite complète (64 remplacements laissés par d'autres tests : 295 500 pages pour
-- 150 sociétés, 180 500 pour 800 pièces vécues). Les 64 remplacements, qui n'étaient PAS à la
-- personne, coûtaient à eux seuls 143 000 pages (≈ 2 200 chacun) : à chaque ouverture de la
-- bibliothèque, un coût proportionnel au nombre de pièces remplacées de TOUTE la plateforme.
--
-- ================================================================== CE QUI SE FAIT
--
-- Même condition, ordre imposé : un `case` ne se réordonne jamais. `piece_lisible` n'est
-- appelée que pour les remplacements d'une société où la personne a accès ; les autres sont
-- cachés sans la juger. Le résultat est celui d'avant, ligne pour ligne : `case … else false`
-- rend faux là où « ET » rendait faux ou nul, et une ligne dont la condition n'est pas vraie
-- n'est jamais lue.
--
-- REJEU (R11) : `alter policy`, aucune donnée.

begin;

alter policy capture_remplacements_sel on capture.remplacements
  using (
    case
      when (tenant_id in (select app.member_orgs())
            or tenant_id in (select app.engaged_orgs())
            or app.plateforme_requise(tenant_id))
        then app.piece_lisible(remplacee_par)
      else false
    end
  );

commit;
