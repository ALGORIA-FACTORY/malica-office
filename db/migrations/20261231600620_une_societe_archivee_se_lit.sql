-- Une société archivée se lit encore, par ceux qui la lisaient (recette famille F,
-- 3 décembre 2026, F-02 et F-05).
--
-- CE QUI ÉTAIT FAUX. `public.organizations_v` filtrait `archived_at is null` pour tout le
-- monde. Or la RLS d'`identity.organizations` décide déjà qui voit quelle organisation : ses
-- membres (`app.member_orgs`, qui garde les adhésions d'une société archivée), la
-- comptabilité qui y a travaillé (`organizations_sel_archive`, l'archive en lecture seule du
-- 11 novembre, 1.6), la plateforme. Le filtre de la vue cachait la société archivée à ceux-là
-- même que la RLS laisse lire :
--   - F-02 : son dirigeant lisait « Aucune organisation PME. Créez-en une », alors que la
--     notice promet dix ans de conservation et que l'archivage dit « rien n'est supprimé » ;
--   - F-05 : la comptabilité ouvrait un dossier sans nom de juridiction ni devise (« pack
--     non trouvé »), et ne relisait plus l'écriture qu'elle y avait inscrite.
--
-- CE QUE POSE CETTE MIGRATION. La vue ne filtre plus l'archivage : la RLS seule décide qui
-- lit, comme partout (R6). Une liste qui ne veut que des organisations vivantes le dit
-- elle-même (`archived_at is null`). L'écriture, elle, reste refusée à tous sauf à la
-- plateforme (`20261231600600_une_societe_archivee_ne_s_ecrit_plus`).
--
-- REJEU (R11) : `create or replace view` aux mêmes colonnes, dans le même ordre.

begin;

create or replace view public.organizations_v
  with (security_invoker = true) as
select id,
       kind,
       name,
       legal_id,
       jurisdiction,
       currency,
       validation_mode,
       created_by,
       created_at,
       updated_at,
       archived_at,
       archived_reason,
       adresse
  from identity.organizations;

commit;
