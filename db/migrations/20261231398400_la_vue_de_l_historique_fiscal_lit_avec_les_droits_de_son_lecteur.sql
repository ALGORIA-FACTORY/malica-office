-- La vue de l'historique fiscal lit avec les droits de son lecteur.
--
-- `plateforme.fiscalite_lignes_v` (20261231398300) lisait `ref.tva_rates`, `ref.socle_params` et
-- `ref.jurisdiction_packs` avec les droits de son PROPRIÉTAIRE : le premier `grant select` qu'on lui aurait
-- donné contournait la sécurité par ligne de ces tables. Une vue lit avec les droits de son lecteur
-- (`security_invoker`, épreuve `schema.test.ts`). Aucun rôle d'application n'y a de droit : seules les portes
-- (fonctions SECURITY DEFINER, qui lisent en propriétaire des tables) la lisent, donc rien ne change pour elles.

begin;

alter view plateforme.fiscalite_lignes_v set (security_invoker = true);

commit;
