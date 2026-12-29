-- Qui tient une société, ses comptes et son abonnement : la réponse va à qui lit son dossier.
--
-- Même règle que `20261231823000` (`app.dossier_ouvert`) pour les fonctions `security definer`
-- qui disent le mandat d'une société, le réglage de ses comptes, sa licence ou ses factures.
--
--   * Celles que seules d'autres fonctions appellent ne s'appellent plus d'une session.
--   * `app.livres_tenus_par_le_cabinet` et `app.nature_des_comptes`, que l'API lit, vérifient qui
--     demande. Un dossier qu'on ne lit pas a les comptes du référentiel, comme un dossier inconnu ;
--     les réglages d'un cabinet ne s'appliquent qu'au dossier qu'il tient ou a tenu.
--   * `facturation.licence_ouverte` : le titulaire de la licence, ou la plateforme. C'est la règle
--     de lecture de `facturation.licences`, dite une fois pour les fonctions qui rendent un fait
--     de la licence.
--   * `facturation.facture_vivante` et `facturation.societe_comptee` ne lisent que ce que leur
--     vue lit déjà : elles passent en `security invoker`, et les politiques font foi. Appelées
--     d'une fonction de la base, elles comptent tout, comme avant.
--
-- _Vérifié par_ apps/api/src/une-fonction-repond-a-qui-lit-le-dossier.test.ts.

begin;

revoke execute on function app.mandat_externe_en_vigueur(uuid) from public, anon, authenticated;
grant execute on function app.mandat_externe_en_vigueur(uuid) to portier;
revoke execute on function app.a_un_comptable_interne(uuid) from public, anon, authenticated;
revoke execute on function app.autre_mandat_en_vigueur(uuid, uuid) from public, anon, authenticated;
grant execute on function app.autre_mandat_en_vigueur(uuid, uuid) to portier;
revoke execute on function facturation.licence_de(uuid) from public, anon, authenticated;
grant execute on function facturation.licence_de(uuid) to portier;
revoke execute on function facturation.places_occupees(uuid) from public, anon, authenticated;
grant execute on function facturation.places_occupees(uuid) to portier;
revoke execute on function facturation.reference_abonne(uuid, integer, uuid, date)
  from public, anon, authenticated;

CREATE OR REPLACE FUNCTION app.livres_tenus_par_le_cabinet(p_tenant uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when app.mandat_externe_en_vigueur(p_tenant) or app.a_un_comptable_interne(p_tenant)
              then app.dossier_ouvert(p_tenant) else false end
$function$;

CREATE OR REPLACE FUNCTION app.nature_des_comptes(p_cabinet uuid, p_dossier uuid, p_pack uuid, p_kind text, p_date date, p_comptes text[])
 RETURNS TABLE(account_code text, nature text, droit_code text, immobilisation boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with ouvert as materialized (
    select app.dossier_ouvert(p_dossier) as dossier,
           p_cabinet = p_dossier
             or exists (select 1 from identity.engagements g
                         where g.cabinet_org_id = p_cabinet and g.pme_org_id = p_dossier
                           and g.status <> 'propose') as cabinet
  ),
  roles as (
    select r.code, r.famille, b.account_code as compte_livre,
           coalesce(d.account_code, c.account_code, b.perimetre, b.account_code) as prefixe
      from ref.account_roles r
      left join ref.role_bindings b
             on b.pack_version_id = p_pack and b.role_code = r.code
      left join parametrage.role_bindings c
             on c.portee = 'cabinet' and c.portee_id = p_cabinet and c.role_code = r.code
            and (select o.dossier and o.cabinet from ouvert o)
      left join parametrage.role_bindings d
             on d.portee = 'dossier' and d.portee_id = p_dossier and d.role_code = r.code
            and (select o.dossier from ouvert o)
  ),
  droits as (
    select f.code, f.account_code
      from ref.fiscal_charges f
     where f.pack_version_id = p_pack and f.document_kind = p_kind
       and f.valid_from <= p_date and (f.valid_to is null or f.valid_to >= p_date)
  ),
  prefixes as (
    select m.vat_account as prefixe, 'tva' as nature, null::text as droit_code, 1 as rang
      from ref.account_mappings m
     where m.pack_version_id = p_pack and m.document_kind = p_kind
    union
    select ro.prefixe, 'tva', null, 1
      from roles ro
     where ro.compte_livre in (select m.vat_account from ref.account_mappings m
                                where m.pack_version_id = p_pack)
    union
    select dr.account_code, 'droit', dr.code, 2 from droits dr
    union
    select ro.prefixe, 'droit', dr.code, 2
      from droits dr join roles ro on ro.compte_livre = dr.account_code
    union
    select m.counterparty_account, 'tiers', null, 3
      from ref.account_mappings m
     where m.pack_version_id = p_pack and m.document_kind = p_kind
    union
    select ro.prefixe, 'tiers', null, 3
      from roles ro
     where ro.famille in ('tiers', 'tresorerie') and ro.prefixe is not null
    union
    select ro.prefixe, 'immobilisation', null, 4
      from roles ro
     where ro.prefixe is not null
       and ro.famille not in ('charge', 'produit')
       and ro.code in (
         select l.role_code
           from ref.entry_template_lines l
           join ref.entry_templates e on e.code = l.template_code
          where l.grandeur = 'montant_ht'
            and e.journal_code in (select m.journal_code from ref.account_mappings m
                                    where m.pack_version_id = p_pack
                                      and m.document_kind = p_kind))
  )
  select a.compte,
         case when t.nature = 'immobilisation' then 'base'
              else coalesce(t.nature,
                            case when cl.nature in ('charge', 'produit') then 'base'
                                 else 'autre' end) end,
         t.droit_code,
         coalesce(t.nature = 'immobilisation', false)
    from unnest(p_comptes) as a(compte)
    left join lateral (
      select x.nature, x.droit_code
        from prefixes x
       where x.prefixe is not null and a.compte like x.prefixe || '%'
       order by x.rang, length(x.prefixe) desc
       limit 1) t on true
    left join lateral (
      select k.nature
        from ref.account_classes k
       where k.pack_version_id = p_pack and a.compte like k.prefix || '%'
         and k.valid_from <= p_date and (k.valid_to is null or k.valid_to >= p_date)
       order by length(k.prefix) desc
       limit 1) cl on true
$function$;

create function facturation.licence_ouverte(p_licence uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select current_setting('role', true) is distinct from 'authenticated'
      or exists (select 1 from facturation.licences l
                  where l.id = p_licence and l.titulaire = auth.uid())
      or app.is_platform()
$$;
revoke all on function facturation.licence_ouverte(uuid) from public, anon, authenticated;
comment on function facturation.licence_ouverte(uuid) is
  'La personne de la session lit-elle cette licence ? Son titulaire, ou la plateforme (facturation_licences_sel). Pour les fonctions security definer.';

CREATE OR REPLACE FUNCTION facturation.prise_en_charge_de(p_licence uuid)
 RETURNS TABLE(offre_code text, comptabilite text, offre_depuis date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a.offre_code, o.name, a.offre_depuis
    from facturation.acces a
    join identity.organizations o on o.id = a.cabinet_tenant_id
   where a.licence_id = p_licence and a.canal = 'cabinet' and a.statut = 'actif'
     and facturation.licence_ouverte(p_licence)
   order by a.effet_du desc nulls last
   limit 1
$function$;

CREATE OR REPLACE FUNCTION facturation.recharge_automatique_inoperante(p_licence uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage record;
  v_permis  boolean;
begin
  select * into v_reglage
    from facturation.recharge_automatique a
   where a.licence_id = p_licence
   order by a.decide_le desc, a.id desc
   limit 1;
  if v_reglage.id is null or not v_reglage.active or not facturation.licence_ouverte(p_licence) then
    return null;
  end if;
  if not facturation.debit_automatique_ouvert() then
    return 'refus.recharge.automatique_sans_debit';
  end if;
  select o.recharges_permises into v_permis
    from facturation.forfait_courant_v h
    cross join lateral ref.offre_a(h.offre_code, h.offre_depuis) o
   where h.licence_id = p_licence;
  if not coalesce(v_permis, false) then
    return 'refus.recharge.offre_sans_recharge';
  end if;
  if (ref.recharge_a(v_reglage.recharge_code, (select plateforme.jour_de_la_plateforme()))).code is null then
    return 'refus.recharge.palier_inconnu';
  end if;
  return null;
end
$function$;

alter function facturation.facture_vivante(uuid) security invoker;
alter function facturation.societe_comptee(uuid) security invoker;

commit;
