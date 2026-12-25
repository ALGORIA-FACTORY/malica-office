-- Un corpus chargé après les migrations reçoit ce que les migrations lui auraient donné.
--
-- L'adresse de la source, la nature du texte, le statut, la date d'effet et les sondages ont été
-- posés par des migrations, sur les articles présents ce jour-là. Un serveur monté à neuf n'en avait
-- aucun : l'archive chargée ensuite restait sans source vérifiable (4 902 versions sur 4 902), sans
-- portée et sans mesure possible. `legal.corpus_vigueur` n'était lu par rien d'autre.
--
-- La fonction se rejoue sans risque : elle ne complète que ce qui manque, et n'écrit rien quand la
-- réponse n'est pas unique. Appelée par db/corpus/charger-depuis-l-archive.mjs, reconstruire.mjs et
-- notes.mjs. Gardé par apps/api/src/le-corpus-de-l-archive-se-charge.test.ts.

begin;

create or replace function legal.completer_le_corpus()
returns table (quoi text, combien bigint)
language plpgsql
set search_path = ''
as $fn$
begin
  -- La nature, donc l'autorité et l'opposabilité. RECUEIL réunit des textes de plusieurs natures :
  -- il reste sans nature plutôt que d'en recevoir une fausse.
  update legal.articles a
     set source_code = r.code
    from (select distinct x.corpus,
                 case when x.corpus like 'DECRET\_LOI\_FINANCES%' then 'DECRET_LOI'
                      when x.corpus ~ '^LFC?-\d{4}$' then 'LF'
                      when x.corpus like 'CONV-%' then 'CONVENTION'
                      when x.corpus like 'NC-%' then 'NOTE_COMMUNE'
                      when n.famille in ('code', 'loi') then 'LOI'
                 end as code
            from legal.articles x
            left join legal.corpus_noms n on n.code = x.corpus) r
   where r.corpus = a.corpus and r.code is not null and a.source_code is null;
  get diagnostics combien = row_count;
  quoi := 'natures'; return next;

  -- L'adresse du document lu, quand une seule édition de la file répond (corpus, année, langue).
  -- La langue est celle du texte détenu : une version « ar » peut ne porter que du français.
  with editions as (
    select case when q.type_document = 'LOI_FINANCES' then q.corpus || '-' || q.annee
                else q.corpus end as corpus,
           q.annee, q.langue, min(q.url_fichier) as url
      from legal.ingestion_queue q
     where q.url_fichier is not null
     group by 1, 2, 3
    having count(*) = 1
  )
  update legal.article_versions v
     set source_url = e.url
    from legal.articles a, editions e
   where a.id = v.article_id
     and v.source_url is null
     and e.corpus = a.corpus
     and e.langue = case when v.texte_ar is null then 'fr' else 'ar' end
     and e.annee = v.edition_min;
  get diagnostics combien = row_count;
  quoi := 'adresses'; return next;

  update legal.articles a
     set statut = 'en_vigueur'
    from legal.corpus_vigueur v
   where v.corpus = a.corpus and a.statut = 'indetermine';
  get diagnostics combien = row_count;
  quoi := 'statuts'; return next;

  update legal.article_versions av
     set valid_from = v.en_vigueur_le
    from legal.articles a
    join legal.corpus_vigueur v on v.corpus = a.corpus
   where av.article_id = a.id and a.corpus like 'CONV-%' and av.valid_from <> v.en_vigueur_le;
  get diagnostics combien = row_count;
  quoi := 'dates'; return next;

  insert into legal.sondages (famille, question, corpus_attendu, numero_attendu, origine)
  select 'identite',
         case when n.famille = 'doctrine'
              then 'note commune n° ' || a.numero
                   || coalesce(' de ' || substring(a.corpus from '\d{4}$'), '')
              else 'article ' || a.numero || ' — ' || coalesce(n.nom_fr, a.corpus)
         end,
         a.corpus, a.numero, 'identité composée à partir de legal.corpus_noms'
    from legal.articles a
    join legal.corpus_noms n on n.code = a.corpus
  on conflict do nothing;
  get diagnostics combien = row_count;
  quoi := 'sondages'; return next;

  -- L'archive dit ses notes communes « ingérées » sans en porter le texte.
  update legal.ingestion_queue q
     set statut = 'a_faire', ingere_le = null
   where q.type_document = 'NOTE_COMMUNE' and q.statut = 'ingere'
     and not exists (select 1 from legal.article_versions v where v.source_url = q.url_fichier);
  get diagnostics combien = row_count;
  quoi := 'notes_a_reprendre'; return next;
end
$fn$;

revoke all on function legal.completer_le_corpus() from public;

comment on function legal.completer_le_corpus() is
  'Pose sur un corpus fraîchement chargé sa nature, son adresse, son statut, sa date d''effet et ses sondages. Ne complète que ce qui manque ; rend le nombre de lignes touchées.';

select * from legal.completer_le_corpus();

commit;
