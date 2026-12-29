-- Une clé de dépôt ne rend que le dépôt qu'elle a ouvert (29 décembre 2026).
--
-- Constat : après un envoi coupé, l'écran pouvait reprendre avec la même clé et un autre type, une
-- autre échéance ou d'autres impôts couverts. `public.document_deposer` rendait alors l'ancien
-- dépôt, et le PDF se rangeait sous le premier choix.
--
-- Ce que ce fichier pose : la même clé avec le même contenu rend le même dépôt ; avec un autre
-- client, type, visibilité, échéance ou couverture, elle est refusée. Deux envois de la même clé au
-- même instant passent l'un après l'autre : le second reçoit la pièce du premier, au lieu d'une
-- erreur. Le reste est inchangé.

begin;

CREATE OR REPLACE FUNCTION public.document_deposer(p_client uuid, p_type text, p_visible boolean, p_cle text, p_echeance uuid DEFAULT NULL::uuid, p_a_saisir boolean DEFAULT false, p_couvre uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cabinet  uuid;
  v_tenant   uuid;
  v_piece    uuid;
  v_depot    uuid;
  v_label    text;
  v_period   text;
  v_attendu  text;
  v_meme     boolean;
begin
  if auth.uid() is null or p_client is null or not app.prepare_le_dossier(p_client) then
    raise exception 'refus.depot.reserve' using errcode = '42501';
  end if;
  if coalesce(btrim(p_cle), '') = '' then
    raise exception 'refus.depot.cle' using errcode = '22023';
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

  -- Une clé, un dépôt à la fois : un envoi simultané attend ici, puis lit ce que le premier a validé.
  perform pg_advisory_xact_lock(hashtextextended('collab.documents_deposes:' || p_cle, 0));

  -- Rejouable : la même clé rend le même dépôt, avant tout contrôle d'un dépôt neuf : le PDF
  -- peut être arrivé et ses échéances déjà faites quand l'écran reprend après une coupure. La même
  -- clé avec un autre contenu ne rend pas l'ancien dépôt : elle se refuse.
  select d.piece_id,
         d.tenant_id = p_client
         and d.document_kind = p_type
         and d.visible_au_client = p_visible
         and d.echeance_id is not distinct from p_echeance
         and array(select a.echeance_id from collab.depots_autres_echeances a
                    where a.depot_id = d.id order by 1)
             = array(select distinct c.id from unnest(p_couvre) c(id) order by 1)
    into v_piece, v_meme
    from capture.pieces p
    join collab.documents_deposes d on d.piece_id = p.id
   where p.tenant_id in (p_client, v_cabinet) and p.idempotency_key = p_cle
     and d.depose_par = auth.uid()
   order by 2 desc nulls last
   limit 1;
  if v_piece is not null then
    if v_meme is not true then
      raise exception 'refus.depot.cle_reprise' using errcode = 'check_violation';
    end if;
    return jsonb_build_object('piece', v_piece, 'deja', true);
  end if;

  -- Un justificatif à saisir (« Écriture libre ») : un type dont l'issue admet une écriture, de la
  -- famille comptable ou d'un dossier dont le geste est l'écriture libre, visible et hors
  -- échéance ; sinon un type sans écriture d'un dossier qui reçoit les dépôts.
  if p_a_saisir and (not p_visible or p_echeance is not null) then
    raise exception 'refus.depot.a_saisir' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from ref.document_types d
                   join ref.dossiers x on x.code = d.dossier
                  where d.code = p_type
                    and ((p_a_saisir and d.issue in ('proposee', 'libre')
                          and (d.famille = 'comptable' or x.geste_comptable = 'ecriture_libre'))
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
    -- Une déclaration fiscale a un seul type, celui de son obligation, et la société la voit.
    v_attendu := app.document_de_l_echeance(p_echeance);
    if v_attendu is not null and (p_type <> v_attendu or not p_visible) then
      raise exception 'refus.depot.declaration' using errcode = 'check_violation';
    end if;
  end if;
  -- Un même PDF déclare plusieurs impôts : les autres échéances, du même mois, du même
  -- formulaire, encore à faire.
  if cardinality(p_couvre) > 0 and (
       v_attendu is null
       or exists (select 1 from unnest(p_couvre) c(id)
                   where c.id = p_echeance
                      or not exists (select 1 from schedule.echeances e
                                      where e.id = c.id and e.tenant_id = p_client
                                        and e.period = v_period and e.status <> 'fait'
                                        and app.document_de_l_echeance(e.id) = v_attendu))) then
    raise exception 'refus.depot.couvre' using errcode = 'check_violation';
  end if;

  v_piece := gen_random_uuid();
  insert into collab.documents_deposes (tenant_id, cabinet_org_id, piece_id, echeance_id,
                                        document_kind, visible_au_client, par_nom)
  values (p_client, v_cabinet, v_piece, p_echeance, p_type, p_visible,
          app.nom_au_moment(auth.uid()))
  returning id into v_depot;
  insert into collab.depots_autres_echeances (depot_id, echeance_id, tenant_id)
  select distinct v_depot, c.id, p_client from unnest(p_couvre) c(id);

  -- À la personne qui dépose, et à elle seule, tant que le fichier n'est pas enregistré :
  -- `app.depot_recu` la transmet.
  insert into capture.pieces (id, tenant_id, vis, source, storage_path, idempotency_key,
                              content_type, document_kind, document_kind_statut)
  values (v_piece, v_tenant, 'personnel', 'pdf', v_tenant::text || '/' || v_piece::text, p_cle,
          'application/pdf', p_type, 'confirme');

  -- Visible : la pièce est rangée, elle n'entre pas dans la file du cabinet. Un justificatif à
  -- saisir y entre : c'est l'écriture qui l'attend.
  if p_visible and not p_a_saisir then
    insert into capture.classements (tenant_id, cabinet_org_id, piece_id, document_kind, par_nom)
    values (p_client, v_cabinet, v_piece, p_type, app.nom_au_moment(auth.uid()));
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_client, auth.uid(), 'document.depose', 'collab', 'documents_deposes', v_depot,
          jsonb_build_object('piece', v_piece, 'type', p_type, 'visible', p_visible,
                             'echeance', p_echeance, 'couvre', to_jsonb(p_couvre),
                             'cabinet', v_cabinet,
                             'a_saisir', p_a_saisir));

  -- L'échéance passe à « faite » et le dirigeant est prévenu quand le PDF est enregistré
  -- (`app.depot_recu`), pas avant.
  return jsonb_build_object('piece', v_piece, 'deja', false);
end
$function$;

commit;
