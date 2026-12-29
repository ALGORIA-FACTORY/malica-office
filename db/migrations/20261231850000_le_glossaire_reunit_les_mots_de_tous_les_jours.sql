-- ============================================================================
-- Le glossaire réunit le mot de tous les jours et le mot de la loi.
-- ============================================================================
--
-- La personne écrit « appartement », la loi écrit « immeubles à usage d'habitation » ; elle écrit
-- « remboursement », la loi écrit « restitution ». Chaque ligne du glossaire n'avait qu'une façon de
-- le dire en français : la recherche rendait alors les vieux textes qui emploient par hasard le mot
-- de la personne, et manquait l'article qui fixe la règle.
--
-- `termes_fr` : les autres façons d'écrire le même sujet en français. Des équivalences pour CHERCHER,
-- jamais affichées ; une ligne s'ajoute sans toucher au code.

begin;

alter table legal.glossaire
  add column if not exists termes_fr text[] not null default '{}';
comment on column legal.glossaire.termes_fr is
  'Les autres façons d''écrire ce sujet en français, dont les mots de tous les jours. Pour la recherche seulement.';

update legal.glossaire g set termes_fr = x.termes_fr
  from (values
    ('restitution', array['remboursement']),
    ('dividendes', array['bénéfices distribués', 'revenus distribués']),
    ('facture électronique', array['facturation électronique']),
    ('contrôle fiscal', array['vérification fiscale']),
    ('exonération', array['exemption']),
    ('commerce électronique', array['vente en ligne'])
  ) as x(terme_fr, termes_fr)
 where g.jurisdiction = 'TN' and g.terme_fr = x.terme_fr and g.termes_fr = '{}';

insert into legal.glossaire (jurisdiction, terme_fr, termes_fr, termes_ar) values
  ('TN', 'logement', array['appartement', 'habitation'], array['السكن', 'المساكن', 'المسكن', 'السكنى']),
  ('TN', 'promoteur immobilier', array['promotion immobilière'], array['الباعثين العقاريين', 'الباعث العقاري', 'البعث العقاري']),
  ('TN', 'salarié', array['employé'], array['الأجراء']),
  ('TN', 'succession', array['héritage', 'mutation par décès'], array['التركة', 'الإرث']),
  ('TN', 'impôt sur la fortune', array['impôt sur la fortune immobilière', 'impôt sur le patrimoine'], array['الضريبة على الثروة', 'الضريبة على الثروة العقارية', 'الضريبة على مكاسب الأشخاص الطبيعيين']),
  ('TN', 'voiture de tourisme', array['véhicule de tourisme', 'voiture particulière'], array['السيارات السياحية']),
  ('TN', 'associé', array['actionnaire'], array['الشركاء', 'المساهمين']),
  ('TN', 'matricule fiscal', array['identifiant fiscal'], array['المعرف الجبائي']),
  ('TN', 'états financiers', array['bilan'], array['القوائم المالية']),
  ('TN', 'déficit', array['perte'], array['الخسائر', 'الخسارة']),
  ('TN', 'cessation d''activité', array['arrêt d''activité'], array['التوقف عن النشاط']),
  ('TN', 'médicaments', '{}', array['الأدوية']),
  ('TN', 'prêt', array['emprunt'], array['القروض']),
  ('TN', 'agriculteur', array['exploitant agricole'], array['الفلاحين'])
on conflict (jurisdiction, terme_fr) do nothing;

/*
 * Même fonction, avec toutes les formes françaises : un sujet se reconnaît sous chacune, et se cherche
 * sous toutes. Le terme le plus long l'emporte toujours : une forme contenue dans une autre s'efface.
 */
create or replace function legal.sujets_de_la_question(
  p_jurisdiction text, p_question text, p_mots text[])
returns table (n bigint, fr tsquery, ar tsquery)
language sql
stable
set search_path = ''
as $$
  with question as (
    select to_tsvector('french'::regconfig, p_question) as fr,
           to_tsvector('simple'::regconfig, lower(p_question)) as brut,
           to_tsvector('simple'::regconfig, legal.squelette_ar(p_question)) as ar
  ),
  -- Une ligne par façon de l'écrire ; `forme` est celle que la question peut porter.
  formes as (
    select g.terme_fr, f.forme, phraseto_tsquery('french'::regconfig, f.forme) as fr,
           f.forme = g.terme_fr as principale, g.sigle, g.termes_ar
      from legal.glossaire g
     cross join lateral unnest(array_prepend(g.terme_fr, g.termes_fr)) as f(forme)
     where g.jurisdiction = p_jurisdiction
  ),
  reconnus as (
    select f.* from formes f, question q
     where q.fr @@ f.fr
        or (f.principale and (
             (f.sigle is not null and q.brut @@ plainto_tsquery('simple'::regconfig, lower(f.sigle)))
             or exists (select 1 from unnest(f.termes_ar) as t
                         where q.ar @@ phraseto_tsquery('simple'::regconfig, legal.squelette_ar(t)))))
  ),
  -- « retenue à la source sur la facture électronique » : le terme le plus long l'emporte.
  sujets as (
    select distinct r.terme_fr from reconnus r
     where not exists (select 1 from reconnus p
                        where p.terme_fr <> r.terme_fr
                          and to_tsvector('french'::regconfig, p.forme) @@ r.fr)
  ),
  complets as (
    select g.terme_fr, g.termes_fr, g.sigle, g.termes_ar
      from legal.glossaire g join sujets s on s.terme_fr = g.terme_fr
     where g.jurisdiction = p_jurisdiction
  ),
  en_requete as (
    select (select string_agg('(' || x.q || ')', ' | ')::tsquery
              from (select phraseto_tsquery('french'::regconfig, t)::text as q
                      from unnest(array_prepend(s.terme_fr, s.termes_fr)) as t
                    union
                    select plainto_tsquery('french'::regconfig, s.sigle)::text) x
             where x.q <> '') as fr,
           (select string_agg('(' || x.q || ')', ' | ')::tsquery
              from (select phraseto_tsquery('simple'::regconfig, legal.squelette_ar(t))::text as q
                      from unnest(s.termes_ar) as t) x
             where x.q <> '') as ar
      from complets s
    union all
    select websearch_to_tsquery('french'::regconfig, m),
           websearch_to_tsquery('simple'::regconfig, legal.squelette_ar(m))
      from unnest(p_mots) as m
     where not exists (
       select 1 from complets s
        where to_tsvector('french'::regconfig,
                s.terme_fr || ' ' || array_to_string(s.termes_fr, ' ') || ' ' || coalesce(s.sigle, ''))
                @@ plainto_tsquery('french'::regconfig, m)
           or to_tsvector('simple'::regconfig,
                legal.squelette_ar(array_to_string(s.termes_ar, ' ')))
                @@ plainto_tsquery('simple'::regconfig, legal.squelette_ar(m)))
  )
  select row_number() over (), e.fr, coalesce(e.ar, ''::tsquery)
    from en_requete e
   where numnode(e.fr) > 0 or numnode(e.ar) > 0
$$;
revoke all on function legal.sujets_de_la_question(text, text, text[]) from public, anon;
grant execute on function legal.sujets_de_la_question(text, text, text[]) to authenticated;

commit;
