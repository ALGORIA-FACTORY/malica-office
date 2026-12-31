-- Un bien du registre suit l'écriture de son achat.
--
-- Une immobilisation s'inscrit parce qu'elle est contrôlée, et à son coût d'acquisition (NCT 05,
-- arrêté du ministre des finances du 31 décembre 1996). Le registre et le grand livre disent donc la
-- même chose :
--   * l'achat annulé, ou passé en charge : la fiche sort du registre ;
--   * l'achat corrigé : la fiche prend la valeur de la nouvelle écriture ;
--   * un autre nombre de biens, une autre catégorie : les fiches sortent, l'achat en propose de
--     nouvelles ;
--   * un bien déjà amorti, déprécié ou cédé : ce constat s'annule d'abord, dans sa fiche.
-- La fiche retirée reste en base, datée, avec ses constats annulés.
--
-- REJEU (R11) : une colonne vide, puis les fiches des achats déjà annulés, sans constat en vigueur,
-- sortent du registre. Aucune ligne n'est effacée.

begin;

alter table immo.assets add column retire_le timestamptz;
comment on column immo.assets.retire_le is
  'Le jour où le bien a quitté le registre avec l''écriture de son achat ; vide tant qu''il y est.';

create or replace view public.immo_assets_v with (security_invoker = true) as
select id, tenant_id, entity_id, vis, piece_id, category_id, label, mise_en_service, valeur_brute,
       valeur_residuelle, method, duree_annees, coefficient, devise, pack_version_id, status,
       created_at, updated_at, amorti_en_une_fois,
       (select k.id from app.dernier_constat(a.id) k) as dernier_constat_id
  from immo.assets a
 where a.retire_le is null;

CREATE OR REPLACE FUNCTION immo.bien_constate_fige()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Un bien retiré avec son achat ne se modifie plus : il n'est plus au registre.
  if old.retire_le is not null then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
  end if;
  if (new.category_id      is distinct from old.category_id
      or new.mise_en_service  is distinct from old.mise_en_service
      or new.valeur_brute     is distinct from old.valeur_brute
      or new.valeur_residuelle is distinct from old.valeur_residuelle
      or new.method           is distinct from old.method
      or new.duree_annees     is distinct from old.duree_annees
      or new.coefficient      is distinct from old.coefficient
      or new.devise           is distinct from old.devise)
     and (exists (select 1 from public.immo_dotations_v d where d.asset_id = old.id)
          or exists (select 1 from public.immo_depreciations_v p where p.asset_id = old.id)
          or exists (select 1 from public.immo_cessions_v c where c.asset_id = old.id)) then
    raise exception
      '%', app.refus_avec_valeurs('refus.immo.bien_constate', 'bien', (old.label)::text)
      using errcode = 'check_violation';
  end if;
  return new;
end $function$;

-- La part d'une fiche dans la valeur de ses biens : leur somme est l'écriture, au millime.
create function app.part_du_bien(p_valeur numeric, p_rang integer, p_fiches integer, p_exposant integer)
 returns numeric
 language sql
 immutable
 set search_path to ''
as $function$
  select round(p_valeur * p_rang / p_fiches, p_exposant)
         - round(p_valeur * (p_rang - 1) / p_fiches, p_exposant)
$function$;
revoke all on function app.part_du_bien(numeric, integer, integer, integer) from public, anon;
grant execute on function app.part_du_bien(numeric, integer, integer, integer) to authenticated;

CREATE OR REPLACE FUNCTION public.immobiliser_l_achat(p_piece uuid, p_ordinal integer, p_mise_en_service date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_piece  uuid := app.version_courante(p_piece);
  v_tenant uuid;
  v_devise text;
  v_exp    integer;
  b        record;
  c        ref.immo_categories;
  v_fiches integer;
  v_id     uuid;
begin
  if p_mise_en_service is null then
    raise exception 'refus.immo.mise_en_service' using errcode = '22023';
  end if;
  select p.tenant_id, o.currency, d.exposant into v_tenant, v_devise, v_exp
    from capture.pieces p
    join identity.organizations o on o.id = p.tenant_id
    join ref.devises d on d.code = o.currency
   where p.id = v_piece and app.piece_lisible(p.id);
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('biens:' || v_piece, 0));
  select * into b from public.biens_de_l_achat(v_piece) x where x.ordinal = p_ordinal;
  if not found or b.valeur is null then
    raise exception 'refus.immo.achat_sans_valeur' using errcode = 'check_violation';
  end if;
  if b.fiches > 0 then
    raise exception 'refus.immo.fiches_deja_creees' using errcode = 'check_violation';
  end if;
  select * into c from ref.immo_categories x where x.id = b.categorie_id;
  v_fiches := case when b.en_lot then 1 else b.nombre end;
  for i in 1 .. v_fiches loop
    v_id := public.immo_bien_creer(
      v_tenant, null, 'partage'::app.vis_t, v_piece, c.id,
      b.designation || case when v_fiches > 1 then ' ' || i || '/' || v_fiches
                            when b.nombre > 1 then ' × ' || b.nombre else '' end,
      p_mise_en_service,
      app.part_du_bien(b.valeur, i, v_fiches, v_exp),
      0, c.method, c.duree_annees, c.coefficient, v_devise, c.pack_version_id);
    insert into immo.biens_de_l_achat (asset_id, tenant_id, piece_id, ordinal, rang)
    values (v_id, v_tenant, v_piece, p_ordinal, i);
  end loop;
  return v_fiches;
end
$function$;

-- Un constat en vigueur : une dotation, une dépréciation ou une cession que rien n'a annulée.
create function app.bien_constate(p_asset uuid)
 returns boolean
 language sql
 stable
 set search_path to ''
as $function$
  select exists (select 1 from app.dernier_constat(p_asset) k where k.id is not null)
$function$;
revoke all on function app.bien_constate(uuid) from public, anon, authenticated;

-- L'historique nomme qui a annulé l'achat `p_annulee` : la même personne, ici ou à la reprise.
create function app.retirer_le_bien(p_asset uuid, p_annulee uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  -- Le bien quitte aussi la ligne de son achat : une nouvelle fiche peut s'y créer.
  delete from immo.biens_de_l_achat where asset_id = p_asset;
  update immo.assets set retire_le = now() where id = p_asset;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  select a.tenant_id, r.booked_by, 'immo.bien_retire', 'immo', 'assets', a.id,
         jsonb_build_object('piece_id', a.piece_id, 'ecriture_id', p_annulee,
                            'valeur_brute', a.valeur_brute)
    from immo.assets a
    join socle.ecritures r on r.reverses_id = p_annulee and r.status = 'booked'
   where a.id = p_asset;
end
$function$;
revoke all on function app.retirer_le_bien(uuid, uuid) from public, anon, authenticated;

-- L'écriture d'achat `p_annulee` ne vaut plus : ce que ses biens deviennent.
create function app.les_biens_suivent_leur_achat(p_annulee uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_piece  uuid;
  v_vivante uuid;
  f        record;
  v_avant  numeric;
  v_apres  numeric;
  v_part   numeric;
  v_retire boolean;
begin
  select e.piece_id into v_piece from socle.ecritures e where e.id = p_annulee;
  perform pg_advisory_xact_lock(hashtextextended('biens:' || app.version_courante(v_piece), 0));
  select e.id into v_vivante
    from socle.ecritures e
   where e.piece_id in (select app.versions_de_la_piece(v_piece))
     and e.nature = 'piece' and app.ecriture_vivante(e.id)
   order by e.booked_at desc limit 1;

  -- Dans l'ordre des identifiants : deux corrections simultanées ne s'attendent pas l'une l'autre.
  for f in
    select a.id, a.label, a.valeur_brute, a.valeur_residuelle, c.account_immo as compte,
           l.rang, x.valeur, d.exposant,
           l.asset_id is null as a_la_main,
           -- La même catégorie et le même nombre de fiches : la fiche tient, sa valeur seule change.
           coalesce(n.code = c.code
                    and x.fiches = case when x.en_lot then 1 else x.nombre end, false) as tient,
           x.fiches
      from immo.assets a
      join ref.immo_categories c on c.id = a.category_id
      join ref.devises d on d.code = a.devise
      left join immo.biens_de_l_achat l on l.asset_id = a.id
      left join public.biens_de_l_achat(app.version_courante(v_piece)) x on x.ordinal = l.ordinal
      left join ref.immo_categories n on n.id = x.categorie_id
     where a.piece_id in (select app.versions_de_la_piece(v_piece)) and a.retire_le is null
     order by a.id
  loop
    perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || f.id::text, 0));
    select coalesce(sum(l.debit - l.credit) filter (where l.ecriture_id = p_annulee), 0),
           coalesce(sum(l.debit - l.credit) filter (where l.ecriture_id = v_vivante), 0)
      into v_avant, v_apres
      from socle.ecriture_lignes l
     where l.ecriture_id in (p_annulee, v_vivante) and l.account_code = f.compte;

    v_part := app.part_du_bien(f.valeur, f.rang, f.fiches, f.exposant);
    v_retire := v_apres <= 0
                or not f.a_la_main and (not f.tient or f.valeur is null
                                        or v_avant <> v_apres and v_part <= f.valeur_residuelle);
    -- Ni la valeur ni la catégorie n'ont bougé (une date, un fournisseur) : la fiche ne change pas.
    -- Une fiche saisie à la main ne dit pas sa part de l'écriture : sa valeur reste à la personne.
    continue when not v_retire and (f.a_la_main or v_avant = v_apres or v_part = f.valeur_brute);

    if app.bien_constate(f.id) then
      raise exception '%', app.refus_avec_valeurs('refus.immo.achat_d_un_bien_constate',
                                                  'bien', f.label)
        using errcode = 'check_violation';
    end if;
    if v_retire then
      perform app.retirer_le_bien(f.id, p_annulee);
    else
      update immo.assets set valeur_brute = v_part where id = f.id;
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                                   payload)
      select a.tenant_id, r.booked_by, 'immo.bien_recale', 'immo', 'assets', a.id,
             jsonb_build_object('piece_id', a.piece_id, 'ecriture_id', v_vivante,
                                'avant', f.valeur_brute, 'apres', v_part)
        from immo.assets a
        join socle.ecritures r on r.reverses_id = p_annulee and r.status = 'booked'
       where a.id = f.id;
    end if;
  end loop;
end
$function$;
revoke all on function app.les_biens_suivent_leur_achat(uuid) from public, anon, authenticated;

create function app.un_bien_suit_son_achat()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if exists (select 1 from socle.ecritures e
              where e.id = new.reverses_id and e.nature = 'piece' and e.piece_id is not null) then
    perform app.les_biens_suivent_leur_achat(new.reverses_id);
  end if;
  return null;
end
$function$;
revoke all on function app.un_bien_suit_son_achat() from public, anon, authenticated;

-- À la fin de la transaction : une correction annule puis réinscrit, et c'est le résultat qui compte.
create constraint trigger un_bien_suit_son_achat
  after insert or update of status on socle.ecritures
  deferrable initially deferred
  for each row when (new.reverses_id is not null and new.status = 'booked')
  execute function app.un_bien_suit_son_achat();

-- Une fiche retirée ne retient plus la pièce de son achat.
CREATE OR REPLACE FUNCTION public.capture_piece_supprimer(p_piece uuid, p_par_accord boolean DEFAULT false)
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
              where a.piece_id in (select app.versions_de_la_piece(p_piece))
                and a.retire_le is null)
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

-- Une fiche sans constat en vigueur, dont l'achat est annulé, sort du registre : toutes, ou une seule.
create function app.retirer_les_biens_sans_achat(p_asset uuid default null)
 returns void
 language sql
 security definer
 set search_path to ''
as $function$
  select app.retirer_le_bien(a.id, r.annulee)
    from immo.assets a
    cross join lateral (
      select e.id as annulee from socle.ecritures e
       where e.piece_id in (select app.versions_de_la_piece(a.piece_id))
         and e.nature = 'piece' and e.status = 'booked' and e.reverses_id is null
       order by e.booked_at desc limit 1) r
   where (p_asset is null or a.id = p_asset)
     and a.piece_id is not null and a.retire_le is null
     and not app.bien_constate(a.id)
     and not exists (select 1 from socle.ecritures e
                      where e.piece_id in (select app.versions_de_la_piece(a.piece_id))
                        and e.nature = 'piece' and app.ecriture_vivante(e.id))
$function$;
revoke all on function app.retirer_les_biens_sans_achat(uuid) from public, anon, authenticated;

create function app.un_constat_annule_libere_le_bien()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  perform app.retirer_les_biens_sans_achat(new.asset_id);
  return null;
end
$function$;
revoke all on function app.un_constat_annule_libere_le_bien() from public, anon, authenticated;

-- À la fin de la transaction : annuler une cession remet d'abord le bien en service.
create constraint trigger un_constat_annule_libere_le_bien
  after insert on immo.annulations
  deferrable initially deferred
  for each row execute function app.un_constat_annule_libere_le_bien();

-- Les achats annulés avant cette règle. Un bien déjà amorti sort quand son dernier constat s'annule.
select app.retirer_les_biens_sans_achat();

commit;
