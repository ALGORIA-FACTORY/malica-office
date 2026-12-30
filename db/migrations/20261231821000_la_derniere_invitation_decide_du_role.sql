-- ======================================================================
--  La dernière invitation décide du rôle (29 décembre 2026).
--
--  CE QUI CLOCHAIT. Réinviter une adresse rendait telle quelle l'invitation qui l'attendait :
--  le rôle choisi la seconde fois n'était écrit nulle part.
--
--  CE QUI CHANGE.
--   * `public.cabinet_inviter` révoque l'invitation en attente et en émet une neuve, au rôle
--     demandé, comme le font déjà `dossier_inviter_contact` et `comptabilite_inviter`. Elle rend
--     le jeton, une fois : la base n'en garde que l'empreinte. `deja` dit qu'une invitation
--     attendait. Une invitation annulée n'empêche plus d'en envoyer une autre.
--   * `facturation.place_offrir` : une invitation de comptable interne n'est pas une place
--     payante déjà engagée.
--   * `public.invitation_repondre` verrouille l'invitation qu'elle lit, comme
--     `invitation_par_lien_accepter` : remplacée ou annulée au même instant, elle ne sert plus.
--
--  Corps repris de leur définition en vigueur (pg_get_functiondef) ; propriétaires, droits et
--  signatures inchangés. Idempotent : `create or replace`, aucune donnée écrite.
--
--  _Gardé par_ apps/api/src/la-derniere-invitation-decide-du-role.test.ts.
-- ======================================================================

begin;

CREATE OR REPLACE FUNCTION public.cabinet_inviter(p_tenant uuid, p_email text, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text := lower(trim(p_email));
  v_id uuid;
  v_expire timestamptz;
  v_licence uuid;
  v_max smallint;
  v_jeton text;
  v_remplacees text[];
  v_pour_cabinet uuid;
begin
  if p_role in ('dirigeant', 'collaborateur', 'assistant')
     and facturation.licence_de(p_tenant) is not null
     and not exists (select 1 from facturation.licences l
                      where l.id = facturation.licence_de(p_tenant)
                        and l.titulaire = auth.uid()) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'refus.invitation.adresse' using errcode = '22023';
  end if;
  -- L'adresse d'un membre ne se lit que par app.email_du_membre : auth.users
  -- reste fermée à l'appelant, comme partout.
  if exists (select 1 from identity.memberships m
             where m.tenant_id = p_tenant
               and lower(coalesce(app.email_du_membre(m.user_id), '')) = v_email) then
    raise exception 'refus.invitation.deja_membre' using errcode = '22023';
  end if;

  -- Une offre sans place libre refuse l'invitation ICI, pas à l'acceptation (recette H-13) :
  -- celui qui invite est le seul à pouvoir changer d'offre ou libérer une place. Même règle que
  -- `facturation.place_disponible` : sans plafond, aucun refus ; une personne déjà membre d'une
  -- société du groupe n'occupe pas de place de plus.
  if p_role in ('dirigeant', 'collaborateur', 'assistant') then
    v_licence := facturation.licence_de(p_tenant);
    if v_licence is not null then
      select d.sieges_max into v_max from facturation.droits_v d where d.licence_id = v_licence;
      if v_max is not null
         and facturation.places_occupees(v_licence) >= v_max
         and not exists (
           select 1
             from facturation.licence_organisations lo
             join identity.memberships m on m.tenant_id = lo.tenant_id
            where lo.licence_id = v_licence
              and m.role in ('dirigeant', 'collaborateur', 'assistant')
              and lower(coalesce(app.email_du_membre(m.user_id), '')) = v_email) then
        raise exception '%', app.refus_avec_valeurs('refus.place.offre_pleine', 'places', v_max::text)
          using errcode = 'check_violation';
      end if;
    end if;
  end if;

  -- La dernière invitation décide : celle qui attendait cette adresse est révoquée, son lien ne
  -- sert plus, et la nouvelle porte le rôle demandé. Une adresse à la fois : deux gestes
  -- simultanés en laisseraient deux. Le mandat qu'une société propose à SA comptabilité (rôle
  -- expert dans une société) est une autre demande : ni l'un ni l'autre ne se remplacent.
  perform pg_advisory_xact_lock(
    hashtextextended('invitation:' || p_tenant::text || ':' || v_email, 0));
  with remplacees as (
    update identity.invitations i
       set revoked_at = now(), revoked_by = auth.uid()
     where i.tenant_id = p_tenant and lower(i.email) = v_email
       and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
       and ((i.role = 'expert') = (p_role = 'expert')
            or not exists (select 1 from identity.organizations o
                            where o.id = p_tenant and o.kind = 'pme'))
    returning i.role, i.pour_cabinet)
  select array_agg(distinct r.role),
         -- Un dirigeant invité par sa comptabilité l'est toujours pour elle (20261231600400).
         (array_agg(r.pour_cabinet) filter (where r.role = p_role and r.pour_cabinet is not null))[1]
    into v_remplacees, v_pour_cabinet
    from remplacees r;

  v_jeton := encode(extensions.gen_random_bytes(32), 'hex');
  insert into identity.invitations (tenant_id, email, role, token_hash, invited_by, expires_at,
                                    pour_cabinet)
  values (p_tenant, v_email, p_role, encode(sha256(convert_to(v_jeton, 'UTF8')), 'hex'),
          auth.uid(), now() + interval '30 days', v_pour_cabinet)
  returning id, expires_at into v_id, v_expire;

  -- Le journal dit le rôle retenu et celui qu'il remplace ; le jeton n'y entre pas.
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_tenant, auth.uid(), 'membre.invite', 'identity', 'invitations', v_id,
          jsonb_strip_nulls(jsonb_build_object('email', v_email, 'role', p_role,
                                               'remplace', to_jsonb(v_remplacees))));

  return jsonb_build_object('id', v_id, 'email', v_email, 'role', p_role,
                            'expiresAt', v_expire, 'deja', v_remplacees is not null,
                            'jeton', v_jeton);
end $function$;

CREATE OR REPLACE FUNCTION facturation.place_offrir(p_tenant uuid, p_email text, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_max     smallint;
  v_inclus  smallint;
begin
  -- La porte nommée d'abord (le contrat de `schema.test.ts`), puis la règle du
  -- 19 octobre : parmi les dirigeants, seul le titulaire donne une place.
  if not app.has_org_role(p_tenant, array['dirigeant']) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;

  v_licence := facturation.licence_de(p_tenant);

  if v_licence is not null then
    -- Une place à la fois : deux invitations simultanées liraient le même
    -- compte de places et passeraient toutes les deux.
    perform 1 from facturation.licences l where l.id = v_licence for update;
    if not exists (select 1 from facturation.licences l
                    where l.id = v_licence and l.titulaire = auth.uid()) then
      raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
    end if;
    select sieges_max, sieges_inclus into v_max, v_inclus
      from facturation.droits_v where licence_id = v_licence;
    if v_max is not null and facturation.places_occupees(v_licence) >= v_max then
      raise exception '%', app.refus_avec_valeurs('refus.place.offre_pleine', 'places', (v_max)::text)
        using errcode = 'check_violation',
              hint = 'Passer à l''offre supérieure, ou libérer une place.';
    end if;
    -- Depuis l'application Android, une place qui serait facturée ne s'offre
    -- pas. Une adresse qu'une invitation à une place attend déjà n'en engage pas
    -- une de plus ; celle du comptable interne, comprise dans l'offre, si.
    if coalesce(current_setting('malica.client_coque', true), '') = 'oui'
       and not exists (select 1 from identity.invitations i
                        where i.tenant_id = p_tenant and lower(i.email) = lower(btrim(p_email))
                          and i.role in ('dirigeant', 'collaborateur', 'assistant')
                          and i.accepted_at is null and i.revoked_at is null
                          and i.expires_at > now())
       and facturation.places_engagees(v_licence) >= coalesce(v_inclus, 0) then
      raise exception 'refus.place.incluses_prises' using errcode = 'check_violation';
    end if;
  end if;

  return public.cabinet_inviter(p_tenant, p_email, p_role);
end
$function$;

CREATE OR REPLACE FUNCTION public.invitation_repondre(p_id uuid, p_accepte boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v record;
begin
  select id, tenant_id, email, role, expires_at, accepted_at, revoked_at into v
    from identity.invitations where id = p_id for update;
  if v.id is null
     or lower(v.email) <> lower(coalesce(app.mon_email(), '')) then
    raise exception 'refus.introuvable.invitation' using errcode = '42501';
  end if;
  if v.accepted_at is not null or v.revoked_at is not null or v.expires_at <= now() then
    raise exception 'refus.invitation.expiree' using errcode = '22023';
  end if;
  if p_accepte then
    -- Une invitation de la société à SA comptabilité ne fait entrer personne
    -- dans la société : elle s'accepte par sa porte (7.1). Décliner reste permis.
    if v.role = 'expert' and exists (select 1 from identity.organizations o
                                      where o.id = v.tenant_id and o.kind = 'pme') then
      raise exception 'refus.invitation.choisir_la_comptabilite' using errcode = '22023';
    end if;
    insert into identity.memberships (tenant_id, user_id, role)
    values (v.tenant_id, auth.uid(), v.role)
    on conflict (tenant_id, user_id) do nothing;
    if v.role = 'dirigeant' then
      perform facturation.dirigeant_arrive(v.tenant_id);
    end if;
    update identity.invitations
       set accepted_at = now(), accepted_by = auth.uid()
     where id = p_id;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v.tenant_id, auth.uid(), 'membre.rejoint', 'identity', 'memberships', p_id,
            jsonb_build_object('role', v.role));
    return jsonb_build_object('id', p_id, 'tenantId', v.tenant_id, 'role', v.role, 'rejoint', true);
  end if;
  update identity.invitations set expires_at = now() where id = p_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v.tenant_id, auth.uid(), 'membre.decline', 'identity', 'invitations', p_id,
          jsonb_build_object('role', v.role));
  return jsonb_build_object('id', p_id, 'tenantId', v.tenant_id, 'role', v.role, 'rejoint', false);
end
$function$;

commit;
