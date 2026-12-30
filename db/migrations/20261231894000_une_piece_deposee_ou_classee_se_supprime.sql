-- Une pièce déposée par la comptabilité, rangée, classée ou cochée pour la TVA se supprime.
--
-- CE QUI ÉTAIT FAUX. Quatre registres citent une pièce sans la suivre : son dépôt par la
-- comptabilité (`collab.documents_deposes`), son classement sans écriture (`capture.classements`),
-- son classement papier (`collab.classements_papier`) et le choix de son mois de TVA
-- (`schedule.tva_choix`). La porte `capture_piece_supprimer` acceptait la suppression, puis la clé
-- étrangère la refusait : la société lisait « Ce rattachement n'existe pas ».
--
-- CE QUE POSE CETTE MIGRATION.
-- 1. Ces lignes partent avec leur pièce, et seulement avec elle : hors de l'effacement validé de
--    CETTE pièce, elles ne se modifient ni ne s'effacent toujours pas (R7). Le journal d'audit
--    garde le dépôt et la suppression.
-- 2. Ce qui a servi à une déclaration reste : une pièce comptée dans une déclaration de TVA, et le
--    document reçu qui couvre une échéance. La porte le dit (`refus.suppression.justificatif`) ;
--    `schedule.declarations_tva_pieces` garde sa clé stricte.
-- 3. Un dépôt dont le fichier n'est jamais arrivé n'a rien déclaré : il part avec ce qu'il préparait.
--
-- Qui peut supprimer ne change pas.
--
-- REJEU (R11) : chaque clé et chaque déclencheur est retiré s'il existe, puis posé.

begin;

-- ------------------------------------------------- 1. Les registres qui suivent la pièce

alter table collab.documents_deposes
  drop constraint if exists documents_deposes_piece_id_fkey,
  add constraint documents_deposes_piece_id_fkey foreign key (piece_id)
    references capture.pieces (id) on delete cascade deferrable initially deferred;
alter table capture.classements
  drop constraint if exists classements_piece_id_fkey,
  add constraint classements_piece_id_fkey foreign key (piece_id)
    references capture.pieces (id) on delete cascade;
alter table collab.classements_papier
  drop constraint if exists classements_papier_piece_id_fkey,
  add constraint classements_papier_piece_id_fkey foreign key (piece_id)
    references capture.pieces (id) on delete cascade;
alter table schedule.tva_choix
  drop constraint if exists tva_choix_piece_id_fkey,
  add constraint tva_choix_piece_id_fkey foreign key (piece_id)
    references capture.pieces (id) on delete cascade;

drop trigger if exists documents_deposes_ajout_seulement on collab.documents_deposes;
create trigger documents_deposes_ajout_seulement
  before update or delete on collab.documents_deposes
  for each row execute function app.deny_mutation_hors_effacement_de_piece();
drop trigger if exists classements_ajout_seulement on capture.classements;
create trigger classements_ajout_seulement
  before update or delete on capture.classements
  for each row execute function app.deny_mutation_hors_effacement_de_piece();
drop trigger if exists classements_papier_ajout_seulement on collab.classements_papier;
create trigger classements_papier_ajout_seulement
  before update or delete on collab.classements_papier
  for each row execute function app.deny_mutation_hors_effacement_de_piece();
drop trigger if exists tva_choix_ajout_seulement on schedule.tva_choix;
create trigger tva_choix_ajout_seulement
  before update or delete on schedule.tva_choix
  for each row execute function app.deny_mutation_hors_effacement_de_piece();

-- ------------------------------------------------- 2. Ce qui dépend d'un dépôt

-- La pièce déposée se lit au dépôt, encore là : `app.effacer_la_piece` retire ses lignes avant lui.
create or replace function app.depot_en_effacement(p_depot uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select exists (select 1 from collab.documents_deposes d
                  where d.id = p_depot and app.effacement_en_cours(d.piece_id))
$function$;
revoke all on function app.depot_en_effacement(uuid) from public, anon, authenticated;

create or replace function app.deny_mutation_hors_effacement_du_depot()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_depot uuid;
begin
  if tg_op = 'DELETE' then
    if tg_table_schema = 'schedule' and tg_table_name = 'declarations_tva_pieces' then
      select d.depot_id into v_depot
        from schedule.declarations_tva d where d.id = old.declaration_id;
    else
      v_depot := old.depot_id;
    end if;
    if app.depot_en_effacement(v_depot) then
      return old;
    end if;
  end if;
  raise exception
    'R7 : % interdit sur %.% — une correction est une ecriture nouvelle',
    tg_op, tg_table_schema, tg_table_name
    using errcode = 'restrict_violation';
end
$function$;
revoke all on function app.deny_mutation_hors_effacement_du_depot() from public, anon, authenticated;

drop trigger if exists depots_recus_ajout_seulement on collab.depots_recus;
create trigger depots_recus_ajout_seulement
  before update or delete on collab.depots_recus
  for each row execute function app.deny_mutation_hors_effacement_du_depot();
drop trigger if exists depots_autres_echeances_ajout_seulement on collab.depots_autres_echeances;
create trigger depots_autres_echeances_ajout_seulement
  before update or delete on collab.depots_autres_echeances
  for each row execute function app.deny_mutation_hors_effacement_du_depot();
drop trigger if exists declarations_tva_ajout_seulement on schedule.declarations_tva;
create trigger declarations_tva_ajout_seulement
  before update or delete on schedule.declarations_tva
  for each row execute function app.deny_mutation_hors_effacement_du_depot();
drop trigger if exists declarations_tva_pieces_ajout_seulement on schedule.declarations_tva_pieces;
create trigger declarations_tva_pieces_ajout_seulement
  before update or delete on schedule.declarations_tva_pieces
  for each row execute function app.deny_mutation_hors_effacement_du_depot();

create or replace function app.effacer_la_piece(p_piece uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  insert into capture.effacements_en_cours (piece_id) values (p_piece);
  -- Le dépôt part avec sa pièce ; ce qui dépend de lui part avant lui.
  delete from schedule.declarations_tva_pieces x
   using schedule.declarations_tva t, collab.documents_deposes d
   where t.id = x.declaration_id and d.id = t.depot_id and d.piece_id = p_piece;
  delete from schedule.declarations_tva t
   using collab.documents_deposes d where d.id = t.depot_id and d.piece_id = p_piece;
  delete from collab.depots_autres_echeances a
   using collab.documents_deposes d where d.id = a.depot_id and d.piece_id = p_piece;
  delete from collab.depots_recus r
   using collab.documents_deposes d where d.id = r.depot_id and d.piece_id = p_piece;
  delete from capture.pieces where id = p_piece;
end
$function$;

-- ------------------------------------------------- 3. Ce qui a servi à une déclaration reste

create or replace function app.piece_tenue_par_une_declaration(p_piece uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select exists (select 1 from schedule.declarations_tva_pieces x
                  where x.piece_id in (select app.versions_de_la_piece(p_piece)))
      or exists (select 1 from collab.documents_deposes d
                   join collab.depots_recus r on r.depot_id = d.id
                  where d.piece_id in (select app.versions_de_la_piece(p_piece))
                    and (d.echeance_id is not null
                         or exists (select 1 from collab.depots_autres_echeances a
                                     where a.depot_id = d.id)
                         or exists (select 1 from schedule.declarations_tva t
                                     where t.depot_id = d.id)))
$function$;
revoke all on function app.piece_tenue_par_une_declaration(uuid) from public, anon, authenticated;

create or replace function public.capture_piece_supprimer(p_piece uuid, p_par_accord boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_vis      text;
  v_status   text;
  v_tenant   uuid;
  v_archivee timestamptz;
  v_version  uuid;
  v_auteur   uuid;
  v_prevenir uuid;
begin
  -- Jamais NULL : « par accord » se dit, ou ne se dit pas.
  p_par_accord := coalesce(p_par_accord, false);
  perform 1 from capture.pieces
   where id in (select app.versions_de_la_piece(p_piece)) order by id for update;

  select p.vis::text, p.status, p.tenant_id, p.archivee_le, p.created_by
    into v_vis, v_status, v_tenant, v_archivee, v_auteur
    from capture.pieces p where p.id = p_piece;

  if v_vis is null then
    raise exception 'refus.introuvable.piece' using errcode = 'no_data_found';
  end if;

  if v_tenant not in (select app.member_orgs())
     and not (v_vis = 'personnel' and v_auteur is not distinct from auth.uid()
              and v_auteur is not null)
     and not (p_par_accord
              and v_tenant in (select app.engaged_orgs())
              and app.accord_donne(p_piece, 'suppression')) then
    raise exception 'refus.introuvable.piece' using errcode = 'no_data_found';
  end if;

  if v_tenant in (select app.member_orgs()) then
    -- Ce qu'on ne lit pas n'existe pas pour soi.
    if not app.piece_lisible(p_piece) then
      raise exception 'refus.introuvable.piece' using errcode = 'no_data_found';
    end if;
    if v_vis = 'personnel' and v_auteur is distinct from auth.uid() then
      raise exception 'refus.introuvable.piece' using errcode = 'no_data_found';
    end if;
    if v_vis <> 'personnel' and v_auteur is distinct from auth.uid()
       and not app.a_le_droit(v_tenant, 'piece.supprimer_toutes') then
      raise exception 'refus.suppression.pas_la_sienne' using errcode = '42501';
    end if;
    if v_vis = 'entite' and v_auteur = auth.uid()
       and not app.a_le_droit(v_tenant, 'piece.supprimer_toutes')
       and (select fait from app.dernier_fait_du_circuit(p_piece)) = 'envoyee' then
      raise exception 'refus.suppression.chez_le_proprietaire' using errcode = 'check_violation';
    end if;
    -- Le propriétaire retire la pièce d'un autre : l'auteur le saura. Sur
    -- l'accord de sa demande, la réponse le lui dit déjà.
    if v_auteur is distinct from auth.uid() and not p_par_accord then
      v_prevenir := v_auteur;
    end if;
  end if;

  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;

  if v_archivee is not null then
    return 'archivee';
  end if;

  if v_vis = 'partage'
     and v_status <> 'retournee'
     and not app.accord_donne(p_piece, 'suppression') then
    raise exception
      'refus.piece.transmise_au_cabinet'
      using errcode = 'check_violation';
  end if;

  if v_status in ('comptabilisee', 'supervisee')
     or exists (select 1 from socle.ecritures e
                 where e.piece_id in (select app.versions_de_la_piece(p_piece))
                   and e.status = 'booked'
                   and app.ecriture_vivante(e.id)) then
    raise exception
      'refus.suppression.engagee'
      using errcode = 'check_violation';
  end if;

  if exists (select 1 from immo.assets a
              where a.piece_id in (select app.versions_de_la_piece(p_piece)))
     or exists (select 1 from stocks.mouvements m
                 where m.piece_id in (select app.versions_de_la_piece(p_piece)))
     or exists (select 1 from identity.fiches_fiscales f
                 where f.piece_id in (select app.versions_de_la_piece(p_piece)))
  then
    raise exception
      'refus.suppression.justificatif'
      using errcode = 'check_violation';
  end if;

  perform app.piece_oublie_ses_propositions(v.id)
     from app.versions_de_la_piece(p_piece) v(id);

  if exists (select 1 from socle.ecritures e
              where e.piece_id in (select app.versions_de_la_piece(p_piece))
                and e.status = 'booked') then
    update capture.pieces set archivee_le = now(), updated_at = now()
     where id in (select app.versions_de_la_piece(p_piece)) and archivee_le is null;
    perform app.les_issues_suivent_l_archive(p_piece);

    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (v_tenant, auth.uid(), 'piece.archivee', 'capture', 'pieces', p_piece,
            jsonb_build_object('vis', v_vis, 'status', v_status, 'par_accord', p_par_accord));

    if v_vis = 'partage' and not p_par_accord then
      perform notif.emettre(v_tenant, 'piece.archivee', jsonb_build_object('piece_id', p_piece));
    end if;
    if v_prevenir is not null then
      perform notif.emettre(v_tenant, 'piece.supprimee_par_le_proprietaire', jsonb_build_object('piece_id', p_piece,
                                 'par', app.prenom_au_moment(auth.uid()), 'archivee', true), v_prevenir);
    end if;
    return 'archivee';
  end if;

  if exists (
       select 1 from fabrique.exemples x
        where x.piece_id in (select app.versions_de_la_piece(p_piece))
          and (exists (select 1 from fabrique.recette_version_exemples r where r.exemple_id = x.id)
               or exists (select 1 from fabrique.evaluation_exemples v where v.exemple_id = x.id)))
  then
    raise exception 'refus.suppression.exemple_de_recette' using errcode = 'check_violation';
  end if;

  if app.piece_tenue_par_une_declaration(p_piece) then
    raise exception 'refus.suppression.justificatif' using errcode = 'check_violation';
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.supprimee', 'capture', 'pieces', p_piece,
          jsonb_build_object('vis', v_vis, 'status', v_status,
                             'par_accord', p_par_accord,
                             'versions', (select jsonb_agg(v)
                                            from app.versions_de_la_piece(p_piece) v
                                           where v <> p_piece)));

  if v_vis = 'partage' and not p_par_accord then
    perform notif.emettre(v_tenant, 'piece.supprimee', jsonb_build_object('piece_id', p_piece));
  end if;
  -- L'auteur apprend que sa pièce a été retirée par un propriétaire. La
  -- notification lui est adressée : elle survit à la pièce.
  if v_prevenir is not null then
    perform notif.emettre(v_tenant, 'piece.supprimee_par_le_proprietaire', jsonb_build_object('piece_id', p_piece, 'par', app.prenom_au_moment(auth.uid())), v_prevenir);
  end if;

  for v_version in
    with recursive suite(id, rang) as (
      select p_piece, 0
      union all
      select r.piece_id, s.rang + 1
        from capture.remplacements r join suite s on r.remplacee_par = s.id
    )
    select id from suite order by rang
  loop
    -- L'effacement s'inscrit comme un fait de la transaction, que les gardes
    -- de R7 lisent (`20261104120000`) ; il se retire avant de rendre la main.
    perform app.effacer_la_piece(v_version);
  end loop;
  perform app.effacements_clos();

  return 'supprimee';
end
$function$;

commit;
