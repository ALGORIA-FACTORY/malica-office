-- Le côté d'un avoir se lit une fois, au même endroit.
--
-- Constat (13 décembre 2026, règle du dirigeant sur l'avoir) : un avoir a le type `avoir`, qui
-- ne dit pas son côté. La proposition prenait ce type pour le sens (« avoir ») et cherchait sa
-- facture d'origine parmi les AVOIRS ; la liste des factures à rattacher faisait de même. Aucune
-- facture ne se trouvait, et l'avoir restait bloqué.
--
-- `app.cote_dit(piece)` : le côté qu'une personne a dit (précision `sens`), sinon celui que la
-- PME a proposé (`sens_propose`) ; nul sinon. La proposition et la liste des factures à
-- rattacher le lisent. Additif : une fonction, aucune donnée touchée.

create or replace function app.cote_dit(p_piece uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (select q.valeur from capture.precisions q
      where q.piece_id = p_piece and q.champ = 'sens'
      order by q.decided_at desc limit 1),
    (select q.valeur from capture.precisions q
      where q.piece_id = p_piece and q.champ = 'sens_propose'
      order by q.decided_at desc limit 1))
$$;
