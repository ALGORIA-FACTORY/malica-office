-- Les copies sorties portent leurs cachets (16 décembre 2026).
--
-- Constat : une archive téléchargée remettait les originaux sans aucune marque, et une copie
-- imprimée ne disait pas si son écriture avait été validée, ni laquelle. Décision : chaque copie
-- sortie porte un cachet rouge, IMPRIMÉE, DUPLICATA ou EXPORTÉE, avec le numéro de sa sortie, et
-- un cachet de validation quand l'écriture de la pièce est validée. Les originaux restent
-- intacts dans l'archive : leur empreinte scellée à la réception les prouve.
--
-- Ce fichier ajoute les mentions de ces cachets (ns `mention_d_impression`), en fr, en et ar.

begin;

insert into ref.mentions_d_impression (code) values
  ('tampon_exportee'), ('tampon_validee'), ('tampon_ecriture');

insert into ref.labels (ns, key, locale, value) values
  ('mention_d_impression', 'tampon_exportee', 'fr', 'EXPORTÉE'),
  ('mention_d_impression', 'tampon_exportee', 'en', 'EXPORTED'),
  ('mention_d_impression', 'tampon_exportee', 'ar', 'مُصدَّرة'),
  ('mention_d_impression', 'tampon_validee', 'fr', 'ÉCRITURE VALIDÉE'),
  ('mention_d_impression', 'tampon_validee', 'en', 'ENTRY VALIDATED'),
  ('mention_d_impression', 'tampon_validee', 'ar', 'قيد مُصادَق عليه'),
  ('mention_d_impression', 'tampon_ecriture', 'fr', 'Écriture'),
  ('mention_d_impression', 'tampon_ecriture', 'en', 'Entry'),
  ('mention_d_impression', 'tampon_ecriture', 'ar', 'القيد');

commit;
