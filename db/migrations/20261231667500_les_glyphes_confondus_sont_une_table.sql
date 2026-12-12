-- Les glyphes qu'une OCR confond avec un chiffre : UNE table, en base.
--
-- ================================================================== POURQUOI
--
-- Audit de la chaîne de lecture (11 décembre 2026), décision du dirigeant : deux listes
-- disaient la même chose, chacune à sa façon, dans le code.
--
--   - le Socle (`packages/socle/src/matricule.ts`, `CONFUSIONS`) répare les SEPT CHIFFRES
--     d'un matricule où l'œil a vu une lettre : O, Q → 0 ; I, L, | → 1 ; S → 5 ; B → 8 ;
--     G → 6 ; Z → 2 ;
--   - le sudoku (`packages/sudoku/src/entete.rs`, `GLYPHES_CONFONDUS`) répare la LETTRE DE
--     CONTRÔLE lue comme un chiffre de même dessin, sous la règle de la lettre : six paires
--     seulement, sans Q ni L.
--
-- Deux tables pour une même forme de glyphes, non synchronisées : un doublon. La table est
-- la réunion des deux (neuf paires). Le sudoku y gagne Q et L, et la réparation reste sous la
-- lettre de contrôle : une valeur réparée n'est retenue que si la lettre calculée est celle
-- qu'elle porte (épreuve : `cargo test`, jeux d'or et bancs du moteur, rejoués avant fusion).
--
-- Lecture : `apps/api/src/malica/lecture/regles-de-lecture.ts` la joint à la forme du
-- matricule (`FormatDuMatricule.confusions`) ; le Socle, l'écran et le sudoku la reçoivent
-- de là. Une table vide au pack lève : aucune liste de repli n'est écrite dans le code (R4).
--
-- _Gardé par_ packages/socle/src/__tests__/matricule.test.ts,
-- packages/sudoku/src/entete.rs (les_glyphes_viennent_du_pack) et
-- apps/api/src/scan/le-referentiel-d-essai-dit-vrai.test.ts.

begin;

create table ref.glyphes_confondus (
  id uuid primary key default gen_random_uuid(),
  pack_version_id uuid not null references ref.jurisdiction_packs (id) on delete cascade,
  -- Le chiffre que le glyphe imite.
  chiffre text not null check (chiffre ~ '^[0-9]$'),
  -- Ce que l'OCR rend à sa place : un seul caractère, jamais un chiffre, en capitale (la
  -- minuscule se lit par la même ligne).
  glyphe text not null check (char_length(glyphe) = 1 and glyphe !~ '[0-9]' and glyphe = upper(glyphe)),
  source text not null check (length(btrim(source)) > 0),
  valid_from date not null,
  valid_to date,
  -- Un glyphe n'imite qu'un chiffre à la fois : réparer serait sinon deviner.
  constraint glyphes_confondus_pack_glyphe_debut_key unique (pack_version_id, glyphe, valid_from),
  check (valid_to is null or valid_to >= valid_from)
);

comment on table ref.glyphes_confondus is
  'Les glyphes qu''une OCR rend à la place d''un chiffre de même dessin. Lue par le Socle '
  '(les chiffres d''un matricule) et par le sudoku (la lettre de contrôle lue en chiffre).';

insert into ref.glyphes_confondus (pack_version_id, chiffre, glyphe, source, valid_from)
select p.id, g.chiffre, g.glyphe,
       'Réunion des deux listes du code (Socle matricule.ts et sudoku entete.rs), relevées sur '
       'les bancs de lecture d''octobre et novembre 2026 ; audit du 11 décembre 2026.',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values ('0', 'O'), ('0', 'Q'), ('1', 'I'), ('1', 'L'), ('1', '|'),
                    ('5', 'S'), ('8', 'B'), ('6', 'G'), ('2', 'Z')) as g (chiffre, glyphe)
 where p.jurisdiction = 'TN' and p.version = '2026.1';

alter table ref.glyphes_confondus enable row level security;
alter table ref.glyphes_confondus force row level security;
revoke all on table ref.glyphes_confondus from public, anon;
grant select on table ref.glyphes_confondus to authenticated;
create policy ref_glyphes_confondus_sel on ref.glyphes_confondus
  for select to authenticated using (true);

commit;
