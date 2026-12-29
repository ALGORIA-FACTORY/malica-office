-- Un article dit aussi le changement de l'année même de son édition.
--
-- Une loi de finances prend effet le 1er janvier, et l'édition du code de cette année-là est censée la
-- porter. Toutes ne le font pas : une édition a gardé une exclusion que la loi du même jour abrogeait,
-- et Malica l'appliquait comme le droit en vigueur. La lecture ne rendait que les changements des années
-- suivantes ; elle rend maintenant celui de l'année même, marqué comme tel (`memeAnnee`).
--
-- Même fonction, une borne et une clé de plus.

begin;

create or replace function legal.lecture_des_articles(p_jurisdiction text, p_corpus text[], p_numeros text[], p_depuis integer[], p_jour date)
returns table(corpus text, numero text, etat text, etat_depuis date, preuve text, changements jsonb, notes jsonb)
language sql
stable
set search_path = ''
as $function$
  select d.corpus, d.numero, e.etat, e.effet_le,
         case when e.preuve_corpus is null then e.preuve
              else e.preuve_corpus || ' ' || coalesce(e.preuve_numero, '') || ' : ' || e.preuve end,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'corpus', r.source_corpus, 'numero', r.source_numero, 'type', r.type,
                    'portee', r.portee, 'effetLe', r.effet_le,
                    'aVenir', coalesce(r.effet_le > p_jour, false), 'phrase', r.phrase,
                    -- L'édition de cette année-là porte ce changement, ou l'a manqué : on le dit.
                    'memeAnnee', coalesce(extract(year from r.effet_le),
                                          substring(r.source_corpus from '\d{4}$')::int) = d.depuis)
                  order by r.effet_le desc nulls last, r.source_corpus, r.source_numero)
             from legal.relations r
            where r.jurisdiction = p_jurisdiction
              and r.cible_corpus = d.corpus and r.cible_numero = d.numero
              and r.type in ('abroge','remplace','modifie','complete','cree','suspend','proroge')
              -- Sans date d'effet établie, l'année du texte qui change décide.
              and coalesce(extract(year from r.effet_le),
                           substring(r.source_corpus from '\d{4}$')::int) >= d.depuis), '[]'::jsonb),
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
$function$;

commit;
