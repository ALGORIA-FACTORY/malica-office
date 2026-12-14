-- Le logo de l'organisation, en tête de ses procès-verbaux imprimés (13 décembre 2026).
--
-- Même discipline que la photo de profil (20261211100000) : la base garde l'EMPREINTE du logo,
-- pas ses octets. Les octets vivent dans le stockage, au chemin que le serveur calcule
-- (`<racine>/logos/<organisation>.png`), ré-encodés par lui. L'empreinte dit qu'un logo existe
-- et sert de version à l'écran.
--
-- Qui le voit : les membres de l'organisation (RLS de `identity.organizations`). Qui l'écrit :
-- ses dirigeants, ou l'expert d'une comptabilité pour la sienne, comme son adresse.
--
-- REJEU (R11) : `add column if not exists`, `create or replace`.

begin;

alter table identity.organizations
  add column if not exists logo_version text
  constraint organizations_logo_version_check
    check (logo_version is null or logo_version ~ '^[0-9a-f]{64}$');

comment on column identity.organizations.logo_version is
  'L''empreinte SHA-256 (hex) du logo gardé dans le stockage ; null : pas de logo. Elle sert aussi de version à l''écran.';

create or replace function public.organisation_logo_ecrire(p_org uuid, p_version text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_avant text;
begin
  if not app.has_org_role(p_org, array['dirigeant', 'expert']) then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  select logo_version into v_avant from identity.organizations where id = p_org;
  update identity.organizations set logo_version = p_version where id = p_org;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_org, auth.uid(), 'organization.updated', 'identity', 'organizations', p_org,
          jsonb_build_object('logo', jsonb_build_object('avant', v_avant, 'apres', p_version)));
  return p_version;
end
$$;

comment on function public.organisation_logo_ecrire(uuid, text) is
  'Écrit (ou ôte, avec null) l''empreinte du logo d''une organisation, pour ses dirigeants ou son expert.';

alter function public.organisation_logo_ecrire(uuid, text) owner to portier;
revoke all on function public.organisation_logo_ecrire(uuid, text) from public, anon;
grant execute on function public.organisation_logo_ecrire(uuid, text) to authenticated;

commit;
