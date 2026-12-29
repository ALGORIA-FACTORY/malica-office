-- Le reçu envoyé à la comptabilité ouvre la page de ses factures Malica.
--
-- Son bouton menait à l'écran d'une note d'honoraires, où la facture de Malica n'existe pas. Le texte ne
-- change pas : chaque langue reprend sa dernière version, avec la bonne adresse.

begin;

insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton)
select distinct on (g.locale)
       g.code, g.canal, g.locale, g.sujet, g.titre, g.corps, g.action_libelle, '/cabinet/abonnements',
       date '2026-12-29', g.ton
  from notif.gabarits g
 where g.code = 'facture.reglee.cabinet' and g.canal = 'email'
 order by g.locale, g.effective_from desc;

commit;
