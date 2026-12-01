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
