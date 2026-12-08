-- Les pages d'un PDF que la lecture relit en image : une borne au référentiel, plus dans le code
-- (pilote du 8 décembre 2026).
--
-- CE QUI ÉTAIT. `pdf-image.ts` portait la borne en dur (`maxPages = 5`) : un PDF scanné, ou dont
-- le texte est perdu, ne se relisait en image que sur ses cinq premières pages, et rien ne
-- permettait de la changer sans déploiement. Un PDF de 22 pages finissait en erreur sans code à
-- l'écran (« la lecture n'a pas abouti »).
--
-- CE QUE POSE CETTE MIGRATION. `lecture.pages_max` (5) : le nombre de premières pages d'un PDF
-- relues en image (PaddleOCR, puis le modèle de vision), lu avec les règles de lecture du pack
-- (`lireLesReglesDeLecture`). La valeur est celle qui était en dur : rien ne change pour les
-- pièces d'aujourd'hui. Une page au-delà n'est pas lue ; la couche de texte d'un PDF, exacte et
-- sans modèle, reste lue en entier (l'invite de désignation garde son en-tête et son pied,
-- `planBorne`).
--
-- REJEU (R11) : date de validité en littéral.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.pages_max', null, 5,
       'Convention de lecture — nombre de premières pages d''un PDF relues en image '
       '(scan, ou couche de texte perdue) ; les suivantes ne sont pas lues',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
