-- Un avis de paiement rejeté se compte vraiment.
--
-- Le rôle du serveur avait le droit d'appeler `facturation.notification_rejet_noter`, mais pas celui
-- d'entrer dans le schéma : aucun rejet ne se comptait, et la Tour n'alertait jamais. Il y entre, et
-- n'écrit que par cette fonction : ses droits directs sur la table, sans usage, sont retirés.
--
-- REJEU (R11) : aucune horloge.

begin;

grant usage on schema facturation to malica_api;
revoke all on table facturation.notifications_rejetees from malica_api;

commit;
