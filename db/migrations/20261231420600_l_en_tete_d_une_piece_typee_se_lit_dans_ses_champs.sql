-- L'en-tête d'une pièce typée (émetteur, date, total) se lit dans les champs de sa grille.
--
-- Constat (recette du 27 novembre 2026, OCR-26) : « Vérifier la lecture » montrait « Pièce non lue »
-- pour un procès-verbal que la lecture avait pourtant lu : l'écran ne connaît que l'en-tête d'une
-- FACTURE (émetteur, date, TTC). Les champs lus d'un type hors facture (`capture.champs_lus`, sous la
-- grille de leur type) disent leur en-tête : le rôle (émetteur, date, total) pointe le champ de la
-- grille qui le porte. Un rôle absent d'une grille veut dire « ce type n'a pas de total » : l'écran
-- ne le réclame pas (un relevé n'a pas de TTC ; sa fermeture se lit dans ses soldes).
--
-- Défaut livré par Malica (R10), à valider. Additif : une table, des lignes.

begin;

create table if not exists ref.grille_en_tete (
  id               uuid primary key default gen_random_uuid(),
  pack_version_id  uuid not null references ref.jurisdiction_packs(id) on delete cascade,
  grille_code      text not null,
  role             text not null check (role in ('emetteur', 'date', 'total')),
  champ_code       text not null,
  -- Le premier champ lu l'emporte : « date de l'assemblée » avant « date d'édition ».
  ordre            smallint not null check (ordre > 0),
  fondement        text not null check (length(btrim(fondement)) > 0),
  statut           text not null check (statut in ('defaut_a_valider', 'arrete')),
  valid_from       date not null,
  valid_to         date check (valid_to is null or valid_to >= valid_from),
  unique (pack_version_id, grille_code, role, ordre, valid_from)
);

comment on table ref.grille_en_tete is
  'Le champ d''une grille qui porte l''émetteur, la date ou le total d''une pièce typée : ce que '
  'l''écran de vérification et la liste montrent. Défaut livré par Malica (R10), à valider.';

alter table ref.grille_en_tete enable row level security;
alter table ref.grille_en_tete force row level security;
revoke all on table ref.grille_en_tete from public, anon;
grant select on table ref.grille_en_tete to authenticated;
drop policy if exists ref_grille_en_tete_sel on ref.grille_en_tete;
create policy ref_grille_en_tete_sel on ref.grille_en_tete
  for select to authenticated using (true);

insert into ref.grille_en_tete
  (pack_version_id, grille_code, role, champ_code, ordre, fondement, statut, valid_from)
select p.id, v.grille, v.role, v.champ, v.ordre,
       'Le champ de la grille qui porte ce rôle sur la pièce (pratique des pièces du jeu mensuel 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('pv_ago', 'emetteur', 'denomination', 1),
   ('pv_ago', 'date', 'date_assemblee', 1),
   ('releve_bancaire', 'emetteur', 'banque_nom', 1),
   ('releve_bancaire', 'date', 'periode_fin', 1),
   ('releve_bancaire', 'date', 'date_edition', 2),
   ('recu_quittance', 'emetteur', 'nom_creancier', 1),
   ('recu_quittance', 'date', 'date_paiement', 1),
   ('recu_quittance', 'total', 'montant_recu', 1)
 ) as v(grille, role, champ, ordre)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, role, ordre, valid_from) do nothing;

commit;
