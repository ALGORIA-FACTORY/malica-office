-- Ce qui est fermé le dit, et ce qui devait l'être l'est (audit de la base du
-- 16 décembre 2026, contrôles 1 et 2).
--
-- 1. `storage.objects` porte trois politiques (bucket `pieces`) depuis la reprise du
--    schéma Supabase, mais sa RLS n'a jamais été activée : les politiques ne
--    s'appliquaient pas. Aucun rôle applicatif n'y a de droit et aucun code ne la lit
--    (les pièces vivent sur disque, apps/api/src/stockage.ts) : l'activer ne change
--    rien aujourd'hui, et ferme la table le jour où un droit y serait posé.
--
-- 2. Trente et une tables ont la RLS activée SANS politique : fermées à tout rôle qui
--    ne contourne pas la RLS, elles ne s'atteignent que par leurs portes (`security
--    definer`). C'est voulu ; aucun texte ne le disait. Leur commentaire le dit
--    désormais (ajouté à la suite, jamais à la place de ce qui y était écrit).
--
-- 3. `collab.demandes_sur_piece.demandes_note_bornee` (20261210090000) a été posée
--    `not valid` pour ne pas refuser les notes d'avant la borne. Elle se valide ici
--    SEULEMENT si aucune note existante ne dépasse `app.motif_longueur_max()` ;
--    sinon elle reste `not valid` et la migration le dit (notice), sans rien refuser.
--    Contrôle à passer avant fusion sur une base vivante :
--      select count(*) from collab.demandes_sur_piece
--       where note is not null and length(note) > app.motif_longueur_max();
--
-- Ce que la migration NE fait PAS : valider les six clés `immo_categorie_plan_*` de
-- `ref.immo_categories`. Elles sont `not valid` exprès (20261024160000) : sept lignes
-- CLOSES du 1er janvier 2026 nomment des comptes absents du plan, et restent
-- l'histoire des biens déjà enregistrés. Aucune ligne ouverte n'est en écart.
--
-- REJEU (R11) : chaque pas est idempotent.

begin;

alter table storage.objects enable row level security;

do $$
declare
  v_table text;
  v_phrase constant text :=
    'Fermée par la RLS sans politique : seules ses portes (security definer) l''atteignent.';
  v_actuel text;
begin
  foreach v_table in array array[
    'app.platform_operators', 'app.operateurs_attendus', 'capture.effacements_en_cours',
    'facturation.blocages', 'facturation.blocages_leves', 'facturation.compteurs_factures',
    'facturation.delais_prolonges', 'facturation.double_imputations',
    'facturation.echeances_abandonnees', 'facturation.echeances_hors_fenetre',
    'facturation.effets_a_regulariser', 'facturation.essais',
    'facturation.notifications_inconnues', 'facturation.notifications_inconnues_classees',
    'facturation.notifications_rejetees', 'facturation.paiements_a_regulariser',
    'facturation.paiements_en_double', 'facturation.paiements_regularises',
    'facturation.remboursements', 'facturation.virements_de_releve',
    'facturation.virements_regles', 'notif.avis_a_destinataire_obligatoire',
    'notif.cartes_courriel', 'notif.categories_courriel', 'notif.codes_transactionnels',
    'notif.libelles_courriel', 'notif.noms_comptes', 'notif.preavis',
    'notif.reglages_transactionnels', 'notif.reservations',
    'plateforme.fenetres_de_notification'
  ] loop
    v_actuel := obj_description(v_table::regclass, 'pg_class');
    if v_actuel is null then
      execute format('comment on table %s is %L', v_table, v_phrase);
    elsif position(v_phrase in v_actuel) = 0 then
      execute format('comment on table %s is %L', v_table, v_actuel || ' ' || v_phrase);
    end if;
  end loop;
end $$;

do $$
declare
  v_valide boolean;
  v_ecarts bigint;
begin
  select convalidated into v_valide
    from pg_constraint
   where conrelid = 'collab.demandes_sur_piece'::regclass and conname = 'demandes_note_bornee';
  if v_valide then
    return;
  end if;
  select count(*) into v_ecarts
    from collab.demandes_sur_piece
   where note is not null and length(note) > app.motif_longueur_max();
  if v_ecarts = 0 then
    alter table collab.demandes_sur_piece validate constraint demandes_note_bornee;
  else
    raise notice 'demandes_note_bornee reste not valid : % note(s) dépassent la borne', v_ecarts;
  end if;
end $$;

commit;
