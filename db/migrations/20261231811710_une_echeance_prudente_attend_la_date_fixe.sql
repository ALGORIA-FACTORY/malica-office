-- Une échéance prudente ne se dit pas en retard avant la date fixe.
--
-- La dérivation la garde « à venir » jusqu'à `retard_des`. Le geste qui la rouvre et les lecteurs du
-- calendrier ne regardaient que `due_date` : ils la disaient en retard trop tôt. La vue rend
-- maintenant le dernier jour où elle ne l'est pas, et la porte lit la même date.
--
-- REJEU (R11) : `create or replace`.

begin;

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
          WHERE (d.id IN ( SELECT x.id
                   FROM collab.documents_deposes x
                  WHERE x.echeance_id = e.id
                UNION ALL
                 SELECT a.depot_id
                   FROM collab.depots_autres_echeances a
                  WHERE a.echeance_id = e.id))
          ORDER BY r.recu_le DESC
         LIMIT 1) AS depot_piece_id,
    fo.document_type,
    fo.grille_code,
    COALESCE(fo.exige_assujettissement_tva, false) AS est_tva,
        CASE
            WHEN fo.exige_assujettissement_tva AND e.status = 'fait'::text THEN app.tva_a_revoir(e.id)
            ELSE NULL::text
        END AS tva_a_revoir,
    GREATEST(e.due_date, e.retard_des) AS en_retard_apres
   FROM schedule.echeances e
     JOIN identity.organizations o ON o.id = e.tenant_id
     LEFT JOIN ref.fiscal_obligations fo ON fo.jurisdiction = o.jurisdiction AND fo.code = e.kind AND fo.valid_from <= COALESCE(e.date_legale, e.due_date) AND (fo.valid_to IS NULL OR fo.valid_to > COALESCE(e.date_legale, e.due_date))
     LEFT JOIN collab.obligations_propres op ON e.kind ~~ 'CAB:%'::text AND op.id::text = substr(e.kind, 5);
comment on column public.echeances_v.en_retard_apres is
  'Le dernier jour où l''échéance n''est pas en retard : la date retenue, ou la date fixe quand elle '
  'est plus tardive.';

CREATE OR REPLACE FUNCTION public.echeance_marquer(p_id uuid, p_fait boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v        record;
  v_status text;
  v_jour   date := (select plateforme.jour_de_la_plateforme());
begin
  select id, tenant_id, due_date, retard_des, status into v from schedule.echeances where id = p_id;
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
    -- Une date prudente attend la date fixe, comme le calendrier qui la dérive.
    when greatest(v.due_date, v.retard_des) < (select plateforme.jour_de_la_plateforme()) then 'en_retard'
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
$function$;

commit;
