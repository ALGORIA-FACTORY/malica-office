-- La quittance d'une facture et le relevé nomment leurs parties.
--
-- 1. Les repères de la grille `recu_quittance` étaient ceux d'une quittance de LOYER : « Reçu de »
--    nommait le BAILLEUR, alors qu'une quittance de vente imprime « Reçu de : <client> » et le nom
--    du créancier en tête. Le repère « Reçu de » passe du créancier au débiteur ; « QUITTANCE N° »
--    et « Objet » s'ajoutent. Mesuré au banc (jeu fictif, PDF) : noms et numéro, 0/20 -> 15/20 et
--    20/20. Les anciens repères restent (quittance de loyer) : seul « Reçu de » change de champ.
-- 2. Des motifs de plus (`ref.grille_motifs`) pour le relevé : l'agence, son code, son téléphone,
--    le RIB imprimé, la mention de réclamation. Le nom du débiteur d'une quittance n'a PAS de motif :
--    dans l'ordre de lecture il suit l'adresse du créancier (deux colonnes), et une expression
--    régulière ne sépare pas l'adresse du nom sans la géométrie — INCERTAIN, laissé au moteur.
--
-- 3. Trois preuves que le moteur et le lecteur évaluent (jusqu'ici mesurées sur une base de travail) :
--    E01 de la quittance (les parties : créancier et débiteur, par leur matricule et leur nom, le
--    dossier plaçant le sens) ; P06x et P10x du procès-verbal (le résultat à affecter = bénéfice +
--    report ; le nouveau report = à affecter − réserve légale − dividendes), et les deux repères
--    du PV qui les nourrissent (« Résultat à affecter », « Bénéfice de l'exercice »).
--
-- Additif et idempotent : des mises à jour gardées par la valeur attendue, des lignes `on conflict`.

begin;

update ref.grille_champs c
   set reperes_fr = array['Bailleur', 'Propriétaire', 'Créancier']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'recu_quittance' and c.code = 'nom_creancier'
   and c.reperes_fr = array['Reçu de', 'Bailleur', 'Propriétaire']::text[];

update ref.grille_champs c
   set reperes_fr = array['Reçu de', 'Reçu de M.', 'Locataire']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'recu_quittance' and c.code = 'nom_debiteur'
   and c.reperes_fr = array['Reçu de M.', 'Locataire']::text[];

update ref.grille_champs c
   set reperes_fr = array['QUITTANCE N°', 'N°']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'recu_quittance' and c.code = 'numero_recu'
   and c.reperes_fr = array['N°']::text[];

update ref.grille_champs c
   set reperes_fr = array['Pour', 'En règlement de', 'Objet']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'recu_quittance' and c.code = 'objet_paiement'
   and c.reperes_fr = array['Pour', 'En règlement de']::text[];

update ref.grille_champs c
   set reperes_fr = array['Résultat à affecter']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'pv_ago' and c.code = 'resultat_a_affecter'
   and c.reperes_fr = array['Résultat de l''exercice']::text[];

update ref.grille_champs c
   set reperes_fr = array['Bénéfice de l''exercice', 'faisant ressortir un bénéfice', 'bénéfice net de', 'une perte de']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'pv_ago' and c.code = 'resultat_exercice'
   and c.reperes_fr = array['faisant ressortir un bénéfice', 'une perte de']::text[];

insert into ref.grille_preuves (grille_id, code, regle, genre, expression, statut, variante)
select g.id, v.code, v.regle, 'arithmetique', v.expression::jsonb, 'defaut_a_valider', null
  from ref.grilles g
 cross join (values
   ('P06x', 'Affectation : résultat à affecter = résultat de l''exercice + report à nouveau antérieur — ajouté par Malica',
    '{"op": "somme", "total": "resultat_a_affecter", "parties": ["resultat_exercice", "report_a_nouveau_anterieur"]}'),
   ('P10x', 'Affectation : nouveau report = résultat à affecter − réserve légale − dividendes (facultatifs, jamais devinés) — ajouté par Malica',
    '{"op": "somme", "total": "report_a_nouveau_nouveau", "parties": ["resultat_a_affecter", "-dotation_reserve_legale?", "-dividendes_total?"]}')
 ) as v(code, regle, expression)
 where g.code = 'pv_ago'
   and not exists (select 1 from ref.grille_preuves x where x.grille_id = g.id and x.code = v.code);

insert into ref.grille_preuves (grille_id, code, regle, genre, expression, statut, variante)
select g.id, 'E01',
       'Parties de la quittance : le créancier et le débiteur, chacun par son matricule et son nom ; le dossier place le sens — ajouté par Malica',
       'arithmetique',
       '{"op": "parties", "client": "matricule_fiscal_debiteur", "numero": "numero_recu", "emetteur": "matricule_fiscal_creancier", "nom_client": "nom_debiteur", "nom_emetteur": "nom_creancier"}'::jsonb,
       'defaut_a_valider', null
  from ref.grilles g
 where g.code = 'recu_quittance'
   and not exists (select 1 from ref.grille_preuves x where x.grille_id = g.id and x.code = 'E01');

insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, fondement, statut, valid_from)
select p.id, m.grille, m.ordre, m.motif, false, '{}'::jsonb,
       'Phrase imprimée des pièces du jeu mensuel 2026 (fictives) ; une autre rédaction n''est pas lue.',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('releve_bancaire', 8, $m$code agence\s+(?<banque_agence_code>\d+)$m$),
   ('releve_bancaire', 9, $m$(?<banque_agence_nom>Agence [\p{L} '’-]+?)\s+—\s+code agence$m$),
   ('releve_bancaire', 10, $m$T[ée]l\.\s*(?<banque_agence_telephone>\d[\d ]*?)\s+—\s+BIC$m$),
   ('releve_bancaire', 11, $m$RIB\s*:\s*(?<compte_rib>\d[\d ]*?)\s+Devise$m$),
   ('releve_bancaire', 12, $m$(?<mention_reclamation>Toute r[ée]clamation[^.]*\.)$m$)
 ) as m(grille, ordre, motif)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, ordre, valid_from) do nothing;

commit;
