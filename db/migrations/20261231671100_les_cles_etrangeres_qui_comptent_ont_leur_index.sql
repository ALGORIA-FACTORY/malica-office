-- Les treize clés étrangères qui comptent reçoivent leur index (audit de la base du
-- 16 décembre 2026, contrôle 2 ; arbitrage du dirigeant : les seules prioritaires).
--
-- Une clé étrangère sans index menant par ses colonnes fait parcourir la table
-- enfant entière, sous le verrou de la suppression ou de la mise à jour du parent :
-- en cascade, pour effacer ; en `restrict` ou `no action`, pour vérifier qu'aucune
-- ligne ne la nomme plus. Relevé sur la base migrée : 77 clés sans index servant
-- (un index partiel « la colonne n'est pas nulle » sert : la recherche par égalité
-- l'implique). Les 64 autres pointent le référentiel ou une colonne `decide_par`,
-- dont le parent ne se supprime pas : leur index coûterait à chaque écriture pour
-- ne servir à rien. Elles restent sans index, exprès.
--
--   cascade   collab.assignments(collaborator_id)          → auth.users
--             collab.push_devices(user_id)                 → auth.users
--             collab.assignments(cabinet_tenant_id)        → identity.organizations
--             banque.lettrage_etat(tenant_id)              → identity.organizations
--             (les quatre dettes « lot D » de verrous/integrite-de-la-base.json :
--             leur seul index était partiel sur `active`, qui ignore les lignes
--             qu'on efface aussi)
--   restrict  facturation.acces_descentes(tenant_id)       → identity.organizations
--             facturation.acces(fin_demandee_motif)        → ref.fin_motifs
--   no action capture.conformite(cabinet_id), facturation.blocages(societe),
--             facturation.montees_demandees(par_societe), identity.droits_regles
--             (tenant_id), identity.invitations(pour_cabinet), identity.organizations
--             (amenee_par)                                 → identity.organizations
--             collab.classements_papier(piece_id)          → capture.pieces
--
-- Une colonne qui peut être nulle reçoit un index partiel `where … is not null` :
-- la recherche de la clé n'en a pas besoin d'autre, et l'index ne porte pas le vide.
--
-- `concurrently` : aucun verrou d'écriture sur une base vivante. `db/migrer.mjs` joue
-- ce fichier instruction par instruction, hors transaction. Si une construction
-- échoue, PostgreSQL laisse un index INVALIDE du même nom que `if not exists`
-- sauterait : le supprimer (`drop index concurrently …`) avant de rejouer.

create index concurrently if not exists assignments_collaborator_id_fk_idx
  on collab.assignments (collaborator_id);

create index concurrently if not exists assignments_cabinet_tenant_id_fk_idx
  on collab.assignments (cabinet_tenant_id);

create index concurrently if not exists push_devices_user_id_fk_idx
  on collab.push_devices (user_id);

create index concurrently if not exists lettrage_etat_tenant_id_fk_idx
  on banque.lettrage_etat (tenant_id);

create index concurrently if not exists acces_descentes_tenant_id_fk_idx
  on facturation.acces_descentes (tenant_id);

create index concurrently if not exists acces_fin_demandee_motif_fk_idx
  on facturation.acces (fin_demandee_motif) where fin_demandee_motif is not null;

create index concurrently if not exists conformite_cabinet_id_fk_idx
  on capture.conformite (cabinet_id) where cabinet_id is not null;

create index concurrently if not exists blocages_societe_fk_idx
  on facturation.blocages (societe) where societe is not null;

create index concurrently if not exists montees_demandees_par_societe_fk_idx
  on facturation.montees_demandees (par_societe) where par_societe is not null;

create index concurrently if not exists droits_regles_tenant_id_fk_idx
  on identity.droits_regles (tenant_id);

create index concurrently if not exists invitations_pour_cabinet_fk_idx
  on identity.invitations (pour_cabinet) where pour_cabinet is not null;

create index concurrently if not exists organizations_amenee_par_fk_idx
  on identity.organizations (amenee_par) where amenee_par is not null;

create index concurrently if not exists classements_papier_piece_id_fk_idx
  on collab.classements_papier (piece_id);
