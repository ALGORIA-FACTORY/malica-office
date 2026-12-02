-- La version texte d'une invitation dit le matricule de la société (ONB-10, recette v28).
--
-- Le HTML porte déjà le matricule sous le nom de la société (bloc « entité » du cadre) ; la version texte,
-- lue par les messageries qui n'affichent pas le HTML, ne le disait pas. Le libellé de la ligne est ajouté
-- ici, dans les trois langues, comme tous les textes du courriel (jamais écrit dans le code).
-- _Gardé par_ apps/api/src/la-societe-invite-sa-comptabilite.test.ts.

begin;

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('donnee.matricule', 'fr', 'Matricule fiscal', date '2026-12-02'),
  ('donnee.matricule', 'en', 'Tax ID', date '2026-12-02'),
  ('donnee.matricule', 'ar', 'المعرّف الجبائي', date '2026-12-02')
on conflict do nothing;

commit;
