-- La note justificative s'établit.
--
-- Décision du dirigeant (14 décembre 2026, choix « A ») : une régularisation ou une correction
-- sans pièce externe se justifie par une NOTE JUSTIFICATIVE que Malica établit, pièce à part
-- entière, en PDF, rangée dans la Bibliothèque du client. Le comptable écrit l'objet de
-- l'écriture ; le serveur compose la note (le dossier, la comptabilité, qui, quand, l'objet) et
-- en scelle l'empreinte comme celle de toute pièce. L'écriture libre se saisit ensuite sur elle.
--
-- Un type que Malica établit (`etabli_par_malica`) ne se choisit ni à la photo, ni en
-- correction, ni au dépôt : il naît par la note. Ses mentions imprimées sont au référentiel
-- (`ref.labels`, ns `note_justificative`), en français, anglais et arabe.
--
-- REJEU (R11) : `add column if not exists`, `on conflict`.

begin;

alter table ref.document_types
  add column if not exists etabli_par_malica boolean not null default false;

comment on column ref.document_types.etabli_par_malica is
  'Le type est établi par Malica (la note justificative) : il ne se choisit pas, il se compose.';

insert into ref.document_types (code, famille, libelle, fondement, transmissible, rang,
                                propose_a_la_capture, dossier, propose_en_correction, signe,
                                porte_ecriture, issue, journal_libre, etabli_par_malica)
values ('note_justificative', 'comptable', 'Note justificative',
        'Pièce interne établie par la comptabilité en l''absence de justificatif externe, '
        'pour une régularisation ou une correction. Décision du dirigeant, 14 décembre 2026.',
        true, 990, false, 'autres', false, 1, false, 'libre', 'OD', true)
on conflict (code) do update
  set famille = excluded.famille, libelle = excluded.libelle, fondement = excluded.fondement,
      dossier = excluded.dossier, issue = excluded.issue, journal_libre = excluded.journal_libre,
      etabli_par_malica = excluded.etabli_par_malica;

-- Les mentions que la note imprime, dans leur ordre : la source des codes du ns
-- `note_justificative` de `ref.labels` (l'audit refuse un libellé sans source).
create table if not exists ref.mentions_de_la_note (
  code text primary key,
  rang int not null unique
);
insert into ref.mentions_de_la_note (code, rang) values
  ('titre', 1), ('dossier', 2), ('matricule', 3), ('etablie_par', 4), ('le', 5),
  ('reference', 6), ('objet', 7), ('mention', 8)
on conflict (code) do nothing;
alter table ref.mentions_de_la_note enable row level security;
alter table ref.mentions_de_la_note force row level security;
revoke all on table ref.mentions_de_la_note from public, anon;
grant select on table ref.mentions_de_la_note to authenticated;
drop policy if exists ref_mentions_de_la_note_sel on ref.mentions_de_la_note;
create policy ref_mentions_de_la_note_sel on ref.mentions_de_la_note
  for select to authenticated using (true);

insert into ref.labels (ns, key, locale, value) values
  ('document_type', 'note_justificative', 'fr', 'Note justificative'),
  ('document_type', 'note_justificative', 'en', 'Supporting note'),
  ('document_type', 'note_justificative', 'ar', 'مذكرة تبريرية'),
  ('note_justificative', 'titre', 'fr', 'NOTE JUSTIFICATIVE'),
  ('note_justificative', 'titre', 'en', 'SUPPORTING NOTE'),
  ('note_justificative', 'titre', 'ar', 'مذكرة تبريرية'),
  ('note_justificative', 'dossier', 'fr', 'Dossier'),
  ('note_justificative', 'dossier', 'en', 'Client file'),
  ('note_justificative', 'dossier', 'ar', 'الملف'),
  ('note_justificative', 'matricule', 'fr', 'Matricule fiscal'),
  ('note_justificative', 'matricule', 'en', 'Tax ID'),
  ('note_justificative', 'matricule', 'ar', 'المعرف الجبائي'),
  ('note_justificative', 'etablie_par', 'fr', 'Établie par'),
  ('note_justificative', 'etablie_par', 'en', 'Prepared by'),
  ('note_justificative', 'etablie_par', 'ar', 'أعدّها'),
  ('note_justificative', 'le', 'fr', 'Le'),
  ('note_justificative', 'le', 'en', 'On'),
  ('note_justificative', 'le', 'ar', 'بتاريخ'),
  ('note_justificative', 'objet', 'fr', 'Objet de l''écriture'),
  ('note_justificative', 'objet', 'en', 'Purpose of the entry'),
  ('note_justificative', 'objet', 'ar', 'موضوع القيد'),
  ('note_justificative', 'reference', 'fr', 'Référence de la pièce'),
  ('note_justificative', 'reference', 'en', 'Document reference'),
  ('note_justificative', 'reference', 'ar', 'مرجع الوثيقة'),
  ('note_justificative', 'mention', 'fr',
   'Pièce établie par la comptabilité en l''absence de justificatif externe. L''écriture qu''elle justifie est saisie sur cette note.'),
  ('note_justificative', 'mention', 'en',
   'Document prepared by the accountant in the absence of an external voucher. The entry it supports is recorded on this note.'),
  ('note_justificative', 'mention', 'ar',
   'وثيقة أعدّها المحاسب في غياب وثيقة إثبات خارجية. يُسجَّل القيد الذي تبرّره على هذه المذكرة.')
on conflict do nothing;

commit;
