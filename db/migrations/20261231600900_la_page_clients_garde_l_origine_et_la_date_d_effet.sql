-- La page Clients garde l'origine du client ET la date d'effet d'un changement (intégration de la
-- recette du 3 décembre 2026, familles B et D).
--
-- Deux corrections ont redéfini `public.clients_du_cabinet_etat`, chacune à partir du corps qu'elle
-- lisait sur main (20261231500400) :
--   * 20261231600201 (B-03) ajoute `frontiere`, `relai_offre`, `relai_le` : le jour où un changement
--     fait aujourd'hui prendrait effet, l'offre qui attend la frontière et son jour d'effet ;
--   * 20261231600400 (D-01, D-03) remplace `invitee_par_nous` par `origine`
--     (`facturation.origine_pour_la_comptabilite`) et rend aussi la société tenue en comptable interne.
-- 600400 jouant après 600201, les trois champs de B disparaissaient en base.
--
-- Ce corps est celui EN VIGUEUR après 600400 (pg_get_functiondef sur une base neuve), auquel
-- s'ajoutent, à l'identique de 600201 : le jour de la plateforme (`jour_de_la_plateforme_ou_null`,
-- rien ne se date sans émetteur), les colonnes `repondu_le` et `fin_demandee_le` de l'accès, l'offre
-- en relai (`r`) et les trois champs. Seul écart : `frontiere` est nul pour la société tenue en
-- interne, qui n'a pas d'accès de comptabilité à changer (l'écran y dit « Sans objet en interne »).
-- Aucune règle ne change, aucune donnée n'est écrite (R11).
--
-- Le type de retour change : la fonction est recréée, ses droits reposés à l'identique.
-- Gardé par apps/api/src/facturation/la-page-clients-dit-quand-la-montee-prend-effet.test.ts et
-- apps/api/src/facturation/l-arrivee-d-une-societe-est-un-fait-date.test.ts.

drop function public.clients_du_cabinet_etat(uuid);

CREATE FUNCTION public.clients_du_cabinet_etat(p_cabinet uuid)
 RETURNS TABLE(tenant_id uuid, adresse text, dirigeant_present boolean, invitation_email text, invitation_envoyee timestamp with time zone, invitation_expiree boolean, acces_id uuid, acces_statut text, acces_offre text, descente_offre text, licence_id uuid, titulaire_nom text, forfait_offre text, organisations integer, organisations_incluses integer, sieges_occupes integer, sieges_inclus integer, places_en_attente integer, origine text, frontiere date, relai_offre text, relai_le date)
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
              else facturation.origine_pour_la_comptabilite(p_cabinet, o.id) end,
         -- Le jour où un changement fait aujourd'hui prendrait effet ; nul s'il est immédiat (B-03).
         case when m and not d.interne and lo.licence_id is not null and j.jour is not null
                   and facturation.prise_d_effet_de_la_comptabilite(lo.licence_id, j.jour) = 'frontiere'
              then facturation.frontiere_apres(lo.licence_id, j.jour) end,
         case when m then r.offre_code end,
         case when m and lo.licence_id is not null and coalesce(r.repondu_le, a.repondu_le) is not null
                   and (r.id is not null or a.statut = 'accepte')
              then facturation.frontiere_apres(lo.licence_id, coalesce(r.repondu_le, a.repondu_le)) end
    from dossiers d
    join identity.organizations o on o.id = d.pme and o.archived_at is null
    left join lateral (
      select i.email, i.created_at, i.expires_at
        from identity.invitations i
       where i.tenant_id = o.id and i.accepted_at is null and i.revoked_at is null
         and i.role = 'dirigeant'
       order by i.created_at desc limit 1
    ) inv on true
    -- Sans émetteur, la plateforme n'a pas de jour (`fuseau_de_la_plateforme`) : rien ne se date.
    cross join lateral (select facturation.jour_de_la_plateforme_ou_null() as jour) j
    left join lateral (
      select x.id, x.statut, x.offre_code, x.repondu_le, x.fin_demandee_le
        from facturation.acces x
       where x.tenant_id = o.id and x.cabinet_tenant_id = p_cabinet and x.statut <> 'termine'
       order by (x.statut = 'actif') desc, x.episode desc
       limit 1
    ) a on true
    -- L'offre qui attend la frontière pour remplacer l'offre payée (`acces_relayer`).
    left join lateral (
      select y.id, y.offre_code, y.repondu_le
        from facturation.acces y
       where a.statut = 'actif' and a.fin_demandee_le is not null
         and y.tenant_id = o.id and y.cabinet_tenant_id = p_cabinet and y.statut = 'accepte'
       order by y.episode desc
       limit 1
    ) r on true
    left join facturation.licence_organisations lo on lo.tenant_id = o.id
    left join facturation.licences l on l.id = lo.licence_id
    left join identity.profiles p on p.user_id = l.titulaire
    left join auth.users u on u.id = l.titulaire
    left join facturation.droits_v dv on dv.licence_id = lo.licence_id
$function$;

revoke all on function public.clients_du_cabinet_etat(uuid) from public, anon;
grant execute on function public.clients_du_cabinet_etat(uuid) to authenticated;
