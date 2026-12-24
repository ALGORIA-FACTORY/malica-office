-- Chaque dossier dit son geste comptable.
--
-- Décision du dirigeant (23 décembre 2026) : la bibliothèque de la comptabilité montre les mêmes
-- sept dossiers que la société, et « Écriture libre » s'ouvre sur Gouvernance, Fiscal et social
-- et Autres.
--
-- Le geste est une donnée du référentiel (`ref.dossiers.geste_comptable`), jamais un code de
-- dossier écrit dans l'écran :
--   ecriture_libre  un justificatif s'y dépose pour saisir son écriture, et une pièce sans
--                   écriture ouvre la sienne ;
--   rapprochement   les pièces du dossier se travaillent ligne par ligne, à l'écran de
--                   rapprochement : une écriture libre sur un relevé entier compterait deux fois
--                   un mouvement déjà lettré ;
--   (nul)           rien de plus que la revue de chaque pièce.
--
-- Quatre suites :
--   1. « Autre document » admet une écriture libre (issue `libre`, journal des opérations
--      diverses) ; « Document non comptable » garde son sens : jamais d'écriture ;
--   2. `document_deposer` (p_a_saisir) accepte les types de ces dossiers, au-delà de la seule
--      famille comptable ; un type `jamais` (extrait RNE, carte fiscale) reste refusé ;
--   3. l'écriture d'un bulletin de paie ou d'une déclaration ne porte pas de code de taxe : un
--      salaire, une cotisation, un impôt ne sont pas une base de TVA (`hors_tva`). Sans cela,
--      `refus.ecriture.taxe_sans_tva` obligeait à les dire « exonérés », donc à les faire entrer
--      dans les achats de la déclaration. Une ligne de TVA, elle, porte toujours son code ;
--   4. aucune écriture ne naît d'elle-même : la règle de `socle.assert_bookable` ne change pas.

begin;

alter table ref.dossiers
  add column geste_comptable text,
  add constraint dossiers_geste_comptable_check
    check (geste_comptable in ('ecriture_libre', 'rapprochement'));

update ref.dossiers set geste_comptable = 'ecriture_libre'
 where code in ('gouvernance', 'fiscal_social', 'autres');
update ref.dossiers set geste_comptable = 'rapprochement' where code = 'banque';

comment on column ref.dossiers.geste_comptable is
  'Le geste que la comptabilité trouve en tête du dossier : ecriture_libre, rapprochement, ou '
  'aucun (nul). Décision du dirigeant, 23 décembre 2026.';

update ref.document_types set issue = 'libre', journal_libre = 'OD'
 where code = 'autre_document';

alter table ref.document_types add column hors_tva boolean not null default false;
update ref.document_types set hors_tva = true where famille = 'fiscal_social';
comment on column ref.document_types.hors_tva is
  'Les charges de ce type ne sont pas une base de TVA (paie, cotisations, impôts) : son écriture '
  'ne dit pas de code de taxe quand elle n''a pas de ligne de TVA.';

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
