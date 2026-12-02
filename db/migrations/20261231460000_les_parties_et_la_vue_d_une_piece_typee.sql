-- Les parties d'une pièce typée et la vue que l'écran de vérification en donne.
--
-- Recette du 27 novembre 2026 (OCR-26, OCR-27, OCR-38) :
--
-- 1. `ref.grille_parties` : les champs d'une grille qui NOMMENT une partie de la pièce (nom ou
--    matricule). Une quittance adressée à une autre société se disait « lue » ; la règle du Socle
--    (`auNomDeLaSociete`) compare ces champs à la fiche du dossier. Un procès-verbal nomme sa société
--    (dénomination, identifiant unique), un relevé son titulaire, une quittance son créancier et
--    son débiteur : la pièce est au nom de la société si l'UNE des parties l'est.
--
-- 2. `ref.grille_vue` : les champs d'une grille qui portent un RÔLE de la vue « Vérifier la
--    lecture » — les soldes et les lignes d'un relevé, le quorum, l'affectation, les résolutions
--    et leurs voix d'un procès-verbal. Le résumé se range par groupe, les rangées (un rang par
--    mouvement, par résolution) par colonne. Le sens d'un solde (créditeur / débiteur) est le
--    champ qui l'accompagne.
--
-- Défauts livrés par Malica (R10), à valider : le cabinet les ajuste sans déploiement.
-- Additif : deux tables, des lignes ; rien d'existant n'est modifié.

begin;

create table if not exists ref.grille_parties (
  id               uuid primary key default gen_random_uuid(),
  pack_version_id  uuid not null references ref.jurisdiction_packs(id) on delete cascade,
  grille_code      text not null,
  champ_code       text not null,
  nature           text not null check (nature in ('nom', 'matricule')),
  fondement        text not null check (length(btrim(fondement)) > 0),
  statut           text not null check (statut in ('defaut_a_valider', 'arrete')),
  valid_from       date not null,
  valid_to         date check (valid_to is null or valid_to >= valid_from),
  unique (pack_version_id, grille_code, champ_code, valid_from)
);

comment on table ref.grille_parties is
  'Les champs d''une grille qui nomment une partie de la pièce (nom, matricule) : la pièce est au '
  'nom de la société du dossier si l''une des parties l''est. Défaut livré par Malica (R10), à valider.';

create table if not exists ref.grille_vue (
  id               uuid primary key default gen_random_uuid(),
  pack_version_id  uuid not null references ref.jurisdiction_packs(id) on delete cascade,
  grille_code      text not null,
  section          text not null check (section in ('resume', 'rangee')),
  -- Le groupe du résumé (soldes, quorum…) ; nul pour une rangée.
  groupe           text check ((section = 'resume') = (groupe is not null)),
  role             text not null check (length(btrim(role)) > 0),
  champ_code       text not null,
  -- Le champ qui dit le sens du montant (créditeur / débiteur), s'il y en a un.
  sens_champ_code  text,
  ordre            smallint not null check (ordre > 0),
  fondement        text not null check (length(btrim(fondement)) > 0),
  statut           text not null check (statut in ('defaut_a_valider', 'arrete')),
  valid_from       date not null,
  valid_to         date check (valid_to is null or valid_to >= valid_from),
  unique (pack_version_id, grille_code, section, role, valid_from)
);

comment on table ref.grille_vue is
  'Les champs d''une grille qui portent un rôle de la vue « Vérifier la lecture » : résumé par groupe, '
  'rangées par colonne. Défaut livré par Malica (R10), à valider.';

alter table ref.grille_parties enable row level security;
alter table ref.grille_parties force row level security;
revoke all on table ref.grille_parties from public, anon;
grant select on table ref.grille_parties to authenticated;
drop policy if exists ref_grille_parties_sel on ref.grille_parties;
create policy ref_grille_parties_sel on ref.grille_parties
  for select to authenticated using (true);

alter table ref.grille_vue enable row level security;
alter table ref.grille_vue force row level security;
revoke all on table ref.grille_vue from public, anon;
grant select on table ref.grille_vue to authenticated;
drop policy if exists ref_grille_vue_sel on ref.grille_vue;
create policy ref_grille_vue_sel on ref.grille_vue
  for select to authenticated using (true);

insert into ref.grille_parties
  (pack_version_id, grille_code, champ_code, nature, fondement, statut, valid_from)
select p.id, v.grille, v.champ, v.nature,
       'Le champ de la grille qui nomme une partie de la pièce (pratique des pièces du jeu mensuel 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('pv_ago', 'denomination', 'nom'),
   ('pv_ago', 'identifiant_unique', 'matricule'),
   ('releve_bancaire', 'compte_titulaire_nom', 'nom'),
   ('releve_bancaire', 'compte_titulaire_matricule_fiscal', 'matricule'),
   ('recu_quittance', 'nom_creancier', 'nom'),
   ('recu_quittance', 'nom_debiteur', 'nom'),
   ('recu_quittance', 'matricule_fiscal_creancier', 'matricule'),
   ('recu_quittance', 'matricule_fiscal_debiteur', 'matricule')
 ) as v(grille, champ, nature)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, champ_code, valid_from) do nothing;

insert into ref.grille_vue
  (pack_version_id, grille_code, section, groupe, role, champ_code, sens_champ_code, ordre,
   fondement, statut, valid_from)
select p.id, v.grille, v.section, v.groupe, v.role, v.champ, v.sens, v.ordre,
       'Le champ de la grille qui porte ce rôle dans la vue de vérification (pratique des pièces du jeu mensuel 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- Relevé de compte : les soldes, puis une ligne par mouvement.
   ('releve_bancaire', 'resume', 'soldes', 'solde_initial', 'solde_initial', 'solde_initial_sens', 1),
   ('releve_bancaire', 'resume', 'soldes', 'total_credits', 'total_credits', null, 2),
   ('releve_bancaire', 'resume', 'soldes', 'total_debits', 'total_debits', null, 3),
   ('releve_bancaire', 'resume', 'soldes', 'solde_final', 'solde_final', 'solde_final_sens', 4),
   ('releve_bancaire', 'rangee', null, 'date', 'ligne_date_operation', null, 1),
   ('releve_bancaire', 'rangee', null, 'libelle', 'ligne_libelle', null, 2),
   ('releve_bancaire', 'rangee', null, 'debit', 'ligne_debit', null, 3),
   ('releve_bancaire', 'rangee', null, 'credit', 'ligne_credit', null, 4),
   ('releve_bancaire', 'rangee', null, 'solde', 'ligne_solde_apres', null, 5),
   ('releve_bancaire', 'rangee', null, 'facture', 'ligne_lien_piece', null, 6),
   -- Procès-verbal d'AGO : le quorum, les comptes, l'affectation, puis une ligne par résolution.
   ('pv_ago', 'resume', 'quorum', 'quorum_taux', 'quorum_taux', null, 1),
   ('pv_ago', 'resume', 'quorum', 'titres_presents', 'titres_presents_representes', null, 2),
   ('pv_ago', 'resume', 'quorum', 'titres_total', 'total_titres_droit_vote', null, 3),
   ('pv_ago', 'resume', 'comptes', 'total_bilan', 'total_bilan', null, 4),
   ('pv_ago', 'resume', 'comptes', 'resultat_exercice', 'resultat_exercice', null, 5),
   ('pv_ago', 'resume', 'affectation', 'resultat_a_affecter', 'resultat_a_affecter', null, 6),
   ('pv_ago', 'resume', 'affectation', 'reserve_legale', 'dotation_reserve_legale', null, 7),
   ('pv_ago', 'resume', 'affectation', 'dividendes', 'dividendes_total', null, 8),
   ('pv_ago', 'resume', 'affectation', 'report_nouveau', 'report_a_nouveau_nouveau', null, 9),
   ('pv_ago', 'rangee', null, 'numero', 'resolution_numero', null, 1),
   ('pv_ago', 'rangee', null, 'objet', 'resolution_objet', null, 2),
   ('pv_ago', 'rangee', null, 'resultat', 'resultat', null, 3),
   ('pv_ago', 'rangee', null, 'pour', 'votes_pour', null, 4),
   ('pv_ago', 'rangee', null, 'contre', 'votes_contre', null, 5),
   ('pv_ago', 'rangee', null, 'abstentions', 'abstentions', null, 6),
   ('pv_ago', 'rangee', null, 'exclues', 'voix_exclues', null, 7)
 ) as v(grille, section, groupe, role, champ, sens, ordre)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, section, role, valid_from) do nothing;

commit;
