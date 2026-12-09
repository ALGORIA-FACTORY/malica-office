-- Chaque pièce lue hors facture a son écran : statuts, extrait RNE, attestation d'affiliation CNSS,
-- contrat, bail, reçu — et la pièce lue sans grille.
--
-- ================================================================== POURQUOI
--
-- Audit des écrans par type de document (9 décembre 2026, vraie application, pièces fictives) : six
-- types sont bien lus en base (`capture.champs_lus`, sous la grille de leur type, depuis
-- `20261231661800`), mais n'avaient ni `ref.grille_vue` ni `ref.grille_ecran`. `capture.vueDeLaLecture`
-- rendait donc `null`, et l'écran de la pièce retombait sur celui de la facture : « TND TTC »,
-- « Base HT », « TVA », « n'a pas pu être lue… ni dans votre TVA », « Indiquer la date », et aucun des
-- champs lus. Une pièce lue sans grille (type non reconnu) y retombait aussi, sans rien dire.
--
-- Règle du dirigeant : un document hors facture se LIT, pour enrichir la base. Pas de TVA, pas de
-- HT ni de TTC, pas d'échéance calculée. Chaque champ montre sa valeur lue et sa citation, ou « je
-- n'ai pas lu ».
--
-- ================================================================== CE QUI CHANGE
--
-- Le mécanisme est celui de `20261231661100` (l'écran d'une pièce suit sa famille), étendu EN
-- DONNÉES. Aucun écran n'est écrit par type.
--
--   1. `ref.grille_ecran.famille` admet `juridique` (statuts, extrait RNE), `contrat` (contrat,
--      bail), `reglement` (reçu) et `non_reconnu` (lue sans grille).
--   2. `ref.grille_ecran.controle` admet `type` : le contrôle montré est la question du type, que
--      la personne tranche (« Je n'ai pas reconnu ce document »). Un tel écran n'a pas de groupe
--      clé : rien n'est affirmé.
--   3. `ref.grille_vue` pour les six grilles : la tête (`titre`, `sous_titre`), l'information clé,
--      puis les groupes de l'onglet Lecture. Aucun champ de TVA, de HT ni de TTC n'y figure.
--   4. `ref.grille_en_tete` : le contrat nomme sa partie dans la bibliothèque (il n'avait que sa
--      date).
--   5. `ref.grille_ecran` pour les six grilles, et pour la grille réservée `sans_grille` : la
--      pièce que ni un titre ni une déclaration n'a désignée (`20261231661810`). Ses onglets sont la
--      pièce et son suivi ; son contrôle est la question du type.
--   6. `ref.grille_parties` : le nom du client sur la facture (`nom_client`). Sur une facture de
--      VENTE, l'écran nomme le client, pas la société elle-même (`capture.dossier`). La liste des
--      pièces typées (`titulaire-des-pieces.ts`) ne lit pas la grille facture : rien n'y change.
--
-- Défauts livrés par Malica (R10), à valider : le cabinet les ajuste sans déploiement. Additif :
-- aucune ligne existante n'est modifiée ni retirée. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

-- 1 et 2. Les familles, le contrôle `type`, et un groupe clé facultatif pour lui seul.
alter table ref.grille_ecran drop constraint if exists grille_ecran_famille_check;
alter table ref.grille_ecran add constraint grille_ecran_famille_check
  check (famille in ('fiscal', 'social', 'gouvernance', 'banque', 'juridique', 'contrat',
                     'reglement', 'non_reconnu'));

alter table ref.grille_ecran drop constraint if exists grille_ecran_controle_check;
alter table ref.grille_ecran add constraint grille_ecran_controle_check
  check (controle in ('matricule', 'fermeture', 'moteur', 'type'));

alter table ref.grille_ecran alter column groupe_cle drop not null;
alter table ref.grille_ecran drop constraint if exists grille_ecran_groupe_cle_selon_controle;
alter table ref.grille_ecran add constraint grille_ecran_groupe_cle_selon_controle
  check ((groupe_cle is null) = (controle = 'type'));

comment on column ref.grille_ecran.groupe_cle is
  'Le groupe du résumé (`ref.grille_vue.groupe`) qui fait l''information clé. Nul pour le seul '
  'contrôle `type` : la pièce n''est pas reconnue, rien n''est affirmé.';

-- 3. La vue de la lecture des six grilles.
insert into ref.grille_vue
  (pack_version_id, grille_code, section, groupe, role, champ_code, sens_champ_code, ordre,
   masque, fondement, statut, valid_from)
select p.id, v.grille, 'resume', v.groupe, v.role, v.champ, null, v.ordre, v.masque,
       'Le champ de la grille qui porte ce rôle sur l''écran de la pièce, en lecture seule '
       '(audit des écrans par type de document, 9 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- Statuts : la dénomination, l'acte, le capital, puis la société.
   ('statuts', 'titre', 'denomination', 'denomination', 1, null::smallint),
   ('statuts', 'sous_titre', 'acte_du', 'date_acte', 2, null),
   ('statuts', 'sous_titre', 'lieu', 'lieu_acte', 3, null),
   ('statuts', 'capital', 'capital', 'capital_montant', 4, null),
   ('statuts', 'capital', 'nombre_titres', 'nombre_titres', 5, null),
   ('statuts', 'capital', 'valeur_nominale', 'valeur_nominale', 6, null),
   ('statuts', 'societe', 'forme_juridique', 'forme_juridique', 7, null),
   ('statuts', 'societe', 'objet_social', 'objet_social', 8, null),
   ('statuts', 'societe', 'siege', 'siege_social', 9, null),
   ('statuts', 'societe', 'duree_annees', 'duree_annees', 10, null),
   ('statuts', 'societe', 'exercice_cloture', 'exercice_cloture', 11, null),
   ('statuts', 'societe', 'gerants', 'gerants_designes', 12, null),
   -- Extrait du RNE : la dénomination, l'extrait, l'identifiant unique, puis la société.
   ('extrait_rne', 'titre', 'denomination', 'denomination', 1, null),
   ('extrait_rne', 'sous_titre', 'delivree_le', 'date_delivrance', 2, null),
   ('extrait_rne', 'sous_titre', 'numero_extrait', 'numero_extrait', 3, null),
   ('extrait_rne', 'identifiant', 'identifiant_rne', 'identifiant_unique', 4, null),
   ('extrait_rne', 'identifiant', 'statut_entreprise', 'statut_entreprise', 5, null),
   ('extrait_rne', 'societe', 'forme_juridique', 'forme_juridique', 6, null),
   ('extrait_rne', 'societe', 'capital', 'capital', 7, null),
   ('extrait_rne', 'societe', 'siege', 'siege', 8, null),
   ('extrait_rne', 'societe', 'activite', 'activite_principale', 9, null),
   ('extrait_rne', 'societe', 'immatriculee_le', 'date_immatriculation', 10, null),
   ('extrait_rne', 'societe', 'matricule', 'matricule_fiscal', 11, null),
   ('extrait_rne', 'societe', 'nom_commercial', 'nom_commercial_enseigne', 12, null),
   ('extrait_rne', 'dirigeant', 'dirigeant', 'dirigeant_nom', 13, null),
   ('extrait_rne', 'dirigeant', 'qualite', 'dirigeant_qualite', 14, null),
   -- Attestation d'affiliation CNSS : l'employeur, l'affiliation (numéro masqué, comme sur la
   -- déclaration trimestrielle), puis le titulaire.
   ('certificat_affiliation_cnss', 'titre', 'raison_sociale', 'employeur_raison_sociale', 1, null),
   ('certificat_affiliation_cnss', 'sous_titre', 'delivree_le', 'date_cachet', 2, null),
   ('certificat_affiliation_cnss', 'sous_titre', 'bureau_cnss', 'bureau_cnss', 3, null),
   ('certificat_affiliation_cnss', 'affiliation', 'affiliation', 'employeur_numero_cnss', 4, 3),
   ('certificat_affiliation_cnss', 'affiliation', 'affiliee_le', 'date_affiliation', 5, null),
   ('certificat_affiliation_cnss', 'titulaire', 'matricule', 'employeur_matricule_fiscal', 6, null),
   ('certificat_affiliation_cnss', 'titulaire', 'activite', 'activite', 7, null),
   ('certificat_affiliation_cnss', 'titulaire', 'adresse', 'employeur_adresse', 8, null),
   ('certificat_affiliation_cnss', 'titulaire', 'regime_social', 'regime', 9, null),
   ('certificat_affiliation_cnss', 'titulaire', 'numero_document', 'numero_document', 10, null),
   -- Contrat commercial ou de prestation : l'intitulé, la signature, les conditions, puis les
   -- clauses et la partie.
   ('contrat_commercial', 'titre', 'intitule', 'intitule', 1, null),
   ('contrat_commercial', 'sous_titre', 'signe_le', 'date_signature', 2, null),
   ('contrat_commercial', 'sous_titre', 'lieu', 'lieu_signature', 3, null),
   ('contrat_commercial', 'conditions', 'prix', 'prix_montant', 4, null),
   ('contrat_commercial', 'conditions', 'duree', 'duree', 5, null),
   ('contrat_commercial', 'conditions', 'effet', 'date_effet', 6, null),
   ('contrat_commercial', 'clauses', 'objet', 'objet', 7, null),
   ('contrat_commercial', 'clauses', 'modalites_paiement', 'modalites_paiement', 8, null),
   ('contrat_commercial', 'clauses', 'renouvellement', 'renouvellement', 9, null),
   ('contrat_commercial', 'clauses', 'resiliation', 'resiliation', 10, null),
   ('contrat_commercial', 'parties', 'partie', 'partie_denomination', 11, null),
   ('contrat_commercial', 'parties', 'role_partie', 'partie_role', 12, null),
   ('contrat_commercial', 'parties', 'representant', 'partie_representant', 13, null),
   -- Bail commercial : le local, la signature et le bailleur, le loyer, puis les parties et le
   -- local.
   ('bail_commercial', 'titre', 'local', 'adresse_local', 1, null),
   ('bail_commercial', 'sous_titre', 'signe_le', 'date_signature', 2, null),
   ('bail_commercial', 'sous_titre', 'bailleur', 'bailleur_identite', 3, null),
   ('bail_commercial', 'loyer', 'loyer', 'loyer_montant', 4, null),
   ('bail_commercial', 'loyer', 'periodicite', 'periodicite', 5, null),
   ('bail_commercial', 'loyer', 'duree', 'duree', 6, null),
   ('bail_commercial', 'loyer', 'effet', 'date_effet', 7, null),
   ('bail_commercial', 'parties', 'preneur', 'preneur_identite', 8, null),
   ('bail_commercial', 'parties', 'matricule_bailleur', 'bailleur_matricule_fiscal', 9, null),
   ('bail_commercial', 'local', 'destination', 'destination', 10, null),
   ('bail_commercial', 'local', 'description_local', 'description_local', 11, null),
   ('bail_commercial', 'local', 'depot_garantie', 'depot_garantie', 12, null),
   -- Reçu ou quittance : qui a reçu, quand, le montant reçu, puis le détail et les parties. La TVA
   -- imprimée n'est pas un rôle de l'écran (règle du dirigeant : pas de TVA hors facture).
   ('recu_quittance', 'titre', 'creancier', 'nom_creancier', 1, null),
   ('recu_quittance', 'sous_titre', 'paye_le', 'date_paiement', 2, null),
   ('recu_quittance', 'sous_titre', 'numero_recu', 'numero_recu', 3, null),
   ('recu_quittance', 'montant', 'montant_recu', 'montant_recu', 4, null),
   ('recu_quittance', 'detail', 'objet', 'objet_paiement', 5, null),
   ('recu_quittance', 'detail', 'periode', 'periode_loyer', 6, null),
   ('recu_quittance', 'detail', 'loyer', 'montant_loyer_principal', 7, null),
   ('recu_quittance', 'detail', 'charges', 'charges', 8, null),
   ('recu_quittance', 'detail', 'retenue_loyer', 'retenue_source_loyer', 9, null),
   ('recu_quittance', 'detail', 'mode_reglement', 'mode_reglement', 10, null),
   ('recu_quittance', 'parties', 'debiteur', 'nom_debiteur', 11, null),
   ('recu_quittance', 'parties', 'matricule_creancier', 'matricule_fiscal_creancier', 12, null),
   ('recu_quittance', 'parties', 'matricule_debiteur', 'matricule_fiscal_debiteur', 13, null)
 ) as v(grille, groupe, role, champ, ordre, masque)
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.grilles g where g.pack_version_id = p.id and g.code = v.grille)
on conflict (pack_version_id, grille_code, section, role, valid_from) do nothing;

-- 4. Le contrat nomme sa partie dans la bibliothèque.
insert into ref.grille_en_tete
  (pack_version_id, grille_code, role, champ_code, ordre, fondement, statut, valid_from)
select p.id, 'contrat_commercial', 'emetteur', 'partie_denomination', 1,
       'Le champ de la grille qui nomme la pièce dans la bibliothèque (audit du 9 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.grilles g
                where g.pack_version_id = p.id and g.code = 'contrat_commercial')
on conflict (pack_version_id, grille_code, role, ordre, valid_from) do nothing;

-- 5. L'écran de chaque grille, et celui de la pièce lue sans grille.
insert into ref.grille_ecran
  (pack_version_id, grille_code, famille, groupe_cle, controle, onglets, echeance_posee,
   fondement, statut, valid_from)
select p.id, v.grille, v.famille, v.cle, v.controle, v.onglets, false,
       'Lecture seule, sans TVA ni échéance (règle du dirigeant ; audit des écrans par type de '
       'document, 9 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('statuts', 'juridique', 'capital', 'moteur', array['lecture', 'piece', 'suivi']),
   ('extrait_rne', 'juridique', 'identifiant', 'moteur', array['lecture', 'piece', 'suivi']),
   ('certificat_affiliation_cnss', 'social', 'affiliation', 'moteur',
    array['lecture', 'piece', 'suivi']),
   ('contrat_commercial', 'contrat', 'conditions', 'moteur', array['lecture', 'piece', 'suivi']),
   ('bail_commercial', 'contrat', 'loyer', 'moteur', array['lecture', 'piece', 'suivi']),
   ('recu_quittance', 'reglement', 'montant', 'moteur', array['lecture', 'piece', 'suivi']),
   ('sans_grille', 'non_reconnu', null, 'type', array['piece', 'suivi'])
 ) as v(grille, famille, cle, controle, onglets)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, valid_from) do nothing;

-- 6. Le nom du client sur la facture : l'écran d'une vente le nomme.
insert into ref.grille_parties
  (pack_version_id, grille_code, champ_code, nature, fondement, statut, valid_from)
select p.id, 'facture', 'nom_client', 'nom',
       'Le champ qui nomme le client de la facture : sur une vente, l''écran le nomme '
       '(audit du 9 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.grilles g join ref.grille_champs c on c.grille_id = g.id
                where g.pack_version_id = p.id and g.code = 'facture' and c.code = 'nom_client')
on conflict (pack_version_id, grille_code, champ_code, valid_from) do nothing;

do $$
declare
  v_manque text;
begin
  -- Chaque rôle de la vue nomme un champ de sa grille (aucune ligne silencieusement perdue).
  select v.grille_code || '.' || v.champ_code into v_manque
    from ref.grille_vue v
   where not exists (select 1 from ref.grilles g join ref.grille_champs c on c.grille_id = g.id
                      where g.pack_version_id = v.pack_version_id and g.code = v.grille_code
                        and c.code = v.champ_code)
   limit 1;
  if v_manque is not null then
    raise exception 'vue de la lecture : le champ % n''est pas dans sa grille', v_manque;
  end if;
  -- Le groupe clé de chaque écran existe dans la vue de sa grille.
  select e.grille_code into v_manque
    from ref.grille_ecran e
   where e.groupe_cle is not null
     and not exists (select 1 from ref.grille_vue v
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
