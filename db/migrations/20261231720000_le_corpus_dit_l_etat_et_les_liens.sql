-- Le corpus dit l'état de chaque article et les liens entre les textes.
--
-- `legal.articles.statut` porte un seul mot, posé par corpus : il ne dit ni qui abroge, ni depuis
-- quand, ni ce qu'une loi postérieure a changé. Une réponse de spécialiste en dépend : le code
-- d'abord, puis ce que la dernière loi de finances y change, puis la note qui explique comment le lire.
--
-- 1. `legal.relations` : tel article modifie, abroge, complète, suspend ou explique tel autre, avec
--    la phrase du texte qui le dit et sa date d'effet.
-- 2. `legal.etats` : l'état daté d'un article, avec sa preuve. Sans preuve, l'état est « a_verifier ».
-- 3. `legal.guide_de_lecture` : note commune → loi de finances → article du code, déduit des relations.
-- 4. `legal.lecture_des_articles` : ces trois choses pour les articles retenus, à une date.
-- 5. `chunks.recherche_ar` : la recherche par les mots en arabe. Les éditions 2025 et 2026 des codes
--    ont été extraites avec le lam-alef inversé (« األداء » pour « الأداء ») : le squelette sans alef
--    réunit les deux graphies sans réécrire un seul texte.
-- 6. Le réglage du conseil gagne le nombre de textes liés et la longueur remise au modèle.
--
-- Les relations et les états sont des DONNÉES du corpus : ils se chargent avec lui. Cible en texte
-- (corpus, numéro) et non en clé étrangère : une loi vise parfois un article que le corpus n'a pas.

begin;

-- --- 1. Les relations -----------------------------------------------------------------------------

create table if not exists legal.relations (
  id             uuid primary key default gen_random_uuid(),
  jurisdiction   text not null,
  source_corpus  text not null,
  source_numero  text not null,
  type           text not null check (type in
                   ('abroge','remplace','modifie','complete','cree','suspend','proroge','interprete','cite')),
  cible_corpus   text not null,
  cible_numero   text not null,
  portee         text check (portee in ('entier','partiel')),
  -- NULL : la date d'effet n'est pas établie.
  effet_le       date,
  -- La phrase du texte source qui fonde le lien.
  phrase         text not null check (length(btrim(phrase)) > 0),
  methode        text not null check (length(btrim(methode)) > 0),
  unique (jurisdiction, source_corpus, source_numero, type, cible_corpus, cible_numero)
);
create index if not exists relations_cible_idx
  on legal.relations (jurisdiction, cible_corpus, cible_numero);

comment on table legal.relations is
  'Les liens entre articles, relevés dans les textes : qui modifie, abroge, complète, suspend ou explique quoi, avec la phrase qui le dit.';

-- --- 2. Les états ---------------------------------------------------------------------------------

create table if not exists legal.etats (
  id             uuid primary key default gen_random_uuid(),
  jurisdiction   text not null,
  corpus         text not null,
  numero         text not null,
  etat           text not null check (etat in
                   ('en_vigueur','en_vigueur_partiel','abroge','remplace','suspendu','a_verifier')),
  -- NULL : l'état vaut sans date établie.
  effet_le       date,
  preuve_corpus  text,
  preuve_numero  text,
  preuve         text not null check (length(btrim(preuve)) > 0),
  methode        text not null check (length(btrim(methode)) > 0),
  unique nulls not distinct (jurisdiction, corpus, numero, effet_le)
);

comment on table legal.etats is
  'L''état daté d''un article, avec le texte qui le prouve. Un état que rien ne prouve se dit « a_verifier ».';

do $$
declare t text;
begin
  foreach t in array array['relations', 'etats'] loop
    execute format('alter table legal.%I enable row level security', t);
    execute format('alter table legal.%I force row level security', t);
    execute format('revoke all on table legal.%I from public, anon', t);
    execute format('grant select on table legal.%I to authenticated', t);
    execute format('drop policy if exists %I on legal.%I', 'legal_' || t || '_sel', t);
    execute format('create policy %I on legal.%I for select to authenticated using (true)',
                   'legal_' || t || '_sel', t);
  end loop;
end $$;

-- --- 3. Le guide de lecture -----------------------------------------------------------------------

create or replace view legal.guide_de_lecture with (security_invoker = true) as
  -- La note explique l'article lui-même.
  select r.jurisdiction, r.cible_corpus as corpus, r.cible_numero as numero,
         r.source_corpus as note_corpus, r.source_numero as note_numero,
         null::text as par_corpus, null::text as par_numero, r.phrase
    from legal.relations r
   where r.type = 'interprete'
  union
  -- La note explique la loi de finances qui a changé l'article.
  select n.jurisdiction, m.cible_corpus, m.cible_numero, n.source_corpus, n.source_numero,
         m.source_corpus, m.source_numero, n.phrase
    from legal.relations n
    join legal.relations m
      on m.jurisdiction = n.jurisdiction
     and m.source_corpus = n.cible_corpus and m.source_numero = n.cible_numero
     and m.type in ('modifie','complete','cree','remplace','abroge')
   where n.type = 'interprete';

revoke all on legal.guide_de_lecture from public, anon;
grant select on legal.guide_de_lecture to authenticated;

comment on view legal.guide_de_lecture is
  'Quelle note commune explique quel article, directement ou par la loi de finances qui l''a changé.';

-- --- 4. La lecture d'un article à une date ----------------------------------------------------------

-- `p_depuis` : l'année d'édition du texte remis. Un changement postérieur n'y est pas repris.
create or replace function legal.lecture_des_articles(
  p_jurisdiction text, p_corpus text[], p_numeros text[], p_depuis integer[], p_jour date)
returns table (corpus text, numero text, etat text, etat_depuis date, preuve text,
               changements jsonb, notes jsonb)
language sql
stable
set search_path = ''
as $$
  select d.corpus, d.numero, e.etat, e.effet_le,
         case when e.preuve_corpus is null then e.preuve
              else e.preuve_corpus || ' ' || coalesce(e.preuve_numero, '') || ' : ' || e.preuve end,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'corpus', r.source_corpus, 'numero', r.source_numero, 'type', r.type,
                    'portee', r.portee, 'effetLe', r.effet_le,
                    'aVenir', coalesce(r.effet_le > p_jour, false), 'phrase', r.phrase)
                  order by r.effet_le desc nulls last, r.source_corpus, r.source_numero)
             from legal.relations r
            where r.jurisdiction = p_jurisdiction
              and r.cible_corpus = d.corpus and r.cible_numero = d.numero
              and r.type in ('abroge','remplace','modifie','complete','cree','suspend','proroge')
              -- Sans date d'effet établie, l'année du texte qui change décide.
              and coalesce(extract(year from r.effet_le),
                           substring(r.source_corpus from '\d{4}$')::int) > d.depuis), '[]'::jsonb),
         coalesce((
           select jsonb_agg(g.j order by g.note_corpus desc, g.note_numero)
             from (select distinct on (x.note_corpus, x.note_numero) x.note_corpus, x.note_numero,
                          jsonb_build_object(
                            'corpus', x.note_corpus, 'numero', x.note_numero,
                            'par', case when x.par_corpus is null then null
                                        else x.par_corpus || ' ' || x.par_numero end,
                            -- L'article a changé après la note : elle se lit avec cette réserve.
                            'articleChangeEnsuite', exists (
                              select 1 from legal.relations m
                               where m.jurisdiction = p_jurisdiction
                                 and m.cible_corpus = d.corpus and m.cible_numero = d.numero
                                 and m.type in ('abroge','remplace','modifie','complete')
                                 and m.effet_le <= p_jour
                                 and extract(year from m.effet_le)
                                     > substring(x.note_corpus from '\d{4}$')::int)) as j
                     from legal.guide_de_lecture x
                    where x.jurisdiction = p_jurisdiction
                      and x.corpus = d.corpus and x.numero = d.numero
                      -- Une note expressément remplacée ne guide plus rien.
                      and not exists (select 1 from legal.etats s
                                       where s.jurisdiction = p_jurisdiction
                                         and s.corpus = x.note_corpus and s.numero = x.note_numero
                                         and s.etat in ('abroge','remplace')
                                         and (s.effet_le is null or s.effet_le <= p_jour))
                    order by x.note_corpus, x.note_numero, x.par_corpus nulls first) g), '[]'::jsonb)
    from unnest(p_corpus, p_numeros, p_depuis) as d(corpus, numero, depuis)
    left join lateral (
      select s.* from legal.etats s
       where s.jurisdiction = p_jurisdiction and s.corpus = d.corpus and s.numero = d.numero
         -- Une abrogation sans date établie ne vaut pas avant l'année du texte qui la prononce.
         and coalesce(s.effet_le,
                      case when s.etat in ('abroge','remplace')
                           then make_date(substring(s.preuve_corpus from '\d{4}$')::int, 1, 1) end,
                      '-infinity'::date) <= p_jour
       order by s.effet_le desc nulls last limit 1) e on true
$$;

revoke all on function legal.lecture_des_articles(text, text[], text[], integer[], date) from public, anon;
grant execute on function legal.lecture_des_articles(text, text[], text[], integer[], date) to authenticated;

-- --- 5. Les mots en arabe ---------------------------------------------------------------------------

-- Le squelette d'un texte arabe : sans voyelles, sans alef, sans préfixe d'article. « األداء » et
-- « الأداء » donnent le même mot. Sert à chercher, jamais à afficher.
create or replace function legal.squelette_ar(p_texte text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select regexp_replace(
           translate(
             regexp_replace(coalesce(p_texte, ''), '[\u064b-\u0652\u0640]', '', 'g'),
             'ىئؤة' || 'اأإآٱء', 'ييوه'),
           '(^|[^\u0621-\u064a])[وفبك]?ل{1,2}(?=[\u0621-\u064a]{2})', '\1', 'g')
$$;

alter table legal.chunks add column if not exists recherche_ar tsvector
  generated always as (
    case when langue = 'ar'
         then to_tsvector('simple'::regconfig, legal.squelette_ar(coalesce(entete, '') || ' ' || texte))
    end) stored;
create index if not exists chunks_recherche_ar_idx on legal.chunks using gin (recherche_ar);

comment on column legal.chunks.recherche_ar is
  'Index des mots d''un fragment arabe, sur son squelette (legal.squelette_ar) : retrouve un mot malgré le lam-alef inversé des éditions extraites.';

-- --- 6. Le réglage ----------------------------------------------------------------------------------

-- `liens_max` : combien de textes liés s'ajoutent aux passages trouvés. `caracteres_max` : la longueur
-- totale remise au modèle. Ce qui n'y tient pas s'ouvre en entier par l'outil de lecture.
-- 60 000 : sur les 24 questions de l'épreuve, 40 000, 60 000 et 90 000 rendent les mêmes articles ; la
-- longueur ne change que le nombre d'articles remis en entier (2, 7, 13 sur 18), et le coût suit.
alter table plateforme.conseil_reglages
  add column if not exists liens_max integer not null default 8 check (liens_max between 0 and 20),
  add column if not exists caracteres_max integer not null default 60000
    check (caracteres_max between 10000 and 400000);

-- Le réglage existant garde sa signature : il reconduit les deux valeurs au lieu de les remettre au défaut.
create or replace function plateforme.conseil_reglage_reconduit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_dernier plateforme.conseil_reglages;
begin
  if current_setting('malica.reglage_de_lecture', true) = 'oui' then return new; end if;
  select * into v_dernier from plateforme.conseil_reglages order by decide_le desc, id desc limit 1;
  if found then
    new.liens_max := v_dernier.liens_max;
    new.caracteres_max := v_dernier.caracteres_max;
  end if;
  return new;
end $$;
revoke all on function plateforme.conseil_reglage_reconduit() from public, anon;

drop trigger if exists conseil_reglage_reconduit on plateforme.conseil_reglages;
create trigger conseil_reglage_reconduit before insert on plateforme.conseil_reglages
  for each row execute function plateforme.conseil_reglage_reconduit();

create or replace function plateforme.conseil_lecture_regler(
  p_liens_max integer, p_caracteres_max integer, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  perform set_config('malica.reglage_de_lecture', 'oui', true);
  insert into plateforme.conseil_reglages
    (modele_courant, modele_difficile, longueur_difficile, mots_difficiles,
     corpus_distincts_difficile, passages_max, distance_max, distance_max_mots,
     sortie_max_jetons, liens_max, caracteres_max, motif, decide_par)
  select g.modele_courant, g.modele_difficile, g.longueur_difficile, g.mots_difficiles,
         g.corpus_distincts_difficile, g.passages_max, g.distance_max, g.distance_max_mots,
         g.sortie_max_jetons, p_liens_max, p_caracteres_max, p_motif, auth.uid()
    from plateforme.conseil_reglages g
   order by g.decide_le desc, g.id desc limit 1
  returning id into v_id;
  perform set_config('malica.reglage_de_lecture', '', true);
  return (select to_jsonb(g) - 'decide_par' from plateforme.conseil_reglages g where g.id = v_id);
end $$;
revoke all on function plateforme.conseil_lecture_regler(integer, integer, text) from public, anon;
grant execute on function plateforme.conseil_lecture_regler(integer, integer, text) to authenticated;

commit;
