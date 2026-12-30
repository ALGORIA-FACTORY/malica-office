-- ======================================================================
--  Le bouton d'un courriel mène à l'abonnement par une adresse à lui.
--
--  Constat du 29 décembre 2026 : ces courriels menaient à une page des réglages
--  désignée par une requête (`?page=`). L'application Android déclare les écrans
--  qu'elle ouvre par leur chemin, jamais par leur requête : sur un téléphone où elle
--  est installée, le lien l'ouvrait à la place du navigateur, alors que cette page
--  n'existe que sur le web. `/pme/abonnement` y mène, et l'application ne le prend pas.
--
--  Un gabarit déjà parti ne se réécrit pas (R7) : chaque gabarit de courriel en
--  vigueur qui portait l'ancienne adresse reçoit une version datée, même texte, même
--  ton. Rejouée, la migration n'ajoute rien. R11 : la date est un littéral.
-- ======================================================================

begin;

insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, ton, effective_from)
select g.code, g.canal, g.locale, g.sujet, g.titre, g.corps, g.action_libelle,
       '/pme/abonnement', g.ton, date '2026-12-29'
  from (select distinct on (x.code, x.canal, x.locale) x.*
          from notif.gabarits x
         order by x.code, x.canal, x.locale, x.effective_from desc) g
 where g.canal = 'email'
   and g.action_route = '/pme/reglages?page=abonnement';

commit;
