-- La date d'un procès-verbal ne se prend jamais à un autre champ, et elle se lit en lettres
-- (audit OCR du 8 décembre 2026, E-13, E-14, E-15).
--
-- CE QUI CASSAIT. Le repère de `pv_ago.date_assemblee` était `{L'an, le}`. « le » précède
-- toutes les dates d'un PV : « exercice clos le 31 décembre 2025 », « convoqués le … ». Quand
-- la date de l'assemblée n'était pas lue comme une date — écrite en lettres, l'usage des PV,
-- ou cassée par l'OCR —, la seule date ancrée par « le » était la clôture, et le moteur
-- l'affirmait `conforme` comme date d'assemblée. Reproduit sur l'entrée moteur de la pièce
-- 121 du jeu d'ALGORIA.
--
-- CE QUE POSE CETTE MIGRATION.
--
--   1. `pv_ago.date_assemblee` perd le repère générique « le » ; il garde « L'an » et gagne
--      les tournures qui ne désignent qu'elle (« réunie le », « se sont réunis le »…), en
--      français et en arabe. Le moteur, de son côté, ne laisse plus un repère qui n'est que la
--      fin du repère d'un autre champ de date (« le » dans « exercice clos le ») prendre la
--      date de cet autre champ (`packages/sudoku/src/textuel.rs`).
--   2. `ref.mots_des_dates` : les mots propres à une date écrite en toutes lettres — les
--      ordinaux d'un jour (« premier », « الثاني »), les mots de liaison entre ses parties
--      (« de », « من شهر », « سنة ») et l'article arabe qui se retire d'un nombre
--      (« العشرين »). Les nombres eux-mêmes sont ceux des montants en lettres
--      (`ref.nombres_en_lettres`), les mois ceux de `ref.mois_en_lettres` : aucun mot n'est
--      recopié dans le code (`packages/socle/src/date-en-lettres.ts`).
--   3. `pv_age` : ses dates avaient des repères vides et aucune phrase. Repères et motifs au
--      modèle de `pv_ago`.
--
-- Défauts à valider (R10) : des tournures de pratique, que le cabinet complète.
-- REJEU (R11) : dates de validité écrites en littéral ; aucune date du jour.

begin;

-- ============================================================ 1. LES MOTS DES DATES

create table ref.mots_des_dates (
  id uuid primary key default gen_random_uuid(),
  pack_version_id uuid not null references ref.jurisdiction_packs (id) on delete cascade,
  langue text not null check (langue in ('fr', 'ar')),
  -- Le mot tel qu'il s'imprime ; le lecteur le compare sans accents, sans casse, sans tashkeel.
  mot text not null check (length(btrim(mot)) > 0),
  nature text not null check (nature in ('ordinal', 'liaison', 'article')),
  -- La valeur d'un ordinal (« premier » : 1) ; nulle pour une liaison ou un article.
  valeur smallint check (valeur between 1 and 31),
  valid_from date not null,
  valid_to date,
  constraint mots_des_dates_pack_mot_debut_key unique (pack_version_id, langue, mot, valid_from),
  check ((nature = 'ordinal') = (valeur is not null)),
  check (valid_to is null or valid_to >= valid_from)
);

comment on table ref.mots_des_dates is
  'Les mots propres à une date écrite en toutes lettres (« le premier juin deux mille '
  'vingt-six », « الثاني والعشرين من شهر جوان سنة ألفين وستة وعشرين »), par langue : ordinaux '
  'du jour, liaisons entre les parties, article arabe. Les nombres sont ceux de '
  'ref.nombres_en_lettres, les mois ceux de ref.mois_en_lettres.';

insert into ref.mots_des_dates (pack_version_id, langue, mot, nature, valeur, valid_from)
select p.id, m.langue, m.mot, m.nature, m.valeur, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('fr', 'premier', 'ordinal', 1::smallint),
   ('fr', 'première', 'ordinal', 1::smallint),
   ('fr', 'de', 'liaison', null::smallint),
   ('fr', 'du', 'liaison', null::smallint),
   ('fr', 'le', 'liaison', null::smallint),
   ('fr', 'l', 'liaison', null::smallint),
   ('fr', 'an', 'liaison', null::smallint),
   ('fr', 'et', 'liaison', null::smallint),
   ('fr', 'mois', 'liaison', null::smallint),
   ('fr', 'année', 'liaison', null::smallint),
   ('ar', 'الأول', 'ordinal', 1::smallint),
   ('ar', 'الفاتح', 'ordinal', 1::smallint),
   ('ar', 'الحادي', 'ordinal', 1::smallint),
   ('ar', 'الثاني', 'ordinal', 2::smallint),
   ('ar', 'الثالث', 'ordinal', 3::smallint),
   ('ar', 'الرابع', 'ordinal', 4::smallint),
   ('ar', 'الخامس', 'ordinal', 5::smallint),
   ('ar', 'السادس', 'ordinal', 6::smallint),
   ('ar', 'السابع', 'ordinal', 7::smallint),
   ('ar', 'الثامن', 'ordinal', 8::smallint),
   ('ar', 'التاسع', 'ordinal', 9::smallint),
   ('ar', 'العاشر', 'ordinal', 10::smallint),
   ('ar', 'من', 'liaison', null::smallint),
   ('ar', 'شهر', 'liaison', null::smallint),
   ('ar', 'لشهر', 'liaison', null::smallint),
   ('ar', 'سنة', 'liaison', null::smallint),
   ('ar', 'لسنة', 'liaison', null::smallint),
   ('ar', 'عام', 'liaison', null::smallint),
   ('ar', 'ال', 'article', null::smallint)
 ) as m (langue, mot, nature, valeur)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

alter table ref.mots_des_dates enable row level security;
alter table ref.mots_des_dates force row level security;
revoke all on table ref.mots_des_dates from public, anon;
grant select on table ref.mots_des_dates to authenticated;
create policy ref_mots_des_dates_sel on ref.mots_des_dates
  for select to authenticated using (true);

-- ============================================================ 2. LES REPÈRES DES DATES DE PV

update ref.grille_champs c
   set reperes_fr = array['L''an', 'L’an', 'réunie le', 'réunis le', 'se sont réunis le',
                          's''est tenue le', 'tenue le'],
       reperes_ar = array['انعقدت بتاريخ', 'اجتمعت بتاريخ', 'المنعقدة بتاريخ']
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'pv_ago' and c.code = 'date_assemblee';

update ref.grille_champs c
   set reperes_fr = r.fr, reperes_ar = r.ar
  from ref.grilles g,
       (values
         ('date_assemblee',
          array['L''an', 'L’an', 'réunie le', 'réunis le', 'se sont réunis le', 'tenue le'],
          array['انعقدت بتاريخ', 'اجتمعت بتاريخ', 'المنعقدة بتاريخ']),
         ('date_convocation',
          array['convoqués le', 'convocation du', 'en date du'],
          array['استدعاء بتاريخ']),
         ('date_premiere_assemblee',
          array['la première assemblée n''ayant pu délibérer'],
          array[]::text[])
       ) as r (code, fr, ar)
 where g.id = c.grille_id and g.code = 'pv_age' and c.code = r.code;

-- ============================================================ 3. LES PHRASES DU PV D'AGE

insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, fondement, statut, valid_from)
select p.id, 'pv_age', m.ordre, m.motif, false, '{}'::jsonb,
       'Phrase imprimée des procès-verbaux d''assemblée extraordinaire (pratique, pièces fictives '
       'du jeu d''ALGORIA) ; une autre rédaction n''est pas lue.',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   (1::smallint,
    '^(?<denomination>.+?)\s+(?:S\.?A\.?R\.?L\.?|Soci[ée]t[ée] (?:à responsabilit[ée] limit[ée]e|anonyme))'),
   (2::smallint,
    'PROC[ÈE]S[- ]VERBAL DE L[''’]\s*(?<type_assemblee>ASSEMBL[ÉE]E G[ÉE]N[ÉE]RALE EXTRAORDINAIRE)'),
   (3::smallint,
    '\bLe\s+(?<date_assemblee>\d{1,2}(?:er)?\s+\p{L}+\s+\d{4}|\d{1,2}/\d{1,2}/\d{4})\s*,\s*les associ[ée]s[^.]{0,80}?se sont r[ée]unis'),
   (4::smallint,
    'en date du\s+(?<date_convocation>\d{1,2}(?:er)?\s+\p{L}+\s+\d{4}|\d{1,2}/\d{1,2}/\d{4})')
 ) as m (ordre, motif)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

commit;
