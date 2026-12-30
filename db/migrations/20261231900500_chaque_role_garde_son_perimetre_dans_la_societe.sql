-- Dans une société, chaque rôle garde son périmètre, côté serveur.
--
-- Règles écrites :
--   - « Le mandat sur les pièces garde l'accord du dirigeant » (décision D1, 25 novembre 2026) ;
--   - un membre sans le droit « societe.tout_voir » lit ses pièces, et ni la banque, ni le stock, ni
--     les biens, ni les livres. L'assistant l'appliquait déjà (`outils-commun.ts`).
--
-- `app.member_orgs()` répond « membre, quel que soit le rôle ». Ce qui appartient à la société
-- entière demande ici un droit de la matrice (`ref.droits_des_roles`) :
--   - banque, stock, biens, tiers, déclarations de TVA, prorata, réévaluation, fiche fiscale, cours de
--     change, factures d'abonnement, documents déposés, réquisitions : « societe.tout_voir » ;
--   - plan de comptes : « cabinet.parametrer », comme le choix du logiciel comptable ;
--   - ce qui suit une pièce ou une écriture se lit avec elle ;
--   - une question passée à la comptabilité, une réponse sur une charge : à son auteur et à qui voit
--     toute la société.
-- La lecture des tiers reste ouverte aux membres : reconnaître le fournisseur de sa pièce la demande.
-- La comptabilité mandatée et une clé d'API gardent leurs accès.

begin;

-- --- 1. Le mandat : la réponse du dirigeant -----------------------------------------------------

do $mandat$
declare
  v_corps text := pg_get_functiondef('public.mandat_repondre(uuid,boolean,text)'::regprocedure);
  v_garde constant text :=
    $g$    raise exception 'refus.introuvable.mandat' using errcode = '42501';
  end if;
$g$;
begin
  if (length(v_corps) - length(replace(v_corps, v_garde, ''))) <> length(v_garde) then
    raise exception 'contrôle du mandat introuvable dans mandat_repondre';
  end if;
  execute replace(v_corps, v_garde, v_garde || $g$  if not app.has_org_role(v.pme_org_id, array['dirigeant']) then
    raise exception 'refus.reserve.dirigeant' using errcode = '42501';
  end if;
$g$);
end;
$mandat$;

-- --- 2. Les livres d'une société sans comptabilité ----------------------------------------------

create function app.mes_livres_sans_cabinet()
returns setof uuid
language sql
stable security definer
set search_path to ''
as $function$
  select d from app.mes_dossiers_sans_cabinet() d
   where d in (select app.orgs_avec_droit('societe.tout_voir'))
$function$;

comment on function app.mes_livres_sans_cabinet() is
  'Les sociétés sans comptabilité mandatée dont je tiens les livres : j''en suis membre et je vois '
  'toute la société. `app.mes_dossiers_sans_cabinet()` dit seulement « membre ».';

revoke all on function app.mes_livres_sans_cabinet() from public, anon;
grant execute on function app.mes_livres_sans_cabinet() to authenticated;

do $livres$
declare
  v_porte text;
  v_corps text;
begin
  foreach v_porte in array array[
    'app.tient_les_livres(uuid)',
    'app.prorata_confirme(uuid,integer)',
    'app.prorata_de_l_annee(uuid,integer,jsonb)',
    'app.lignes_de_l_annee_de_tva(uuid,integer)',
    'app.ecriture_du_prorata(uuid,jsonb,boolean,boolean)',
    'public.tiers_lettrer(uuid,uuid[])',
    'public.tiers_lignes_lire(uuid,text,integer)',
    'public.banque_etat_lire(uuid,date,date,numeric,numeric)'
  ] loop
    v_corps := pg_get_functiondef(v_porte::regprocedure);
    if position('app.mes_dossiers_sans_cabinet()' in v_corps) = 0 then
      raise exception 'contrôle des livres introuvable dans %', v_porte;
    end if;
    execute replace(v_corps, 'app.mes_dossiers_sans_cabinet()', 'app.mes_livres_sans_cabinet()');
  end loop;
end;
$livres$;

-- --- 3. Les politiques --------------------------------------------------------------------------

do $politiques$
declare
  c_membre  constant text := '( SELECT app.member_orgs() AS member_orgs)';
  c_dossier constant text := '( SELECT app.mes_dossiers_sans_cabinet() AS mes_dossiers_sans_cabinet)';
  c_tout    constant text := '(select app.orgs_avec_droit(''societe.tout_voir''))';
  c_plan    constant text := '(select app.orgs_avec_droit(''cabinet.parametrer''))';
  c_livres  constant text := '(select app.mes_livres_sans_cabinet())';
  v_table   record;
  p         record;
  v_n       integer;
begin
  for v_table in
    select * from (values
      ('banque.choix_retenus',              array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('banque.comptes',                    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('banque.ecritures_de_ligne',         array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('banque.lettrage_etat',              array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('banque.lettrages',                  array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('banque.rapprochements',             array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('banque.releve_lignes',              array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('banque.etats_de_rapprochement',     array['SELECT'], c_dossier, c_livres),
      ('stocks.depreciations',              array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('stocks.inventaires',                array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('stocks.items',                      array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('stocks.mouvements',                 array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('immo.annulations',                  array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('immo.assets',                       array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('immo.cessions',                     array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('immo.depreciations',                array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('immo.dotations',                    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'], c_membre, c_tout),
      ('tiers.auxiliaires',                 array['INSERT', 'UPDATE', 'DELETE'],           c_membre, c_tout),
      ('tiers.lettrages',                   array['SELECT'], c_dossier, c_livres),
      ('tiers.lettrage_lignes',             array['SELECT'], c_dossier, c_livres),
      ('tiers.delettrages',                 array['SELECT'], c_dossier, c_livres),
      ('schedule.declarations_tva',         array['SELECT'], c_membre, c_tout),
      ('schedule.declarations_tva_pieces',  array['SELECT'], c_membre, c_tout),
      ('schedule.proratas_de_l_annee',      array['SELECT'], c_dossier, c_livres),
      ('socle.reevaluations_de_change',     array['SELECT'], c_dossier, c_livres),
      ('identity.fiches_fiscales',          array['INSERT', 'UPDATE'], c_membre, c_tout),
      ('identity.activites_du_dossier',     array['INSERT', 'UPDATE'], c_membre, c_tout),
      ('facturation.factures',              array['SELECT'], c_membre, c_tout),
      ('facturation.facture_lignes',        array['SELECT'], c_membre, c_tout),
      ('facturation.encaissements',         array['SELECT'], c_membre, c_tout),
      ('facturation.paiements_en_ligne',    array['SELECT'], c_membre, c_tout),
      ('collab.documents_deposes',          array['SELECT'], c_membre, c_tout),
      ('plateforme.requisitions',           array['SELECT'], c_membre, c_tout),
      ('parametrage.accounts',              array['INSERT', 'UPDATE', 'DELETE'],           c_membre, c_plan)
    ) as t(objet, gestes, avant, apres)
  loop
    v_n := 0;
    for p in
      select x.policyname, x.schemaname, x.tablename, x.qual, x.with_check
        from pg_policies x
       where x.schemaname || '.' || x.tablename = v_table.objet
         and x.cmd = any (v_table.gestes)
         and position(v_table.avant in coalesce(x.qual, '') || coalesce(x.with_check, '')) > 0
    loop
      v_n := v_n + 1;
      execute format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename)
        || coalesce(' using (' || replace(p.qual, v_table.avant, v_table.apres) || ')', '')
        || coalesce(' with check (' || replace(p.with_check, v_table.avant, v_table.apres) || ')', '');
    end loop;
    if v_n = 0 then
      raise exception 'aucune politique à reprendre sur %', v_table.objet;
    end if;
  end loop;
end;
$politiques$;

-- Une réévaluation s'inscrit là où elle se constate : la porte lit la pièce, la politique suit le droit.
alter policy reevaluations_de_change_ins on socle.reevaluations_de_change
  with check (tenant_id in (select app.orgs_avec_droit('societe.tout_voir'))
              or tenant_id in (select app.engaged_orgs()));

-- Ce qui suit une pièce se lit avec elle, comme ses analyses et ses avoirs rattachés.
do $avec_la_piece$
declare
  p record;
begin
  for p in
    select x.policyname, x.schemaname, x.tablename, x.qual
      from pg_policies x
     where (x.schemaname, x.tablename, x.policyname) in (
             ('capture', 'pages_lues', 'capture_pages_lues_sel'),
             ('capture', 'analyses_verifiees', 'capture_analyses_verifiees_sel'),
             ('capture', 'rattachements', 'capture_rattachements_sel'))
  loop
    execute format(
      'alter policy %1$I on %2$I.%3$I using ((%4$s) and case
         when exists (select 1 from capture.pieces la_piece
                       where la_piece.id = %3$I.piece_id
                         and la_piece.tenant_id not in (select app.archive_orgs())) then true
         else app.piece_lisible(piece_id) end)',
      p.policyname, p.schemaname, p.tablename, p.qual);
  end loop;
end;
$avec_la_piece$;

alter policy socle_prises_en_charge_sel on socle.prises_en_charge
  using (tenant_id in (select app.orgs_avec_droit('societe.tout_voir'))
         or tenant_id in (select app.engaged_orgs())
         or (select app.is_platform())
         or (tenant_id in (select app.member_orgs())
             and exists (select 1 from socle.ecritures e where e.id = prises_en_charge.ecriture_id)));

alter policy collab_exports_pieces_sel on collab.exports_pieces
  using ((tenant_id in (select app.member_orgs())
          or tenant_id in (select app.engaged_orgs())
          or (select app.is_platform()))
         and exists (select 1 from collab.exports x where x.id = exports_pieces.export_id));

alter policy collab_charge_questions_sel on collab.charge_questions
  using (tenant_id in (select app.orgs_avec_droit('societe.tout_voir'))
         or (answered_by = (select auth.uid()) and tenant_id in (select app.member_orgs()))
         or (vis = 'partage'::app.vis_t and tenant_id in (select app.engaged_orgs()))
         or (select app.is_platform()));

alter policy agents_arbitrages_sel on agents.arbitrages
  using (tenant_id in (select app.orgs_avec_droit('societe.tout_voir'))
         or tenant_id in (select app.engaged_orgs())
         or (select app.is_platform())
         or (tenant_id in (select app.member_orgs())
             and exists (select 1 from agents.conversations c
                          where c.id = arbitrages.conversation_id
                            and c.created_by = (select auth.uid()))));

-- --- 4. Deux portes qui jugeaient elles-mêmes « membre » -----------------------------------------

do $portes$
declare
  v_corps text;
  v_avant text;
begin
  v_corps := pg_get_functiondef(
    'public.cours_de_change_saisir(uuid,text,text,date,numeric,integer,text,text,uuid,numeric)'::regprocedure);
  v_avant := 'p_org not in (select app.member_orgs())';
  if position(v_avant in v_corps) = 0 then
    raise exception 'contrôle du cours de change introuvable';
  end if;
  execute replace(v_corps, v_avant,
                  'p_org not in (select app.orgs_avec_droit(''societe.tout_voir''))');

  -- L'activité dite dans une discussion ne se range que pour qui arrête la fiche ; sinon rien n'est
  -- écrit, et la réponse de Malica ne change pas.
  v_corps := pg_get_functiondef(
    'public.activite_du_dossier_relever(uuid,text,text,text,uuid)'::regprocedure);
  v_avant := '  if p_origine = ''carte'' then';
  if (length(v_corps) - length(replace(v_corps, v_avant, ''))) <> length(v_avant) then
    raise exception 'contrôle de l''activité introuvable';
  end if;
  execute replace(v_corps, v_avant,
    '  if p_tenant in (select app.member_orgs())
     and p_tenant not in (select app.orgs_avec_droit(''societe.tout_voir''))
     and p_tenant not in (select app.engaged_orgs()) then
    return false;
  end if;

' || v_avant);
end;
$portes$;

commit;
