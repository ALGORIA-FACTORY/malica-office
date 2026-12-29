-- Un document déposé par la comptabilité ne rejoint le dossier qu'avec son fichier.
--
-- Constat (29 décembre 2026) : une pièce sans fichier était chez le client et au cabinet. Le client
-- n'y voyait rien, « Lire » ne pouvait qu'échouer, et le cabinet la retournait comme illisible.
--
-- Cause. Une pièce naît par un premier appel, son fichier arrive par un second. Les pièces du client
-- passent par une file qui rejoue l'envoi, et naissent privées. Le dépôt de la comptabilité
-- (`public.document_deposer`) n'a pas de file, et faisait naître la pièce déjà transmise : une
-- fenêtre fermée ou un réseau perdu entre les deux appels la laissait vide, pour toujours.
--
-- Règle. La pièce naît à la seule personne qui dépose ; `app.depot_recu`, appelée dans la
-- transaction qui scelle le fichier, la transmet. Elle ne change ni les droits ni les listes : une
-- pièce `personnel` n'est qu'à son auteur, partout. La même clé reprend le même dépôt.
--
-- Aucune donnée existante n'est modifiée.

begin;

create function app.depot_sans_fichier(p_piece uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select exists (select 1 from collab.documents_deposes d
                   join capture.pieces p on p.id = d.piece_id
                  where d.piece_id = p_piece
                    and p.vis = 'personnel'::app.vis_t
                    and not exists (select 1 from collab.depots_recus r where r.depot_id = d.id)
                    -- Ne répond qu'à qui dépose et à qui lit le dépôt (`documents_deposes_sel`).
                    and (d.depose_par = auth.uid()
                         or d.cabinet_org_id in (select app.member_orgs())
                         or (d.visible_au_client and d.tenant_id in (select app.member_orgs()))
                         or app.is_platform()))
$function$;

comment on function app.depot_sans_fichier(uuid) is
  'Un dépôt de la comptabilité dont le fichier n''est pas encore enregistré : aucune liste ne le '
  'montre. Faux pour qui ne lit pas ce dépôt (29 décembre 2026).';

revoke all on function app.depot_sans_fichier(uuid) from public, anon;
grant execute on function app.depot_sans_fichier(uuid) to authenticated;

-- La personne qui dépose scelle le fichier de SON dépôt, qui n'est pas encore transmis :
-- `capture_sceller_empreinte` écrit sous la RLS, et `pieces_upd_cabinet` n'ouvre que ce qui l'est.
create policy pieces_upd_depot on capture.pieces
  for update to authenticated
  using (created_by = (select auth.uid()) and app.depot_sans_fichier(id));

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
$function$
;

CREATE OR REPLACE FUNCTION app.depot_recu(p_piece uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Le fichier est là : la pièce rejoint le dossier, à l'instant où elle a quelque chose à montrer.
  update capture.pieces
     set vis = 'partage'::app.vis_t, transmise_le = now(), updated_at = now()
   where id = p_piece and vis = 'personnel'::app.vis_t;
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
$function$
;

CREATE OR REPLACE FUNCTION app.depot_du_cabinet_en_cours(p_piece uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from collab.documents_deposes d
                   join collab.depots_recus r on r.depot_id = d.id
                  where d.piece_id = p_piece and r.recu_le = now())
$function$
;

CREATE OR REPLACE FUNCTION app.une_piece_transmise_est_lue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.vis = 'partage'::app.vis_t
     and old.vis is distinct from new.vis
     and new.status = 'capturee'
     and new.source_piece_id is null
     and not app.remplacement_en_cours(new.id)
     -- Le cabinet a choisi le type de ce qu'il dépose : rien à lire d'abord.
     and not app.depot_du_cabinet_en_cours(new.id)
     and not app.piece_accompagne(new.id)
     -- Un document joint suit sa pièce, sans lecture (planche 3).
     and not app.piece_jointe(new.id)
     and (auth.uid() is not null or app.api_tenant() is not null)
     -- Au plafond, la pièce part non lue : le cabinet la saisit.
     and (select e.payload ->> 'motif'
            from audit.event_log e
           where e.object_table = 'pieces' and e.object_id = new.id
             and e.action = 'lecture.refusee'
           order by e.at desc
           limit 1) is distinct from 'plafond_atteint'
  then
    raise exception 'refus.envoi.pas_lue' using errcode = 'check_violation';
  end if;
  return new;
end
$function$;

CREATE OR REPLACE FUNCTION public.mon_espace_hors_societe()
 RETURNS TABLE(id uuid, tenant_id uuid, societe text, created_at timestamp with time zone, content_type text, document_kind text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Ses pièces privées, et seulement celles des sociétés dont il n'est plus
  -- membre : celles d'une société où il est encore se lisent dans la société.
  select p.id, p.tenant_id, o.name, p.created_at, p.content_type, p.document_kind
    from capture.pieces p
    join identity.organizations o on o.id = p.tenant_id
   where auth.uid() is not null
     and p.created_by = auth.uid()
     and p.vis = 'personnel'::app.vis_t
     and p.archivee_le is null
     and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
     and p.tenant_id not in (select app.member_orgs())
     -- Un dépôt de la comptabilité dont le fichier manque encore n'est pas un papier personnel.
     and not app.depot_sans_fichier(p.id)
   order by p.created_at desc
$function$;

commit;
