-- L'arrivée d'une société est un fait daté (recette D du 3 décembre 2026, D-01, D-02, D-03).
--
-- D-02. « Amenée par une comptabilité » (`facturation.amenee_par_une_comptabilite`,
-- `facturation.comptabilite_a_invite`, 20261231250000 et 20261231350000) lisait les appartenances
-- ACTUELLES de la personne qui avait créé la société ou invité son dirigeant. Une société inscrite
-- seule devenait « amenée » le jour où sa créatrice entrait dans un cabinet (recette : Double SARL,
-- sa dirigeante devenue collaboratrice de Gamma ; Beta pouvait alors lui proposer un abonnement).
-- Le fait s'écrit désormais au moment de l'arrivée, avec le cabinet pour lequel la personne agissait :
--   * `identity.organizations.amenee_par` : le cabinet qui a ouvert le dossier
--     (`cabinet_ouvrir_dossier`) ; daté par `created_at`, signé par `created_by` ;
--   * `identity.invitations.pour_cabinet` : le cabinet mandaté pour lequel son expert a invité le
--     dirigeant (`dossier_inviter_contact`) ; daté par `created_at`, signé par `invited_by`.
-- Une seule définition les lit : `facturation.comptabilites_d_arrivee`. `comptabilite_a_invite` et
-- `amenee_par_une_comptabilite` gardent leur signature (l'essai gratuit, l'attribution, la tour les
-- appellent) et ne lisent plus que ce fait.
--
-- D-01. La page Clients ne recevait qu'un booléen (« peut attribuer ») : un cabinet au mandat
-- seulement demandé lisait « inscrite seule ». L'état se nomme désormais, d'une seule définition,
-- `facturation.origine_pour_la_comptabilite` : invitee_par_nous, reprise, inscrite_seule,
-- sans_mandat_accepte (une autre comptabilité l'a invitée, notre mandat n'est pas accepté),
-- mandat_non_accepte (rien n'est dit de son origine avant l'acceptation), hors_cabinet.
-- `refus_d_attribution` en dérive, à l'identique de la règle du 3 décembre (20261231500400) ;
-- `clients_du_cabinet_etat` rend `origine` à la place de `invitee_par_nous` ; la tour aussi la lit.
--
-- D-03. Le comptable interne (rôle `comptable` de la société, `app.dossiers_du_comptable_interne`)
-- ouvrait la page Clients sans aucune ligne d'état : l'écran disait « personne d'invité », « en
-- attente du dirigeant ». `clients_du_cabinet_etat` rend sa société, origine `interne`.
--
-- Reprise des données : le cabinet d'ouverture se relit de l'audit `dossier.ouvert` (payload
-- `cabinet`) et, à défaut, du mandat né dans la même transaction que la société, par la même
-- personne ; le cabinet d'une invitation de dirigeant, de l'audit `contact.invite` et du mandat
-- dont l'auteur était déjà expert ce jour-là. Aucune autre donnée n'est écrite.
-- REJEU (R11) : chaque fonction reprise de son corps EN VIGUEUR (pg_get_functiondef).
-- _Gardé par_ apps/api/src/facturation/l-arrivee-d-une-societe-est-un-fait-date.test.ts.

begin;

alter table identity.organizations
  add column amenee_par uuid references identity.organizations (id);
comment on column identity.organizations.amenee_par is
  'Le cabinet pour lequel la société a été ouverte (son dossier), au jour de created_at ; null : '
  'inscrite par elle-même. Un fait de l''arrivée, jamais relu des appartenances du jour.';

alter table identity.invitations
  add column pour_cabinet uuid references identity.organizations (id);
comment on column identity.invitations.pour_cabinet is
  'Le cabinet mandaté pour lequel la personne a invité ce dirigeant, au jour de created_at ; '
  'null : invitation faite pour la société elle-même.';

-- Reprise : le cabinet d'ouverture, de l'audit puis du mandat né avec la société.
update identity.organizations o
   set amenee_par = x.cabinet
  from (select distinct on (o2.id) o2.id, c.id as cabinet
          from identity.organizations o2
          join audit.event_log l on l.tenant_id = o2.id and l.action = 'dossier.ouvert'
                                and l.object_id = o2.id
          join identity.organizations c on c.id = (l.payload ->> 'cabinet')::uuid
                                       and c.kind = 'cabinet'
         where o2.kind = 'pme'
         order by o2.id, l.at) x
 where o.id = x.id and o.amenee_par is null;
update identity.organizations o
   set amenee_par = e.cabinet_org_id
  from identity.engagements e
  join identity.organizations c on c.id = e.cabinet_org_id and c.kind = 'cabinet'
 where o.kind = 'pme' and o.amenee_par is null
   and e.pme_org_id = o.id and e.created_by = o.created_by and e.created_at = o.created_at;

-- Reprise : le cabinet d'une invitation de dirigeant envoyée par la porte du cabinet.
update identity.invitations i
   set pour_cabinet = x.cabinet
  from (select distinct on (i2.id) i2.id, e.cabinet_org_id as cabinet
          from identity.invitations i2
          join audit.event_log l on l.action = 'contact.invite' and l.object_id = i2.id
          join identity.engagements e on e.pme_org_id = i2.tenant_id
                                     and e.created_at <= i2.created_at
          join identity.memberships m on m.tenant_id = e.cabinet_org_id
                                     and m.user_id = i2.invited_by and m.role = 'expert'
                                     and m.created_at <= i2.created_at
         where i2.role = 'dirigeant'
         order by i2.id, (e.status = 'actif') desc, e.created_at desc) x
 where i.id = x.id and i.pour_cabinet is null;

create function facturation.comptabilites_d_arrivee(p_pme uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select o.amenee_par
    from identity.organizations o
   where o.id = p_pme and o.amenee_par is not null
  union
  select i.pour_cabinet
    from identity.invitations i
   where i.tenant_id = p_pme and i.role = 'dirigeant' and i.revoked_at is null
     and i.pour_cabinet is not null
$$;
comment on function facturation.comptabilites_d_arrivee(uuid) is
  'Les comptabilités qui ont amené la société sur Malica : celle qui a ouvert son dossier, celle '
  'pour laquelle son dirigeant a été invité. Un fait de l''arrivée (20261231600400) ; la seule '
  'définition de « amenée par une comptabilité ».';
revoke all on function facturation.comptabilites_d_arrivee(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION facturation.comptabilite_a_invite(p_cabinet uuid, p_pme uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_cabinet in (select facturation.comptabilites_d_arrivee(p_pme))
$function$;
comment on function facturation.comptabilite_a_invite(uuid, uuid) is
  'Vrai quand la comptabilité a amené la société dans Malica (facturation.comptabilites_d_arrivee) : '
  'elle a ouvert son dossier, ou invité son dirigeant.';

CREATE OR REPLACE FUNCTION facturation.amenee_par_une_comptabilite(p_pme uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from facturation.comptabilites_d_arrivee(p_pme))
$function$;

create function facturation.origine_pour_la_comptabilite(p_cabinet uuid, p_pme uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when m.actif and facturation.comptabilite_a_invite(p_cabinet, p_pme)
             then 'invitee_par_nous'
           when m.actif and facturation.amenee_par_une_comptabilite(p_pme) then 'reprise'
           when m.actif then 'inscrite_seule'
           when m.connu and facturation.amenee_par_une_comptabilite(p_pme)
                and not facturation.comptabilite_a_invite(p_cabinet, p_pme)
             then 'sans_mandat_accepte'
           when m.connu then 'mandat_non_accepte'
           else 'hors_cabinet'
         end
    from (select exists (select 1 from identity.engagements e
                          where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_pme
                            and e.status = 'actif') as actif,
                 exists (select 1 from identity.engagements e
                          where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_pme) as connu) m
$$;
comment on function facturation.origine_pour_la_comptabilite(uuid, uuid) is
  'Ce que la comptabilité est pour la société, au regard de son abonnement : invitee_par_nous, '
  'reprise (mandat accepté, amenée par une autre), inscrite_seule, sans_mandat_accepte (amenée par '
  'une autre, mandat non accepté), mandat_non_accepte, hors_cabinet. Décisions des 23 novembre et '
  '3 décembre 2026.';
revoke all on function facturation.origine_pour_la_comptabilite(uuid, uuid)
  from public, anon, authenticated;

CREATE OR REPLACE FUNCTION facturation.refus_d_attribution(p_cabinet uuid, p_pme uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- La comptabilité qui a amené la société : rien n'est refusé ici, chaque porte vérifie son mandat.
  select case
           when facturation.comptabilite_a_invite(p_cabinet, p_pme) then null
           else case facturation.origine_pour_la_comptabilite(p_cabinet, p_pme)
                  when 'reprise' then null
                  when 'inscrite_seule' then 'refus.abonnement.societe_inscrite_seule'
                  when 'sans_mandat_accepte' then 'refus.abonnement.sans_mandat_accepte'
                  else 'refus.mandat.hors_cabinet'
                end
         end
$function$;

drop function public.clients_du_cabinet_etat(uuid);
CREATE FUNCTION public.clients_du_cabinet_etat(p_cabinet uuid)
 RETURNS TABLE(tenant_id uuid, adresse text, dirigeant_present boolean, invitation_email text, invitation_envoyee timestamp with time zone, invitation_expiree boolean, acces_id uuid, acces_statut text, acces_offre text, descente_offre text, licence_id uuid, titulaire_nom text, forfait_offre text, organisations integer, organisations_incluses integer, sieges_occupes integer, sieges_inclus integer, places_en_attente integer, origine text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- `m` : le mandat est accepté. Sans lui, rien de la société ne sort — ni
  -- son dirigeant, ni ses invitations, ni sa licence. Seul reste ce que la
  -- comptabilité a posé elle-même (son abonnement proposé).
  -- `d.interne` : la société que la personne tient en comptable interne (20261231600400, D-03).
  with dossiers as (
    select e.pme_org_id as pme, e.status = 'actif' as m, false as interne
      from identity.engagements e
     where e.cabinet_org_id = p_cabinet
       and e.status in ('propose', 'actif')
       and app.has_org_role(p_cabinet, array['expert', 'collaborateur', 'assistant'])
       and e.pme_org_id in (select app.mandats_visibles(p_cabinet))
    union all
    select x, true, true
      from app.dossiers_du_comptable_interne() x
     where x = p_cabinet
  )
  select o.id,
         case when m then o.adresse end,
         m and exists (select 1 from identity.memberships ms
                        where ms.tenant_id = o.id and ms.role = 'dirigeant'),
         case when m then inv.email end,
         case when m then inv.created_at end,
         case when m then inv.expires_at <= now() end,
         a.id, a.statut, a.offre_code,
         case when m then (select d.offre_code from facturation.acces_descentes d
                            where d.tenant_id = o.id and d.statut = 'propose') end,
         case when m then lo.licence_id end,
         case when m then coalesce(nullif(trim(p.display_name), ''), u.email::text) end,
         case when m then dv.offre_code end,
         case when m then dv.organisations::int end,
         case when m then dv.organisations_incluses::int end,
         case when m then dv.sieges_occupes::int end,
         case when m then dv.sieges_inclus::int end,
         case when m then (select count(*)::int from identity.invitations i
                            where i.tenant_id = o.id and i.role <> 'dirigeant'
                              and i.accepted_at is null and i.revoked_at is null
                              and i.expires_at > now())
              else 0 end,
         case when d.interne then 'interne'
              else facturation.origine_pour_la_comptabilite(p_cabinet, o.id) end
    from dossiers d
    join identity.organizations o on o.id = d.pme and o.archived_at is null
    left join lateral (
      select i.email, i.created_at, i.expires_at
        from identity.invitations i
       where i.tenant_id = o.id and i.accepted_at is null and i.revoked_at is null
         and i.role = 'dirigeant'
       order by i.created_at desc limit 1
    ) inv on true
    left join lateral (
      select x.id, x.statut, x.offre_code
        from facturation.acces x
       where x.tenant_id = o.id and x.cabinet_tenant_id = p_cabinet and x.statut <> 'termine'
       order by (x.statut = 'actif') desc, x.episode desc
       limit 1
    ) a on true
    left join facturation.licence_organisations lo on lo.tenant_id = o.id
    left join facturation.licences l on l.id = lo.licence_id
    left join identity.profiles p on p.user_id = l.titulaire
    left join auth.users u on u.id = l.titulaire
    left join facturation.droits_v dv on dv.licence_id = lo.licence_id
$function$;
revoke all on function public.clients_du_cabinet_etat(uuid) from public, anon;
grant execute on function public.clients_du_cabinet_etat(uuid) to authenticated;

CREATE OR REPLACE FUNCTION plateforme.origine_d_abonnement(p_pme uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Sous mandat actif, l'origine est celle que la page Clients du cabinet lit
  -- (`facturation.origine_pour_la_comptabilite`) : invitée, reprise ou inscrite seule.
  select case
           when not app.is_platform() then null
           when exists (select 1 from facturation.acces a
                         where a.tenant_id = p_pme and a.canal = 'cabinet' and a.statut <> 'termine')
             then 'attribue'
           when c.cabinet is null then 'direct'
           else case facturation.origine_pour_la_comptabilite(c.cabinet, p_pme)
                  when 'invitee_par_nous' then 'invitee'
                  when 'reprise' then 'reprise'
                  else 'inscrite_seule'
                end
         end
    from (select (select m.cabinet_org_id from identity.engagements m
                   where m.pme_org_id = p_pme and m.status = 'actif'
                   order by m.cabinet_org_id limit 1) as cabinet) c
$function$;

CREATE OR REPLACE FUNCTION public.cabinet_ouvrir_dossier(p_cabinet uuid, p_nom text, p_legal_id text, p_adresse text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_nom text := nullif(trim(coalesce(p_nom, '')), '');
  v_mf text := nullif(trim(coalesce(p_legal_id, '')), '');
  v_adresse text := nullif(trim(coalesce(p_adresse, '')), '');
  v_cab record;
  v_pme uuid;
  v_refus text;
begin
  if v_uid is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  select id, kind, jurisdiction, currency into v_cab
    from identity.organizations
   where id = p_cabinet and archived_at is null;
  if v_cab.id is null or v_cab.kind <> 'cabinet'
     or not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  if v_nom is null then
    raise exception 'refus.dossier.raison_sociale_requise' using errcode = '22023';
  end if;
  if v_mf is null then
    raise exception 'refus.dossier.matricule_requis' using errcode = '22023';
  end if;
  -- La même garde que la fiche entreprise (`create_organization`) : le format
  -- vit dans `ref.identifiant_formats`, par juridiction — celle du cabinet,
  -- que le dossier reçoit. Et l'on range net : la pièce imprime des capitales.
  v_refus := public.identifiant_verifier(v_cab.jurisdiction, 'matricule_fiscal', v_mf);
  if v_refus is not null then
    raise exception '%', v_refus using errcode = '22023';
  end if;
  v_mf := upper(v_mf);
  if exists (select 1 from identity.organizations o
              where o.archived_at is null and upper(trim(o.legal_id)) = upper(v_mf)) then
    raise exception 'refus.dossier.matricule_existant'
      using errcode = '23505';
  end if;

  -- La société arrive amenée par ce cabinet : le fait se date à l'ouverture (20261231600400).
  insert into identity.organizations (kind, name, legal_id, jurisdiction, currency,
                                      validation_mode, created_by, adresse, amenee_par)
  values ('pme', v_nom, v_mf, v_cab.jurisdiction, v_cab.currency, 'mandate', v_uid, v_adresse,
          p_cabinet)
  returning id into v_pme;

  -- Comme createOrganization côté API : une organisation sans établissement
  -- principal serait inutilisable.
  insert into identity.entities (tenant_id, code, name, is_default)
  values (v_pme, 'PRINCIPAL', v_nom, true);

  insert into identity.engagements (pme_org_id, cabinet_org_id, status, created_by)
  values (v_pme, p_cabinet, 'actif', v_uid);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_pme, v_uid, 'dossier.ouvert', 'identity', 'organizations', v_pme,
          jsonb_build_object('cabinet', p_cabinet, 'legalId', v_mf));

  return jsonb_build_object('id', v_pme, 'name', v_nom, 'legalId', v_mf, 'adresse', v_adresse);
end
$function$;

CREATE OR REPLACE FUNCTION public.dossier_inviter_contact(p_pme uuid, p_email text)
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

  -- Un seul lien vivant par dossier : le précédent est révoqué.
  update identity.invitations
     set revoked_at = now(), revoked_by = v_uid
   where tenant_id = p_pme and accepted_at is null and revoked_at is null
     and expires_at > now();

  v_jeton := encode(extensions.gen_random_bytes(32), 'hex');
  -- L'arrivée se date ici : le dirigeant est invité POUR la comptabilité mandatée dont la
  -- personne est expert (20261231600400) — jamais relu de ses appartenances d'un autre jour.
  insert into identity.invitations (tenant_id, email, role, token_hash, invited_by, expires_at,
                                    pour_cabinet)
  values (p_pme, v_email, 'dirigeant',
          encode(sha256(convert_to(v_jeton, 'UTF8')), 'hex'),
          v_uid, now() + interval '7 days',
          (select e.cabinet_org_id from identity.engagements e
            where e.pme_org_id = p_pme and e.status = 'actif'
              and app.has_org_role(e.cabinet_org_id, array['expert'])
            order by e.created_at desc limit 1))
  returning id, expires_at into v_id, v_expire;

  -- L'audit dit qui a invité qui ; le jeton n'y entre pas.
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_pme, v_uid, 'contact.invite', 'identity', 'invitations', v_id,
          jsonb_build_object('email', v_email, 'role', 'dirigeant', 'par', 'lien'));

  return jsonb_build_object('id', v_id, 'email', v_email, 'jeton', v_jeton,
                            'expiresAt', v_expire);
end $function$;

commit;
