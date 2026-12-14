-- Le cabinet dépose un document dans le dossier du client.
--
-- Constat (13 décembre 2026, maquette validée de l'espace comptabilité) : une déclaration
-- déposée (l'accusé TEJ, la CNSS) restait sur le poste du comptable. Le dirigeant ne la voyait
-- pas, et l'échéance se cochait « faite » sans preuve.
--
-- Règle : le cabinet dépose un PDF sous un type d'un dossier qui reçoit les dépôts
-- (« Fiscal et social », « Gouvernance »). Visible, le document rejoint le dossier du client et
-- son dirigeant est prévenu ; interne, il reste au cabinet. Déposé sur une échéance, celle-ci
-- passe à « faite », et l'écran la dit « Déposée ».
--
-- Ce que ce fichier pose :
--   1. `ref.dossiers.recoit_les_depots` : les dossiers où le cabinet dépose (paramètre en base).
--   2. `collab.documents_deposes` : le dépôt, en ajout seul, daté et signé.
--   3. `app.depot_du_cabinet_en_cours` : la pièce que la porte crée dans la même transaction.
--      Les deux gardes de la transmission (droit d'envoi, licence) la laissent passer : un dépôt
--      du cabinet n'est pas un envoi de la société.
--   4. La porte `public.document_deposer` : à qui prépare le dossier.
--   5. `public.echeances_v` dit la pièce déposée sur l'échéance.

begin;

-- --- 1. Les dossiers qui reçoivent les dépôts --------------------------------------------------

alter table ref.dossiers add column recoit_les_depots boolean not null default false;
comment on column ref.dossiers.recoit_les_depots is
  'Le cabinet peut y déposer un document (13 décembre 2026) : public.document_deposer.';
update ref.dossiers set recoit_les_depots = true where code in ('fiscal_social', 'gouvernance');

-- --- 2. Le dépôt --------------------------------------------------------------------------------

create table collab.documents_deposes (
  id                uuid primary key default gen_random_uuid(),
  -- La société du dossier ; le cabinet qui dépose.
  tenant_id         uuid not null references identity.organizations (id),
  cabinet_org_id    uuid not null references identity.organizations (id),
  -- La pièce naît après le dépôt, dans la même transaction (voir 3).
  piece_id          uuid not null unique
                    references capture.pieces (id) deferrable initially deferred,
  echeance_id       uuid references schedule.echeances (id) on delete set null,
  document_kind     text not null references ref.document_types (code),
  visible_au_client boolean not null,
  depose_par        uuid not null default auth.uid(),
  par_nom           text,
  depose_le         timestamptz not null default now()
);

comment on table collab.documents_deposes is
  'Un document déposé par le cabinet dans le dossier d''un client, en ajout seul '
  '(13 décembre 2026). Visible : la pièce est à la société ; interne : au cabinet. '
  'Écrit par public.document_deposer.';

create index documents_deposes_tenant_idx on collab.documents_deposes (tenant_id, depose_le desc);
create index documents_deposes_cabinet_idx on collab.documents_deposes (cabinet_org_id);
create index documents_deposes_echeance_idx on collab.documents_deposes (echeance_id);
create index documents_deposes_type_idx on collab.documents_deposes (document_kind);

create trigger documents_deposes_ajout_seulement
  before update or delete on collab.documents_deposes
  for each row execute function app.deny_mutation();

alter table collab.documents_deposes enable row level security;
alter table collab.documents_deposes force row level security;
revoke all on table collab.documents_deposes from public, anon;
grant select on table collab.documents_deposes to authenticated;
-- Le cabinet voit ses dépôts ; la société, ceux qui lui sont visibles.
create policy documents_deposes_sel on collab.documents_deposes
  for select to authenticated
  using (cabinet_org_id in (select app.member_orgs())
         or (visible_au_client and tenant_id in (select app.member_orgs()))
         or (select app.is_platform()));
create trigger service_hors_perimetre before insert or update or delete
  on collab.documents_deposes
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on collab.documents_deposes as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on collab.documents_deposes
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- --- 3. La pièce d'un dépôt en cours -------------------------------------------------------------

-- Comme `app.remplacement_en_cours` : le dépôt inscrit dans CETTE transaction (`now()` est
-- l'heure de la transaction). Rien d'autre n'ouvre ce passage.
create or replace function app.depot_du_cabinet_en_cours(p_piece uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from collab.documents_deposes d
                  where d.piece_id = p_piece and d.depose_le = now())
$$;
revoke all on function app.depot_du_cabinet_en_cours(uuid) from public, anon;
-- La garde de la licence s'exécute sous l'appelant : comme `app.remplacement_en_cours`.
grant execute on function app.depot_du_cabinet_en_cours(uuid) to authenticated;

-- Repris à l'identique de leur dernière version, plus le dépôt du cabinet.
create or replace function app.seul_qui_en_a_le_droit_transmet()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.vis = 'partage'::app.vis_t
     and (tg_op = 'INSERT' or old.vis is distinct from new.vis)
     and not app.remplacement_en_cours(new.id)
     and not app.depot_du_cabinet_en_cours(new.id)
     and not (new.source_piece_id is not null
              and exists (select 1 from capture.pieces s
                           where s.id = app.version_courante(new.source_piece_id)
                             and s.tenant_id = new.tenant_id
                             and s.vis = 'partage'::app.vis_t))
     and (auth.uid() is not null or app.api_tenant() is not null)
     and not app.a_le_droit(new.tenant_id, 'envoi.cabinet') then
    raise exception 'refus.envoi.reserve_au_proprietaire'
      using errcode = '42501', hint = 'envoi.proprietaire';
  end if;
  return new;
end
$$;

create or replace function app.une_piece_transmise_exige_une_licence_active()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.vis = 'partage'::app.vis_t
     and (tg_op = 'INSERT' or old.vis is distinct from new.vis)
     and not app.remplacement_en_cours(new.id)
     and not app.depot_du_cabinet_en_cours(new.id)
  then
    perform app.exiger_licence_active(new.tenant_id, 'transmission');
  end if;
  return new;
end $$;

-- --- 4. La porte --------------------------------------------------------------------------------

-- Comme les autres gestes du cabinet sur le dossier de la société, la porte n'est pas au
-- portier : la pièce visible est à la société, dont les politiques n'admettent que ses membres.
-- Elle fait elle-même chacun de ses contrôles. Les octets suivent par la route de dépôt
-- (`/pieces/:id/contenu`), qui scelle leur empreinte.
create or replace function public.document_deposer(p_client uuid, p_type text,
                                                   p_visible boolean, p_cle text,
                                                   p_echeance uuid default null)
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
  if not exists (select 1 from ref.document_types d
                   join ref.dossiers x on x.code = d.dossier
                  where d.code = p_type and not d.porte_ecriture and x.recoit_les_depots) then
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

  -- Visible : la pièce est rangée, elle n'entre pas dans la file du cabinet.
  if p_visible then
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
                             'echeance', p_echeance, 'cabinet', v_cabinet));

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

revoke all on function public.document_deposer(uuid, text, boolean, text, uuid) from public, anon;
grant execute on function public.document_deposer(uuid, text, boolean, text, uuid) to authenticated;

-- --- 5. L'échéance dit sa pièce déposée --------------------------------------------------------

-- Repris à l'identique, plus la dernière pièce déposée sur l'échéance (sous la politique du
-- dépôt : le client ne voit pas un dépôt interne).
create or replace view public.echeances_v with (security_invoker = true) as
 SELECT e.id,
    e.tenant_id,
    e.entity_id,
    e.kind,
    e.label,
    e.period,
    e.due_date,
    e.pack_version_id,
    e.status,
    e.created_at,
    e.updated_at,
    e.fait_le,
    e.fait_par,
    COALESCE(fo.echeance_regle, op.regle) AS echeance_regle,
    fo.texte_source,
    fo.article,
    COALESCE(fo.periodicite, op.periodicite) AS periodicite,
    COALESCE(e.date_legale, e.due_date) AS date_legale,
    e.date_origine,
    e.report_motif,
    e.report_source,
    ( SELECT d.piece_id
        FROM collab.documents_deposes d
       WHERE d.echeance_id = e.id
       ORDER BY d.depose_le DESC
      LIMIT 1) AS depot_piece_id
   FROM (((schedule.echeances e
     JOIN identity.organizations o ON ((o.id = e.tenant_id)))
     LEFT JOIN ref.fiscal_obligations fo ON (((fo.jurisdiction = o.jurisdiction) AND (fo.code = e.kind) AND (fo.valid_from <= COALESCE(e.date_legale, e.due_date)) AND ((fo.valid_to IS NULL) OR (fo.valid_to > COALESCE(e.date_legale, e.due_date))))))
     LEFT JOIN collab.obligations_propres op ON (((e.kind ~~ 'CAB:%'::text) AND ((op.id)::text = substr(e.kind, 5)))));

commit;
