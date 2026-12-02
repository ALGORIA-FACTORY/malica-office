-- ======================================================================
--  Une société archivée libère sa place (décision du CEO, ligne SOC-05).
--
--  L'archivage (`plateforme_organisation_archiver`) ne détache pas la
--  société de sa licence : R7, rien ne s'efface, et la ligne de
--  `licence_organisations` porte l'historique. Mais le compte des sociétés et
--  des places ne regardait pas `archived_at` : une société archivée restait
--  dans le prix de la licence et dans ses places occupées.
--
--  La règle est portée par le COMPTAGE, en un seul endroit :
--  `facturation.societe_comptee(tenant)` dit si une société compte, et les
--  lieux de comptage l'appellent :
--    * `places_v` (sociétés et sièges) : lue par `droits_v`, `devis_de_periode`,
--      `periode_due`, `report_de` et `periodes_v` ; le prix en découle ;
--    * `places_occupees`, `place_disponible` (le plafond de sièges),
--      `places_engagees` (invitations en attente), `places_comptable_engagees`.
--
--  Effets, tous portés par le mécanisme de période existant (le compte
--  vivant se lit à l'ouverture d'une période ; la période facturée garde le
--  sien, `periodes_payees.societes`) :
--    * archivée avant l'ouverture d'une période : elle n'y est pas comptée ;
--    * archivée pendant une période déjà facturée : le montant facturé ne
--      change pas, aucune facture, aucun avoir, aucune montée (une baisse ne
--      déclenche rien, `periode_due`) ;
--    * les places sont libérées tout de suite pour le plafond ; le prix les
--      ignore à la PROCHAINE période ;
--    * une société rétablie (`archived_at` remis à null) recompte.
--
--  Aucun montant, aucun seuil, aucune offre n'est écrit ici : les sociétés
--  incluses et leur prix restent dans `ref.offres`.
-- ======================================================================

begin;

create or replace function facturation.societe_comptee(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from identity.organizations o
                      where o.id = p_tenant and o.archived_at is not null)
$$;

comment on function facturation.societe_comptee(uuid) is
  'Vrai si la société compte dans les sociétés et les places d''une licence : elle n''est pas archivée. '
  'L''unique lieu de la règle (SOC-05) ; lue par places_v et par les fonctions de places. '
  'Une société archivée reste rattachée (R7) et recompte si elle est rétablie.';

revoke all on function facturation.societe_comptee(uuid) from public, anon;
grant execute on function facturation.societe_comptee(uuid) to authenticated;

-- Les sociétés et les sièges d'une licence : sans les sociétés archivées.
create or replace view facturation.places_v with (security_invoker = true) as
select
  l.id as licence_id,
  (select count(distinct lo.tenant_id)
     from facturation.licence_organisations lo
    where lo.licence_id = l.id
      and facturation.societe_comptee(lo.tenant_id))::int as organisations,
  (select count(distinct m.user_id)
     from facturation.licence_organisations lo
     join identity.memberships m on m.tenant_id = lo.tenant_id
    where lo.licence_id = l.id
      and facturation.societe_comptee(lo.tenant_id)
      and m.role in ('dirigeant', 'collaborateur', 'assistant')
      and m.user_id <> l.titulaire)::int as sieges_occupes
from facturation.licences l;

comment on view facturation.places_v is
  'Ce qu''une licence occupe aujourd''hui : ses organisations non archivées, ses sièges de collaborateurs. '
  'Le dirigeant n''occupe pas de place — il détient. Une société archivée libère sa place (SOC-05).';

-- Les places, partout où elles se comptent : les mêmes sociétés, sans les archivées.
CREATE OR REPLACE FUNCTION facturation.places_occupees(p_licence uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(distinct m.user_id)::int
  from facturation.licence_organisations lo
  join facturation.licences l on l.id = lo.licence_id
  join identity.memberships m on m.tenant_id = lo.tenant_id
  where lo.licence_id = p_licence
    and facturation.societe_comptee(lo.tenant_id)
    and m.role in ('dirigeant', 'collaborateur', 'assistant')
    and m.user_id <> l.titulaire
$function$;

CREATE OR REPLACE FUNCTION facturation.place_disponible()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence   uuid;
  v_titulaire uuid;
  v_max       smallint;
begin
  -- Un membre de cabinet (`expert`) n'est pas un siège du client : il entre
  -- par le mandat, pas par le forfait de la PME.
  if new.role = 'expert' then
    return new;
  end if;

  -- Le comptable interne occupe la place « comptable » comprise dans l'offre
  -- (7.2) : jamais une place payante, et jamais plus que l'offre n'en donne.
  if new.role = 'comptable' then
    perform facturation.place_comptable_exiger(new.tenant_id, new.user_id, null);
    return new;
  end if;

  v_licence := facturation.licence_de(new.tenant_id);

  -- Une organisation sans licence est une organisation en cours de création,
  -- ou un cabinet : son créateur y entre, la licence naît juste après
  -- (`20261022100000`).
  if v_licence is null then
    return new;
  end if;

  -- Le propriétaire principal est dans le prix de l'offre.
  select l.titulaire into v_titulaire from facturation.licences l where l.id = v_licence;
  if new.user_id = v_titulaire then
    return new;
  end if;

  -- La personne déjà présente ailleurs dans le groupe n'occupe pas une place
  -- de plus : on ne compte que les personnes nouvelles.
  if exists (
    select 1
    from facturation.licence_organisations lo
    join identity.memberships m on m.tenant_id = lo.tenant_id
    where lo.licence_id = v_licence
      and facturation.societe_comptee(lo.tenant_id)
      and m.user_id = new.user_id
      and m.role in ('dirigeant', 'collaborateur', 'assistant')
  ) then
    return new;
  end if;

  select sieges_max into v_max from facturation.droits_v where licence_id = v_licence;

  -- `sieges_max` vide : sans plafond (20261022090000).
  if v_max is not null and facturation.places_occupees(v_licence) >= v_max then
    raise exception
      '%', app.refus_avec_valeurs('refus.place.offre_pleine', 'places', (v_max)::text)
      using errcode = 'check_violation',
            hint = 'Passer à l''offre supérieure, ou libérer une place.';
  end if;

  return new;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.places_engagees(p_licence uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select facturation.places_occupees(p_licence) + (
    select count(distinct lower(i.email))::int
      from identity.invitations i
      join facturation.licence_organisations lo on lo.tenant_id = i.tenant_id
     where lo.licence_id = p_licence
       and facturation.societe_comptee(lo.tenant_id)
       and i.role in ('dirigeant', 'collaborateur', 'assistant')
       and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
       -- Une adresse déjà assise sur la licence (dans une autre de ses
       -- sociétés) ou celle du titulaire n'occupera pas une place de plus.
       -- (Lu dans `auth.users` par la fonction elle-même : l'adresse ne sort pas.)
       and lower(i.email) not in (
         select lower(u.email::text)
           from facturation.licence_organisations lo2
           join identity.memberships m on m.tenant_id = lo2.tenant_id
           join auth.users u on u.id = m.user_id
          where lo2.licence_id = p_licence
            and facturation.societe_comptee(lo2.tenant_id)
            and m.role in ('dirigeant', 'collaborateur', 'assistant')
         union all
         select lower(u.email::text)
           from facturation.licences l join auth.users u on u.id = l.titulaire
          where l.id = p_licence))
$function$;

CREATE OR REPLACE FUNCTION facturation.places_comptable_engagees(p_licence uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with occupants as (
    select distinct m.user_id, lower(u.email::text) as email
      from facturation.licence_organisations lo
      join identity.memberships m on m.tenant_id = lo.tenant_id and m.role = 'comptable'
      join auth.users u on u.id = m.user_id
     where lo.licence_id = p_licence
       and facturation.societe_comptee(lo.tenant_id)
  )
  select (select count(*)::int from occupants)
       + (select count(distinct lower(i.email))::int
            from identity.invitations i
            join facturation.licence_organisations lo on lo.tenant_id = i.tenant_id
           where lo.licence_id = p_licence
             and facturation.societe_comptee(lo.tenant_id)
             and i.role = 'comptable'
             and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
             and lower(i.email) not in (select o.email from occupants o))
$function$;

commit;
