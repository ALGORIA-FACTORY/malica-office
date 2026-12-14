-- Une pièce sans proposition admet une écriture libre.
--
-- Décisions du dirigeant (14 décembre 2026) :
--   * Malica ne propose une écriture que pour peu de types, pour ne pas faire d'erreurs ;
--   * sur une pièce sans proposition (un PV d'AGE, une déclaration...), la proposition est
--     grisée et un interrupteur ouvre une écriture libre, autant de lignes que voulu ;
--   * l'interrupteur s'ouvre pour tout, sauf les documents non comptables ;
--   * l'écriture est proposée pour les factures, l'avoir et les frais bancaires du relevé.
--
-- Jusqu'ici, `porte_ecriture` disait tout : la base refusait toute écriture sur une pièce d'un
-- type sans proposition, et le comptable devait retyper un PV en facture. Chaque type reçoit
-- désormais son issue (`ref.document_types.issue`) :
--   proposee   le moteur propose l'écriture : les factures, et l'avoir, en contre-passation de
--              sa facture d'origine (`ecriture-d-avoir.ts`, existant depuis le 1er novembre 2026) ;
--   reglement  la pièce prouve un paiement ; l'écriture naît du parcours des règlements ;
--   libre      rien n'est proposé ; le comptable peut saisir une écriture, dans `journal_libre` ;
--   jamais     la pièce se classe, sans écriture.
-- `porte_ecriture` garde son sens propre : le TYPE dit à lui seul le côté d'une facture (achat
-- ou vente), et le côté est réservé au cabinet. L'avoir ne le dit pas (son côté se tranche) :
-- il est proposé sans porter l'écriture au sens de `porte_ecriture`.
-- L'issue et le journal sont des données du référentiel : rien n'est écrit dans le code.
-- Le dépôt d'un justificatif à saisir (`document_deposer`, p_a_saisir) suit l'issue.

begin;

alter table ref.document_types
  add column issue text,
  add column journal_libre text references ref.journals (code);

update ref.document_types set issue = case
    when porte_ecriture or code = 'avoir' then 'proposee'
    when code in ('justificatif_paiement', 'recu_de_paiement') then 'reglement'
    when famille = 'non_comptable'
      or code in ('bon_livraison', 'carte_identification_fiscale', 'extrait_rne') then 'jamais'
    else 'libre'
  end;
update ref.document_types set journal_libre = 'OD' where issue = 'libre';

alter table ref.document_types
  alter column issue set not null,
  add constraint document_types_issue_check
    check (issue in ('proposee', 'reglement', 'libre', 'jamais')),
  add constraint document_types_issue_et_porte_ecriture
    check (not porte_ecriture or issue = 'proposee'),
  add constraint document_types_journal_libre_si_libre
    check ((issue = 'libre') = (journal_libre is not null));

comment on column ref.document_types.issue is
  'Ce que devient une pièce de ce type : proposee (le moteur propose l''écriture), reglement '
  '(l''écriture naît du règlement), libre (le comptable peut saisir une écriture libre), '
  'jamais (classée sans écriture). Décision du dirigeant, 14 décembre 2026.';
comment on column ref.document_types.journal_libre is
  'Le journal de l''écriture libre saisie sur une pièce de ce type ; seulement si issue = libre.';

CREATE OR REPLACE FUNCTION socle.assert_bookable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'socle', 'identity', 'capture', 'ref', 'app', 'pg_catalog'
AS $function$
declare
  v_debit  numeric(38,3);
  v_credit numeric(38,3);
  v_count  integer;
  v_mode   app.validation_mode_t;
  v_kind   text;
  v_statut text;
  v_porte  boolean;
begin
  if new.status = 'booked' and (old.status is distinct from 'booked') then
    select count(*), coalesce(sum(l.debit),0), coalesce(sum(l.credit),0)
      into v_count, v_debit, v_credit
      from socle.ecriture_lignes l where l.ecriture_id = new.id;

    if v_count = 0 then
      raise exception 'refus.ecriture.sans_ligne'
        using errcode = 'check_violation';
    end if;
    if v_debit <> v_credit then
      raise exception '%', app.refus_avec_valeurs('refus.ecriture.desequilibree', 'debit', (v_debit)::text, 'credit', (v_credit)::text)
        using errcode = 'check_violation';
    end if;

    /*
     * Ce qui a été photographié doit être un document qui admet une écriture, et
     * son type doit être ÉTABLI — par le cabinet qui valide ou force
     * (`piece_type_etabli_par_le_cabinet`), ou par la personne qui l'a
     * précisé (`capture_precision_persist`).
     *
     * Une écriture sans pièce reste possible — une écriture d'à-nouveaux, une
     * régularisation. C'est le rattachement à une pièce qui est contrôlé, pas
     * son existence.
     *
     * Une photo reprise : c'est la version courante qui dit le type (un
     * règlement saisi sur l'ancienne garde son écriture sur l'ancienne).
     */
    if new.piece_id is not null then
      select p.document_kind, p.document_kind_statut
        into v_kind, v_statut
        from capture.pieces p where p.id = app.version_courante(new.piece_id);

      if v_statut is distinct from 'confirme' then
        raise exception 'refus.inscription.type_inconnu'
          using errcode = 'check_violation';
      end if;

      /*
       * Une écriture proposée (facture, avoir : `issue = 'proposee'`), ou une écriture
       * libre sur une pièce sans proposition (`issue = 'libre'`), dans le seul
       * journal que le référentiel lui donne (`journal_libre`).
       */
      select t.issue = 'proposee' or (t.issue = 'libre' and new.journal = t.journal_libre)
        into v_porte
        from ref.document_types t where t.code = v_kind;

      if coalesce(v_porte, false) = false then
        raise exception 'refus.inscription.type_sans_ecriture'
          using errcode = 'check_violation';
      end if;
    end if;

    select o.validation_mode into v_mode
      from identity.organizations o where o.id = new.tenant_id;
    new.booked_autonome := (v_mode = 'autonome');
  end if;

  if new.review_outcome = 'valide' and new.reviewed_by is not null then
    select o.validation_mode into v_mode
      from identity.organizations o where o.id = new.tenant_id;
    -- Le mandat ne rend pas le double regard obligatoire : le cabinet le décide
    -- (`collab.reglages_cabinet.double_validation_au_dela`). NULL, ou aucun
    -- réglage, signifie jamais ; zéro couvre tout montant positif. Tous les
    -- mandats actifs comptent : un autre cabinet ne contourne pas le seuil d'un
    -- cabinet déjà engagé sur ce dossier.
    if v_mode = 'mandate' and new.reviewed_by = new.booked_by and exists (
      select 1
        from identity.engagements e
        join collab.reglages_cabinet r on r.tenant_id = e.cabinet_org_id
       where e.pme_org_id = new.tenant_id and e.status = 'actif'
         and r.double_validation_au_dela is not null
         and (select coalesce(sum(l.debit), 0)
                from socle.ecriture_lignes l where l.ecriture_id = new.id)
             > r.double_validation_au_dela
    ) then
      raise exception 'chk_ecr_4eyes : le seuil du cabinet exige un superviseur distinct de celui qui a comptabilise'
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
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

-- « Écriture libre » ne dépose que ce qui admet une écriture : ni un bon de livraison, ni une
-- preuve de paiement (son écriture naît du règlement).
CREATE OR REPLACE FUNCTION public.document_deposer(p_client uuid, p_type text, p_visible boolean, p_cle text, p_echeance uuid DEFAULT NULL::uuid, p_a_saisir boolean DEFAULT false)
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
                    and ((p_a_saisir and d.famille = 'comptable' and d.issue in ('proposee', 'libre'))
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
$function$;

commit;
