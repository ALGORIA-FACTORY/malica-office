-- L'e-mail « paiement reçu » de la comptabilité mène à ses factures.
--
-- Son bouton visait un onglet de l'écran des clients qui n'existe plus : la personne arrivait sur la
-- liste, sans sa facture. Les factures vivent sur `/cabinet/abonnements`, que l'application Android
-- laisse au navigateur.
--
-- Un gabarit déjà parti ne se réécrit pas (R7) : une version datée, même texte. R11 : date littérale.

begin;

insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, ton, effective_from)
select g.code, g.canal, g.locale, g.sujet, g.titre, g.corps, g.action_libelle,
       '/cabinet/abonnements', g.ton, date '2026-12-30'
  from (select distinct on (x.code, x.canal, x.locale) x.*
          from notif.gabarits x
         order by x.code, x.canal, x.locale, x.effective_from desc) g
 where g.action_route = '/cabinet/clients?vue=facturation';

commit;
