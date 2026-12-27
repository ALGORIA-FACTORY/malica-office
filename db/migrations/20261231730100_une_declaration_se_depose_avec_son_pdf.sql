-- Une déclaration fiscale se dépose avec son PDF (27 décembre 2026).
--
-- Constats :
--   * `public.document_deposer` passait l'échéance à « faite » et prévenait le dirigeant avant que
--     le PDF soit enregistré : un envoi coupé laissait une déclaration « Déposée » sans document ;
--   * « Marquer faite » déclarait sans PDF ;
--   * la déclaration mensuelle est un seul formulaire pour la TVA, les retenues, la TCL, le
--     timbre, la TFP et le FOPROLOS, mais un dépôt ne couvrait qu'une échéance ;
--   * son type se choisissait à la main, entre « Déclaration TVA » et « Déclaration d'impôt ».
--
-- Ce que ce fichier pose :
--   1. `ref.fiscal_obligations.document_type` et `grille_code` : le document et le formulaire qui
--      déclarent une obligation. Renseigné, le PDF est exigé.
--   2. `collab.depots_autres_echeances` : les autres échéances du même PDF, en ajout seul.
--      `collab.depots_recus` : le moment où le PDF arrive.
--   3. `app.depot_recu` : l'échéance est faite et le dirigeant prévenu quand l'empreinte du PDF est
--      scellée, dans la même transaction.
--   4. `public.echeance_marquer` : à qui prépare le dossier, ou au dirigeant sans mandat.
--   5. `public.echeances_v` dit le document attendu et le PDF, pour chaque échéance couverte.

begin;

-- --- 1. Le document qui déclare une obligation --------------------------------------------------

alter table ref.fiscal_obligations
  add column document_type text references ref.document_types (code),
  add column grille_code text;
comment on column ref.fiscal_obligations.document_type is
  'Le type du document qui la déclare ; renseigné, elle n''est faite qu''avec son PDF.';
comment on column ref.fiscal_obligations.grille_code is
  'Le formulaire (`ref.grilles.code`) qui la porte : plusieurs impôts partagent le même.';
create index fiscal_obligations_document_type_idx on ref.fiscal_obligations (document_type);

update ref.fiscal_obligations
   set document_type = 'declaration_impot',
       grille_code = case when periodicite = 'mensuelle' then 'declaration_mensuelle' end
 where jurisdiction = 'TN'
   and periodicite in ('mensuelle', 'trimestrielle')
   and split_part(code, '_', 1) in ('TVA', 'RS', 'TCL', 'TIMBRE', 'TFP', 'FOPROLOS');

create or replace function app.document_de_l_echeance(p_echeance uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select o.document_type
    from schedule.echeances e
    join identity.organizations s on s.id = e.tenant_id
    join ref.fiscal_obligations o on o.jurisdiction = s.jurisdiction and o.code = e.kind
   where e.id = p_echeance and o.document_type is not null
   order by o.valid_from desc
   limit 1
$$;
comment on function app.document_de_l_echeance(uuid) is
  'Le type du document qui déclare cette échéance ; nul : elle se marque faite sans document.';
revoke all on function app.document_de_l_echeance(uuid) from public, anon;

-- --- 2. Les autres échéances du même PDF --------------------------------------------------------

create table collab.depots_autres_echeances (
  depot_id    uuid not null references collab.documents_deposes (id),
  echeance_id uuid not null references schedule.echeances (id),
  tenant_id   uuid not null references identity.organizations (id),
  created_at  timestamptz not null default now(),
  primary key (depot_id, echeance_id)
);
comment on table collab.depots_autres_echeances is
  'Les échéances qu''un PDF déposé déclare en plus de la sienne (`documents_deposes.echeance_id`), '
  'en ajout seul. Écrit par public.document_deposer.';
create index depots_autres_echeances_echeance_idx on collab.depots_autres_echeances (echeance_id);
create index depots_autres_echeances_tenant_idx on collab.depots_autres_echeances (tenant_id);
create trigger depots_autres_echeances_ajout_seulement
  before update or delete on collab.depots_autres_echeances
  for each row execute function app.deny_mutation();
alter table collab.depots_autres_echeances enable row level security;
alter table collab.depots_autres_echeances force row level security;
revoke all on table collab.depots_autres_echeances from public, anon;
grant select on table collab.depots_autres_echeances to authenticated;
-- Elle se voit comme son dépôt.
create policy depots_autres_echeances_sel on collab.depots_autres_echeances
  for select to authenticated
  using (tenant_id = (select d.tenant_id from collab.documents_deposes d where d.id = depot_id));
create trigger service_hors_perimetre before insert or update or delete
  on collab.depots_autres_echeances
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on collab.depots_autres_echeances as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on collab.depots_autres_echeances
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- Le PDF d'un dépôt est arrivé, et quand : le dépôt s'inscrit avant ses octets, parfois la veille.
create table collab.depots_recus (
  depot_id  uuid primary key references collab.documents_deposes (id),
  tenant_id uuid not null references identity.organizations (id),
  recu_le   timestamptz not null default now()
);
comment on table collab.depots_recus is
  'Le moment où le PDF d''un dépôt est enregistré, en ajout seul. Écrit par app.depot_recu.';
create index depots_recus_tenant_idx on collab.depots_recus (tenant_id);
-- Les dépôts d'avant : le PDF est arrivé dans la foulée du dépôt.
insert into collab.depots_recus (depot_id, tenant_id, recu_le)
select d.id, d.tenant_id, d.depose_le
  from collab.documents_deposes d
  join capture.pieces p on p.id = d.piece_id
 where p.sha256 is not null or p.doublon_de is not null;
create trigger depots_recus_ajout_seulement
  before update or delete on collab.depots_recus
  for each row execute function app.deny_mutation();
alter table collab.depots_recus enable row level security;
alter table collab.depots_recus force row level security;
revoke all on table collab.depots_recus from public, anon;
grant select on table collab.depots_recus to authenticated;
-- Elle se voit comme son dépôt.
create policy depots_recus_sel on collab.depots_recus
  for select to authenticated
  using (tenant_id = (select d.tenant_id from collab.documents_deposes d where d.id = depot_id));
create trigger service_hors_perimetre before insert or update or delete
  on collab.depots_recus
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on collab.depots_recus as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on collab.depots_recus
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- Le jour où le dernier PDF de cette échéance est arrivé.
create or replace function app.jour_du_depot(p_echeance uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select (max(r.recu_le) at time zone plateforme.fuseau_de_la_plateforme())::date
    from collab.depots_recus r
    join collab.documents_deposes d on d.id = r.depot_id
   where (d.echeance_id = p_echeance
          or exists (select 1 from collab.depots_autres_echeances a
                      where a.depot_id = d.id and a.echeance_id = p_echeance))
$$;
revoke all on function app.jour_du_depot(uuid) from public, anon;

-- --- 3. Le PDF est enregistré : l'échéance est faite --------------------------------------------

create or replace function app.depot_recu(p_piece uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d   collab.documents_deposes;
  v   record;
begin
  select * into d from collab.documents_deposes x where x.piece_id = p_piece;
  if d.id is null then
    return;
  end if;
  -- Une pièce sans empreinte (`non_scellee`) repasse ici quand l'envoi est rejoué : déjà reçu,
  -- rien ne se refait et personne n'est prévenu deux fois.
  insert into collab.depots_recus (depot_id, tenant_id) values (d.id, d.tenant_id)
  on conflict (depot_id) do nothing;
  if not found then
    return;
  end if;
  for v in
    update schedule.echeances e
       set status = 'fait', fait_le = (select plateforme.jour_de_la_plateforme()),
           fait_par = d.depose_par
     where e.status <> 'fait'
       and (e.id = d.echeance_id
            or e.id in (select a.echeance_id from collab.depots_autres_echeances a
                         where a.depot_id = d.id))
    returning e.id
  loop
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (d.tenant_id, d.depose_par, 'echeance.faite', 'schedule', 'echeances', v.id,
            jsonb_build_object('depot', d.id, 'piece', p_piece));
  end loop;
  -- Le dirigeant est prévenu ; la comptabilité, non (`chez` : le propriétaire seul).
  if d.visible_au_client then
    perform notif.emettre(d.tenant_id, 'document.depose',
      jsonb_build_object('piece_id', p_piece, 'type', d.document_kind, 'chez', 'proprietaire',
                         'cabinet', (select o.name from identity.organizations o
                                      where o.id = d.cabinet_org_id),
                         'echeance', (select e.label from schedule.echeances e
                                       where e.id = d.echeance_id),
                         'periode', (select e.period from schedule.echeances e
                                      where e.id = d.echeance_id)));
  end if;
end
$$;
comment on function app.depot_recu(uuid) is
  'Le PDF d''un dépôt est enregistré : ses échéances sont faites et le dirigeant prévenu. '
  'Appelée au scellement de l''empreinte ; rejouée, ou sans dépôt, ne fait rien.';
revoke all on function app.depot_recu(uuid) from public, anon;
grant execute on function app.depot_recu(uuid) to portier;

CREATE OR REPLACE FUNCTION public.capture_sceller_empreinte(p_piece uuid, p_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v record;
  v_original uuid;
begin
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'refus.piece.empreinte' using errcode = '22023';
  end if;
  select id, tenant_id, sha256, doublon_de into v
    from capture.pieces where id = p_piece for update;
  if v.id is null then
    raise exception 'refus.introuvable.piece' using errcode = 'P0002';
  end if;

  -- Remplacée pendant que ses octets voyageaient (file hors ligne) : ils
  -- arrivent trop tard, et le disent — ni « scellée », ni panne.
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;

  -- Déjà scellée : même contenu, rien à faire ; autre contenu, refus.
  if v.sha256 is not null then
    if v.sha256 <> p_sha256 then
      raise exception 'refus.piece.scellee'
        using errcode = '23514';
    end if;
    return jsonb_build_object('sha256', v.sha256, 'doublonDe', null, 'etat', 'deja_scellee');
  end if;
  if v.doublon_de is not null then
    return jsonb_build_object('sha256', p_sha256, 'doublonDe', v.doublon_de, 'etat', 'doublon');
  end if;

  -- L'original d'un doublon n'est jamais une version de la même pièce, ni une
  -- version remplacée : la même règle que la détection à l'analyse.
  select p.id into v_original
    from capture.pieces p
   where p.tenant_id = v.tenant_id and p.sha256 = p_sha256 and p.id <> p_piece
     and p.id not in (select app.versions_de_la_piece(p_piece))
     and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
   limit 1;

  if v_original is not null then
    update capture.pieces set doublon_de = v_original where id = p_piece;
  else
    begin
      update capture.pieces set sha256 = p_sha256 where id = p_piece;
    exception when unique_violation then
      -- L'empreinte est déjà tenue — par une pièce que l'appelant ne voit pas,
      -- ou par une version de cette pièce : on ne la nomme pas.
      perform app.depot_recu(p_piece);
      return jsonb_build_object('sha256', p_sha256, 'doublonDe', null, 'etat', 'non_scellee');
    end;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v.tenant_id, auth.uid(), 'piece.recue', 'capture', 'pieces', p_piece,
          jsonb_build_object('sha256', p_sha256, 'doublonDe', v_original));
  -- Un document déposé par la comptabilité : son échéance est faite maintenant.
  perform app.depot_recu(p_piece);

  return jsonb_build_object('sha256', p_sha256, 'doublonDe', v_original,
                            'etat', case when v_original is null then 'scellee' else 'doublon' end);
end
$$;

-- --- 4. Les portes -------------------------------------------------------------------------------

drop function public.document_deposer(uuid, text, boolean, text, uuid, boolean);
CREATE OR REPLACE FUNCTION public.document_deposer(p_client uuid, p_type text, p_visible boolean, p_cle text, p_echeance uuid DEFAULT NULL::uuid, p_a_saisir boolean DEFAULT false, p_couvre uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_cabinet  uuid;
  v_tenant   uuid;
  v_piece    uuid;
  v_depot    uuid;
  v_label    text;
  v_period   text;
  v_attendu  text;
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

  -- Rejouable : la même clé rend le même dépôt, avant tout contrôle d'un dépôt neuf : le PDF
  -- peut être arrivé et ses échéances déjà faites quand l'écran reprend après une coupure.
  select d.piece_id into v_piece
    from collab.documents_deposes d
    join capture.pieces p on p.id = d.piece_id
   where d.tenant_id = p_client and d.depose_par = auth.uid()
     and p.tenant_id = v_tenant and p.idempotency_key = p_cle;
  if v_piece is not null then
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
$$;
revoke all on function public.document_deposer(uuid, text, boolean, text, uuid, boolean, uuid[])
  from public, anon;
grant execute on function public.document_deposer(uuid, text, boolean, text, uuid, boolean, uuid[])
  to authenticated;

CREATE OR REPLACE FUNCTION public.echeance_marquer(p_id uuid, p_fait boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v        record;
  v_status text;
  v_jour   date := (select plateforme.jour_de_la_plateforme());
begin
  select id, tenant_id, due_date, status into v from schedule.echeances where id = p_id;
  if v.id is null
     or not (v.tenant_id in (select app.member_orgs())
             or v.tenant_id in (select app.engaged_orgs())
             or app.is_platform()) then
    raise exception 'refus.introuvable.echeance' using errcode = '42501';
  end if;
  -- Qui tient la comptabilité confirme ; sans mandat, le dirigeant.
  if not (app.prepare_le_dossier(v.tenant_id)
          or app.is_platform()
          or (app.has_org_role(v.tenant_id, array['dirigeant'])
              and not app.mandat_externe_en_vigueur(v.tenant_id))) then
    raise exception 'refus.echeance.reserve' using errcode = '42501';
  end if;
  -- Déjà faite : son jour de déclaration ne bouge pas.
  if p_fait and v.status = 'fait' then
    return jsonb_build_object('status', v.status);
  end if;
  -- Une déclaration fiscale n'est faite qu'avec son PDF ; rouverte par erreur, elle retrouve le
  -- jour de son dépôt.
  if p_fait and app.document_de_l_echeance(p_id) is not null then
    select app.jour_du_depot(p_id) into v_jour;
    if v_jour is null then
      raise exception 'refus.echeance.pdf' using errcode = 'check_violation';
    end if;
  end if;

  v_status := case
    when p_fait then 'fait'
    when v.due_date < (select plateforme.jour_de_la_plateforme()) then 'en_retard'
    else 'a_venir'
  end;

  update schedule.echeances
     set status   = v_status,
         fait_le  = case when p_fait then v_jour else null end,
         fait_par = case when p_fait then auth.uid() else null end
   where id = p_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v.tenant_id, auth.uid(),
          case when p_fait then 'echeance.faite' else 'echeance.rouverte' end,
          'schedule', 'echeances', p_id,
          jsonb_build_object('due_date', v.due_date, 'avant', v.status, 'apres', v_status));

  return jsonb_build_object('status', v_status);
end
$$;

-- --- 5. Ce que l'écran lit ------------------------------------------------------------------------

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
             JOIN collab.depots_recus r ON r.depot_id = d.id
          WHERE d.id IN ( SELECT x.id
                            FROM collab.documents_deposes x
                           WHERE x.echeance_id = e.id
                          UNION ALL
                          SELECT a.depot_id
                            FROM collab.depots_autres_echeances a
                           WHERE a.echeance_id = e.id)
          ORDER BY r.recu_le DESC
         LIMIT 1) AS depot_piece_id,
    fo.document_type,
    fo.grille_code
   FROM schedule.echeances e
     JOIN identity.organizations o ON o.id = e.tenant_id
     LEFT JOIN ref.fiscal_obligations fo ON fo.jurisdiction = o.jurisdiction AND fo.code = e.kind AND fo.valid_from <= COALESCE(e.date_legale, e.due_date) AND (fo.valid_to IS NULL OR fo.valid_to > COALESCE(e.date_legale, e.due_date))
     LEFT JOIN collab.obligations_propres op ON e.kind ~~ 'CAB:%'::text AND op.id::text = substr(e.kind, 5);

commit;
