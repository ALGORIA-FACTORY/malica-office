-- L'invitation porte la langue de son courriel.
--
-- Constat du 29 décembre 2026 : le courriel d'invitation partait toujours en français, quelle que
-- soit la personne invitée. Celui qui invite ne connaît pas toujours la langue du destinataire :
-- le courriel est donc bilingue par défaut (français puis arabe), l'anglais se choisit à l'envoi.
--
--   1. `identity.invitations.langue` : 'fr_ar' (défaut) ou 'en'.
--   2. Les deux portes qui émettent un lien prennent la langue ; sans elle, un renvoi à la même
--      adresse reprend la langue enregistrée, et une première invitation est bilingue.
--
-- Les deux fonctions partent de leur définition en vigueur (20261231600400 et 20261221110000) :
-- leur signature change, elles sont donc supprimées puis recréées, avec le même propriétaire et
-- les mêmes droits. `p_langue` a un défaut : un appel à deux arguments reste valable.

begin;

alter table identity.invitations add column langue text not null default 'fr_ar'
  constraint invitations_langue_check check (langue in ('fr_ar', 'en'));
comment on column identity.invitations.langue is
  'La langue du courriel : fr_ar (français puis arabe, le défaut) ou en. Un renvoi la reprend.';

-- La langue choisie ; sinon celle de la dernière invitation de cette adresse, au même titre.
create function app.langue_de_l_invitation(p_tenant uuid, p_role text, p_email text, p_langue text)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    p_langue,
    (select i.langue
       from identity.invitations i
      where i.tenant_id = p_tenant and i.role = p_role and lower(i.email) = p_email
      order by i.created_at desc
      limit 1),
    'fr_ar')
$$;
revoke all on function app.langue_de_l_invitation(uuid, text, text, text) from public;
grant execute on function app.langue_de_l_invitation(uuid, text, text, text) to portier;

drop function public.dossier_inviter_contact(uuid, text);
create function public.dossier_inviter_contact(p_pme uuid, p_email text, p_langue text default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(p_email, '')));
  v_jeton text;
  v_id uuid;
  v_expire timestamptz;
  v_langue text;
begin
  if v_uid is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  if not app.expert_mandate_sur(p_pme) then
    raise exception 'refus.reserve.expert_mandate'
      using errcode = '42501';
  end if;
  if exists (select 1 from identity.memberships where tenant_id = p_pme) then
    raise exception 'refus.dossier.a_son_dirigeant' using errcode = '22023';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'refus.invitation.adresse' using errcode = '22023';
  end if;

  v_langue := app.langue_de_l_invitation(p_pme, 'dirigeant', v_email, p_langue);

  -- Un seul lien vivant par dossier : le précédent est révoqué.
  update identity.invitations
     set revoked_at = now(), revoked_by = v_uid
   where tenant_id = p_pme and accepted_at is null and revoked_at is null
     and expires_at > now();

  v_jeton := encode(extensions.gen_random_bytes(32), 'hex');
  -- L'arrivée se date ici : le dirigeant est invité POUR la comptabilité mandatée dont la
  -- personne est expert (20261231600400) — jamais relu de ses appartenances d'un autre jour.
  insert into identity.invitations (tenant_id, email, role, token_hash, invited_by, expires_at,
                                    pour_cabinet, langue)
  values (p_pme, v_email, 'dirigeant',
          encode(sha256(convert_to(v_jeton, 'UTF8')), 'hex'),
          v_uid, now() + interval '7 days',
          (select e.cabinet_org_id from identity.engagements e
            where e.pme_org_id = p_pme and e.status = 'actif'
              and app.has_org_role(e.cabinet_org_id, array['expert'])
            order by e.created_at desc limit 1),
          v_langue)
  returning id, expires_at into v_id, v_expire;

  -- L'audit dit qui a invité qui ; le jeton n'y entre pas.
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_pme, v_uid, 'contact.invite', 'identity', 'invitations', v_id,
          jsonb_build_object('email', v_email, 'role', 'dirigeant', 'par', 'lien'));

  return jsonb_build_object('id', v_id, 'email', v_email, 'jeton', v_jeton,
                            'expiresAt', v_expire, 'langue', v_langue);
end $function$;
revoke all on function public.dossier_inviter_contact(uuid, text, text) from public;
grant execute on function public.dossier_inviter_contact(uuid, text, text) to authenticated;

drop function public.comptabilite_inviter(uuid, text);
create function public.comptabilite_inviter(p_pme uuid, p_email text, p_langue text default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_jeton text;
  v_id uuid;
  v_expire timestamptz;
  v_relance boolean;
  v_langue text;
begin
  if not app.has_org_role(p_pme, array['dirigeant']) then
    raise exception 'refus.reserve.proprietaire' using errcode = '42501';
  end if;
  if not exists (select 1 from identity.organizations o
                  where o.id = p_pme and o.kind = 'pme' and o.archived_at is null) then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'refus.invitation.adresse' using errcode = '22023';
  end if;
  if app.mandat_externe_en_vigueur(p_pme) then
    raise exception 'refus.mandat.un_seul_actif' using errcode = '22023';
  end if;

  v_langue := app.langue_de_l_invitation(p_pme, 'expert', v_email, p_langue);

  -- Un seul lien vivant : relancer révoque le précédent et en émet un neuf.
  with revoquees as (
    update identity.invitations
       set revoked_at = now(), revoked_by = v_uid
     where tenant_id = p_pme and role = 'expert'
       and accepted_at is null and revoked_at is null and expires_at > now()
    returning 1)
  select exists (select 1 from revoquees) into v_relance;

  v_jeton := encode(extensions.gen_random_bytes(32), 'hex');
  insert into identity.invitations (tenant_id, email, role, token_hash, invited_by, expires_at,
                                    langue)
  values (p_pme, v_email, 'expert', encode(sha256(convert_to(v_jeton, 'UTF8')), 'hex'),
          v_uid, now() + interval '30 days', v_langue)
  returning id, expires_at into v_id, v_expire;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_pme, v_uid, 'comptabilite.invitee', 'identity', 'invitations', v_id,
          jsonb_build_object('email', v_email, 'relance', v_relance));

  return jsonb_build_object('id', v_id, 'email', v_email, 'jeton', v_jeton,
                            'expiresAt', v_expire, 'relance', v_relance,
                            'langue', v_langue);
end
$function$;
revoke all on function public.comptabilite_inviter(uuid, text, text) from public;
grant execute on function public.comptabilite_inviter(uuid, text, text) to authenticated;
alter function public.comptabilite_inviter(uuid, text, text) owner to portier;

commit;
