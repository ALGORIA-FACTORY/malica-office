-- UN NOMBRE EN LETTRES SE LIT AUSSI EN ANGLAIS, ET AU DUEL ARABE
--
-- Malica juge un montant écrit en lettres avec les mots du pack (`ref.nombres_en_lettres`). Elle
-- répond aussi en anglais, langue absente de la table : « five thousand dinars » n'était pas jugé.
-- En arabe manquaient « مليونا », le duel de million (« مليونان ») et le milliard (« مليار »).
--
-- Défauts à valider (R10) : le cabinet complète ces mots. REJEU (R11) : dates littérales.

begin;

alter table ref.nombres_en_lettres
  drop constraint nombres_en_lettres_langue_check,
  add constraint nombres_en_lettres_langue_check check (langue in ('fr', 'ar', 'en'));
alter table ref.devises_en_lettres
  drop constraint devises_en_lettres_langue_check,
  add constraint devises_en_lettres_langue_check check (langue in ('fr', 'ar', 'en'));

insert into ref.nombres_en_lettres (pack_version_id, langue, mot, nature, valeur, valid_from)
select p.id, m.langue, m.mot, m.nature, m.valeur, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('en', 'zero', 'nombre', 0), ('en', 'one', 'nombre', 1), ('en', 'two', 'nombre', 2),
   ('en', 'three', 'nombre', 3), ('en', 'four', 'nombre', 4), ('en', 'five', 'nombre', 5),
   ('en', 'six', 'nombre', 6), ('en', 'seven', 'nombre', 7), ('en', 'eight', 'nombre', 8),
   ('en', 'nine', 'nombre', 9), ('en', 'ten', 'nombre', 10), ('en', 'eleven', 'nombre', 11),
   ('en', 'twelve', 'nombre', 12), ('en', 'thirteen', 'nombre', 13),
   ('en', 'fourteen', 'nombre', 14), ('en', 'fifteen', 'nombre', 15),
   ('en', 'sixteen', 'nombre', 16), ('en', 'seventeen', 'nombre', 17),
   ('en', 'eighteen', 'nombre', 18), ('en', 'nineteen', 'nombre', 19),
   ('en', 'twenty', 'nombre', 20), ('en', 'thirty', 'nombre', 30), ('en', 'forty', 'nombre', 40),
   ('en', 'fifty', 'nombre', 50), ('en', 'sixty', 'nombre', 60), ('en', 'seventy', 'nombre', 70),
   ('en', 'eighty', 'nombre', 80), ('en', 'ninety', 'nombre', 90),
   ('en', 'hundred', 'centaine', 100), ('en', 'thousand', 'multiplicateur', 1000),
   ('en', 'million', 'multiplicateur', 1000000), ('en', 'billion', 'multiplicateur', 1000000000),
   ('en', 'and', 'liaison', 0),
   ('ar', 'مليونان', 'nombre', 2000000), ('ar', 'مليونين', 'nombre', 2000000),
   ('ar', 'مليونا', 'multiplicateur', 1000000),
   ('ar', 'مليار', 'multiplicateur', 1000000000), ('ar', 'مليارا', 'multiplicateur', 1000000000),
   ('ar', 'مليارات', 'multiplicateur', 1000000000),
   ('ar', 'ملياران', 'nombre', 2000000000), ('ar', 'مليارين', 'nombre', 2000000000)
 ) as m (langue, mot, nature, valeur)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

insert into ref.devises_en_lettres (pack_version_id, devise, langue, mot, unite, valid_from)
select p.id, m.devise, 'en', m.mot, m.unite, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('TND', 'dinar', 'majeure'), ('TND', 'dinars', 'majeure'), ('TND', 'millime', 'mineure'),
   ('TND', 'millimes', 'mineure'), ('TND', 'tunisian', 'qualificatif'),
   ('EUR', 'euro', 'majeure'), ('EUR', 'euros', 'majeure')
 ) as m (devise, mot, unite)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

commit;
