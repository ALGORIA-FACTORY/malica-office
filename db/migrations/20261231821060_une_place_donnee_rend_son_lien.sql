-- Une place donnée par la comptabilité rend son lien, pour partir par courriel.
--
-- Avant : `public.cabinet_place_pour_le_client` posait une invitation dont personne ne recevait le
-- lien, et ne faisait rien, sans le dire, quand l'adresse en avait déjà une.
--
-- Après : la porte rend l'invitation qu'elle émet, comme les autres portes d'équipe ; l'API l'envoie
-- par le même chemin et dit si le courriel est parti. Redonner la place émet un lien neuf. Une
-- invitation que la société a posée à un autre rôle n'est pas remplacée : la porte le dit.
--
-- Corps repris de la définition en vigueur ; signature et droits inchangés.

begin;

CREATE OR REPLACE FUNCTION public.cabinet_place_pour_le_client(p_cabinet uuid, p_pme uuid, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_paye  boolean;
  v_lic   uuid;
  v_max   smallint;
  v_inclus smallint;
  v_jeton text;
  v_id uuid;
  v_expire timestamptz;
  v_deja boolean;
begin
  if not app.has_org_role(p_cabinet, array['expert'])
     or not exists (select 1 from identity.engagements e
                     where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_pme
                       and e.status = 'actif') then
    raise exception 'refus.reserve.expert_mandate' using errcode = '42501';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'refus.invitation.adresse' using errcode = '22023';
  end if;
  if not exists (select 1 from identity.memberships m
                  where m.tenant_id = p_pme and m.role = 'dirigeant') then
    raise exception 'refus.dossier.dirigeant_attendu' using errcode = '22023';
  end if;
  v_paye := exists (select 1 from facturation.acces a
                     where a.tenant_id = p_pme and a.cabinet_tenant_id = p_cabinet
                       and a.statut = 'actif');
  if v_paye then
    v_lic := facturation.licence_de(p_pme);
    select sieges_max into v_max from facturation.droits_v where licence_id = v_lic;
    if v_max is not null and facturation.places_occupees(v_lic) >= v_max then
      raise exception '%', app.refus_avec_valeurs('refus.place.offre_pleine', 'places', (v_max)::text)
        using errcode = 'check_violation';
    end if;
    if exists (select 1 from identity.memberships m
                where m.tenant_id = p_pme
                  and lower(coalesce(app.email_du_membre(m.user_id), '')) = v_email) then
      raise exception 'refus.invitation.deja_membre' using errcode = '22023';
    end if;
    -- Comme `place_offrir` : depuis l'application installée, une place au-delà
    -- des places incluses se vend, et elle ne se vend pas là (Google Play).
    select sieges_inclus into v_inclus from facturation.droits_v where licence_id = v_lic;
    if coalesce(current_setting('malica.client_coque', true), '') = 'oui'
       and not exists (select 1 from identity.invitations i
                        where i.tenant_id = p_pme and lower(i.email) = v_email
                          and i.accepted_at is null and i.revoked_at is null
                          and i.expires_at > now())
       and facturation.places_engagees(v_lic) >= coalesce(v_inclus, 0) then
      raise exception 'refus.place.incluses_prises' using errcode = 'check_violation';
    end if;
    -- Une adresse à la fois, sous le même verrou que `cabinet_inviter`. Une invitation à un autre
    -- rôle vient de la société : elle seule la change.
    perform pg_advisory_xact_lock(
      hashtextextended('invitation:' || p_pme::text || ':' || v_email, 0));
    if exists (select 1 from identity.invitations i
                where i.tenant_id = p_pme and lower(i.email) = v_email
                  and i.role <> 'collaborateur'
                  and i.accepted_at is null and i.revoked_at is null
                  and i.expires_at > now()) then
      raise exception 'refus.invitation.autre_role' using errcode = '22023';
    end if;
    -- Le jeton n'est rendu qu'ici : donner la place une seconde fois émet un lien neuf, et celui
    -- d'avant ne sert plus.
    with remplacees as (
      update identity.invitations i
         set revoked_at = now(), revoked_by = auth.uid()
       where i.tenant_id = p_pme and lower(i.email) = v_email
         and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
      returning 1)
    select exists (select 1 from remplacees) into v_deja;
    v_jeton := encode(extensions.gen_random_bytes(32), 'hex');
    insert into identity.invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
    values (p_pme, v_email, 'collaborateur',
            encode(sha256(convert_to(v_jeton, 'UTF8')), 'hex'),
            auth.uid(), now() + interval '30 days')
    returning id, expires_at into v_id, v_expire;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (p_pme, auth.uid(), 'place.donnee', 'identity', 'organizations', p_pme,
            jsonb_build_object('cabinet', p_cabinet, 'email', v_email));
    perform notif.emettre(p_pme, 'place.donnee', jsonb_build_object('email', v_email,
                               'cabinet', (select name from identity.organizations where id = p_cabinet)));
    return jsonb_build_object('mode', 'donnee', 'id', v_id, 'email', v_email,
                              'role', 'collaborateur', 'jeton', v_jeton, 'expiresAt', v_expire,
                              'deja', v_deja);
  end if;
  perform notif.emettre(p_pme, 'place.suggeree', jsonb_build_object('email', v_email,
                             'cabinet', (select name from identity.organizations where id = p_cabinet)));
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_pme, auth.uid(), 'place.suggeree', 'identity', 'organizations', p_pme,
          jsonb_build_object('cabinet', p_cabinet, 'email', v_email));
  return jsonb_build_object('mode', 'suggeree');
end
$function$;

commit;
