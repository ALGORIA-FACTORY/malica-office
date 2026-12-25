-- ======================================================================
--  La lecture lancée par un cabinet engagé s'inscrit chez son client.
--
--  CE QUI CLOCHAIT. Un cabinet engagé ouvre une pièce que son client lui partage et lance la
--  lecture. `lecture_autorisee` disait oui, le modèle était payé, puis la première écriture
--  (`capture.extractions`) refusait : seul un MEMBRE du dossier y écrivait. Lecture perdue,
--  dépense faite, rien au compteur.
--
--  POURQUOI ON OUVRE L'INSCRIPTION PLUTÔT QUE DE REFUSER AVANT LE MODÈLE. La règle existe déjà
--  (20261020190000) : « la lecture d'un expert engagé se compte sur la licence du client ».
--  `facturation.lectures`, la pièce, l'audit et le journal des dépenses s'ouvrent déjà à lui ; il
--  ne manquait que les tables où la lecture elle-même s'écrit.
--
--  COMMENT ELLE RESTE UN FAIT. 20261020190000 tenait ces tables fermées pour qu'une personne n'y
--  écrive pas le résultat de son choix. Ces politiques n'ouvrent donc que sous l'origine serveur,
--  sur une pièce partagée (`app.piece_modifiable`) d'un dossier dont l'engagement est en vigueur.
--  Une pièce non partagée, un mandat fini, un appel parti du navigateur : refusés comme avant.
--  Les politiques des membres ne bougent pas.
-- ======================================================================

begin;

create policy capture_extractions_ins_cabinet_engage on capture.extractions
  for insert to authenticated
  with check (current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

create policy capture_token_plan_ins_cabinet_engage on capture.token_plan
  for insert to authenticated
  with check (current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

create policy capture_pages_lues_ins_cabinet_engage on capture.pages_lues
  for insert to authenticated
  with check (current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

create policy capture_citations_ins_cabinet_engage on capture.citations
  for insert to authenticated
  with check (current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

create policy capture_champs_lus_ins_cabinet_engage on capture.champs_lus
  for insert to authenticated
  with check (current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

-- Les articles se reprojettent depuis la lecture : `capture_articles_persist` efface puis réécrit.
create policy capture_piece_articles_ins_cabinet_engage on capture.piece_articles
  for insert to authenticated
  with check (current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

create policy capture_piece_articles_del_cabinet_engage on capture.piece_articles
  for delete to authenticated
  using (current_setting('malica.origine', true) = 'serveur'
         and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

-- L'expert y écrit déjà (`capture_analyses_ins_superviseur`) ; le collaborateur affecté, qui a le
-- droit de lire la pièce, perdait la lecture à cette dernière étape.
create policy capture_analyses_ins_cabinet_engage on capture.analyses
  for insert to authenticated
  with check (current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

-- Les deux suites d'une lecture : la recette qui s'y est exécutée, et sa relecture de nuit.
create policy fabrique_executions_ins_cabinet_engage on fabrique.executions
  for insert to authenticated
  with check (current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

create policy fabrique_travaux_ins_relecture_cabinet_engage on fabrique.travaux
  for insert to authenticated
  with check (nature = 'relecture_piece' and current_setting('malica.origine', true) = 'serveur'
              and tenant_id in (select app.engaged_orgs()) and app.piece_modifiable(piece_id));

commit;
