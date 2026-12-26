-- Un package donne aussi ses places et ses sociétés, et ce qui dépasse à la fin est en pause
-- (26 décembre 2026).
--
-- Cause. Une offre plus haute offerte ne donnait que ses lectures : ses places et ses sociétés auraient
-- dépassé l'offre du client au terme, et se seraient ajoutées à ce qu'il paie.
--
-- La règle.
-- 1. Le temps d'un package ou d'un essai, la licence a les places et les sociétés COMPRISES dans l'offre
--    donnée (`droits_v`), en plus de ce que l'offre du client permet.
-- 2. Une place ou une société prise au-delà de ce que l'offre du client comprend est inscrite comme
--    donnée (`places_offertes`, `societes_offertes`) : elle ne compte dans aucun prix, ni pendant, ni
--    après (`places_v.sieges_payes`, `organisations_payees`).
-- 3. Au terme, ou sous un package plus petit qui n'en comprend pas autant, elle est en pause : elle se lit, elle ne s'écrit plus (`app.licence_active`). Rien n'est
--    effacé. Elle reprend d'elle-même quand l'offre du client la comprend ou qu'une place se libère.
--
-- REJEU (R11) : les fonctions et les vues sont remplacées ; aucune donnée de référence datée du jour.

begin;

-- ---------------------------------------------------------------- 1. ce qui est donné
create table facturation.places_offertes (
  membership_id uuid primary key references identity.memberships (id) on delete cascade,
  licence_id    uuid not null references facturation.licences (id),
  donnee_le     timestamptz not null default now()
);
create index places_offertes_licence_idx on facturation.places_offertes (licence_id);
comment on table facturation.places_offertes is
  'Une place prise grâce à un package donné : jamais facturée, en pause au terme du package.';

create table facturation.societes_offertes (
  -- Sa licence est celle de son rattachement : elle ne se recopie pas, et le don part avec lui.
  tenant_id uuid primary key references facturation.licence_organisations (tenant_id) on delete cascade,
  donnee_le timestamptz not null default now()
);
comment on table facturation.societes_offertes is
  'Une société rattachée grâce à un package donné : jamais facturée, en pause au terme du package.';

alter table facturation.places_offertes enable row level security;
alter table facturation.places_offertes force row level security;
alter table facturation.societes_offertes enable row level security;
alter table facturation.societes_offertes force row level security;
revoke all on facturation.places_offertes, facturation.societes_offertes from public, anon, authenticated;
grant select on facturation.places_offertes, facturation.societes_offertes to authenticated;
create policy places_offertes_lire on facturation.places_offertes
  for select to authenticated
  using ((select app.is_platform())
         or membership_id in (select m.id from identity.memberships m
                               where m.tenant_id in (select app.member_orgs())));
create policy societes_offertes_lire on facturation.societes_offertes
  for select to authenticated
  using ((select app.is_platform()) or tenant_id in (select app.member_orgs()));
-- Le relecteur de nuit n'y a aucune affaire, comme pour les autres tables d'une société.
create policy service_hors_perimetre on facturation.societes_offertes
  as restrictive for select to authenticated using ((select app.service()) is null);
create trigger service_hors_perimetre before insert or update or delete on facturation.societes_offertes
  for each statement execute function app.service_hors_perimetre();

-- ---------------------------------------------------------------- 2. compter : ce qui sert, ce qui se paie
create view facturation.capacite_donnee_v with (security_invoker = true) as
  -- Ce que le package du jour comprend, et ce qu'il ajoute à l'offre du client.
  select h.licence_id, c.sieges_inclus, c.organisations_incluses,
         greatest(0, c.sieges_inclus - o.sieges_inclus) as places,
         greatest(0, c.organisations_incluses - o.organisations_incluses) as societes
    from facturation.forfait_courant_v h
    cross join lateral ref.offre_a(h.offre_code, h.offre_depuis) o
    cross join lateral (
      select max(oc.sieges_inclus) as sieges_inclus, max(oc.organisations_incluses) as organisations_incluses
        from facturation.periodes_offertes_v g
        cross join lateral ref.offre_a(g.offre_code, g.du) oc
       where g.licence_id = h.licence_id and g.capacite
         and g.du <= (select plateforme.jour_de_la_plateforme())
         and g.fin > (select plateforme.jour_de_la_plateforme())) c;
comment on view facturation.capacite_donnee_v is
  'Les places et les sociétés que le package du jour comprend, et celles qu''il ajoute à l''offre du client.';

create view facturation.societes_donnees_v with (security_invoker = true) as
  -- Un package plus petit que le précédent ne garde que ce qu'il comprend : la plus ancienne d'abord.
  select x.licence_id, x.tenant_id, x.rang <= coalesce(c.societes, 0) as active
    from (select lo.licence_id, so.tenant_id,
                 row_number() over (partition by lo.licence_id
                                    order by facturation.societe_comptee(so.tenant_id) desc,
                                             so.donnee_le, so.tenant_id) as rang
            from facturation.societes_offertes so
            join facturation.licence_organisations lo on lo.tenant_id = so.tenant_id) x
    left join facturation.capacite_donnee_v c on c.licence_id = x.licence_id;
comment on view facturation.societes_donnees_v is
  'Chaque société donnée, active ou en pause selon ce que le package du jour ajoute.';

create view facturation.places_donnees_v with (security_invoker = true) as
  select x.licence_id, x.user_id, x.rang <= coalesce(c.places, 0) as active
    from (select po.licence_id, m.user_id,
                 row_number() over (partition by po.licence_id
                                    order by bool_or(facturation.societe_comptee(m.tenant_id)
                                                     and coalesce(sd.active, true)) desc,
                                             min(po.donnee_le), m.user_id) as rang
            from facturation.places_offertes po
            join identity.memberships m on m.id = po.membership_id
            left join facturation.societes_donnees_v sd
              on sd.licence_id = po.licence_id and sd.tenant_id = m.tenant_id
           group by po.licence_id, m.user_id) x
    left join facturation.capacite_donnee_v c on c.licence_id = x.licence_id;
comment on view facturation.places_donnees_v is
  'Chaque personne à une place donnée, active ou en pause selon ce que le package du jour ajoute.';
revoke all on facturation.capacite_donnee_v, facturation.societes_donnees_v, facturation.places_donnees_v
  from public, anon, authenticated;
grant select on facturation.capacite_donnee_v, facturation.societes_donnees_v, facturation.places_donnees_v
  to authenticated;

create or replace view facturation.places_v with (security_invoker = true) as
 SELECT l.id AS licence_id,
    s.organisations,
    p.sieges_occupes,
    s.organisations_payees,
    p.sieges_payes
   FROM facturation.licences l
     CROSS JOIN LATERAL ( SELECT (count(DISTINCT lo.tenant_id) FILTER (WHERE COALESCE(sd.active, true)))::integer AS organisations,
            (count(DISTINCT lo.tenant_id) FILTER (WHERE sd.tenant_id IS NULL))::integer AS organisations_payees
           FROM facturation.licence_organisations lo
             LEFT JOIN facturation.societes_donnees_v sd ON sd.licence_id = lo.licence_id AND sd.tenant_id = lo.tenant_id
          WHERE lo.licence_id = l.id AND facturation.societe_comptee(lo.tenant_id)) s
     CROSS JOIN LATERAL ( SELECT (count(DISTINCT m.user_id) FILTER (WHERE COALESCE(pd.active, true)))::integer AS sieges_occupes,
            (count(DISTINCT m.user_id) FILTER (WHERE pd.user_id IS NULL))::integer AS sieges_payes
           FROM facturation.licence_organisations lo
             JOIN identity.memberships m ON m.tenant_id = lo.tenant_id
             LEFT JOIN facturation.societes_donnees_v sd ON sd.licence_id = lo.licence_id AND sd.tenant_id = lo.tenant_id
             LEFT JOIN facturation.places_donnees_v pd ON pd.licence_id = lo.licence_id AND pd.user_id = m.user_id
          WHERE lo.licence_id = l.id AND facturation.societe_comptee(lo.tenant_id) AND COALESCE(sd.active, true)
            AND (m.role = ANY (ARRAY['dirigeant'::text, 'collaborateur'::text, 'assistant'::text])) AND m.user_id <> l.titulaire) p;

create function facturation.places_offertes_regulariser(p_licence uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  o ref.offres;
  v_libres integer;
begin
  -- Ce que l'offre du client comprend désormais n'est plus un don : la plus ancienne d'abord.
  if not exists (select 1 from facturation.places_offertes x where x.licence_id = p_licence)
     and not exists (select 1 from facturation.societes_donnees_v x where x.licence_id = p_licence) then
    return;
  end if;
  select (ref.offre_a(h.offre_code, h.offre_depuis)).* into o
    from facturation.forfait_courant_v h where h.licence_id = p_licence;
  if o.code is null then
    return;
  end if;
  select greatest(0, o.organisations_incluses - p.organisations_payees) into v_libres
    from facturation.places_v p where p.licence_id = p_licence;
  delete from facturation.societes_offertes s
   where s.tenant_id in (select x.tenant_id from facturation.societes_offertes x
                          join facturation.licence_organisations lo on lo.tenant_id = x.tenant_id
                          where lo.licence_id = p_licence and facturation.societe_comptee(x.tenant_id)
                          order by x.donnee_le, x.tenant_id limit v_libres);
  select greatest(0, o.sieges_inclus - p.sieges_payes) into v_libres
    from facturation.places_v p where p.licence_id = p_licence;
  delete from facturation.places_offertes d
   using identity.memberships m
   where d.licence_id = p_licence and m.id = d.membership_id
     and m.user_id in (select y.user_id
                         from facturation.places_offertes x
                         join identity.memberships y on y.id = x.membership_id
                        where x.licence_id = p_licence and facturation.societe_comptee(y.tenant_id)
                          and not exists (select 1 from facturation.societes_offertes so
                                           where so.tenant_id = y.tenant_id)
                        group by y.user_id order by min(x.donnee_le), y.user_id limit v_libres);
end
$function$;
revoke all on function facturation.places_offertes_regulariser(uuid) from public, anon, authenticated;

create function facturation.places_offertes_suivre()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  -- Une offre qui change, une personne ou une société qui part : ce qui se libère sert d'abord.
  perform facturation.places_offertes_regulariser(
    case tg_table_name
      when 'forfait_historique' then (to_jsonb(new) ->> 'licence_id')::uuid
      when 'licence_organisations' then (to_jsonb(old) ->> 'licence_id')::uuid
      when 'organizations' then facturation.licence_de((to_jsonb(new) ->> 'id')::uuid)
      else facturation.licence_de((to_jsonb(old) ->> 'tenant_id')::uuid)
    end);
  return null;
end
$function$;
revoke all on function facturation.places_offertes_suivre() from public, anon, authenticated;
create trigger forfait_historique_reprend_ce_qu_il_comprend
  after insert on facturation.forfait_historique
  for each row execute function facturation.places_offertes_suivre();
create trigger licence_organisations_liberent_une_place
  after delete on facturation.licence_organisations
  for each row execute function facturation.places_offertes_suivre();
create trigger memberships_liberent_une_place
  after delete on identity.memberships
  for each row execute function facturation.places_offertes_suivre();
create trigger organizations_archivees_liberent_une_place
  after update of archived_at on identity.organizations
  for each row execute function facturation.places_offertes_suivre();

-- Une invitation envoyée pendant un package fini depuis, et pas encore acceptée.
create function facturation.invitee_pendant_un_package(p_licence uuid, p_tenant uuid, p_personne uuid)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select exists (
    select 1
      from identity.invitations i
      join auth.users u on lower(u.email::text) = lower(i.email)
      join facturation.periodes_offertes_v g on g.licence_id = p_licence and g.capacite
     where i.tenant_id = p_tenant and u.id = p_personne and i.revoked_at is null
       and i.accepted_at is null and i.expires_at > now()
       and g.fin <= (select plateforme.jour_de_la_plateforme())
       and (i.created_at at time zone plateforme.fuseau_de_la_plateforme())::date >= g.du
       and (i.created_at at time zone plateforme.fuseau_de_la_plateforme())::date < g.fin)
$function$;
revoke all on function facturation.invitee_pendant_un_package(uuid, uuid, uuid) from public, anon, authenticated;

create function facturation.place_offerte_inscrire()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_licence uuid := facturation.licence_de(new.tenant_id);
  v_donnee  boolean;
begin
  -- `place_disponible` a dit qu'elle entre ; ici, à quel titre : payée par l'offre du client, ou donnée.
  if v_licence is null or new.role not in ('dirigeant', 'collaborateur', 'assistant')
     or not exists (select 1 from facturation.periodes_offertes_v g
                     where g.licence_id = v_licence and g.capacite)
     or exists (select 1 from facturation.licences l where l.id = v_licence and l.titulaire = new.user_id) then
    return null;
  end if;
  -- Déjà assise ailleurs dans le groupe : au même titre, sans une place de plus.
  select bool_and(po.membership_id is not null) into v_donnee
    from facturation.licence_organisations lo
    join identity.memberships m on m.tenant_id = lo.tenant_id
    left join facturation.places_offertes po on po.membership_id = m.id
   where lo.licence_id = v_licence and facturation.societe_comptee(lo.tenant_id)
     and m.user_id = new.user_id and m.id <> new.id
     and m.role in ('dirigeant', 'collaborateur', 'assistant');
  if v_donnee is null then
    -- Au-delà de ce que l'offre du client comprend, ou dans une société donnée, la place est donnée tant
    -- que le package en a ; ensuite elle est au client. Une personne invitée pendant un package fini
    -- depuis arrive en pause, jamais facturée sans accord.
    select (p.sieges_payes > d.sieges_inclus_propres
            or exists (select 1 from facturation.societes_offertes so where so.tenant_id = new.tenant_id))
           and ((select count(*) from facturation.places_donnees_v g
                  where g.licence_id = v_licence and g.active)
                  < coalesce((select c.places from facturation.capacite_donnee_v c
                               where c.licence_id = v_licence), 0)
                or facturation.invitee_pendant_un_package(v_licence, new.tenant_id, new.user_id))
      into v_donnee
      from facturation.droits_v d join facturation.places_v p on p.licence_id = d.licence_id
     where d.licence_id = v_licence;
  end if;
  if v_donnee then
    insert into facturation.places_offertes (membership_id, licence_id) values (new.id, v_licence);
  end if;
  return null;
end
$function$;
revoke all on function facturation.place_offerte_inscrire() from public, anon, authenticated;
create trigger memberships_place_offerte
  after insert on identity.memberships
  for each row execute function facturation.place_offerte_inscrire();

create function facturation.societe_offerte_inscrire()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  -- `rattachement_legitime` a dit qu'elle entre ; au-delà de l'offre du client, elle est donnée.
  if exists (select 1
               from facturation.droits_v d join facturation.places_v p on p.licence_id = d.licence_id
              where d.licence_id = new.licence_id
                and p.organisations_payees > d.organisations_incluses_propres
                and d.organisations <= d.organisations_incluses
                and d.organisations_incluses > d.organisations_incluses_propres) then
    insert into facturation.societes_offertes (tenant_id) values (new.tenant_id);
  end if;
  return null;
end
$function$;
revoke all on function facturation.societe_offerte_inscrire() from public, anon, authenticated;
create trigger licence_organisations_societe_offerte
  after insert on facturation.licence_organisations
  for each row execute function facturation.societe_offerte_inscrire();

create function facturation.pause_de(p_tenant uuid, p_personne uuid)
 returns text
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  -- `societe` : la société entière ; `place` : cette personne seulement ; vide : rien n'est en pause.
  select case
    when exists (select 1 from facturation.societes_offertes so
                   join facturation.licence_organisations lo on lo.tenant_id = so.tenant_id
                   join facturation.societes_donnees_v v
                     on v.licence_id = lo.licence_id and v.tenant_id = so.tenant_id
                  where so.tenant_id = p_tenant and not v.active) then 'societe'
    when exists (select 1 from identity.memberships m
                   join facturation.places_offertes po on po.membership_id = m.id
                   join facturation.places_donnees_v v
                     on v.licence_id = po.licence_id and v.user_id = m.user_id
                  where m.tenant_id = p_tenant and m.user_id = p_personne and not v.active) then 'place'
  end
$function$;
revoke all on function facturation.pause_de(uuid, uuid) from public, anon, authenticated;

create function public.ma_pause(p_tenant uuid)
 returns text
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select facturation.pause_de(p_tenant, auth.uid()) where p_tenant in (select app.member_orgs())
$function$;
revoke all on function public.ma_pause(uuid) from public, anon;
grant execute on function public.ma_pause(uuid) to authenticated;
comment on function public.ma_pause(uuid) is
  'Ce qui est en pause pour l''appelant après un package donné : la société, sa place, ou rien.';

-- ---------------------------------------------------------------- 3. les droits, les prix, les portes
create or replace view facturation.droits_v with (security_invoker = true) as
 SELECT l.id AS licence_id,
    l.titulaire,
    h.offre_code,
    l.statut,
    o.libelle AS offre_libelle,
    p.organisations,
    CASE WHEN o.organisations_max IS NOT NULL THEN GREATEST(o.organisations_max, cap.organisations_incluses) END AS organisations_max,
    p.sieges_occupes,
    GREATEST(o.sieges_inclus, cap.sieges_inclus) AS sieges_inclus,
    CASE WHEN o.sieges_max IS NOT NULL THEN GREATEST(o.sieges_max, cap.sieges_inclus) END AS sieges_max,
    GREATEST(o.lectures_par_organisation * GREATEST(p.organisations_payees, o.organisations_incluses::integer) + o.lectures_par_siege_sup * GREATEST(0, p.sieges_payes - o.sieges_inclus), COALESCE(po.lectures, 0)) AS lectures_droit,
    t.prix_total_ht AS prix_mensuel_ht,
    o.rang AS offre_rang,
    h.canal,
    h.offre_depuis,
    h.id AS forfait_id,
    l.origine,
    l.origine_cabinet,
    o.prix_mensuel_ht AS prix_offre_ht,
    GREATEST(o.organisations_incluses, cap.organisations_incluses) AS organisations_incluses,
    o.sieges_inclus AS sieges_inclus_propres,
    o.organisations_incluses AS organisations_incluses_propres
   FROM facturation.licences l
     JOIN facturation.forfait_courant_v h ON h.licence_id = l.id
     CROSS JOIN LATERAL ref.offre_a(h.offre_code, h.offre_depuis) o(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses)
     JOIN facturation.places_v p ON p.licence_id = l.id
     CROSS JOIN LATERAL ( SELECT (o.prix_mensuel_ht::numeric + o.prix_siege_sup::numeric * GREATEST(0, p.sieges_payes - o.sieges_inclus)::numeric + o.prix_organisation_sup::numeric * GREATEST(0, p.organisations_payees - o.organisations_incluses)::numeric)::app.money_t AS prix_total_ht) t
     LEFT JOIN LATERAL ( SELECT max(oo.lectures_par_organisation * GREATEST(p.organisations, oo.organisations_incluses::integer) + oo.lectures_par_siege_sup * GREATEST(0, p.sieges_occupes - oo.sieges_inclus)) AS lectures
           FROM facturation.periodes_offertes_v g
             CROSS JOIN LATERAL ref.offre_a(g.offre_code, g.du) oo(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses)
          WHERE g.licence_id = l.id AND g.offre_code IS NOT NULL AND g.du <= (( SELECT plateforme.jour_de_la_plateforme() AS jour_de_la_plateforme)) AND g.fin > (( SELECT plateforme.jour_de_la_plateforme() AS jour_de_la_plateforme))) po ON true
     -- Un package ou un essai donne aussi les places et les sociétés comprises dans son offre.
     LEFT JOIN facturation.capacite_donnee_v cap ON cap.licence_id = l.id;

create or replace view facturation.periodes_v with (security_invoker = true) as
 WITH bornes AS (
         SELECT h_1.licence_id,
            h_1.effet_du AS jour
           FROM facturation.forfait_historique h_1
        UNION
         SELECT h_1.licence_id,
            h_1.effet_au
           FROM facturation.forfait_historique h_1
          WHERE h_1.effet_au IS NOT NULL
        UNION
         SELECT h_1.licence_id,
            h_1.garde_jusqu_au
           FROM facturation.forfait_historique h_1
          WHERE h_1.garde_jusqu_au IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.effet_du
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.effet_du IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.effet_au
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.effet_au IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.franchise_jusqu_au
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.franchise_jusqu_au IS NOT NULL
        UNION
         SELECT e.licence_id,
            e.debut
           FROM facturation.essais e
        UNION
         SELECT e.licence_id,
            e.converti_le
           FROM facturation.essais e
          WHERE e.converti_le IS NOT NULL
        UNION
         SELECT x.licence_id,
            x.le
           FROM facturation.service_de_licence x
        UNION
         SELECT g_1.licence_id,
            g_1.du
           FROM facturation.periodes_offertes_v g_1
        UNION
         SELECT g_1.licence_id,
            g_1.fin
           FROM facturation.periodes_offertes_v g_1
        ), segments AS (
         SELECT b.licence_id,
            b.jour AS du,
            lead(b.jour) OVER (PARTITION BY b.licence_id ORDER BY b.jour) AS au_exclu
           FROM bornes b
        )
 SELECT s.licence_id,
    s.du,
    s.au_exclu,
    s.au_exclu - 1 AS au,
    l.titulaire,
    l.origine,
    l.origine_cabinet,
    h.id AS forfait_id,
    COALESCE(g.offre_code, h.offre_code) AS offre_code,
    COALESCE(g.offre_depuis, h.offre_depuis) AS offre_depuis,
    h.canal,
    h.motif AS forfait_motif,
    o.libelle AS offre_libelle,
    o.rang AS offre_rang,
    p.organisations_payees AS organisations,
    p.sieges_payes AS sieges_occupes,
    o.prix_mensuel_ht AS prix_offre_ht,
    t.prix_total_ht,
    ca.acces_id,
    ca.acces_reference,
    ca.reference_vivante,
    ca.cabinet_tenant_id,
    ca.acces_offre_code,
    ca.plancher_rang,
    ca.plancher_offre_code,
        CASE
            WHEN COALESCE(ns.arret, false) OR po.id IS NOT NULL THEN 0::numeric
            ELSE LEAST(COALESCE(ca.base_cabinet, 0::numeric), t.prix_total_ht::numeric)
        END::app.money_t AS part_cabinet_ht,
        CASE
            WHEN es.licence_id IS NOT NULL OR COALESCE(ns.arret, false) OR po.id IS NOT NULL THEN 0::numeric
            ELSE t.prix_total_ht::numeric - LEAST(COALESCE(ca.base_cabinet, 0::numeric), t.prix_total_ht::numeric)
        END::app.money_t AS part_pme_ht,
    COALESCE(ca.vivants, 0::bigint) > 0 OR l.titulaire IS NOT NULL AS facturable,
    es.licence_id IS NOT NULL AS en_essai,
    COALESCE(ns.arret, false) AS non_servi
   FROM segments s
     JOIN facturation.licences l ON l.id = s.licence_id
     JOIN facturation.forfait_historique h ON h.licence_id = s.licence_id AND h.effet_du <= s.du AND (h.effet_au IS NULL OR h.effet_au > s.du)
     LEFT JOIN facturation.forfait_historique g ON g.id = h.garde_forfait_id AND h.garde_jusqu_au > s.du
     CROSS JOIN LATERAL ref.offre_a(COALESCE(g.offre_code, h.offre_code), COALESCE(g.offre_depuis, h.offre_depuis)) o(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses)
     JOIN facturation.places_v p ON p.licence_id = s.licence_id
     CROSS JOIN LATERAL ( SELECT (o.prix_mensuel_ht::numeric + o.prix_siege_sup::numeric * GREATEST(0, p.sieges_payes - o.sieges_inclus)::numeric + o.prix_organisation_sup::numeric * GREATEST(0, p.organisations_payees - o.organisations_incluses)::numeric)::app.money_t AS prix_total_ht) t
     LEFT JOIN LATERAL ( SELECT count(*) AS vivants,
            sum(oa.prix_mensuel_ht::numeric -
                CASE
                    WHEN a.franchise_jusqu_au > s.du THEN a.franchise_ht::numeric
                    ELSE 0::numeric
                END) FILTER (WHERE a.canal = 'cabinet'::text) AS base_cabinet,
            max(oa.rang) FILTER (WHERE a.canal = 'cabinet'::text) AS plancher_rang,
            (array_agg(a.offre_code ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS plancher_offre_code,
            (array_agg(a.offre_code ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_offre_code,
            (array_agg(a.cabinet_tenant_id ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS cabinet_tenant_id,
            (array_agg(a.id ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_id,
            (array_agg(a.reference ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_reference,
            (array_agg(a.reference ORDER BY oa.rang DESC))[1] AS reference_vivante
           FROM facturation.acces a
             CROSS JOIN LATERAL ref.offre_a(a.offre_code, a.offre_depuis) oa(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses)
          WHERE a.licence_id = s.licence_id AND a.effet_du IS NOT NULL AND a.effet_du <= s.du AND (a.effet_au IS NULL OR a.effet_au > s.du)) ca ON true
     LEFT JOIN facturation.essais es ON es.licence_id = s.licence_id AND es.debut <= s.du AND (es.converti_le IS NULL OR es.converti_le > s.du)
     LEFT JOIN LATERAL ( SELECT NOT x.servie AS arret
           FROM facturation.service_de_licence x
          WHERE x.licence_id = s.licence_id AND x.le <= s.du
          ORDER BY x.le DESC, x.rang DESC
         LIMIT 1) ns ON true
     LEFT JOIN LATERAL ( SELECT g_2.id
           FROM facturation.periodes_offertes_v g_2
          WHERE g_2.licence_id = s.licence_id AND g_2.du <= s.du AND g_2.fin > s.du
         LIMIT 1) po ON true
  WHERE s.au_exclu IS NULL OR s.au_exclu > s.du;

CREATE OR REPLACE FUNCTION facturation.periode_due(p_licence uuid, p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l       facturation.licences;
  e       facturation.periodes_effectives_v;
  f       date;
  v_delai integer := (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer;
  v_du    date;
  v_react boolean;
  c       facturation.periodes_effectives_v;
  v_t     date;
  pv      record;
  o       record;
  v_origine date;
  v_offert  date;
  v_ancre   date;
begin
  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null or l.statut = 'resiliee'
     or not facturation.licence_servie_le(p_licence, p_jour) then
    return null;
  end if;
  -- En essai, rien n'est dû : la conversion se paie par la demande du titulaire.
  if facturation.essai_ouvert(p_licence) then
    return null;
  end if;
  select x.* into e from facturation.periodes_effectives_v x
   where x.licence_id = p_licence order by x.fin_effective desc, x.du desc limit 1;

  -- Une transmission : le nouveau titulaire paie une période neuve dès le jour de la reprise, sans rien
  -- reporter de l'ancien (décision proposée C33). La période qui court change de payeur.
  select x.* into c from facturation.periode_effective(p_licence, p_jour) x;
  if c.id is not null
     and (select f.payeur_personne from facturation.factures f where f.id = c.facture_id)
         is distinct from l.titulaire then
    select (t.le at time zone plateforme.fuseau_de_la_plateforme())::date into v_t
      from facturation.transmissions t
     where t.licence_id = p_licence and t.a = l.titulaire
     order by t.le desc limit 1;
    if v_t is not null then
      v_t := greatest(v_t, c.du);
      return jsonb_build_object('cause', 'reprise_titulaire', 'le', v_t, 'ancre', v_t);
    end if;
  end if;

  -- Une place ou une société payante de plus relance la période comme une montée (une seule règle pour
  -- la capacité) : la même offre, au prix des places et sociétés d'aujourd'hui, la valeur non utilisée
  -- déduite. Jamais tant qu'une résiliation est programmée (la montée la contredirait, D12).
  if c.id is not null
     and not exists (select 1 from facturation.resiliations r
                      where r.licence_id = p_licence and r.statut = 'programmee') then
    select x.organisations_payees as organisations, x.sieges_payes as sieges_occupes into pv
      from facturation.places_v x where x.licence_id = p_licence;
    select * into o from ref.offre_a(c.offre_code, c.du);
    if pv.sieges_occupes is not null
       and (greatest(0, pv.sieges_occupes - o.sieges_inclus) > greatest(0, c.places - o.sieges_inclus)
            or greatest(0, pv.organisations - o.organisations_incluses)
               > greatest(0, c.societes - o.organisations_incluses)) then
      return jsonb_build_object('cause', 'montee', 'le', p_jour, 'ancre', p_jour,
                                'offre', c.offre_code);
    end if;
  end if;

  if e.id is null then
    select min(h.effet_du) into v_origine from facturation.forfait_historique h where h.licence_id = p_licence;
    v_du := facturation.debut_de_la_suite(p_licence, p_jour);
    if v_du is null then
      return null;
    end if;
    -- Payée après la fermeture du dossier (le robot était à l'arrêt) : une réactivation, ancre neuve.
    -- (Le retard se compte depuis le jour où la licence existe : une naissance antidatée, reprise de
    -- l'existant, n'est pas en retard le jour où on l'inscrit.)
    if p_jour > greatest(v_du, (l.created_at at time zone plateforme.fuseau_de_la_plateforme())::date)
                + v_delai then
      return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
    end if;
    return jsonb_build_object(
      'cause', case when exists (select 1 from facturation.essais s
                                  where s.licence_id = p_licence and s.converti_le is not null)
                    then 'conversion_essai' else 'naissance' end,
      'le', v_du, 'ancre',
      case when not exists (select 1 from facturation.essais s
                             where s.licence_id = p_licence and s.converti_le is not null)
                and v_origine is not null and v_origine < v_du
                and (facturation.echeance_de(v_origine, v_du)).debut = v_du
           then v_origine else v_du end);
  end if;

  f := e.fin_effective;
  v_ancre := e.ancre;
  -- Une durée offerte suit la période payée : la suivante commence à son terme, d'une ancre neuve.
  v_offert := facturation.offert_a_la_suite(p_licence, f, p_jour);
  if v_offert > f then
    f := v_offert;
    v_ancre := v_offert;
  end if;
  -- Une réactivation (demandée après une fermeture) repart d'une ancre neuve, au jour où elle se paie.
  v_react := exists (select 1 from facturation.service_de_licence s
                      where s.licence_id = p_licence and s.cause = 'reactivation' and s.le >= f);
  -- Un arrêt (suspension, résiliation) qui enjambe l'échéance : le jour de l'échéance n'a pas été servi, le
  -- jour de la reprise l'est et n'est couvert par rien. Une période neuve, ancrée à ce jour : aucun jour
  -- non servi n'est facturé, aucun jour n'est couvert deux fois (règle simple du 28 novembre 2026, D2).
  if p_jour >= f and not facturation.licence_servie_le(p_licence, f)
     and exists (select 1 from facturation.part_du_titulaire_le(p_licence, p_jour)) then
    return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
  end if;
  while f <= p_jour loop
    if exists (select 1 from facturation.part_du_titulaire_le(p_licence, f)) then
      if v_react or p_jour > f + v_delai then
        return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
      end if;
      return jsonb_build_object('cause', 'renouvellement', 'le', f, 'ancre', v_ancre);
    end if;
    -- Un cycle que la comptabilité paie en entier : il passe sans facture, et la frontière avance.
    f := (facturation.echeance_de(v_ancre, f)).fin;
    v_offert := facturation.offert_a_la_suite(p_licence, f, p_jour);
    if v_offert > f then
      f := v_offert;
      v_ancre := v_offert;
    end if;
  end loop;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION facturation.devis_de_periode(p_licence uuid, p_cause text, p_le date, p_cible jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l          facturation.licences;
  v_offre    text;
  v_annuel   boolean := coalesce((p_cible ->> 'annuel')::boolean, false);
  v_ancre    date;
  v_au       date;
  v_places   integer;
  v_soc      integer;
  px         record;
  c          facturation.periodes_effectives_v;
  v_vnu      numeric;
  v_jr       integer;
  v_jn       integer;
  v_part_cab numeric;
  v_prix     numeric;
  v_ht       numeric;
  f          record;
  v_exp      smallint;
  v_tva      numeric;
  v_lignes   jsonb := '[]'::jsonb;
  v_ordinal  integer := 0;
  v_dates    text;
  v_recharge record;
  v_extra    numeric := 0;
  v_recharges jsonb := '[]'::jsonb;
  v_mois_offerts integer;
begin
  if p_cause not in ('naissance', 'conversion_essai', 'renouvellement', 'montee', 'reactivation',
                     'reprise_titulaire', 'annuel') then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;
  v_offre := coalesce(p_cible ->> 'offre',
                      (select h.offre_code from facturation.forfait_courant_v h where h.licence_id = p_licence));
  select pv.organisations_payees, pv.sieges_payes into v_soc, v_places
    from facturation.places_v pv where pv.licence_id = p_licence;
  v_soc := coalesce(v_soc, 1);
  v_places := coalesce(v_places, 0);

  -- La période qui court ce jour-là : une montée, un annuel ou une reprise la remplace.
  if p_cause in ('montee', 'annuel', 'reprise_titulaire') then
    select e.* into c from facturation.periode_effective(p_licence, p_le) e;
  end if;
  -- Une montée sur l'annuel relance 12 mois : l'annuel se lit sur la période qu'elle remplace.
  if p_cause = 'montee' and c.id is not null and c.annuelle then
    v_annuel := true;
  end if;

  select * into px from facturation.prix_du_cycle(p_licence, v_offre, p_le, v_places, v_soc);
  if v_annuel then
    select (public.abonnement_reglage() ->> 'annuel_mois_offerts')::integer into v_mois_offerts;
    -- L'annuel : (12 − mois offerts) mois de l'offre, payés en une fois, sans part de comptabilité.
    v_prix := px.offre_ht * (12 - coalesce(v_mois_offerts, 0));
    v_part_cab := 0;
    v_ancre := p_le;
    v_au := (p_le + interval '12 months')::date;
  else
    -- Décision D4 : la part de la comptabilité ne change qu'à une frontière. Une montée au milieu d'une
    -- période garde la part de la période qu'elle remplace ; seule une frontière la relit.
    v_part_cab := case when p_cause = 'montee' and c.id is not null
                       then least(c.part_cabinet_ht::numeric, px.total_ht)
                       else px.part_cabinet_ht end;
    v_prix := px.total_ht - v_part_cab;
    v_ancre := case when p_cause in ('renouvellement', 'naissance')
                    then coalesce((p_cible ->> 'ancre')::date, p_le) else p_le end;
    v_au := (facturation.echeance_de(v_ancre, p_le)).fin;
  end if;
  if v_prix <= 0 then
    return jsonb_build_object('rien', true, 'raison', 'prise_en_charge_totale');
  end if;

  if c.id is not null and p_cause in ('montee', 'annuel') then
    select x.vnu, x.jours_restants, x.jours_du_cycle into v_vnu, v_jr, v_jn
      from facturation.valeur_non_utilisee(c.id, p_le) x;
  end if;

  v_ht := v_prix - coalesce(v_vnu, 0);
  select t.taux, t.timbre, t.devise into f
    from facturation.fiscalite_en_vigueur(
           facturation.date_fiscale(case when p_cause = 'montee' then 'montee' else 'base' end,
                                    'titulaire', p_le, null, null)) t;
  v_exp := facturation.exposant_de_la_devise(f.devise);

  -- Les recharges d'avant « payer d'abord », jamais facturées ni payées : elles suivent la facture
  -- de la période suivante au lieu de se perdre (aucune ne naît plus sans paiement).
  for v_recharge in
    select x.id, x.lectures, x.prix_ht, x.achetee_le, x.origine
      from facturation.recharges x
     where x.licence_id = p_licence and x.achetee_le <= p_le
       and not exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = x.id)
       and not exists (select 1 from facturation.paiements_en_ligne pr where pr.recharge_id = x.id)
     order by x.achetee_le, x.id
  loop
    v_extra := v_extra + v_recharge.prix_ht::numeric;
    v_recharges := v_recharges || jsonb_build_object('id', v_recharge.id);
  end loop;
  v_ht := v_ht + v_extra;

  if v_ht <= 0 then
    return jsonb_build_object('rien', true, 'raison', 'deja_couvert');
  end if;
  v_tva := round(v_ht * f.taux, v_exp);
  v_dates := 'du ' || to_char(p_le, 'DD/MM/YYYY') || ' au ' || to_char(v_au - 1, 'DD/MM/YYYY');

  v_ordinal := 1;
  v_lignes := jsonb_build_array(jsonb_build_object(
    'ordinal', 1,
    'libelle', case when v_annuel then 'Abonnement annuel ' else 'Abonnement ' end
               || coalesce(px.libelle, v_offre) || ' — ' || v_dates
               || case when v_annuel then ' (12 mois, ' || coalesce(v_mois_offerts, 0) || ' offerts)' else '' end,
    'montant_ht', v_prix));
  if v_vnu is not null then
    v_ordinal := v_ordinal + 1;
    v_lignes := v_lignes || jsonb_build_object(
      'ordinal', v_ordinal,
      'libelle', 'Valeur non utilisée de l''offre '
                 || coalesce((select (ref.offre_a(c.offre_code, c.du)).libelle), c.offre_code)
                 || ' — du ' || to_char(p_le, 'DD/MM/YYYY') || ' au ' || to_char(c.au_exclu - 1, 'DD/MM/YYYY')
                 || ' (' || v_jr || '/' || v_jn || ' jours)',
      'montant_ht', -v_vnu);
  end if;
  for v_recharge in
    select x.id, x.lectures, x.prix_ht, x.achetee_le, x.origine from facturation.recharges x
     where x.id in (select (e ->> 'id')::uuid from jsonb_array_elements(v_recharges) e)
     order by x.achetee_le, x.id
  loop
    v_ordinal := v_ordinal + 1;
    v_lignes := v_lignes || jsonb_build_object(
      'ordinal', v_ordinal,
      'libelle', facturation.libelle_de_recharge(v_recharge.lectures, v_recharge.origine, v_recharge.achetee_le),
      'montant_ht', v_recharge.prix_ht::numeric);
  end loop;

  return jsonb_build_object(
    'cause', p_cause,
    'licence', p_licence,
    'le', p_le,
    'periode', jsonb_build_object('du', p_le, 'au_exclu', v_au, 'ancre', v_ancre),
    'annuel', v_annuel,
    'mois_offerts', case when v_annuel then coalesce(v_mois_offerts, 0) end,
    'offre', v_offre,
    'places', v_places,
    'societes', v_soc,
    'prix_cycle_ht', v_prix,
    'part_cabinet_ht', v_part_cab,
    'reference', px.reference,
    'remplace_id', c.id,
    'deduction', case when v_vnu is null then null
                      else jsonb_build_object('vnu', v_vnu, 'jours_restants', v_jr,
                                              'jours_du_cycle', v_jn) end,
    'recharges', v_recharges,
    'ht', v_ht,
    'taux', f.taux,
    'tva', v_tva,
    'timbre', f.timbre,
    'ttc', v_ht + v_tva + f.timbre,
    'devise', f.devise,
    'lignes', v_lignes);
end $function$;

CREATE OR REPLACE FUNCTION facturation.report_de(p_licence uuid, p_periode date)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with recursive
  regle as (select (public.abonnement_reglage() ->> 'report_mois')::int as n),
  places as (select p.organisations_payees as organisations, p.sieges_payes as sieges_occupes
               from facturation.places_v p where p.licence_id = p_licence),
  debut as (select date_trunc('month', min(h.effet_du))::date as d
              from facturation.forfait_historique h where h.licence_id = p_licence),
  mois (m, report) as (
    select d, 0 from debut where d is not null and d <= p_periode
    union all
    select (mois.m + interval '1 month')::date,
           least(x.droit, greatest(0, x.droit - greatest(0, x.conso - mois.report)))::int
      from mois
      cross join lateral (
        select coalesce((
                 select o.lectures_par_organisation * greatest(pl.organisations, o.organisations_incluses)
                        + o.lectures_par_siege_sup * greatest(0, pl.sieges_occupes - o.sieges_inclus)
                   from facturation.forfait_historique h
                   cross join lateral ref.offre_a(h.offre_code, h.offre_depuis) o
                   cross join places pl
                  where h.licence_id = p_licence
                    and h.effet_du <= (mois.m + interval '1 month - 1 day')::date
                    and (h.effet_au is null or h.effet_au > (mois.m + interval '1 month - 1 day')::date)
                  order by h.effet_du desc
                  limit 1), 0) as droit,
               (select count(*)::int from facturation.lectures l
                 where l.licence_id = p_licence and l.periode = mois.m
                   and l.recharge_id is null) as conso
      ) x
     where mois.m < p_periode)
  select case when (select n from regle) = 0 then 0
              else coalesce((select report from mois where m = p_periode), 0) end
$function$;

CREATE OR REPLACE FUNCTION facturation.descente_possible(p_licence uuid, p_offre text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cible ref.offres;
  v_usage record;
begin
  v_cible := ref.offre_a(p_offre, (select plateforme.jour_de_la_plateforme()));
  select co.sieges_payes as sieges_occupes, co.organisations_payees as organisations into v_usage
    from facturation.places_v co where co.licence_id = p_licence;
  if coalesce(v_usage.sieges_occupes, 0) > v_cible.sieges_max then
    raise exception '%', app.refus_avec_valeurs('refus.forfait.empeche', 'motif', 'sieges_occupes',
      'chiffres', jsonb_build_object('occupes', v_usage.sieges_occupes, 'max', v_cible.sieges_max)::text)
      using errcode = 'check_violation';
  end if;
  if coalesce(v_usage.organisations, 0) > v_cible.organisations_incluses then
    raise exception '%', app.refus_avec_valeurs('refus.forfait.empeche', 'motif', 'organisations',
      'chiffres', jsonb_build_object('ouvertes', v_usage.organisations,
                                     'max', v_cible.organisations_incluses)::text)
      using errcode = 'check_violation';
  end if;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.empechement_de_forfait(p_licence uuid, p_offre text, p_le date)
 RETURNS TABLE(code text, chiffres jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_courant   record;
  v_cible     record;
  v_canal_ok  record;
  v_usage     record;
  v_choisie   record;
begin
  if p_licence is null then
    return query select 'pas_de_licence'::text, '{}'::jsonb; return;
  end if;

  select f.offre_code, f.canal into v_courant
    from facturation.forfait_courant_v f where f.licence_id = p_licence;

  if v_courant.canal is null then
    return query select 'pas_de_licence'::text, '{}'::jsonb; return;
  end if;

  -- La ligne de grille est celle qui VALAIT a la date demandee. Meme regle
  -- que partout : chacun porte SA date, et c'est la sienne qui le tarife.
  select o.* into v_cible
    from ref.offres o
   where o.code = p_offre and o.effective_from <= p_le
   order by o.effective_from desc limit 1;

  if v_cible.code is null then
    return query select 'offre_inconnue'::text, '{}'::jsonb; return;
  end if;

  if v_cible.code = v_courant.offre_code then
    return query select 'deja_courant'::text, jsonb_build_object('offre', v_cible.code); return;
  end if;

  -- La comptabilité a choisi l'abonnement : on ne descend pas sous son offre.
  select p.offre_code, p.comptabilite, (ref.offre_a(p.offre_code, p_le)).rang as rang
    into v_choisie
    from facturation.prise_en_charge_de(p_licence) p;
  -- Une licence au-dessus du choix de la comptabilité paie elle-même l'écart : elle peut redescendre
  -- (règle 3), la comptabilité continue de payer ce qu'elle a choisi. Seule une licence DÉJÀ au
  -- choix de la comptabilité ne descend pas sous lui.
  if v_choisie.offre_code is not null and v_cible.rang < v_choisie.rang
     and (ref.offre_a(v_courant.offre_code, p_le)).rang <= v_choisie.rang then
    return query select 'choisi_par_la_comptabilite'::text,
      jsonb_build_object('offre', v_choisie.offre_code, 'comptabilite', v_choisie.comptabilite);
    return;
  end if;

  select c.libre_service into v_canal_ok
    from ref.offres_par_canal c
   where c.canal = v_courant.canal and c.offre_code = p_offre and c.effective_from <= p_le
   order by c.effective_from desc limit 1;

  if v_canal_ok.libre_service is distinct from true then
    return query select 'commande_speciale'::text,
      jsonb_build_object('canal', v_courant.canal, 'offre', v_cible.code); return;
  end if;

  select co.sieges_payes as sieges_occupes, co.organisations_payees as organisations into v_usage
    from facturation.places_v co where co.licence_id = p_licence;

  -- Une descente ne met personne dehors. `sieges_max` est le plafond de
  -- l'offre visee, sieges supplementaires compris : Solo vaut zero, donc un
  -- seul collaborateur suffit a refuser.
  if coalesce(v_usage.sieges_occupes, 0) > v_cible.sieges_max then
    return query select 'sieges_occupes'::text,
      jsonb_build_object('occupes', v_usage.sieges_occupes, 'max', v_cible.sieges_max); return;
  end if;

  if coalesce(v_usage.organisations, 0) > v_cible.organisations_max then
    return query select 'organisations'::text,
      jsonb_build_object('ouvertes', v_usage.organisations, 'max', v_cible.organisations_max); return;
  end if;

  return query select null::text, '{}'::jsonb;
end;
$function$;

CREATE OR REPLACE FUNCTION facturation.places_occupees(p_licence uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.sieges_occupes from facturation.places_v p where p.licence_id = p_licence
$function$;

CREATE OR REPLACE FUNCTION public.mes_prix_en_plus(p_tenant uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
           'prix_siege_sup', o.prix_siege_sup,
           'prix_organisation_sup', o.prix_organisation_sup,
           'sieges_inclus', d.sieges_inclus,
           'organisations_incluses', d.organisations_incluses)
    from facturation.licences l
    join facturation.licence_organisations lo on lo.licence_id = l.id and lo.tenant_id = p_tenant
    join facturation.droits_v d on d.licence_id = l.id
    cross join lateral ref.offre_a(d.offre_code, d.offre_depuis) o
   where l.titulaire = auth.uid()
   limit 1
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
  -- Une personne invitée pendant un package fini depuis entre quand même : sa place arrive en pause.
  if v_max is not null and facturation.places_occupees(v_licence) >= v_max
     and not facturation.invitee_pendant_un_package(v_licence, new.tenant_id, new.user_id) then
    raise exception
      '%', app.refus_avec_valeurs('refus.place.offre_pleine', 'places', (v_max)::text)
      using errcode = 'check_violation',
            hint = 'Passer à l''offre supérieure, ou libérer une place.';
  end if;

  return new;
end
$function$;

CREATE OR REPLACE FUNCTION app.licence_active(p_tenant uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    -- Seuls ceux qui voient le dossier apprennent s'il est suspendu : un
    -- membre de la société, un membre d'un cabinet qui la tient sous mandat
    -- actif, un opérateur de la plateforme. Les autres sont refusés, quel que
    -- soit l'état — la réponse ne dit donc rien d'un dossier étranger (R6).
    -- Sans personne derrière l'appel (une tâche du serveur, une migration),
    -- il n'y a rien à cacher à qui que ce soit.
    when not (auth.uid() is null and app.api_tenant() is null
              or app.is_platform()
              or p_tenant in (select app.member_orgs())
              or exists (select 1 from identity.engagements e
                          where e.pme_org_id = p_tenant and e.status = 'actif'
                            and e.cabinet_org_id in (select app.member_orgs())))
      then app.refuser_lecture_de_licence()
    else coalesce(
      (select c.statut from facturation.licence_organisations lo
         join facturation.consommation_v c on c.licence_id = lo.licence_id
        where lo.tenant_id = p_tenant),
      case when facturation.societe_sans_licence(p_tenant) then 'sans_licence' else 'active' end)
      = 'active'
      -- Une société ou une place donnée par un package, une fois celui-ci fini : en pause. Rien n'est
      -- effacé ; une offre qui la comprend, ou une place libérée, la reprend d'elle-même.
      and facturation.pause_de(p_tenant, auth.uid()) is null
      -- Un essai terminé sans paiement ferme le dossier (25 novembre 2026) : seul le
      -- paiement le rouvre.
      and not exists (select 1 from facturation.licence_organisations lo
                        join facturation.essais e on e.licence_id = lo.licence_id
                       where lo.tenant_id = p_tenant and e.converti_le is null
                         and e.fin <= (select plateforme.jour_de_la_plateforme()))
      -- Ce qui est dû et pas payé dans le délai réglé en tour ferme le dossier (D12) ; le
      -- paiement le rouvre.
      and not exists (select 1 from facturation.licence_organisations lo
                        cross join lateral facturation.demande_due_ouverte(lo.licence_id) d
                       where lo.tenant_id = p_tenant
                         and d.ferme_le <= (select plateforme.jour_de_la_plateforme()))
      -- Demander une autre offre retire la demande due : la dette, elle, reste, et son délai aussi.
      and not exists (select 1 from facturation.licence_organisations lo
                       where lo.tenant_id = p_tenant
                         and facturation.ferme_par_une_dette_remplacee(lo.licence_id))
      -- La comptabilité qui paie cet abonnement n'a pas réglé son relevé dans le délai de la
      -- tour (D11) : l'abonnement est suspendu ; son paiement le rouvre.
      and not exists (select 1 from facturation.releves_cabinet r
                        cross join lateral facturation.retard_du_releve(r.cabinet_id) x
                        join facturation.payeurs_v pv
                          on pv.payeur_type = 'cabinet' and pv.payeur_tenant_id = r.cabinet_id
                         and pv.du <= (select plateforme.jour_de_la_plateforme())
                         and (pv.au_exclu is null or pv.au_exclu > (select plateforme.jour_de_la_plateforme()))
                        join facturation.licence_organisations lo on lo.licence_id = pv.licence_id
                       where lo.tenant_id = p_tenant and x.releve_id = r.id
                         and x.suspendu_le <= (select plateforme.jour_de_la_plateforme()))
  end;
$function$;

commit;
