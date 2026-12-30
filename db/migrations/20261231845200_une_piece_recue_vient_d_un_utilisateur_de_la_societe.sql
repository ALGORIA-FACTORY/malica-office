-- Une pièce reçue vient d'un utilisateur de la société, pas d'un « siège ».
--
-- Constat du 29 décembre 2026 : le courriel `piece.recue_du_siege` nommait une adresse (« du
-- siège », « from head office », « من المقر ») là où l'écran nomme une personne. Il reprend la
-- phrase de l'écran, clé `cab.notif.kind.piece.recue_du_siege`. Nouvelles lignes datées (R7, R11).

begin;

insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, ton, effective_from)
select g.code, g.canal, g.locale, g.sujet, g.titre, n.corps, g.action_libelle, g.action_route,
       g.ton, date '2026-12-29'
  from (values
    ('fr', 'Une pièce a été reçue d’un utilisateur de la société. Elle est disponible dans Malica.'),
    ('en', 'A document was received from a user of the company. It is available in Malica.'),
    ('ar', 'وصل مستند من أحد مستخدمي الشركة. وهو متاح في Malica.')
  ) as n (locale, corps)
  join lateral (select x.*
                  from notif.gabarits x
                 where x.code = 'piece.recue_du_siege' and x.canal = 'email'
                   and x.locale = n.locale and x.effective_from <= date '2026-12-29'
                 order by x.effective_from desc
                 limit 1) g on true;

commit;
