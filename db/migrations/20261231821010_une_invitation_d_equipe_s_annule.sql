-- ======================================================================
--  Une invitation d'équipe s'annule (29 décembre 2026).
--
--  CE QUI CLOCHAIT. `public.dossier_revoquer_invitation` ne connaissait que le contact d'un
--  dossier : une invitation à rejoindre l'équipe de la comptabilité, même partie à une mauvaise
--  adresse, valait trente jours.
--
--  CE QUI CHANGE. La même porte, à la même signature, l'annule aussi pour le responsable de cette
--  comptabilité, et le journal du cabinet le dit (`membre.invitation_annulee`, l'adresse et le
--  rôle). Rien ne change pour l'invitation d'un dossier. L'invitation est verrouillée le temps du
--  geste : elle est acceptée ou annulée, jamais les deux.
--
--  Corps repris de la définition en vigueur. Idempotent, aucune donnée écrite.
--
--  _Gardé par_ apps/api/src/la-derniere-invitation-decide-du-role.test.ts.
-- ======================================================================

begin;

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
  -- L'équipe d'une comptabilité : son responsable. Le contact d'un dossier : l'expert mandaté.
  v_equipe := v.id is not null
    and exists (select 1 from identity.organizations o
                 where o.id = v.tenant_id and o.kind = 'cabinet')
    and app.has_org_role(v.tenant_id, array['expert']);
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
