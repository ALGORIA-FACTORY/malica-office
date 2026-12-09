-- L'écran d'une pièce suit sa famille : carte fiscale, déclaration CNSS, PV d'AGO, relevé bancaire.
--
-- ================================================================== POURQUOI
--
-- 8 décembre 2026, maquettes validées par le dirigeant (planche A, « un écran par famille de
-- document ») : l'écran d'une pièce ne connaissait que la facture. Une carte d'identification
-- fiscale, une déclaration CNSS, un PV d'AGO, un relevé de compte s'y lisaient sous « TTC / HT /
-- TVA », avec un onglet Règlement et une carte « charges et TVA » qui n'ont aucun sens pour eux.
-- Le moteur les lit pourtant (`capture.champs_lus`, sous la grille de leur type) ; la vue de la
-- lecture (`ref.grille_vue`) ne couvrait que le PV et le relevé.
--
-- L'écran de famille est PILOTÉ PAR CETTE CONFIGURATION, pas codé par famille : ce qui fait le
-- titre, l'information clé, les onglets, ce qui se masque, et le contrôle qui s'affiche sous
-- l'information clé.
--
-- ================================================================== CE QUI CHANGE
--
--   1. `ref.grille_vue.masque` : une valeur qui se lit masquée à l'écran. Nul : en clair ; n : les
--      n derniers caractères restent visibles (« ••• 512 ») ; 0 : entièrement masquée. Le masque
--      s'applique AVANT que la valeur ne quitte le serveur (`construireLaVue`) : un numéro
--      d'affiliation, une CIN, un matricule d'assuré, un numéro de compte n'arrivent jamais en
--      clair sur l'écran de la pièce.
--   2. Deux groupes réservés du résumé, `titre` et `sous_titre` : le titre de l'écran et sa ligne
--      d'identification (« ATLAS NÉGOCE SARL », « Délivrée le … · Bureau … »).
--   3. `ref.grille_vue` pour `carte_identification_fiscale` et `declaration_cnss_trimestrielle`,
--      d'après `ref.grille_champs` ; et, pour le PV et le relevé, le titre, la ligne
--      d'identification, les décisions du PV et les frais du relevé.
--   4. `ref.grille_en_tete` pour la carte et la déclaration CNSS : la bibliothèque les nommait
--      « Émetteur non trouvé ». Aucun total : la carte n'en porte pas, et la déclaration CNSS n'a
--      pas de TTC (décision du dirigeant : pas de TTC pour ces familles).
--   5. `ref.grille_ecran` : par grille, la famille (la pastille), le groupe de l'information clé,
--      le contrôle montré dessous (`matricule` : comparé à la fiche de la société ; `fermeture` :
--      les soldes se recoupent ; `moteur` : ce que le moteur a prouvé sur le groupe clé), les
--      onglets dans l'ordre (`lecture`, `rangees`, `piece`, `suivi`, ou le code d'un groupe du
--      résumé qui a son propre onglet), et si la famille porte une échéance que le comptable pose.
--      L'échéance n'est JAMAIS calculée par Malica (décision du dirigeant, 8 décembre 2026) :
--      l'écran dit qu'elle est posée par le comptable.
--   6. `app.matricule_fige_par_les_pieces` : une carte déposée sous un autre type déclaré
--      (« Document fiscal ou social ») mais LUE comme une carte ne fige pas le matricule qu'elle
--      sert à corriger. Le type déclaré (`document_kind`) n'est pas réécrit : il reste ce que la
--      personne a dit, la bibliothèque le range par lui, et la lecture se dit à côté.
--
-- Défauts livrés par Malica (R10), à valider : le cabinet les ajuste sans déploiement. Additif :
-- aucune ligne existante n'est modifiée ni retirée. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

-- 1. Le masque d'une valeur de la vue.
alter table ref.grille_vue add column if not exists masque smallint
  check (masque is null or masque between 0 and 12);

comment on column ref.grille_vue.masque is
  'Nul : la valeur se lit en clair. n : seuls les n derniers caractères restent visibles. 0 : '
  'entièrement masquée. Le masque s''applique avant que la valeur ne quitte le serveur.';

-- 5. La configuration de l'écran d'une famille.
create table if not exists ref.grille_ecran (
  id               uuid primary key default gen_random_uuid(),
  pack_version_id  uuid not null references ref.jurisdiction_packs(id) on delete cascade,
  grille_code      text not null,
  famille          text not null check (famille in ('fiscal', 'social', 'gouvernance', 'banque')),
  -- Le groupe du résumé (`ref.grille_vue.groupe`) qui fait l'information clé.
  groupe_cle       text not null check (length(btrim(groupe_cle)) > 0),
  controle         text not null check (controle in ('matricule', 'fermeture', 'moteur')),
  onglets          text[] not null check (cardinality(onglets) between 1 and 5),
  echeance_posee   boolean not null default false,
  fondement        text not null check (length(btrim(fondement)) > 0),
  statut           text not null check (statut in ('defaut_a_valider', 'arrete')),
  valid_from       date not null,
  valid_to         date check (valid_to is null or valid_to >= valid_from),
  unique (pack_version_id, grille_code, valid_from)
);

comment on table ref.grille_ecran is
  'L''écran d''une famille de pièce : sa pastille, son information clé, le contrôle montré dessous, '
  'ses onglets, et si elle porte une échéance posée par le comptable (jamais calculée). Défaut '
  'livré par Malica (R10), à valider.';

alter table ref.grille_ecran enable row level security;
alter table ref.grille_ecran force row level security;
revoke all on table ref.grille_ecran from public, anon;
grant select on table ref.grille_ecran to authenticated;
drop policy if exists ref_grille_ecran_sel on ref.grille_ecran;
create policy ref_grille_ecran_sel on ref.grille_ecran
  for select to authenticated using (true);

-- 2 et 3. La vue de la lecture.
insert into ref.grille_vue
  (pack_version_id, grille_code, section, groupe, role, champ_code, sens_champ_code, ordre,
   masque, fondement, statut, valid_from)
select p.id, v.grille, v.section, v.groupe, v.role, v.champ, null, v.ordre, v.masque,
       'Le champ de la grille qui porte ce rôle sur l''écran de la pièce (maquettes du 8 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- Carte d'identification fiscale : la raison sociale, la délivrance, le matricule, le titulaire.
   ('carte_identification_fiscale', 'resume', 'titre', 'raison_sociale', 'raison_sociale', 1, null::smallint),
   ('carte_identification_fiscale', 'resume', 'sous_titre', 'delivree_le', 'date_delivrance', 2, null),
   ('carte_identification_fiscale', 'resume', 'sous_titre', 'bureau', 'service_emetteur', 3, null),
   ('carte_identification_fiscale', 'resume', 'matricule', 'matricule', 'matricule_fiscal_complet', 4, null),
   ('carte_identification_fiscale', 'resume', 'titulaire', 'forme_juridique', 'forme_juridique', 5, null),
   ('carte_identification_fiscale', 'resume', 'titulaire', 'activite', 'activite', 6, null),
   ('carte_identification_fiscale', 'resume', 'titulaire', 'regime_fiscal', 'regime_fiscal', 7, null),
   ('carte_identification_fiscale', 'resume', 'titulaire', 'debut_activite', 'date_debut_activite', 8, null),
   ('carte_identification_fiscale', 'resume', 'titulaire', 'adresse', 'adresse', 9, null),
   ('carte_identification_fiscale', 'resume', 'titulaire', 'nom_commercial', 'nom_commercial', 10, null),
   ('carte_identification_fiscale', 'resume', 'titulaire', 'identifiant_rne', 'identifiant_unique_rne', 11, null),
   -- Déclaration CNSS trimestrielle : la période, l'employeur (affiliation masquée), la masse
   -- salariale, la déclaration, puis une ligne par salarié (CIN et matricule d'assuré masqués).
   ('declaration_cnss_trimestrielle', 'resume', 'titre', 'trimestre', 'trimestre', 1, null),
   ('declaration_cnss_trimestrielle', 'resume', 'titre', 'annee', 'annee', 2, null),
   ('declaration_cnss_trimestrielle', 'resume', 'sous_titre', 'employeur', 'employeur_raison_sociale', 3, null),
   ('declaration_cnss_trimestrielle', 'resume', 'sous_titre', 'affiliation', 'employeur_numero_cnss', 4, 3),
   ('declaration_cnss_trimestrielle', 'resume', 'masse', 'masse_salariale', 'masse_salariale_declaree', 5, null),
   ('declaration_cnss_trimestrielle', 'resume', 'masse', 'nombre_salaries', 'nombre_salaries', 6, null),
   ('declaration_cnss_trimestrielle', 'resume', 'declaration', 'nature', 'nature_declaration', 7, null),
   ('declaration_cnss_trimestrielle', 'resume', 'declaration', 'regime_social', 'regime', 8, null),
   ('declaration_cnss_trimestrielle', 'resume', 'declaration', 'matricule_employeur', 'employeur_matricule_fiscal', 9, null),
   ('declaration_cnss_trimestrielle', 'resume', 'declaration', 'date_depot', 'date_depot', 10, null),
   ('declaration_cnss_trimestrielle', 'rangee', null, 'numero', 'ligne_ordre', 1, null),
   ('declaration_cnss_trimestrielle', 'rangee', null, 'salarie', 'ligne_nom_prenom', 2, null),
   ('declaration_cnss_trimestrielle', 'rangee', null, 'cin', 'ligne_cin', 3, 0),
   ('declaration_cnss_trimestrielle', 'rangee', null, 'matricule_assure', 'ligne_matricule_cnss', 4, 0),
   ('declaration_cnss_trimestrielle', 'rangee', null, 'salaire_trimestre', 'ligne_salaire_trimestre', 5, null),
   -- Procès-verbal d'AGO : la date de l'assemblée (pas celle de la clôture), l'exercice et le
   -- quorum, puis les décisions et les signataires.
   ('pv_ago', 'resume', 'titre', 'date_assemblee', 'date_assemblee', 10, null),
   ('pv_ago', 'resume', 'sous_titre', 'exercice', 'exercice_concerne', 11, null),
   ('pv_ago', 'resume', 'sous_titre', 'quorum', 'quorum_taux', 12, null),
   ('pv_ago', 'resume', 'decisions', 'comptes_approuves', 'comptes_approuves', 13, null),
   ('pv_ago', 'resume', 'decisions', 'quitus', 'quitus', 14, null),
   ('pv_ago', 'resume', 'decisions', 'date_paiement', 'date_mise_en_paiement', 15, null),
   ('pv_ago', 'resume', 'decisions', 'president', 'president_seance', 16, null),
   ('pv_ago', 'resume', 'decisions', 'secretaire', 'secretaire', 17, null),
   ('pv_ago', 'resume', 'decisions', 'signataires', 'signataires', 18, null),
   -- Relevé de compte : le compte (masqué), la banque et la période, puis les frais. Le RIB et
   -- l'IBAN ne sont dans aucun rôle : ils ne paraissent jamais.
   ('releve_bancaire', 'resume', 'titre', 'compte', 'compte_numero', 20, 4),
   ('releve_bancaire', 'resume', 'sous_titre', 'banque', 'banque_nom', 21, null),
   ('releve_bancaire', 'resume', 'sous_titre', 'du', 'periode_debut', 22, null),
   ('releve_bancaire', 'resume', 'sous_titre', 'au', 'periode_fin', 23, null),
   ('releve_bancaire', 'resume', 'sous_titre', 'devise', 'compte_devise', 24, null),
   ('releve_bancaire', 'resume', 'frais', 'commissions', 'commission_plus_fort_decouvert', 25, null),
   ('releve_bancaire', 'resume', 'frais', 'interets_debiteurs', 'interets_debiteurs', 26, null),
   ('releve_bancaire', 'resume', 'frais', 'tva_commissions', 'tva_sur_commissions', 27, null),
   ('releve_bancaire', 'resume', 'frais', 'retenue_interets', 'retenue_source_interets', 28, null),
   ('releve_bancaire', 'resume', 'frais', 'recap_commissions', 'recap_annuel_commissions', 29, null)
 ) as v(grille, section, groupe, role, champ, ordre, masque)
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.grilles g join ref.grille_champs c on c.grille_id = g.id
                where g.pack_version_id = p.id and g.code = v.grille and c.code = v.champ)
on conflict (pack_version_id, grille_code, section, role, valid_from) do nothing;

-- 4. L'en-tête de la carte et de la déclaration CNSS (ce que la bibliothèque nomme).
insert into ref.grille_en_tete
  (pack_version_id, grille_code, role, champ_code, ordre, fondement, statut, valid_from)
select p.id, v.grille, v.role, v.champ, v.ordre,
       'Le champ de la grille qui nomme la pièce dans la bibliothèque (maquettes du 8 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('carte_identification_fiscale', 'emetteur', 'raison_sociale', 1),
   ('carte_identification_fiscale', 'date', 'date_delivrance', 1),
   ('declaration_cnss_trimestrielle', 'emetteur', 'employeur_raison_sociale', 1),
   ('declaration_cnss_trimestrielle', 'date', 'date_depot', 1)
 ) as v(grille, role, champ, ordre)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, role, ordre, valid_from) do nothing;

-- 5. L'écran de chaque famille.
insert into ref.grille_ecran
  (pack_version_id, grille_code, famille, groupe_cle, controle, onglets, echeance_posee,
   fondement, statut, valid_from)
select p.id, v.grille, v.famille, v.cle, v.controle, v.onglets, v.echeance,
       'Maquettes validées par le dirigeant le 8 décembre 2026 (planche A, un écran par famille).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('carte_identification_fiscale', 'fiscal', 'matricule', 'matricule',
    array['lecture', 'piece', 'suivi'], false),
   ('declaration_cnss_trimestrielle', 'social', 'masse', 'moteur',
    array['lecture', 'rangees', 'piece', 'suivi'], true),
   ('pv_ago', 'gouvernance', 'affectation', 'moteur',
    array['rangees', 'lecture', 'piece', 'suivi'], false),
   ('releve_bancaire', 'banque', 'soldes', 'fermeture',
    array['rangees', 'frais', 'piece', 'suivi'], false)
 ) as v(grille, famille, cle, controle, onglets, echeance)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, valid_from) do nothing;

-- 6. Une carte lue comme telle ne fige pas le matricule qu'elle corrige.
create or replace function app.matricule_fige_par_les_pieces(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from capture.pieces p
     where p.tenant_id = p_org
       and p.document_kind is distinct from 'carte_identification_fiscale'
       and (select l.grille_code from capture.champs_lus l
             where l.piece_id = p.id
             order by l.created_at desc limit 1)
           is distinct from 'carte_identification_fiscale'
  )
$$;

comment on function app.matricule_fige_par_les_pieces(uuid) is
  'Vrai si la société a reçu une pièce autre que sa carte d''identification fiscale (déclarée ou lue '
  'comme telle) : son dirigeant ne corrige plus le matricule.';

do $$
declare
  v_manque text;
begin
  -- Le groupe clé de chaque écran existe dans la vue de sa grille.
  select e.grille_code into v_manque
    from ref.grille_ecran e
   where not exists (select 1 from ref.grille_vue v
                      where v.pack_version_id = e.pack_version_id
                        and v.grille_code = e.grille_code and v.groupe = e.groupe_cle)
   limit 1;
  if v_manque is not null then
    raise exception 'écran de famille : le groupe clé de % n''est pas dans sa vue', v_manque;
  end if;
  -- Un onglet est un onglet connu, ou un groupe du résumé de la grille.
  select e.grille_code || '.' || o into v_manque
    from ref.grille_ecran e cross join unnest(e.onglets) o
   where o not in ('lecture', 'rangees', 'piece', 'suivi')
     and not exists (select 1 from ref.grille_vue v
                      where v.pack_version_id = e.pack_version_id
                        and v.grille_code = e.grille_code and v.groupe = o)
   limit 1;
  if v_manque is not null then
    raise exception 'écran de famille : l''onglet % n''est ni connu ni un groupe de la vue', v_manque;
  end if;
end $$;

commit;
