-- Ce que rien ne lit s'en va : sept tables, et le schéma `storage` qu'elles laissent vide.
--
-- ================================================================== POURQUOI
--
-- Revue du moteur de lecture, 25 décembre 2026 (v0.2.167). Chaque table ci-dessous a été
-- cherchée dans le code de production, les outils, les corps de fonction, les vues, les
-- politiques, les défauts et les contraintes. Aucune n'a de lecteur (R9) :
--
--   storage.objects, storage.buckets — restes de l'hébergement d'origine. Les pièces vivent
--     sur le disque du serveur (`apps/api/src/stockage.ts`). `db/local/00_compat_supabase.sql`
--     ne les recrée plus une fois cette migration jouée.
--   legal.articles_extraits, legal.documents — l'ancien pipeline d'ingestion.
--   legal.references_extraites — chargée avec le corpus, jamais lue. L'archive du dépôt la
--     garde ; `db/corpus` ne la charge plus.
--   legal.banque_cas — amorce de questions sans réponse, jamais remplie ni consultée.
--   ref.pack_rules — six échéances. `ref.fiscal_obligations` les porte toutes, avec le texte,
--     l'article et la forme juridique, et c'est elle que l'échéancier lit.
--
-- ================================================================== CE QUI RESTE EN PLACE
--
-- Un déploiement ne s'arrête pas pour un ménage : une migration qui lève arrête aussi le
-- serveur. Chaque table se juge donc seule. Elle RESTE, et un avertissement la nomme, quand elle
-- porte le travail d'une personne (un fichier déclaré dans `storage.objects`, un document décrit
-- dans `legal.documents`, un cas à la réponse écrite) ou quand un objet inconnu d'ici en dépend.
-- Une table absente se passe. Ce qui reste se retire plus tard, une fois relu.

begin;

do $$
declare
  t record;
  v_portees bigint;
begin
  for t in
    select * from (values
      ('storage.objects',              'true'),
      ('storage.buckets',              'false'),
      ('legal.articles_extraits',      'true'),
      ('legal.references_extraites',   'false'),
      ('legal.documents',              'true'),
      ('legal.banque_cas',             'validee_le is not null or reponse_attendue is not null'),
      ('ref.pack_rules',               'false')
    ) as v (nom, travail)
  loop
    if to_regclass(t.nom) is null then
      continue;
    end if;
    execute format('select count(*) from %s where %s', t.nom, t.travail) into v_portees;
    if v_portees > 0 then
      raise warning '% reste en place : % ligne(s) à relire avant son retrait', t.nom, v_portees;
      continue;
    end if;
    begin
      execute format('drop table %s', t.nom);
    exception when dependent_objects_still_exist then
      raise warning '% reste en place : %', t.nom, sqlerrm;
    end;
  end loop;

  -- Le schéma ne part que vide.
  begin
    drop schema if exists storage;
  exception when dependent_objects_still_exist then
    raise warning 'le schéma storage reste en place : %', sqlerrm;
  end;
end $$;

commit;
