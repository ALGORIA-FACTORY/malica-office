-- Une demande en attente se retire quand celui qui l'a faite décide autrement.
--
-- Une demande (rappel, suppression) porte sur la pièce telle qu'elle a été transmise. Quand la société
-- reprend la pièce, la garde ou la renvoie, elle a décidé : la demande est close, comme elle l'est déjà quand
-- la photo est reprise (`piece_remplacer`) ou quand un rappel est accordé (`piece_repondre`). Une nouvelle
-- transmission part donc sans demande, et une demande se refait si elle est encore voulue.
--
-- Rien n'est réécrit : un fait « retiree » s'ajoute à la suite des faits (R7).

begin;

create or replace function app.demandes_en_attente_retirer(p_piece uuid, p_etape text)
returns void
language sql
security definer
set search_path to ''
as $function$
  insert into collab.demandes_sur_piece (tenant_id, piece_id, objet, fait, auteur, etape, created_at)
  select p.tenant_id, p.id, e.objet, 'retiree', auth.uid(), e.etape, clock_timestamp()
    from capture.pieces p
    cross join lateral app.etat_des_demandes(p.id) e
   where p.id = p_piece and e.etape = p_etape and e.fait = 'demandee'
$function$;

revoke all on function app.demandes_en_attente_retirer(uuid, text) from public, anon, authenticated;
-- `piece_renvoyer` s'exécute sous le portier.
grant execute on function app.demandes_en_attente_retirer(uuid, text) to portier;

comment on function app.demandes_en_attente_retirer(uuid, text) is
  'Clôt les demandes encore en attente à cette étape, par un fait « retiree ». Interne : la décision est '
  'contrôlée par la porte qui l''appelle.';

-- --- 1. La pièce quitte le comptable (gardée, reprise) -----------------------------------

create or replace function collab.la_reprise_clot_les_demandes()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform app.demandes_en_attente_retirer(new.id, 'cabinet');
  return null;
end
$function$;

revoke all on function collab.la_reprise_clot_les_demandes() from public, anon, authenticated;

drop trigger if exists la_reprise_clot_les_demandes on capture.pieces;
create trigger la_reprise_clot_les_demandes after update of vis on capture.pieces
  for each row
  when (old.vis = 'partage'::app.vis_t and new.vis <> 'partage'::app.vis_t)
  execute function collab.la_reprise_clot_les_demandes();

-- --- 2. Le siège envoie de nouveau au propriétaire ---------------------------------------

create or replace function collab.l_envoi_clot_les_demandes()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform app.demandes_en_attente_retirer(new.piece_id, 'proprietaire');
  return null;
end
$function$;

revoke all on function collab.l_envoi_clot_les_demandes() from public, anon, authenticated;

drop trigger if exists l_envoi_clot_les_demandes on capture.circuit;
create trigger l_envoi_clot_les_demandes after insert on capture.circuit
  for each row
  when (new.fait = 'envoyee')
  execute function collab.l_envoi_clot_les_demandes();

-- --- 3. La société renvoie la pièce au comptable ------------------------------------------
-- Reprise telle quelle ; seule s'ajoute la clôture des demandes.

CREATE OR REPLACE FUNCTION public.piece_renvoyer(p_piece uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_vis    app.vis_t;
  v_status text;
begin
  select tenant_id, vis, status into v_tenant, v_vis, v_status
    from capture.pieces where id = p_piece for update;
  if v_tenant is null or v_tenant not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;

  -- Le retour du propriétaire : le siège la lui renvoie.
  if v_vis = 'entite'::app.vis_t
     and (select fait from app.dernier_fait_du_circuit(p_piece)) = 'retournee' then
    return app.envoyer_au_proprietaire(p_piece);
  end if;

  if v_vis <> 'partage'::app.vis_t or v_status <> 'retournee' then
    raise exception 'refus.renvoi.sans_retour' using errcode = 'check_violation';
  end if;
  -- Seul qui transmet au comptable lui renvoie : le siège fait le geste, le
  -- propriétaire renvoie.
  if not app.a_le_droit(v_tenant, 'envoi.cabinet') then
    raise exception 'refus.envoi.reserve_au_proprietaire'
      using errcode = '42501', hint = 'envoi.proprietaire';
  end if;

  perform app.piece_oublie_ses_propositions(p_piece);
  perform app.demandes_en_attente_retirer(p_piece, 'cabinet');

  update capture.pieces
     set status = app.statut_hors_retour(p_piece), updated_at = now()
   where id = p_piece;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.renvoyee', 'capture', 'pieces', p_piece, '{}'::jsonb);

  perform notif.emettre(v_tenant, 'piece.renvoyee', jsonb_build_object('piece_id', p_piece));

  return jsonb_build_object('piece_id', p_piece, 'le', now());
end
$function$;

-- --- 4. Les demandes déjà dépassées --------------------------------------------------------
-- Celles qui attendent encore alors que la société a repris, renvoyé ou transmis de nouveau la pièce.
-- Rejouable : une demande close n'est plus en attente.

do $$
declare
  d record;
begin
  for d in
    select p.id, e.etape
      from capture.pieces p
      join identity.organizations o on o.id = p.tenant_id and o.archived_at is null
      cross join lateral app.etat_des_demandes(p.id) e
     where e.fait = 'demandee'
       and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
       and case e.etape
             when 'cabinet' then
               p.vis <> 'partage'::app.vis_t
               or p.transmise_le > e.created_at
               or exists (select 1 from audit.event_log j
                           where j.tenant_id = p.tenant_id and j.object_id = p.id
                             and j.action = 'piece.renvoyee' and j.at > e.created_at)
             else
               exists (select 1 from capture.circuit c
                        where c.piece_id in (select app.versions_de_la_piece(p.id))
                          and c.fait = 'envoyee' and c.le > e.created_at)
           end
     group by p.id, e.etape
  loop
    perform app.demandes_en_attente_retirer(d.id, d.etape);
  end loop;
end
$$;

commit;
