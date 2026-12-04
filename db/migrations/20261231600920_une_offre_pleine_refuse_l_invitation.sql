-- Une offre sans place libre refuse l'invitation, pas l'acceptation (4 décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Recette famille H, H-13 : sur Basic (0 place), `collab.inviter` acceptait d'inviter un
-- collaborateur ; l'invité cliquait « Rejoindre » et lisait « Toutes les places de cette offre
-- sont prises (0 au total) » — une impasse, car lui ne peut rien y faire. `public.cabinet_inviter`
-- compte maintenant les places comme `facturation.place_disponible` le fait à l'entrée, et refuse
-- par la même clé (`refus.place.offre_pleine`) au moment d'inviter. Le reste de la fonction est
-- repris tel quel (définition en vigueur, 20261110090100). Un cabinet n'a pas de licence de PME :
-- il n'est pas concerné.
--
-- REJEU (R11) : `create or replace`, aucune donnée écrite.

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

  -- Une invitation en attente pour la même adresse est rendue telle quelle.
  select id, expires_at into v_id, v_expire
    from identity.invitations
   where tenant_id = p_tenant and lower(email) = v_email
     and accepted_at is null and expires_at > now()
   order by created_at desc limit 1;
  if v_id is not null then
    return jsonb_build_object('id', v_id, 'email', v_email, 'role', p_role,
                              'expiresAt', v_expire, 'deja', true);
  end if;

  insert into identity.invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
  values (p_tenant, v_email, p_role,
          encode(sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'),
          auth.uid(), now() + interval '30 days')
  returning id, expires_at into v_id, v_expire;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_tenant, auth.uid(), 'membre.invite', 'identity', 'invitations', v_id,
          jsonb_build_object('email', v_email, 'role', p_role));

  return jsonb_build_object('id', v_id, 'email', v_email, 'role', p_role,
                            'expiresAt', v_expire, 'deja', false);
end $function$;

commit;
