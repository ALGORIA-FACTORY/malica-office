-- La page Clients dit quand une montée de la comptabilité prend effet (recette B-03 du 3 décembre 2026).
--
-- Constaté : le cabinet lisait « Montée immédiate… au prorata dès aujourd'hui » alors que la base posait
-- la montée à la frontière de la période (`acces_relayer` : effet `frontiere` quand l'essai court ou que
-- la période en cours est couverte, `prise_d_effet_de_la_comptabilite`). L'accès payé restait `actif`
-- avec un départ demandé, la nouvelle offre attendait en `accepte` ; la page, qui ne lisait rien de cela,
-- montrait l'ancienne offre comme si rien n'avait changé.
--
-- Aucune règle ne change. `clients_du_cabinet_etat` rend en plus, quand le mandat est accepté :
--   * `frontiere`   : le jour où un changement fait AUJOURD'HUI prendrait effet (`frontiere_apres`), nul
--                     quand il serait immédiat, ou sans émetteur (la plateforme n'a alors pas de jour, et
--                     aucun changement ne passe) — l'écran dit l'effet avant le geste ;
--   * `relai_offre` : l'offre de la comptabilité qui attend la frontière pour remplacer l'offre payée ;
--   * `relai_le`    : le jour où le robot la fera entrer (`acces_prendre_effet` : `frontiere_apres` du jour
--                     de l'accord). Le même jour vaut pour une première prise en charge `accepte`.
--
-- Le type de retour change : la fonction est recréée, ses droits reposés à l'identique (20261231250000).
-- REJEU (R11) : aucune donnée écrite ; le corps est repris de sa définition EN VIGUEUR (20261231500400,
-- pg_get_functiondef), seuls les trois champs s'ajoutent.
-- _Gardé par_ apps/api/src/facturation/la-page-clients-dit-quand-la-montee-prend-effet.test.ts.

drop function public.clients_du_cabinet_etat(uuid);

CREATE OR REPLACE FUNCTION public.clients_du_cabinet_etat(p_cabinet uuid)
 RETURNS TABLE(tenant_id uuid, adresse text, dirigeant_present boolean, invitation_email text, invitation_envoyee timestamp with time zone, invitation_expiree boolean, acces_id uuid, acces_statut text, acces_offre text, descente_offre text, licence_id uuid, titulaire_nom text, forfait_offre text, organisations integer, organisations_incluses integer, sieges_occupes integer, sieges_inclus integer, places_en_attente integer, invitee_par_nous boolean, frontiere date, relai_offre text, relai_le date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- `m` : le mandat est accepté. Sans lui, rien de la société ne sort — ni
  -- son dirigeant, ni ses invitations, ni sa licence. Seul reste ce que la
  -- comptabilité a posé elle-même (son abonnement proposé).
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
         facturation.refus_d_attribution(p_cabinet, o.id) is null,
         case when m and lo.licence_id is not null and j.jour is not null
                   and facturation.prise_d_effet_de_la_comptabilite(lo.licence_id, j.jour) = 'frontiere'
              then facturation.frontiere_apres(lo.licence_id, j.jour) end,
         case when m then r.offre_code end,
         case when m and lo.licence_id is not null and coalesce(r.repondu_le, a.repondu_le) is not null
                   and (r.id is not null or a.statut = 'accepte')
              then facturation.frontiere_apres(lo.licence_id, coalesce(r.repondu_le, a.repondu_le)) end
    from identity.engagements e
    cross join lateral (select e.status = 'actif' as m) mm(m)
    join identity.organizations o on o.id = e.pme_org_id and o.archived_at is null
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
   where e.cabinet_org_id = p_cabinet
     and e.status in ('propose', 'actif')
     and app.has_org_role(p_cabinet, array['expert', 'collaborateur', 'assistant'])
     and e.pme_org_id in (select app.mandats_visibles(p_cabinet))
$function$;

revoke all on function public.clients_du_cabinet_etat(uuid) from public, anon;
grant execute on function public.clients_du_cabinet_etat(uuid) to authenticated;
