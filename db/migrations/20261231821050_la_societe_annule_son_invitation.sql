-- La société annule elle-même l'invitation qu'elle a posée.
--
-- Avant : `public.dossier_revoquer_invitation` ne connaissait que le responsable d'une
-- comptabilité et l'expert mandaté. Une société qui se trompait d'adresse gardait trente jours une
-- invitation valable, et la place qu'elle retient.
--
-- Après : la même porte, à la même signature, répond aussi à qui peut inviter dans la société, et
-- à personne d'autre. La règle « qui offre une place » tient désormais dans une seule fonction,
-- `facturation.peut_offrir_une_place`, que l'invitation et l'annulation lisent toutes les deux :
-- un propriétaire et, si la société a une licence, son titulaire.
--
-- Corps repris des définitions en vigueur ; signatures et droits inchangés.

begin;

create function facturation.peut_offrir_une_place(p_tenant uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select app.has_org_role(p_tenant, array['dirigeant'])
     and (facturation.licence_de(p_tenant) is null
          or exists (select 1 from facturation.licences l
                      where l.id = facturation.licence_de(p_tenant)
                        and l.titulaire = auth.uid()))
$function$;

comment on function facturation.peut_offrir_une_place(uuid) is
  'La personne peut-elle offrir une place dans cette société : propriétaire et, si elle a une '
  'licence, son titulaire. Lue par l''invitation et par son annulation.';

revoke all on function facturation.peut_offrir_une_place(uuid) from public, anon, authenticated;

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
  if not facturation.peut_offrir_une_place(p_tenant) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;

  v_licence := facturation.licence_de(p_tenant);

  if v_licence is not null then
    -- Une place à la fois : deux invitations simultanées liraient le même
    -- compte de places et passeraient toutes les deux.
    perform 1 from facturation.licences l where l.id = v_licence for update;
    -- Relu sous le verrou : la licence a pu se transmettre entre-temps.
    if not facturation.peut_offrir_une_place(p_tenant) then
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

CREATE OR REPLACE FUNCTION public.dossier_revoquer_invitation(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v record;
  v_equipe boolean;
begin
  select id, tenant_id, email, role, accepted_at, revoked_at, expires_at into v
    from identity.invitations where id = p_id for update;
  -- L'équipe d'une comptabilité : son responsable. Ce qu'une société invite : qui peut l'inviter,
  -- une place par la règle de `facturation.place_offrir`, sa comptabilité ou son comptable interne
  -- par un propriétaire. Le contact d'un dossier : l'expert mandaté.
  v_equipe := v.id is not null
    and case (select o.kind from identity.organizations o where o.id = v.tenant_id)
          when 'cabinet' then app.has_org_role(v.tenant_id, array['expert'])
          when 'pme' then
            case when v.role in ('dirigeant', 'collaborateur', 'assistant')
                 then facturation.peut_offrir_une_place(v.tenant_id)
                 else app.has_org_role(v.tenant_id, array['dirigeant']) end
          else false end;
  if v.id is null or not (v_equipe or app.expert_mandate_sur(v.tenant_id)) then
    raise exception 'refus.introuvable.invitation' using errcode = '42501';
  end if;
  if app.statut_invitation(v.accepted_at, v.revoked_at, v.expires_at) <> 'en_attente' then
    raise exception 'refus.invitation.revocation' using errcode = '22023';
  end if;
  update identity.invitations set revoked_at = now(), revoked_by = auth.uid() where id = p_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v.tenant_id, auth.uid(),
          case when v_equipe then 'membre.invitation_annulee' else 'contact.invitation_revoquee' end,
          'identity', 'invitations', p_id,
          case when v_equipe then jsonb_build_object('email', v.email, 'role', v.role)
               else '{}'::jsonb end);
  return jsonb_build_object('id', p_id, 'statut', 'revoquee');
end $function$;

commit;
