-- L'IA lit ce que le moteur n'a pas lu (9 décembre 2026).
--
-- LA DÉCISION. Le dirigeant, le 9 décembre 2026 : Claude, « pas en secours : pour lire ce que
-- le moteur n'a pas pu lire, en optimisant les jetons ». Et la règle d'ensemble :
--
--   le moteur échoue → le modèle lit la ZONE → le moteur vérifie ce qu'il a lu →
--   prouvé : on écrit ; sinon : affiché, « à vérifier ».
--
-- CE QUI CHANGE. Quand l'arithmétique d'une pièce désigne des cellules mal lues et que le second
-- lecteur (PaddleOCR, `POST /relire`) ne sait pas les relire, ces cellules sont découpées seules
-- et lues par le modèle de vision, en UN appel par page
-- (`apps/api/src/malica/lecture/zones-par-ia.ts`). Le modèle ne reçoit que les découpes : ni la
-- page, ni le champ, ni la valeur attendue. Ce qu'il lit est douteux pour le moteur, et la
-- lecture n'est retenue que si la pièce s'en trouve prouvée par le calcul (`relectureRetenue`).
--
-- LE MODÈLE ET SON BUDGET. Ils ne sont pas réglés ici : c'est le premier maillon Claude de la
-- chaîne réglée par la tour (`plateforme.reglages_designation`), dont la dépense, celle du
-- FOURNISSEUR, compte aussi ces lectures. Une ligne de tarif `vision` par modèle Claude tarifé :
-- sans elle, `agents_run_log` refuse d'écrire le coût, et le plafond ne mord pas (R8). Une image
-- se facture en jetons d'entrée, au prix d'entrée du modèle.
--
-- LE RÉGLAGE. `lecture.zones_ia` : `active` (défaut livré, R10, décision du dirigeant) ou
-- `coupee`. Le cabinet la coupe sans déploiement, comme la relecture des cellules. Ce n'est pas
-- une règle fiscale : la référence le dit.

insert into agents.model_pricing
  (provider, model, role, price_in_per_mtok, price_out_per_mtok, currency, sovereign, effective_from)
values
  ('anthropic', 'claude-sonnet-5-5', 'vision', 2.00, 10.00, 'USD', false, date '2026-12-09'),
  ('anthropic', 'claude-haiku-5-5',  'vision', 0.10,  0.50, 'USD', false, date '2026-12-09')
on conflict do nothing;

insert into ref.reglages_comptables (code, sujet, ordre, nature, porte, applique) values
  ('lecture.zones_ia', 'lecture', 5, 'option', 'reglages_comptables', true);

insert into ref.reglages_comptables_options (reglage, code, ordre, applique) values
  ('lecture.zones_ia', 'active', 1, true),
  ('lecture.zones_ia', 'coupee', 2, true);

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.zones_ia', 'active', null,
       'Défaut livré par Malica (pas une règle fiscale), décision du dirigeant du 9 décembre 2026. '
       'Les cellules que ni la page ni le second lecteur n''ont su lire sont découpées seules et '
       'lues par le modèle de vision de la chaîne ; la lecture n''est retenue que si le calcul de '
       'la pièce la prouve.',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1';

insert into ref.labels (ns, key, locale, value) values
  ('reglage_comptable', 'lecture.zones_ia', 'fr', 'Lecture par l''IA de ce que l''OCR n''a pas lu'),
  ('reglage_comptable', 'lecture.zones_ia', 'en', 'AI reading of what the OCR missed'),
  ('reglage_comptable', 'lecture.zones_ia', 'ar', 'قراءة الذكاء الاصطناعي لما فات التعرف الضوئي'),
  ('reglage_comptable_option', 'lecture.zones_ia:active', 'fr', 'Active'),
  ('reglage_comptable_option', 'lecture.zones_ia:active', 'en', 'On'),
  ('reglage_comptable_option', 'lecture.zones_ia:active', 'ar', 'مفعّلة'),
  ('reglage_comptable_option', 'lecture.zones_ia:coupee', 'fr', 'Coupée'),
  ('reglage_comptable_option', 'lecture.zones_ia:coupee', 'en', 'Off'),
  ('reglage_comptable_option', 'lecture.zones_ia:coupee', 'ar', 'موقوفة');
