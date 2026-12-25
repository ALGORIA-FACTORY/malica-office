-- La preuve d'un règlement part au cabinet avec sa facture (24 décembre 2026).
--
-- Une pièce dérivée naît avec la visibilité de sa source, et revient avec elle quand le cabinet la
-- rend (`capture_piece_set_vis`). À l'aller, rien ne la suivait : prise avant l'envoi, la preuve
-- restait dans la société, et la revue du cabinet disait « Cette preuve ne peut pas s'afficher
-- ici ». Le déclencheur qui transmet déjà les écritures d'une pièce transmet aussi ce qui
-- l'accompagne : ses reçus et les preuves de ses règlements, quelle que soit la porte de l'envoi.

create function app.ce_qui_accompagne_la_piece(p_piece uuid)
returns setof uuid
language sql
stable
security definer
set search_path to ''
as $function$
  select j.id
    from capture.pieces mere
    join capture.pieces j on j.tenant_id = mere.tenant_id and j.id <> mere.id
   where mere.id = p_piece
     and (j.source_piece_id in (select app.versions_de_la_piece(p_piece))
          -- Une preuve sans source : jamais une pièce qui porte sa propre écriture.
          or (exists (select 1 from ref.document_types t
                       where t.code = j.document_kind and not t.porte_ecriture)
              and j.id in (select v.justificatif_piece_id from public.paiements_v v
                            where v.piece_id in (select app.versions_de_la_piece(p_piece))
                              and not v.eteint)))
     and not exists (select 1 from capture.remplacements r where r.piece_id = j.id)
$function$;

revoke all on function app.ce_qui_accompagne_la_piece(uuid) from public;

create function app.transmettre_ce_qui_accompagne(p_piece uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_jointe record;
begin
  for v_jointe in
    select j.id, j.tenant_id, j.vis, j.created_by
      from capture.pieces j
     where j.id in (select app.ce_qui_accompagne_la_piece(p_piece))
       and j.vis <> 'partage'::app.vis_t
     order by j.id
       for update
  loop
    update capture.pieces
       set vis = 'partage'::app.vis_t, transmise_le = now(), gardee_le = null, updated_at = now()
     where id = v_jointe.id;
    -- Au rattrapage, personne n'agit : l'auteur de la preuve, et le fait le dit.
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (v_jointe.tenant_id, coalesce(auth.uid(), v_jointe.created_by), 'piece.vis_changed',
            'capture', 'pieces', v_jointe.id,
            jsonb_build_object('from', v_jointe.vis, 'to', 'partage', 'suit_la_source', p_piece,
                               'rattrapage', auth.uid() is null));
  end loop;
end
$function$;

revoke all on function app.transmettre_ce_qui_accompagne(uuid) from public;

create or replace function app.la_piece_transmet_ce_qu_elle_porte()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.vis is distinct from old.vis then
    update socle.ecritures
       set vis = new.vis, updated_at = now()
     where piece_id in (select app.versions_de_la_piece(new.id))
       and reverses_id is null
       and vis is distinct from new.vis
       and (new.vis = 'partage'::app.vis_t or status = 'proposee');
    if new.vis = 'partage'::app.vis_t then
      perform app.transmettre_ce_qui_accompagne(new.id);
    end if;
  end if;
  return new;
end $function$;

-- Les factures déjà chez le cabinet : leurs preuves les rejoignent. Une société dont la licence ou
-- le dossier refuse aujourd'hui une transmission garde les siennes ; le déploiement continue.
do $$
declare
  v_piece uuid;
begin
  for v_piece in
    -- La fonction une fois par facture : dans un `in`, elle se rejouait pour chaque pièce de la base.
    select distinct p.id
      from capture.pieces p
     cross join lateral app.ce_qui_accompagne_la_piece(p.id) as a(id)
      join capture.pieces j on j.id = a.id and j.vis <> 'partage'::app.vis_t
     where p.vis = 'partage'::app.vis_t and p.archivee_le is null
       and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
     order by p.id
  loop
    begin
      perform app.transmettre_ce_qui_accompagne(v_piece);
    exception when check_violation or insufficient_privilege then
      raise notice 'preuves non transmises pour la pièce % : %', v_piece, sqlerrm;
    end;
  end loop;
end $$;
