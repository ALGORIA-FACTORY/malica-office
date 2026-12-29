-- Le dernier geste du cabinet fait foi : classer sans écriture, ou retourner au client.
--
-- Constat (29 décembre 2026) : la même pièce était « Retour » dans la liste du client et « Prise
-- en charge » sur sa fiche, et le cabinet qui voulait la retourner lisait « déjà chez le client ».
--
-- Cause. Le classement sans écriture (20261231668700) et le retour s'ignoraient :
--   * `app.suivi_de_la_piece` rendait « classée » dès qu'un classement existait, même si le
--     cabinet avait retourné la pièce depuis : le client ne voyait ni le retour ni son motif ;
--   * `app.pieces_de_la_liste` ne lisait pas les classements du tout ;
--   * classer une pièce en retour laissait `status = 'retournee'` : le retour restait ouvert.
--
-- Règle. Un classement vaut tant que le cabinet n'a pas retourné la pièce APRÈS ; classer une
-- pièce en retour clôt ce retour, comme la prendre en charge par une écriture. La règle s'écrit
-- une fois, `app.classement_en_vigueur`, et la fiche comme la liste la lisent.
--
-- Ce que ce fichier change dans les données : une pièce encore « retournée » alors que le cabinet
-- l'a classée depuis reprend son statut hors retour, et le journal d'audit le dit. Rejoué, il ne
-- change plus rien. Aucun classement, aucun verdict n'est réécrit (R7).

begin;

-- Deux gestes se rangent par l'heure de leur écriture, comme `capture.classements` : `now()` est
-- l'heure du DÉBUT de la transaction, et un retour qui attend le verrou de la pièce pendant
-- qu'on la classe se daterait d'avant le classement.
alter table capture.conformite alter column decided_at set default clock_timestamp();

create function app.classement_en_vigueur(p_piece uuid)
 returns table(classe_le timestamptz, par_nom text)
 language sql
 stable security definer
 set search_path to ''
as $function$
  with versions as materialized (
    select v as id from app.versions_de_la_piece(p_piece) v
  ),
  dernier as (
    select c.classe_le, c.par_nom
      from capture.classements c
     where c.piece_id in (select id from versions)
     order by c.classe_le desc
     limit 1
  )
  select d.classe_le, d.par_nom
    from dernier d
   where not exists (select 1 from capture.conformite r
                      where r.piece_id in (select id from versions)
                        and r.verdict = 'a_corriger'::app.verdict_t
                        and r.decided_at > d.classe_le)
$function$;

comment on function app.classement_en_vigueur(uuid) is
  'Le classement sans écriture que le cabinet n''a pas défait par un retour, sur toutes les '
  'versions de la pièce. Ne vérifie pas la visibilité : appelée par des fonctions qui l''ont '
  'déjà jugée (29 décembre 2026).';

revoke all on function app.classement_en_vigueur(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION app.suivi_de_la_piece(p_piece uuid)
 RETURNS TABLE(envoyee_le timestamp with time zone, vue_le timestamp with time zone, vue_par text, corrigee_le timestamp with time zone, prise_le timestamp with time zone, prise text, prise_par text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_vis    app.vis_t;
  v_client boolean;
  v_ecriture uuid;
  v_cabinet  uuid;
begin
  if not app.piece_lisible(p_piece) then
    return;
  end if;
  select tenant_id, vis into v_tenant, v_vis
    from capture.pieces where id = app.version_courante(p_piece);
  -- Client SEULEMENT : membre de la société sans superviser son dossier.
  v_client := v_tenant in (select app.member_orgs())
              and not app.prepare_le_dossier(v_tenant);

  if v_vis = 'partage'::app.vis_t then
    envoyee_le := app.dernier_envoi(p_piece);
  end if;

  select v.vue_le, o.name into vue_le, vue_par
    from capture.vues v
    join identity.organizations o on o.id = v.cabinet_org_id
   where v.piece_id = any(array(select app.versions_de_la_piece(p_piece)))
     -- La vue d'un propriétaire (lot 4) n'est pas celle du cabinet.
     and v.cabinet_org_id <> v.tenant_id
   order by v.vue_le desc
   limit 1;

  corrigee_le := app.corrigee_par_le_client(p_piece);

  -- La pièce est jugée lisible plus haut : pas une seconde fois.
  v_ecriture := app.ecriture_prise_en_charge_lue(p_piece);
  if v_ecriture is not null then
    select pc.tenant_id, pc.prise_le, pc.par_nom
      into v_cabinet, prise_le, prise_par
      from socle.prises_en_charge pc
     where pc.ecriture_id = v_ecriture
     order by pc.prise_le desc
     limit 1;
    select x.origine into prise from app.ecriture_prise_en_charge(v_cabinet, v_ecriture) x;
  else
    -- Sans écriture : le classement que le cabinet n'a pas défait par un retour.
    select c.classe_le, c.par_nom, 'classee'
      into prise_le, prise_par, prise
      from app.classement_en_vigueur(p_piece) c;
  end if;
  -- Le client lit « Prise en charge » ; le nom du comptable reste au cabinet.
  if v_client then
    prise_par := null;
  end if;

  return next;
end
$function$;

CREATE OR REPLACE FUNCTION app.pieces_avec_historique(p_tenants uuid[])
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with pieces as (
    select p.id
      from capture.pieces p
     where p.tenant_id = any(p_tenants)
       and (p.tenant_id in (select app.member_orgs())
            or p.tenant_id in (select app.engaged_orgs()))
  )
  select r.piece_id from capture.remplacements r where r.piece_id in (select id from pieces)
  union
  select r.remplacee_par from capture.remplacements r where r.remplacee_par in (select id from pieces)
  union
  select c.piece_id from capture.circuit c where c.piece_id in (select id from pieces)
  union
  select v.piece_id from capture.vues v where v.piece_id in (select id from pieces)
  union
  select q.piece_id from capture.precisions q where q.piece_id in (select id from pieces)
  union
  select e.object_id from audit.event_log e
   where e.object_table = 'pieces' and e.action = 'piece.renvoyee'
     and e.object_id in (select id from pieces)
  union
  select e.piece_id from socle.ecritures e where e.piece_id in (select id from pieces)
  union
  select c.piece_id from capture.classements c where c.piece_id in (select id from pieces)
$function$;

CREATE OR REPLACE FUNCTION app.pieces_de_la_liste(p_tenants uuid[])
 RETURNS TABLE(piece_id uuid, a_une_histoire boolean, a_une_lecture boolean, payload jsonb, precision_kind text, emetteur_dit text, circuit_recoit boolean, circuit_dernier text, circuit_envoyee timestamp with time zone, circuit_vue_le timestamp with time zone, circuit_vue_par text, circuit_retournee timestamp with time zone, circuit_retour_par text, circuit_corrigee timestamp with time zone, circuit_auteur text, circuit_mienne boolean, suivi_envoyee timestamp with time zone, suivi_vue_le timestamp with time zone, suivi_vue_par text, suivi_corrigee timestamp with time zone, suivi_prise_le timestamp with time zone, suivi_prise text, suivi_prise_par text, precision_sens text, sens_propose text, precision_ttc text, precision_date text)
 LANGUAGE sql
 STABLE SECURITY DEFINER ROWS 5000
 SET search_path TO ''
AS $function$
  with membres as materialized (
    select m as tenant_id from app.member_orgs() m
  ),
  -- Une fois par société : seules celles qui ont au moins une pièce.
  droits as materialized (
    select t.tenant_id,
           t.tenant_id in (select tenant_id from membres) as membre,
           t.tenant_id in (select app.engaged_orgs()) as engage,
           coalesce(t.tenant_id in (select app.orgs_avec_droit('societe.tout_voir')), false)
             as tout_voir,
           coalesce(t.tenant_id in (select app.orgs_avec_droit('circuit.recevoir')), false)
             as recoit,
           app.plateforme_requise(t.tenant_id) as requise,
           t.tenant_id in (select tenant_id from membres)
             and not app.prepare_le_dossier(t.tenant_id) as client
      from (select distinct p.tenant_id from capture.pieces p
             where p.tenant_id = any(p_tenants)) t
  ),
  ayant_une_histoire as materialized (
    select h as id from app.pieces_avec_historique(p_tenants) h
  ),
  -- Celles que la liste montre, ni archivées ni remplacées, et la règle de
  -- `app.piece_lisible` pour celles-là.
  lisibles as materialized (
    select p.id, p.tenant_id, p.vis, p.created_by, p.created_at, p.transmise_le,
           d.membre, d.recoit, d.client,
           p.id in (select id from ayant_une_histoire) as a_une_histoire
      from capture.pieces p
      join droits d on d.tenant_id = p.tenant_id
     where p.tenant_id = any(p_tenants)
       and p.archivee_le is null
       and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
       and ((p.vis = 'personnel'::app.vis_t and p.created_by = auth.uid())
            or (p.vis in ('entite'::app.vis_t, 'partage'::app.vis_t)
                and (d.tout_voir or (d.membre and p.created_by = auth.uid())))
            or (p.vis = 'partage'::app.vis_t and d.engage)
            or d.requise
            or case when app.dossier_du_service() is null then false
                    else app.piece_lisible(p.id) end)
  ),
  lectures as (
    select distinct on (e.piece_id) e.piece_id, e.payload
      from capture.extractions e
      join lisibles l on l.id = e.piece_id
     where e.contract like 'extract.v1%'
     order by e.piece_id, e.created_at desc
  ),
  precisions_dites as (
    select distinct on (q.piece_id, q.champ) q.piece_id, q.champ, q.valeur
      from capture.precisions q
      join lisibles l on l.id = q.piece_id
     where q.champ in ('document_kind', 'issuer', 'sens', 'sens_propose', 'totals.ttc', 'document_date')
     order by q.piece_id, q.champ, q.decided_at desc
  ),
  cibles as materialized (
    select l.*,
           exists (select 1 from capture.remplacements r where r.remplacee_par = l.id)
             as a_des_versions
      from lisibles l
     where l.a_une_histoire
  ),
  -- Une pièce jamais remplacée n'a qu'une version : elle-même.
  versions as materialized (
    select c.id as piece_id, c.id as version_id from cibles c where not c.a_des_versions
    union all
    select c.id, v from cibles c, app.versions_de_la_piece(c.id) v where c.a_des_versions
  ),
  auteurs as materialized (
    select a.created_by, app.prenom_au_moment(a.created_by) as prenom
      from (select distinct created_by from cibles
             where membre and created_by is not null) a
  ),
  faits as materialized (
    select v.piece_id, f.id, f.fait, f.le, f.par_nom, f.tenant_id
      from versions v
      join capture.circuit f on f.piece_id = v.version_id
  ),
  dernier as (
    select distinct on (f.piece_id) f.piece_id, f.fait
      from faits f
     where f.tenant_id in (select tenant_id from membres)
     order by f.piece_id, f.le desc, f.id desc
  ),
  envois as materialized (
    select f.piece_id, max(f.le) as le from faits f where f.fait = 'envoyee' group by 1
  ),
  retours as (
    select distinct on (f.piece_id) f.piece_id, f.le, f.par_nom
      from faits f
     where f.fait = 'retournee'
     order by f.piece_id, f.le desc
  ),
  vues as materialized (
    select v.piece_id, x.vue_le, x.par_nom, x.cabinet_org_id, x.tenant_id
      from versions v
      join capture.vues x on x.piece_id = v.version_id
  ),
  vue_de_la_societe as (
    select distinct on (x.piece_id) x.piece_id, x.vue_le, x.par_nom
      from vues x
     where x.cabinet_org_id = x.tenant_id
     order by x.piece_id, x.vue_le desc
  ),
  vue_du_cabinet as (
    select distinct on (x.piece_id) x.piece_id, x.vue_le, o.name
      from vues x
      join identity.organizations o on o.id = x.cabinet_org_id
     where x.cabinet_org_id <> x.tenant_id
     order by x.piece_id, x.vue_le desc
  ),
  corrections as materialized (
    select v.piece_id, pr.decided_at as le, pr.decided_by as par, true as precision
      from versions v
      join capture.precisions pr on pr.piece_id = v.version_id
    union all
    select v.piece_id, r.created_at, r.auteur, false
      from versions v
      join capture.remplacements r on r.remplacee_par = v.version_id
  ),
  par_l_auteur as (
    select k.piece_id, max(k.le) as le
      from corrections k
      join cibles c on c.id = k.piece_id
      join envois e on e.piece_id = k.piece_id
     where k.le > e.le and k.par = c.created_by
     group by 1
  ),
  par_le_client as (
    select k.piece_id, max(k.le) as le
      from corrections k
      join cibles c on c.id = k.piece_id
     where k.le > coalesce(c.transmise_le, c.created_at)
       and (not k.precision
            or exists (select 1 from identity.memberships m
                        where m.tenant_id = c.tenant_id and m.user_id = k.par))
     group by 1
  ),
  renvois as (
    select v.piece_id, max(a.at) as le
      from versions v
      join audit.event_log a on a.object_id = v.version_id
     where a.object_table = 'pieces' and a.action = 'piece.renvoyee'
     group by 1
  ),
  prises as materialized (
    select distinct on (v.piece_id) v.piece_id, e.id as ecriture_id, pc.tenant_id as cabinet,
           pc.prise_le, pc.par_nom
      from versions v
      join socle.ecritures e on e.piece_id = v.version_id
      join socle.prises_en_charge pc on pc.ecriture_id = e.id
     where e.nature = 'piece'
       and e.status = 'booked'
       and e.reverses_id is null
       and not exists (select 1 from socle.ecritures r
                        where r.reverses_id = e.id and r.status = 'booked')
     order by v.piece_id, pc.prise_le desc
  ),
  origines as (
    select x.piece_id, x.prise_le, x.par_nom, o.origine
      from prises x
      left join lateral app.ecriture_prise_en_charge(x.cabinet, x.ecriture_id) o on true
    union all
    -- Sans écriture prise en charge : le classement en vigueur, la même règle que la fiche.
    select k.piece_id, c.classe_le, c.par_nom, 'classee'
      from (select distinct v.piece_id
              from versions v
              join capture.classements x on x.piece_id = v.version_id
             where not exists (select 1 from prises p where p.piece_id = v.piece_id)) k
     cross join lateral app.classement_en_vigueur(k.piece_id) c
  )
  select l.id, l.a_une_histoire,
         exists (select 1 from capture.extractions e where e.piece_id = l.id),
         lu.payload, qk.valeur, qi.valeur,
         case when c.membre then c.recoit end,
         case when c.membre then d.fait end,
         case when c.membre then e.le end,
         case when c.membre then vs.vue_le end,
         case when c.membre then vs.par_nom end,
         case when c.membre then r.le end,
         case when c.membre then r.par_nom end,
         case when c.membre then pa.le end,
         case when c.membre then a.prenom end,
         case when c.membre then c.created_by is not distinct from auth.uid() end,
         case when c.vis = 'partage'::app.vis_t
              then greatest(coalesce(c.transmise_le, c.created_at), rv.le) end,
         case when c.vis = 'partage'::app.vis_t then vc.vue_le end,
         case when c.vis = 'partage'::app.vis_t then vc.name end,
         case when c.vis = 'partage'::app.vis_t then pc.le end,
         case when c.vis = 'partage'::app.vis_t then pr.prise_le end,
         case when c.vis = 'partage'::app.vis_t then pr.origine end,
         case when c.vis = 'partage'::app.vis_t and not c.client then pr.par_nom end,
         qs.valeur,
         -- Une proposition que le comptable a tranchée depuis ne se montre plus.
         case when qs.valeur is null then qp.valeur end,
         -- Le TTC et la date dits à la main : la liste les lit comme la fiche (22 novembre 2026).
         qt.valeur,
         qd.valeur
    from lisibles l
    left join cibles c on c.id = l.id
    left join lectures lu on lu.piece_id = l.id
    left join precisions_dites qk on qk.piece_id = l.id and qk.champ = 'document_kind'
    left join precisions_dites qi on qi.piece_id = l.id and qi.champ = 'issuer'
    left join precisions_dites qs on qs.piece_id = l.id and qs.champ = 'sens'
    left join precisions_dites qp on qp.piece_id = l.id and qp.champ = 'sens_propose'
    left join precisions_dites qt on qt.piece_id = l.id and qt.champ = 'totals.ttc'
    left join precisions_dites qd on qd.piece_id = l.id and qd.champ = 'document_date'
    left join dernier d on d.piece_id = c.id
    left join envois e on e.piece_id = c.id
    left join retours r on r.piece_id = c.id
    left join vue_de_la_societe vs on vs.piece_id = c.id
    left join vue_du_cabinet vc on vc.piece_id = c.id
    left join par_l_auteur pa on pa.piece_id = c.id
    left join par_le_client pc on pc.piece_id = c.id
    left join renvois rv on rv.piece_id = c.id
    left join auteurs a on a.created_by = c.created_by
    left join origines pr on pr.piece_id = c.id
$function$;

CREATE OR REPLACE FUNCTION public.piece_classer_sans_ecriture(p_piece uuid, p_type text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant  uuid;
  v_vis     app.vis_t;
  v_status  text;
  v_avant   text;
  v_cabinet uuid;
  v_id      uuid;
begin
  select tenant_id, vis, status, document_kind into v_tenant, v_vis, v_status, v_avant
    from capture.pieces where id = p_piece for update;
  if v_tenant is null or v_vis <> 'partage'::app.vis_t or not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.prepare_le_dossier(v_tenant) then
    raise exception 'refus.classement.reserve' using errcode = '42501';
  end if;
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;
  if v_status not in ('capturee', 'lue', 'retournee') then
    raise exception 'refus.precision.engagee' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from ref.document_types d
                  where d.code = p_type and not d.porte_ecriture
                    and (d.propose_a_la_capture or d.propose_en_correction)) then
    raise exception '%', app.refus_avec_valeurs('refus.classement.type', 'type', coalesce(p_type, ''))
      using errcode = 'check_violation';
  end if;
  -- Une écriture prise en charge vit : le suivi le dit (validée ou forcée).
  if exists (select 1 from app.suivi_de_la_piece(p_piece) s
              where s.prise in ('validee', 'forcee')) then
    raise exception 'refus.classement.ecriture' using errcode = 'check_violation';
  end if;

  -- Le cabinet qui classe : celui dont l'appelant est membre et qui tient le dossier ; le
  -- comptable interne classe pour la société elle-même.
  select e.cabinet_org_id into v_cabinet
    from identity.engagements e
   where e.pme_org_id = v_tenant
     and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
     and e.cabinet_org_id in (select app.member_orgs())
   order by e.starts_on desc
   limit 1;
  v_cabinet := coalesce(v_cabinet, v_tenant);

  -- Le type, établi par le cabinet : une précision datée, comme pour le sens.
  if v_avant is distinct from p_type then
    insert into capture.precisions (tenant_id, piece_id, champ, valeur)
    values (v_tenant, p_piece, 'document_kind', p_type);
  end if;
  update capture.pieces
     set document_kind = p_type, document_kind_statut = 'confirme',
         -- Classer une pièce en retour clôt le retour, comme la forcer.
         status = case when v_status = 'retournee' then app.statut_hors_retour(p_piece)
                       else status end,
         updated_at = now()
   where id = p_piece;

  insert into capture.classements (tenant_id, cabinet_org_id, piece_id, document_kind, par_nom)
  values (v_tenant, v_cabinet, p_piece, p_type, app.nom_au_moment(auth.uid()))
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.classee', 'capture', 'classements', v_id,
          jsonb_build_object('piece', p_piece, 'type', p_type, 'avant', v_avant,
                             'cabinet', v_cabinet));
  if v_status = 'retournee' then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (v_tenant, auth.uid(), 'piece.retour_clos', 'capture', 'pieces', p_piece,
            jsonb_build_object('classement_id', v_id, 'par_le_cabinet', true));
  end if;
  return v_id;
end
$function$;

-- Les pièces classées pendant un retour, avant cette règle : le retour est clos, au nom de la
-- personne qui a classé. Une société archivée ne s'écrit plus : la sienne reste comme elle est.
with closes as (
  update capture.pieces p
     set status = app.statut_hors_retour(p.id), updated_at = now()
    from identity.organizations o
   where p.status = 'retournee'
     and o.id = p.tenant_id
     and o.archived_at is null
     and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
     and exists (select 1 from app.classement_en_vigueur(p.id))
  returning p.id, p.tenant_id
)
insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                             payload)
select k.tenant_id, c.classe_par, 'piece.retour_clos', 'capture', 'pieces', k.id,
       jsonb_build_object('classement_id', c.id, 'par_le_cabinet', true)
  from closes k
 cross join lateral (
   select x.id, x.classe_par
     from capture.classements x
    where x.piece_id in (select app.versions_de_la_piece(k.id))
    order by x.classe_le desc
    limit 1
 ) c;

commit;
