-- Les sociétés sans licence, à lister AVANT le déploiement (décision du CEO du 30/11/2026, S23).
-- Depuis 20261231398140, une société PME sans licence (et qui n'est pas l'émetteur désigné) est bloquée :
-- `app.licence_active` répond « sans_licence » et la Tour la liste dans « à traiter ». Les sociétés déjà en base
-- doivent être licenciées À LA MAIN (porte `plateforme.licence_ouvrir`, sous l'opérateur de la plateforme) : aucune
-- licence n'est créée automatiquement, ni par cette requête ni par une migration.
-- Lecture seule. À jouer sous un rôle qui lit `identity` et `facturation` (administrateur de la base).
--
--   psql "$DATABASE_URL_ADMIN" -f db/verification/societes_sans_licence.sql

\echo '== Comptage : sociétés PME actives sans licence'
select count(*) as societes_sans_licence
  from identity.organizations o
 where facturation.societe_sans_licence(o.id);

\echo '== Liste : de la plus ancienne à la plus récente, avec le dirigeant à qui proposer la licence'
select o.id as societe,
       o.name as nom,
       o.created_at::date as creee_le,
       (select count(*) from identity.memberships m where m.tenant_id = o.id) as membres,
       (select string_agg(m.user_id::text, ', ' order by m.created_at)
          from identity.memberships m
         where m.tenant_id = o.id and m.role = 'dirigeant') as dirigeants
  from identity.organizations o
 where facturation.societe_sans_licence(o.id)
 order by o.created_at, o.id;
