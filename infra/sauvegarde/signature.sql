-- La signature d'une base : ce qui fait qu'une base restaurée SERT, pas
-- seulement qu'elle existe.
--
-- 9 décembre 2026 (audit de lancement, MAL-02). `restaurer.sh repeter`
-- comptait les tables : 336 dans la base vivante, 336 dans la restaurée, donc
-- « succès ». Or pg_restore tournait avec --no-privileges et --no-owner : les
-- 409 droits de l'API étaient perdus (toute requête authentifiée répondait
-- 500) et les 118 portes `security definer` du rôle `portier` passaient au
-- superutilisateur, qui ignore toute politique RLS. Le décompte ne voyait ni
-- l'un ni l'autre.
--
-- Une ligne par objet : sa famille, son nom, et ce qui décide de qui peut
-- quoi — propriétaire, droits (ACL), RLS, politiques, corps des fonctions,
-- déclencheurs, rôles qui se connectent. Rien qui
-- dépende de l'instance : ni OID, ni nom de la base. `sauvegarder.sh` l'écrit
-- à côté de chaque dump ; `restaurer.sh` la recalcule sur la base chargée et
-- exige l'égalité, ligne à ligne. Aucun nom de schéma, de table ni de rôle
-- n'est écrit ici : tout se lit dans le catalogue.
--
-- Ne portent pas : le texte des vues (PostgreSQL le recompose à la
-- restauration, par exemple la liste des colonnes d'une fonction qui rend une
-- ligne de table, sans que la vue change), les lignes des tables (le dump est
-- pris sur une base qui vit, la signature à côté ne peut pas les figer), les
-- valeurs des séquences. pg_restore --exit-on-error répond des données.
--
-- Les noms se lisent qualifiés (search_path réduit à pg_catalog), et une
-- liste de droits se lit triée : pg_restore les rejoue dans son ordre, pas
-- dans celui des migrations, et deux listes égales ne doivent pas différer par
-- l'ordre. La fonction est temporaire (pg_temp) : la signature n'écrit rien
-- dans la base.
set search_path = pg_catalog;
-- Une liste absente (NULL) vaut les droits par défaut du propriétaire :
-- pg_dump rejoue parfois ce défaut en toutes lettres, et les deux sont égaux.
create function pg_temp.droits(acl aclitem[], genre text, proprietaire oid) returns text
language sql stable
as $$
  select string_agg(x::text, ',' order by x::text)
  from unnest(coalesce(acl, acldefault(genre::"char", proprietaire))) x
$$;

with
schemas as (
  select n.oid, n.nspname
  from pg_namespace n
  where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
    and n.nspname !~ '^pg_(temp|toast_temp)_'
),
lignes(famille, nom, attributs) as (
  select 'schema', s.nspname,
         concat_ws(' ', 'proprietaire=' || pg_get_userbyid(n.nspowner), 'droits=' || pg_temp.droits(n.nspacl, 'n', n.nspowner))
  from schemas s join pg_namespace n on n.oid = s.oid
  union all
  select 'relation', format('%I.%I', s.nspname, c.relname),
         concat_ws(' ', 'genre=' || c.relkind::text, 'proprietaire=' || pg_get_userbyid(c.relowner),
                   'droits=' || pg_temp.droits(c.relacl, case c.relkind when 'S' then 's' else 'r' end, c.relowner),
                   'rls=' || c.relrowsecurity, 'rls_force=' || c.relforcerowsecurity,
                   'colonnes=' || (select count(*) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped))
  from pg_class c join schemas s on s.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
  union all
  select 'colonne', format('%I.%I.%I', s.nspname, c.relname, a.attname), 'droits=' || pg_temp.droits(a.attacl, 'c', c.relowner)
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
  join schemas s on s.oid = c.relnamespace
  where a.attacl is not null and a.attnum > 0 and not a.attisdropped
  union all
  select 'fonction', p.oid::regprocedure::text,
         concat_ws(' ', 'proprietaire=' || pg_get_userbyid(p.proowner),
                   'droits=' || pg_temp.droits(p.proacl, 'f', p.proowner),
                   'definer=' || p.prosecdef,
                   'reglages=' || coalesce(p.proconfig::text, '-'),
                   'corps=' || md5(coalesce(p.prosrc, '')))
  from pg_proc p join schemas s on s.oid = p.pronamespace
  union all
  select 'politique', format('%I.%I %I', s.nspname, c.relname, po.polname),
         concat_ws(' ', 'commande=' || po.polcmd::text, 'permissive=' || po.polpermissive,
                   'roles=' || (select coalesce(string_agg(case r when 0 then 'public' else pg_get_userbyid(r) end, ',' order by 1), '-')
                                from unnest(po.polroles) r),
                   'usage=' || md5(coalesce(pg_get_expr(po.polqual, po.polrelid), '')),
                   'controle=' || md5(coalesce(pg_get_expr(po.polwithcheck, po.polrelid), '')))
  from pg_policy po
  join pg_class c on c.oid = po.polrelid
  join schemas s on s.oid = c.relnamespace
  union all
  select 'declencheur', format('%I.%I %I', s.nspname, c.relname, t.tgname),
         concat_ws(' ', 'etat=' || t.tgenabled::text, 'fonction=' || t.tgfoid::regprocedure::text)
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join schemas s on s.oid = c.relnamespace
  where not t.tgisinternal
  union all
  select 'type', format('%I.%I', s.nspname, t.typname),
         concat_ws(' ', 'proprietaire=' || pg_get_userbyid(t.typowner), 'droits=' || pg_temp.droits(t.typacl, 'T', t.typowner))
  from pg_type t join schemas s on s.oid = t.typnamespace
  where t.typtype in ('e', 'd', 'c') and (t.typrelid = 0 or (select relkind from pg_class where oid = t.typrelid) = 'c')
  union all
  select 'droits_par_defaut', format('%s %s %s', pg_get_userbyid(d.defaclrole), coalesce(n.nspname, '*'), d.defaclobjtype::text),
         'droits=' || pg_temp.droits(d.defaclacl, d.defaclobjtype::text, d.defaclrole)
  from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace
  union all
  select 'extension', e.extname, 'version=' || e.extversion
  from pg_extension e
  union all
  -- Le droit de se connecter tient à la base, que pg_restore ne recrée pas :
  -- il se vérifie pour chaque rôle qui se connecte, superutilisateurs exceptés.
  select 'connexion', r.rolname, 'connect=' || has_database_privilege(r.oid, current_database(), 'CONNECT')
  from pg_roles r
  where r.rolcanlogin and not r.rolsuper
)
select famille || E'\t' || nom || E'\t' || attributs
from lignes
order by famille, nom, attributs;
