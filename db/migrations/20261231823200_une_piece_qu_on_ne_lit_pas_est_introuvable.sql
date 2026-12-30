-- Une pièce qu'on ne lit pas est introuvable, comme une pièce qui n'existe pas.
--
-- Les gestes de la comptabilité sur une pièce vérifient d'abord `app.piece_ouverte`, avant de la
-- verrouiller et avant toute autre raison : un identifiant inconnu et une pièce d'un autre dossier
-- ont la même réponse. Qui lit la pièce garde la sienne, « réservé à la supervision » compris.
-- `app.piece_connue_du_cabinet`, `app.piece_remplacee`, `app.champ_client_lu` et
-- `app.retour_du_cabinet` suivent la même règle.
--
-- _Vérifié par_ apps/api/src/une-piece-qu-on-ne-lit-pas-est-introuvable.test.ts.

begin;

CREATE OR REPLACE FUNCTION public.piece_retourner(p_piece uuid, p_motif uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_vis    app.vis_t;
  v_status text;
  v_auteur uuid;
  v_pack   uuid;
  v_vivante uuid;
  v_rev    uuid;
begin
  if not app.piece_ouverte(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  select tenant_id, vis, status, created_by into v_tenant, v_vis, v_status, v_auteur
    from capture.pieces where id = p_piece for update;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  -- Le propriétaire, sur la pièce d'un siège qu'il a reçue.
  if v_vis = 'entite'::app.vis_t and v_tenant in (select app.member_orgs()) then
    if not app.a_le_droit(v_tenant, 'circuit.recevoir') or not app.piece_lisible(p_piece) then
      raise exception 'refus.introuvable.piece' using errcode = '42501';
    end if;
    if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
      raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
    end if;
    if (select fait from app.dernier_fait_du_circuit(p_piece)) is distinct from 'envoyee' then
      raise exception 'refus.retour.rien_recu' using errcode = 'check_violation';
    end if;
    perform app.exiger_un_motif_de_retour(p_motif, p_note);

    insert into capture.circuit (tenant_id, piece_id, fait, par, par_nom, motif_id, note)
    values (v_tenant, p_piece, 'retournee', auth.uid(), app.prenom_au_moment(auth.uid()),
            p_motif, nullif(btrim(p_note), ''));

    perform notif.emettre(v_tenant, 'piece.retournee_par_le_proprietaire', jsonb_build_object('piece_id', p_piece, 'motif_id', p_motif,
                               'note', nullif(btrim(p_note), ''), 'chez', 'proprietaire'), v_auteur);

    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, motif_id, payload)
    values (v_tenant, auth.uid(), 'piece.retournee_au_siege', 'capture', 'pieces', p_piece,
            p_motif, jsonb_build_object('note', nullif(btrim(p_note), ''), 'chez', 'proprietaire'));

    return jsonb_build_object('piece_id', p_piece, 'motif_id', p_motif, 'contre_passation', null,
                              'chez', 'siege');
  end if;

  if not app.supervise_le_dossier(v_tenant) then
    raise exception 'refus.supervision.reservee'
      using errcode = '42501', hint = 'supervision.role';
  end if;
  if v_vis <> 'partage'::app.vis_t then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;
  if v_status = 'retournee' then
    raise exception 'refus.retour.deja' using errcode = 'check_violation';
  end if;

  perform app.exiger_un_motif_de_retour(p_motif, p_note);

  if exists (select 1 from socle.ecritures e
              where e.piece_id in (select app.versions_de_la_piece(p_piece))
                and e.nature <> 'piece'
                and app.ecriture_vivante(e.id)) then
    raise exception 'refus.retour.inscrite' using errcode = 'check_violation';
  end if;

  select e.id into v_vivante
    from socle.ecritures e
   where e.piece_id in (select app.versions_de_la_piece(p_piece))
     and e.nature = 'piece'
     and app.ecriture_vivante(e.id)
   limit 1;
  if v_vivante is not null then
    v_rev := public.socle_ecriture_review(v_vivante, 'retourne', p_motif, p_note);
    return jsonb_build_object('piece_id', p_piece, 'motif_id', p_motif,
                              'contre_passation', v_rev);
  end if;

  v_pack := app.pack_de_la_piece(p_piece);

  insert into capture.conformite (tenant_id, piece_id, verdict, motif_id, note,
                                  pack_version_id, decided_by)
  values (v_tenant, p_piece, 'a_corriger'::app.verdict_t, p_motif, nullif(btrim(p_note), ''),
          v_pack, auth.uid());

  update capture.pieces set status = 'retournee', updated_at = now() where id = p_piece;

  perform notif.emettre(v_tenant, 'piece.retournee', jsonb_build_object('piece_id', p_piece, 'motif_id', p_motif,
                             'note', nullif(btrim(p_note), '')));

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, motif_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'piece.retournee', 'capture', 'pieces', p_piece, p_motif, v_pack,
          jsonb_build_object('note', nullif(btrim(p_note), ''), 'sans_ecriture', true));

  return jsonb_build_object('piece_id', p_piece, 'motif_id', p_motif, 'contre_passation', null);
end
$function$;

CREATE OR REPLACE FUNCTION public.piece_lecture_par_le_cabinet(p_piece uuid, p_champ text, p_valeur text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_vis    app.vis_t;
  v_status text;
  v_nom    text;
  v_lu     text;
  v_id     uuid;
begin
  if not app.piece_ouverte(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  select tenant_id, vis, status into v_tenant, v_vis, v_status
    from capture.pieces where id = p_piece for update;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.prepare_le_dossier(v_tenant) then
    raise exception 'refus.supervision.reservee'
      using errcode = '42501', hint = 'supervision.role';
  end if;
  if v_vis <> 'partage'::app.vis_t then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;
  if v_status not in ('capturee', 'lue', 'retournee') then
    raise exception 'refus.precision.engagee' using errcode = 'check_violation';
  end if;

  if p_champ = 'document_date' then
    v_nom := app.jour_de_precision(p_valeur)::text;
    v_lu := (select q.valeur from capture.precisions q
              where q.piece_id = p_piece and q.champ = 'document_date'
              order by q.decided_at desc limit 1);
    if v_lu is not distinct from v_nom then
      return jsonb_build_object('id', null, 'piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom);
    end if;
    v_lu := coalesce(v_lu, (select x.payload ->> 'document_date' from capture.extractions x
                             where x.piece_id = p_piece order by x.created_at desc limit 1));
  elsif p_champ = 'issuer' then
    v_nom := app.nom_de_partie_saisi(p_valeur);
    if app.emetteur_dit(p_piece) is not distinct from v_nom then
      return jsonb_build_object('id', null, 'piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom);
    end if;
    v_lu := app.emetteur_avant(p_piece);
  elsif app.est_un_champ_de_lecture(p_champ) then
    v_nom := app.precision_de_lecture(p_piece, p_champ, p_valeur);
    if app.precision_dite(p_piece, p_champ) is not distinct from v_nom then
      return jsonb_build_object('id', null, 'piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom);
    end if;
    v_lu := app.precision_avant(p_piece, p_champ);
  else
    raise exception '%', app.refus_avec_valeurs('refus.precision.champ', 'champ', (p_champ)::text) using errcode = 'check_violation';
  end if;

  insert into capture.precisions (tenant_id, piece_id, champ, valeur)
  values (v_tenant, p_piece, p_champ, v_nom)
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.precisee', 'capture', 'precisions', v_id,
          jsonb_build_object('piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom,
                             'avant', v_lu, 'par_le_cabinet', true));

  return jsonb_build_object('id', v_id, 'piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom);
end
$function$;

CREATE OR REPLACE FUNCTION public.piece_type_etabli_par_le_cabinet(p_piece uuid, p_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_vis    app.vis_t;
  v_type   text;
  v_statut text;
  v_retenu text;
  v_id     uuid;
begin
  if not app.piece_ouverte(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  select tenant_id, vis, document_kind, document_kind_statut
    into v_tenant, v_vis, v_type, v_statut
    from capture.pieces where id = p_piece for update;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.prepare_le_dossier(v_tenant) then
    raise exception 'refus.supervision.reservee'
      using errcode = '42501', hint = 'supervision.role';
  end if;
  if v_vis <> 'partage'::app.vis_t then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;

  /*
   * Un avoir (un type rangé selon le côté) GARDE son type : trancher « vente »,
   * c'est dire son côté, pas en faire une facture de vente (22 novembre 2026).
   * La précision `sens` du cabinet fait foi ; elle confirme ou corrige ce que la
   * PME a proposé (`sens_propose`).
   */
  if p_type in ('facture_achat', 'facture_vente')
     and exists (select 1 from ref.document_types d
                  where d.code = v_type and d.dossier_si_vente is not null) then
    if (select q.valeur from capture.precisions q
         where q.piece_id = p_piece and q.champ = 'sens'
         order by q.decided_at desc limit 1) is not distinct from p_type then
      return jsonb_build_object('piece_id', p_piece, 'type', v_type, 'deja', true);
    end if;
    insert into capture.precisions (tenant_id, piece_id, champ, valeur)
    values (v_tenant, p_piece, 'sens', p_type)
    returning id into v_id;
    update capture.pieces
       set document_kind_statut = 'confirme', updated_at = now()
     where id = p_piece;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (v_tenant, auth.uid(), 'piece.precisee', 'capture', 'precisions', v_id,
            jsonb_build_object('piece_id', p_piece, 'champ', 'sens', 'valeur', p_type,
                               'type', v_type, 'par_le_cabinet', true));
    return jsonb_build_object('piece_id', p_piece, 'type', v_type, 'deja', false);
  end if;

  v_retenu := coalesce(nullif(btrim(p_type), ''), v_type);
  if v_retenu is null then
    raise exception 'refus.inscription.type_inconnu' using errcode = 'check_violation';
  end if;
  if v_statut = 'confirme' and v_retenu = v_type then
    return jsonb_build_object('piece_id', p_piece, 'type', v_retenu, 'deja', true);
  end if;
  -- Un type qui n'admet aucune écriture (ni proposée, ni libre) ne s'établit pas pour en inscrire une.
  if not exists (select 1 from ref.document_types d
                  where d.code = v_retenu and d.issue in ('proposee', 'libre')) then
    raise exception 'refus.inscription.type_sans_ecriture' using errcode = 'check_violation';
  end if;

  insert into capture.precisions (tenant_id, piece_id, champ, valeur)
  values (v_tenant, p_piece, 'document_kind', v_retenu)
  returning id into v_id;

  update capture.pieces
     set document_kind = v_retenu, document_kind_statut = 'confirme', updated_at = now()
   where id = p_piece;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.precisee', 'capture', 'precisions', v_id,
          jsonb_build_object('piece_id', p_piece, 'champ', 'document_kind', 'valeur', v_retenu,
                             'avant', v_type, 'par_le_cabinet', true));

  return jsonb_build_object('piece_id', p_piece, 'type', v_retenu, 'deja', false);
end
$function$;

CREATE OR REPLACE FUNCTION public.piece_corrections_du_cabinet_dire(p_piece uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant   uuid;
  v_depose   uuid;
  v_ecriture text;
  v_champs   text[];
begin
  if not app.piece_ouverte(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  select p.tenant_id, p.created_by into v_tenant, v_depose
    from capture.pieces p where p.id = p_piece;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  -- Seul le cabinet engagé auprès de la société dit ce qu'il a corrigé.
  if not exists (select 1 from app.engaged_orgs() o where o = v_tenant) then
    raise exception 'refus.piece.cabinet_seulement' using errcode = '42501';
  end if;

  v_ecriture := app.montants_pris_en_charge(p_piece) ->> 'ecriture_id';
  if v_ecriture is null then
    return 0;
  end if;
  v_champs := app.champs_corriges_par_le_cabinet(p_piece);
  if cardinality(v_champs) = 0 then
    return 0;
  end if;
  -- Une fois par écriture : un second appel ne redit rien.
  if exists (select 1 from notif.envois e
              where e.code = 'piece.corrigee_par_le_cabinet' and e.sujet_cle = v_ecriture) then
    return 0;
  end if;
  -- La personne qui a déposé la pièce, si elle est encore de la société.
  if not exists (select 1 from app.adhesions_de(v_depose) a where a.tenant_id = v_tenant) then
    return 0;
  end if;

  return notif.emettre(v_tenant, 'piece.corrigee_par_le_cabinet',
                       jsonb_build_object('piece_id', p_piece, 'ecriture_id', v_ecriture,
                                          'champs', to_jsonb(v_champs)),
                       v_depose, v_ecriture);
end
$function$;

CREATE OR REPLACE FUNCTION app.piece_connue_du_cabinet(p_piece uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return (select r.* from (

  select exists (
    select 1 from capture.pieces p
     where p.id = p_piece
       and (p.vis = 'partage'::app.vis_t
            or p.transmise_le is not null
            or exists (select 1 from socle.ecritures e
                        where e.piece_id in (select app.versions_de_la_piece(p.id))
                          and e.status = 'booked'))
       and app.dossier_ouvert(p.tenant_id))
  ) r limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION app.piece_remplacee(p_piece uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return (select r.* from (

  select exists (select 1 from capture.remplacements r where r.piece_id = p_piece
                     and app.chaine_ouverte(r.tenant_id, r.auteur))
  ) r limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION app.champ_client_lu(p_piece uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.id from (
  select l.id, l.piece_id
    from capture.champs_lus l
    join capture.pieces p on p.id = l.piece_id
    join identity.organizations o on o.id = p.tenant_id
    join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
    join ref.grille_parties gp
      on gp.pack_version_id = jp.id and gp.grille_code = l.grille_code
     and gp.champ_code = l.champ_code and gp.nature = 'nom'
     and gp.valid_from <= current_date and (gp.valid_to is null or gp.valid_to >= current_date)
    join ref.grille_champs gc on gc.id = l.grille_champ_id and gc.role = 'client'
   where l.piece_id = p_piece and l.rang is null and nullif(btrim(l.valeur), '') is not null
     and l.lecture_id = (select x.lecture_id from capture.champs_lus x
                          where x.piece_id = p_piece
                          order by x.created_at desc, x.lecture_id limit 1)
   limit 1) x
   where app.piece_ouverte(x.piece_id)
$function$;

CREATE OR REPLACE FUNCTION app.retour_du_cabinet(p_piece uuid, p_cabinet uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive versions(id) as (
    select p_piece
    union
    select r.piece_id from capture.remplacements r join versions v on r.remplacee_par = v.id
  ),
  dernier as (
    select c.cabinet_id, c.decided_at
      from capture.conformite c join versions v on v.id = c.piece_id
     where c.verdict = 'a_corriger'::app.verdict_t and app.dossier_ouvert(c.tenant_id)
     order by c.decided_at desc
     limit 1
  )
  select coalesce((
    select case
             when d.cabinet_id is not null then d.cabinet_id = p_cabinet
             else coalesce((select d.decided_at >= e.starts_on::timestamptz
                              from identity.engagements e
                              join capture.pieces p on p.id = p_piece
                             where e.pme_org_id = p.tenant_id and e.cabinet_org_id = p_cabinet
                               and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
                               and e.starts_on is not null
                             limit 1), true)
           end
      from dernier d), true)
$function$;

commit;
