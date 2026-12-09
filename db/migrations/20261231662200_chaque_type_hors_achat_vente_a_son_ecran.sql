-- Chaque type hors achat et vente a son écran : les 56 grilles qui retombaient sur l'écran d'une
-- facture prennent l'écran sobre de leur famille.
--
-- ================================================================== POURQUOI
--
-- Recette du dirigeant (9 décembre 2026, 21 h 08) : « complète tous les écrans, ne zappe rien ».
-- Inventaire de la base : 66 grilles sur 77 n'avaient pas de `ref.grille_ecran`. Une pièce lue
-- sous l'une d'elles (bulletin de paie, PV d'AGE, déclaration mensuelle, chèque, bilan…) prenait
-- l'écran d'une facture : TTC, HT, TVA, « Indiquer la date ».
--
-- ================================================================== CE QUI CHANGE
--
-- Même mécanisme que `20261231662000`, EN DONNÉES : aucun écran n'est écrit par type.
--
--   1. Les familles `tresorerie`, `comptable`, `patrimoine` et `douane` rejoignent les familles
--      admises.
--   2. Les dix grilles d'Achats et ventes (facture, avoir, bons, devis, note de frais, ticket) et
--      la facture d'acquisition d'une immobilisation GARDENT l'écran de la facture : de l'argent
--      y bouge et le moteur y contrôle la TVA (décision du dirigeant, 9 décembre 2026, 14 h 53).
--   3. Les 56 autres prennent l'écran sobre : l'aperçu, le type, la note, les gestes, le suivi.
--      Aucune date, aucun champ. Tout reste lu en base pour l'IA ; rien de la lecture ne change.
--   4. Là où de l'argent bouge hors facture (chèque, virement, avis de débit ou de crédit,
--      effet, ticket TPE, quittance, acompte, récépissé CNSS, solde de tout compte, bulletin de
--      paie), l'écran porte un seul montant : il ne paraît que PROUVÉ par le moteur, sinon « À
--      vérifier sur la pièce » (règle déjà tenue par l'écran, `montantAVerifier`).
--
-- Défauts livrés par Malica (R10), à valider : le cabinet les ajuste sans déploiement. Additif :
-- aucune ligne existante n'est modifiée ni retirée. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

-- 1. Les familles admises.
alter table ref.grille_ecran drop constraint if exists grille_ecran_famille_check;
alter table ref.grille_ecran add constraint grille_ecran_famille_check
  check (famille in ('fiscal', 'social', 'gouvernance', 'banque', 'juridique', 'contrat',
                     'reglement', 'non_reconnu', 'tresorerie', 'comptable', 'patrimoine',
                     'douane'));

-- 4. Le seul montant d'une pièce où de l'argent bouge, montré prouvé ou « à vérifier ».
insert into ref.grille_vue
  (pack_version_id, grille_code, section, groupe, role, champ_code, sens_champ_code, ordre,
   masque, fondement, statut, valid_from)
select p.id, v.grille, 'resume', 'montant', v.role, v.champ, null, 1, null::smallint,
       'Le montant d''une pièce où de l''argent bouge, montré seulement prouvé par le moteur '
       '(recette du 9 décembre 2026 : tous les types ont leur écran).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('acompte_provisionnel', 'net_a_payer', 'net_a_payer'),
   ('quittance_paiement', 'montant_paye', 'total_paye'),
   ('recepisse_quittance_cnss', 'montant_paye', 'montant_total_paye'),
   ('recu_solde_tout_compte', 'montant', 'montant_total'),
   ('bulletin_paie', 'net_a_payer', 'net_a_payer'),
   ('cheque', 'montant', 'montant_chiffres'),
   ('virement', 'montant', 'montant'),
   ('avis_credit', 'montant', 'montant_net'),
   ('avis_debit', 'montant', 'montant_net'),
   ('billet_ordre', 'montant', 'montant'),
   ('lettre_change', 'montant', 'montant'),
   ('ticket_tpe', 'montant', 'montant')
 ) as v(grille, role, champ)
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.grilles g where g.pack_version_id = p.id and g.code = v.grille)
on conflict (pack_version_id, grille_code, section, role, valid_from) do nothing;

-- 2 et 3. L'écran sobre de chaque grille hors achat et vente.
insert into ref.grille_ecran
  (pack_version_id, grille_code, famille, groupe_cle, controle, onglets, echeance_posee,
   fondement, statut, valid_from)
select p.id, v.grille, v.famille,
       case when exists (select 1 from ref.grille_vue x
                          where x.pack_version_id = p.id and x.grille_code = v.grille
                            and x.groupe = 'montant')
            then 'montant' end,
       'moteur', array['piece', 'suivi'], false,
       'Lecture seule, sans TVA ni échéance ; un montant seulement prouvé (recette du '
       '9 décembre 2026 : tous les types ont leur écran).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- Fiscal
   ('acompte_provisionnel', 'fiscal'),
   ('arrete_taxation_office', 'fiscal'),
   ('attestation_exoneration_non_retenue', 'fiscal'),
   ('attestation_situation_fiscale', 'fiscal'),
   ('attestation_suspension_tva', 'fiscal'),
   ('avis_verification', 'fiscal'),
   ('certificat_retenue_source', 'fiscal'),
   ('declaration_annuelle_is_irpp', 'fiscal'),
   ('declaration_employeur', 'fiscal'),
   ('declaration_mensuelle', 'fiscal'),
   ('notification_resultats_verification', 'fiscal'),
   ('quittance_paiement', 'fiscal'),
   ('vignette', 'fiscal'),
   -- Social
   ('attestation_salaire', 'social'),
   ('attestation_travail', 'social'),
   ('bulletin_paie', 'social'),
   ('recepisse_quittance_cnss', 'social'),
   ('recu_solde_tout_compte', 'social'),
   ('registre_personnel', 'social'),
   -- Contrats (de travail compris : ils se lisent comme un contrat)
   ('contrat_cdd', 'contrat'),
   ('contrat_cdi', 'contrat'),
   ('contrat_insertion_civp', 'contrat'),
   ('contrat_acquisition_immobilisation', 'contrat'),
   ('contrat_assurance', 'contrat'),
   ('contrat_leasing', 'contrat'),
   -- Gouvernance
   ('decision_associe_unique', 'gouvernance'),
   ('decision_gerant', 'gouvernance'),
   ('feuille_presence', 'gouvernance'),
   ('procuration', 'gouvernance'),
   ('pv_age', 'gouvernance'),
   ('pv_conseil_administration', 'gouvernance'),
   ('rapport_cac', 'gouvernance'),
   ('rapport_gestion', 'gouvernance'),
   -- Trésorerie
   ('avis_credit', 'tresorerie'),
   ('avis_debit', 'tresorerie'),
   ('billet_ordre', 'tresorerie'),
   ('cheque', 'tresorerie'),
   ('echeancier_leasing', 'tresorerie'),
   ('lettre_change', 'tresorerie'),
   ('tableau_amortissement_emprunt', 'tresorerie'),
   ('ticket_tpe', 'tresorerie'),
   ('virement', 'tresorerie'),
   -- Comptabilité
   ('balance_tiers', 'comptable'),
   ('bilan', 'comptable'),
   ('etat_flux_tresorerie', 'comptable'),
   ('etat_resultat', 'comptable'),
   ('grand_livre_tiers', 'comptable'),
   ('notes_etats_financiers', 'comptable'),
   -- Patrimoine
   ('avis_echeance_assurance', 'patrimoine'),
   ('carte_grise', 'patrimoine'),
   ('fiche_immobilisation', 'patrimoine'),
   ('pv_inventaire_stocks', 'patrimoine'),
   -- Douane
   ('certificat_origine', 'douane'),
   ('declaration_douane_export', 'douane'),
   ('declaration_douane_import', 'douane'),
   ('document_dedouanement', 'douane')
 ) as v(grille, famille)
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.grilles g where g.pack_version_id = p.id and g.code = v.grille)
on conflict (pack_version_id, grille_code, valid_from) do nothing;

do $$
declare
  v_manque text;
begin
  -- Chaque rôle de la vue nomme un champ de sa grille.
  select v.grille_code || '.' || v.champ_code into v_manque
    from ref.grille_vue v
   where not exists (select 1 from ref.grilles g join ref.grille_champs c on c.grille_id = g.id
                      where g.pack_version_id = v.pack_version_id and g.code = v.grille_code
                        and c.code = v.champ_code)
   limit 1;
  if v_manque is not null then
    raise exception 'vue de la lecture : le champ % n''est pas dans sa grille', v_manque;
  end if;
  -- Hors Achats et ventes (et la facture d'acquisition, qui reste une facture), plus aucune
  -- grille sans écran : une grille ajoutée sans écran échoue ici, au lieu de retomber en silence
  -- sur l'écran d'une facture.
  select g.code into v_manque
    from ref.grilles g
   where g.famille <> 'Achats et ventes'
     and g.code <> 'facture_acquisition_immobilisation'
     and not exists (select 1 from ref.grille_ecran e
                      where e.pack_version_id = g.pack_version_id and e.grille_code = g.code)
   limit 1;
  if v_manque is not null then
    raise exception 'écran de famille : la grille % n''a pas d''écran', v_manque;
  end if;
end $$;

commit;
