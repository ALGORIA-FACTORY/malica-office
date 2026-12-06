-- ======================================================================
--  LA LISTE DES UTILISATEURS NOMME LE PROPRIÉTAIRE PRINCIPAL
--
--  Le propriétaire principal n'est pas un rôle d'adhésion : c'est le
--  titulaire de la licence (`facturation.licences.titulaire`, migration
--  20261022110000). La liste « Utilisateurs » des réglages lit
--  `public.licence_sieges_de`, qui ne le disait pas : le titulaire s'y lisait
--  « Propriétaire », comme n'importe quel autre propriétaire.
--
--  La fonction est redéfinie À L'IDENTIQUE (20261125100000) — mêmes droits,
--  même périmètre, même ordre — avec une colonne de plus, `titulaire` : vrai
--  sur les lignes de la personne qui détient la licence de la société ouverte.
--  Aucune règle ne change : le titulaire voit toute sa licence, un dirigeant
--  la société ouverte, un autre membre rien. Qui détient la licence était
--  déjà dit au dirigeant (`licence_organisations_de.titulaire` pour lui-même,
--  « sur la licence d'un autre titulaire » pour les autres) ; il apprend
--  seulement lequel des propriétaires de sa société l'est.
--
--  Le type rendu change : `create or replace` ne le permet pas, d'où
--  `drop` puis `create`, et les droits et le commentaire reposés.
-- ======================================================================

begin;

drop function public.licence_sieges_de(uuid);

create function public.licence_sieges_de(p_tenant uuid)
returns table(user_id uuid, nom text, role text, tenant_id uuid, organisation text, email text,
              titulaire boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_licence uuid;
  v_titulaire_id uuid;
  v_titulaire boolean;
begin
  if p_tenant is null or p_tenant not in (select app.member_orgs()) then
    raise exception 'refus.geste.non_permis' using errcode = '42501';
  end if;

  select lo.licence_id, l.titulaire, l.titulaire = auth.uid()
    into v_licence, v_titulaire_id, v_titulaire
    from facturation.licence_organisations lo
    join facturation.licences l on l.id = lo.licence_id
   where lo.tenant_id = p_tenant;

  return query
    select m.user_id, p.display_name::text, m.role::text, m.tenant_id, o.name::text,
           app.email_du_membre(m.user_id)::text,
           coalesce(m.user_id = v_titulaire_id, false)
      from identity.memberships m
      join identity.organizations o on o.id = m.tenant_id
      left join identity.profiles p on p.user_id = m.user_id
     where (coalesce(v_titulaire, false)
            and m.tenant_id in (select lo.tenant_id from facturation.licence_organisations lo
                                 where lo.licence_id = v_licence))
        or (not coalesce(v_titulaire, false)
            and m.tenant_id = p_tenant
            and app.has_org_role(p_tenant, array['dirigeant']))
     order by (m.tenant_id <> p_tenant), o.name, m.role, p.display_name, m.user_id;
end
$$;
revoke all on function public.licence_sieges_de(uuid) from public, anon;
grant execute on function public.licence_sieges_de(uuid) to authenticated;

comment on function public.licence_sieges_de(uuid) is
  'Les sièges vus depuis la société ouverte : toute la licence pour son '
  'titulaire, la société ouverte pour son dirigeant, rien pour un autre membre. '
  '`titulaire` est vrai sur les lignes du propriétaire principal (le titulaire '
  'de la licence de la société ouverte).';

commit;
