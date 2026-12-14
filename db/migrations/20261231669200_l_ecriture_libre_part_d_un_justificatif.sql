-- L'écriture libre part d'un justificatif.
--
-- Décision du dirigeant (14 décembre 2026, carte « Écriture libre ») : le bouton de la maquette
-- fait d'abord déposer la pièce justificative au dossier du client, puis ouvre sa revue pour
-- saisir l'écriture. Aucune écriture sans pièce.
--
-- La porte `public.document_deposer` ne déposait que des types sans écriture, et rangeait
-- aussitôt la pièce visible (« Classée », hors de la file). Elle reçoit `p_a_saisir` : la pièce,
-- visible et hors échéance, est d'un type comptable (facture, avoir, ticket, relevé, note de frais…), et
-- n'est pas rangée ; elle entre dans la file du cabinet, où l'écriture se saisit sur elle. Le
-- reste est inchangé.

begin;

drop function public.document_deposer(uuid, text, boolean, text, uuid);

create function public.document_deposer(p_client uuid, p_type text, p_visible boolean,
                                        p_cle text, p_echeance uuid default null,
                                        p_a_saisir boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cabinet  uuid;
  v_tenant   uuid;
  v_piece    uuid;
  v_depot    uuid;
  v_label    text;
  v_period   text;
begin
  if auth.uid() is null or p_client is null or not app.prepare_le_dossier(p_client) then
    raise exception 'refus.depot.reserve' using errcode = '42501';
  end if;
  if coalesce(btrim(p_cle), '') = '' then
    raise exception 'refus.depot.cle' using errcode = '22023';
  end if;
  -- Un justificatif à saisir (« Écriture libre ») : un type de la famille comptable, visible et
  -- hors échéance ; sinon un type sans écriture d'un dossier qui reçoit les dépôts.
  if p_a_saisir and (not p_visible or p_echeance is not null) then
    raise exception 'refus.depot.a_saisir' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from ref.document_types d
                   join ref.dossiers x on x.code = d.dossier
                  where d.code = p_type
                    and ((p_a_saisir and d.famille = 'comptable')
                         or (not p_a_saisir and not d.porte_ecriture and x.recoit_les_depots))) then
    raise exception '%', app.refus_avec_valeurs('refus.depot.type', 'type', coalesce(p_type, ''))
      using errcode = 'check_violation';
  end if;
  if p_echeance is not null then
    select e.label, e.period into v_label, v_period
      from schedule.echeances e where e.id = p_echeance and e.tenant_id = p_client;
    if v_label is null then
      raise exception 'refus.introuvable.echeance' using errcode = '42501';
    end if;
  end if;

  -- Le cabinet qui dépose : celui dont l'appelant est membre et qui tient le dossier ; le
  -- comptable interne dépose pour la société elle-même.
  select e.cabinet_org_id into v_cabinet
    from identity.engagements e
   where e.pme_org_id = p_client
     and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
     and e.cabinet_org_id in (select app.member_orgs())
   order by e.starts_on desc
   limit 1;
  v_cabinet := coalesce(v_cabinet, p_client);
  v_tenant := case when p_visible then p_client else v_cabinet end;

  -- Rejouable : la même clé rend le même dépôt.
  select d.piece_id into v_piece
    from collab.documents_deposes d
    join capture.pieces p on p.id = d.piece_id
   where d.tenant_id = p_client and d.depose_par = auth.uid()
     and p.tenant_id = v_tenant and p.idempotency_key = p_cle;
  if v_piece is not null then
    return jsonb_build_object('piece', v_piece, 'deja', true);
  end if;

  v_piece := gen_random_uuid();
  insert into collab.documents_deposes (tenant_id, cabinet_org_id, piece_id, echeance_id,
                                        document_kind, visible_au_client, par_nom)
  values (p_client, v_cabinet, v_piece, p_echeance, p_type, p_visible,
          app.nom_au_moment(auth.uid()))
  returning id into v_depot;

  insert into capture.pieces (id, tenant_id, vis, source, storage_path, idempotency_key,
                              content_type, document_kind, document_kind_statut, transmise_le)
  values (v_piece, v_tenant, 'partage', 'pdf', v_tenant::text || '/' || v_piece::text, p_cle,
          'application/pdf', p_type, 'confirme', now());

  -- Visible : la pièce est rangée, elle n'entre pas dans la file du cabinet. Un justificatif à
  -- saisir y entre : c'est l'écriture qui l'attend.
  if p_visible and not p_a_saisir then
    insert into capture.classements (tenant_id, cabinet_org_id, piece_id, document_kind, par_nom)
    values (p_client, v_cabinet, v_piece, p_type, app.nom_au_moment(auth.uid()));
  end if;

  if p_echeance is not null then
    update schedule.echeances
       set status = 'fait', fait_le = (select plateforme.jour_de_la_plateforme()),
           fait_par = auth.uid()
     where id = p_echeance and status <> 'fait';
    if found then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                   object_id, payload)
      values (p_client, auth.uid(), 'echeance.faite', 'schedule', 'echeances', p_echeance,
              jsonb_build_object('depot', v_depot, 'piece', v_piece));
    end if;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_client, auth.uid(), 'document.depose', 'collab', 'documents_deposes', v_depot,
          jsonb_build_object('piece', v_piece, 'type', p_type, 'visible', p_visible,
                             'echeance', p_echeance, 'cabinet', v_cabinet,
                             'a_saisir', p_a_saisir));

  -- Le dirigeant est prévenu ; le cabinet, non (`chez` : le propriétaire seul).
  if p_visible then
    perform notif.emettre(p_client, 'document.depose',
      jsonb_build_object('piece_id', v_piece, 'type', p_type, 'chez', 'proprietaire',
                         'cabinet', (select o.name from identity.organizations o
                                      where o.id = v_cabinet),
                         'echeance', v_label, 'periode', v_period));
  end if;

  return jsonb_build_object('piece', v_piece, 'deja', false);
end
$$;

revoke all on function public.document_deposer(uuid, text, boolean, text, uuid, boolean)
  from public, anon;
grant execute on function public.document_deposer(uuid, text, boolean, text, uuid, boolean)
  to authenticated;

commit;
