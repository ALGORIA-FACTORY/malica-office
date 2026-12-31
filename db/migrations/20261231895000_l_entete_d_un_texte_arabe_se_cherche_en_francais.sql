-- ============================================================================
-- L'en-tête d'un texte arabe se cherche aussi en français.
-- ============================================================================
--
-- Chaque fragment porte en tête le nom de son texte dans les deux langues : « convention collective –
-- hôtels – … — الاتفاقية المشتركة للنزل ». Sur un fragment français, ce nom comptait. Sur un fragment
-- arabe, il était rangé sans racines françaises, dans une colonne que la recherche ne lisait pas : une
-- question en français sur les hôtels, les pharmacies ou le tableau de la TVA à 7 % ne trouvait pas
-- l'article, qui n'existe qu'en arabe, et la réponse le disait absent.
--
-- `recherche` porte désormais le français du fragment, quelle que soit sa langue : l'en-tête toujours,
-- le corps quand il est en français. `recherche_ar` garde l'arabe. Colonne calculée : le chargement
-- d'un texte n'a rien à faire de plus, et les textes déjà chargés sont repris ici.

begin;

drop index if exists legal.chunks_recherche_idx;
alter table legal.chunks drop column if exists recherche;
alter table legal.chunks add column recherche tsvector
  generated always as (
    setweight(to_tsvector('french'::regconfig, coalesce(entete, '')), 'A')
    || setweight(to_tsvector('french'::regconfig, case when langue = 'ar' then '' else texte end), 'D')
  ) stored;
comment on column legal.chunks.recherche is
  'Le français du fragment : son en-tête (poids A), et son corps (poids D) s''il est en français. L''arabe est dans recherche_ar.';
create index chunks_recherche_idx on legal.chunks using gin (recherche);

commit;
