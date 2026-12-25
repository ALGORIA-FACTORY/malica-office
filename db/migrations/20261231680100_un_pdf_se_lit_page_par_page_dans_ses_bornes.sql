-- Un PDF se lit page par page, dans ses bornes (audit de la lecture du 25 décembre 2026).
--
-- CE QUI ÉTAIT.
--   - Au-delà de cinq pages (`lecture.pages_max`), le reste d'une facture scannée était ignoré,
--     alors que le scanner de l'application en accepte vingt-quatre.
--   - La couche de texte d'un PDF se lisait sur le fil de l'API, sans borne : un fichier de 55 Ko
--     (une page, un million de mots) la figeait 6,7 secondes pour tous les clients.
--   - Un texte posé sur l'image d'un scan (l'OCR du copieur) passait pour le texte exact.
--
-- CE QUE POSE CETTE MIGRATION, au référentiel (R4), en conventions de lecture surchargeables :
--   1. `lecture.pages_max` passe de 5 à 24, la borne du scanner. Coût : environ 3 s de lecture par
--      page, soit 72 s au plus pour une pièce, page par page (les autres pièces s'intercalent).
--      Au-delà, la pièce est lue tronquée (`lecture_tronquee`) et rien n'y est prouvé.
--      La carte d'identification fiscale, lue pendant que la personne attend, garde ses 5 pages.
--   2. Les bornes du fil qui lit un PDF : son délai, le délai de plus par page rendue en image,
--      son tas, et les mots au plus. Dépassées : `lecture.pdf_trop_lourd`.
--   3. Les parts de page couvertes d'images à partir desquelles la page se regarde au lieu de
--      croire son texte.
--
-- Aucune pièce déjà lue n'est touchée.
--
-- REJEU (R11) : date de validité en littéral.

begin;

update ref.socle_params s
   set value_num = 24
  from ref.jurisdiction_packs p
 where s.pack_version_id = p.id and p.jurisdiction = 'TN' and p.version = '2026.1'
   and s.code = 'lecture.pages_max' and s.valid_from = date '2026-01-01';

update ref.grilles g
   set pages_max = 5
  from ref.jurisdiction_packs p
 where g.pack_version_id = p.id and p.jurisdiction = 'TN' and p.version = '2026.1'
   and g.code = 'carte_identification_fiscale';

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, v.code, null, v.valeur, v.reference, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('lecture.pdf_delai_ms', 15000,
    'Convention de lecture — temps laissé à la lecture d''un PDF, en millisecondes'),
   ('lecture.pdf_delai_par_page_ms', 3000,
    'Convention de lecture — temps de plus pour chaque page d''un PDF rendue en image, en millisecondes'),
   ('lecture.pdf_memoire_mo', 512,
    'Convention de lecture — mémoire au plus du fil qui lit un PDF, en mégaoctets'),
   ('lecture.pdf_mots_max', 60000,
    'Convention de lecture — mots au plus d''un PDF lu comme une pièce ; au-delà, il est refusé'),
   ('lecture.part_image_pleine_page', 0.5,
    'Convention de lecture — part de la page couverte d''images à partir de laquelle la page se lit '
    'en image, son texte n''étant plus tenu pour exact'),
   ('lecture.part_image_page_courte', 0.1,
    'Convention de lecture — la même part, pour une page de peu de mots ou une relecture par les images')
 ) as v(code, valeur, reference)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
