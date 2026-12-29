-- Proposer un mandat et ouvrir un dossier comptent leur matricule, comme sa vérification.
--
-- Ces deux portes disent, elles aussi, si une société est déjà inscrite : l'une réussit, l'autre
-- refuse. Elles passent donc par le compteur du jour (20261231822100). Le même matricule ne compte
-- qu'une fois par jour : le vérifier puis proposer un mandat ou ouvrir le dossier coûte un.
--
-- Un refus annule la transaction, et avec elle ce qu'elle a compté. L'API compte donc d'abord par sa
-- propre connexion (`plateforme.matricule_compter`), et les portes comptent encore, pour rien quand
-- c'est déjà fait.
--
-- La proposition ne rend plus le nom de la société, mais un texte vide : il se lit une fois le mandat
-- accepté. Elle
-- compare le matricule comme les autres portes, sans égard aux capitales.

begin;

/* Compte un matricule bien formé, ou refuse l'appel. Mal formé, il n'apprend rien et ne compte pas. */
create function app.compter_un_matricule(p_cabinet uuid, p_matricule text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_mf text := upper(btrim(p_matricule));
begin
  if public.identifiant_verifier(
       (select o.jurisdiction from identity.organizations o where o.id = p_cabinet),
       'matricule_fiscal', v_mf) is null then
    perform app.compter_les_matricules(p_cabinet, array[v_mf]);
  end if;
end
$function$;
revoke all on function app.compter_un_matricule(uuid, text) from public, anon, authenticated;

/*
 * L'API compte par sa propre connexion, avant la porte. Une personne qui n'est pas l'expert du
 * cabinet ne compte rien : la porte la refusera.
 */
create function plateforme.matricule_compter(p_acteur uuid, p_cabinet uuid, p_matricule text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_acteur)::text, true);
  if app.has_org_role(p_cabinet, array['expert']) then
    perform app.compter_un_matricule(p_cabinet, p_matricule);
  end if;
end
$function$;
revoke all on function plateforme.matricule_compter(uuid, uuid, text) from public, anon, authenticated;
grant execute on function plateforme.matricule_compter(uuid, uuid, text) to malica_api;

CREATE OR REPLACE FUNCTION public.mandat_proposer(p_cabinet uuid, p_legal_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_legal text := upper(btrim(p_legal_id));
  v_pme uuid;
  v_nom text;
  v_id uuid;
  v_status text;
  v_cabinet text;
begin
  if not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  if v_legal = '' then
    raise exception 'refus.mandat.identifiant_fiscal_requis' using errcode = '22023';
  end if;
  perform app.compter_un_matricule(p_cabinet, v_legal);
  select id, name into v_pme, v_nom
    from identity.organizations
   where kind = 'pme' and archived_at is null and upper(btrim(legal_id)) = v_legal
   order by created_at limit 1;
  if v_pme is null then
    raise exception 'refus.mandat.pme_inconnue'
      using errcode = 'P0002';
  end if;

  select id, status into v_id, v_status
    from identity.engagements where pme_org_id = v_pme and cabinet_org_id = p_cabinet;

  -- Un mandat en cours, proposé ou suspendu : rien à reproposer.
  if v_id is not null and v_status <> 'termine' then
    return jsonb_build_object('id', v_id, 'pmeTenantId', v_pme, 'pmeName', case when v_status = 'actif' then v_nom else '' end,
                              'status', v_status, 'deja', true);
  end if;

  select name into v_cabinet from identity.organizations where id = p_cabinet;

  if v_id is null then
    insert into identity.engagements (pme_org_id, cabinet_org_id, status, created_by)
    values (v_pme, p_cabinet, 'propose', auth.uid())
    returning id into v_id;
  else
    -- Terminé ou refusé : la proposition renaît, la PME répondra à nouveau.
    update identity.engagements
       set status = 'propose', starts_on = current_date, ends_on = null
     where id = v_id;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'engagement.propose', 'identity', 'engagements', v_id,
          jsonb_build_object('pme_org_id', v_pme));
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_pme, auth.uid(), 'engagement.propose', 'identity', 'engagements', v_id,
          jsonb_build_object('cabinet_org_id', p_cabinet));
  perform notif.emettre(v_pme, 'mandat.propose', jsonb_build_object('engagement_id', v_id, 'cabinet', v_cabinet));

  return jsonb_build_object('id', v_id, 'pmeTenantId', v_pme, 'pmeName', '',
                            'status', 'propose', 'deja', false);
end $function$;

CREATE OR REPLACE FUNCTION public.cabinet_ouvrir_dossier(p_cabinet uuid, p_nom text, p_legal_id text, p_adresse text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_nom text := nullif(trim(coalesce(p_nom, '')), '');
  v_mf text := nullif(trim(coalesce(p_legal_id, '')), '');
  v_adresse text := nullif(trim(coalesce(p_adresse, '')), '');
  v_cab record;
  v_pme uuid;
  v_refus text;
begin
  if v_uid is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  select id, kind, jurisdiction, currency into v_cab
    from identity.organizations
   where id = p_cabinet and archived_at is null;
  if v_cab.id is null or v_cab.kind <> 'cabinet'
     or not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  if v_nom is null then
    raise exception 'refus.dossier.raison_sociale_requise' using errcode = '22023';
  end if;
  if v_mf is null then
    raise exception 'refus.dossier.matricule_requis' using errcode = '22023';
  end if;
  -- La même garde que la fiche entreprise (`create_organization`) : le format
  -- vit dans `ref.identifiant_formats`, par juridiction — celle du cabinet,
  -- que le dossier reçoit. Et l'on range net : la pièce imprime des capitales.
  v_refus := public.identifiant_verifier(v_cab.jurisdiction, 'matricule_fiscal', v_mf);
  if v_refus is not null then
    raise exception '%', v_refus using errcode = '22023';
  end if;
  v_mf := upper(v_mf);
  perform app.compter_un_matricule(p_cabinet, v_mf);
  if exists (select 1 from identity.organizations o
              where o.archived_at is null and upper(trim(o.legal_id)) = upper(v_mf)) then
    raise exception 'refus.dossier.matricule_existant'
      using errcode = '23505';
  end if;

  -- La société arrive amenée par ce cabinet : le fait se date à l'ouverture (20261231600400).
  insert into identity.organizations (kind, name, legal_id, jurisdiction, currency,
                                      validation_mode, created_by, adresse, amenee_par)
  values ('pme', v_nom, v_mf, v_cab.jurisdiction, v_cab.currency, 'mandate', v_uid, v_adresse,
          p_cabinet)
  returning id into v_pme;

  -- Comme createOrganization côté API : une organisation sans établissement
  -- principal serait inutilisable.
  insert into identity.entities (tenant_id, code, name, is_default)
  values (v_pme, 'PRINCIPAL', v_nom, true);

  insert into identity.engagements (pme_org_id, cabinet_org_id, status, created_by)
  values (v_pme, p_cabinet, 'actif', v_uid);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_pme, v_uid, 'dossier.ouvert', 'identity', 'organizations', v_pme,
          jsonb_build_object('cabinet', p_cabinet, 'legalId', v_mf));

  return jsonb_build_object('id', v_pme, 'name', v_nom, 'legalId', v_mf, 'adresse', v_adresse);
end
$function$;

/*
 * Un plafond relevé par la tour puis atteint de nouveau le même jour se signale de nouveau. Tant que
 * la tour n'a rien décidé, la première heure reste.
 */
create or replace function plateforme.verification_depassee_inscrire(p_cabinet uuid, p_plafond text)
returns void
language sql
security definer
set search_path to ''
as $function$
  insert into plateforme.verifications_depassees as d (tenant_id, jour, plafond)
  values (p_cabinet, (now() at time zone app.fuseau_du_cabinet(p_cabinet))::date, p_plafond)
  on conflict (tenant_id, jour, plafond) do update set constate_le = excluded.constate_le
   where exists (select 1 from plateforme.reglages_verification_matricules r
                  where r.tenant_id = d.tenant_id and r.decide_le > d.constate_le);
$function$;

commit;
