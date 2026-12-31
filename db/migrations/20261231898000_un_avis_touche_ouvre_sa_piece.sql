-- Toucher un avis ouvrait toujours la liste des alertes, même quand une seule pièce attendait. L'avis ouvre
-- maintenant cette pièce ; la liste reste pour plusieurs pièces, et pour ce qui n'en concerne aucune.

begin;

-- Ce qu'ouvre un avis. Le téléphone ne garde qu'un avis par genre, le dernier : c'est donc sur toutes les
-- alertes non lues de ce genre que se compte la pièce, pas sur celles qui sonnent à l'instant.
create or replace function notif.chemin_de_l_avis(
  p_destinataire uuid, p_code text, p_tenant uuid
) returns text
language sql
stable security definer
set search_path to ''
as $function$
  with espace as (
    select exists (
      select 1 from identity.memberships m
        join identity.organizations o on o.id = m.tenant_id and o.kind = 'pme'
       where m.user_id = p_destinataire and m.tenant_id = p_tenant) as societe
  ),
  non_lues as (
    select a.tenant_id, app.uuid_ou_null(a.donnees ->> 'piece_id') as piece
      from notif.envois a
     where a.canal = 'app' and a.destinataire = p_destinataire and a.code = p_code
       and not exists (select 1 from notif.suites s where s.envoi_id = a.id)
       and p_destinataire in (select notif.candidats(a.tenant_id))
  ),
  -- Une seule pièce, encore là, et de la société dont l'avis parle.
  seule as (
    select p.id
      from capture.pieces p
     where p.tenant_id = p_tenant
       and p.id = (select (array_agg(n.piece))[1] from non_lues n
                   having count(*) = count(n.piece) and count(distinct n.piece) = 1)
  )
  select case
    when e.societe then
      coalesce(
        (select '/pme/piece/' || s.id
                -- Qui a plusieurs sociétés : celle de la pièce s'ouvre avec elle.
                || case when (select count(*) from identity.memberships m
                                join identity.organizations o on o.id = m.tenant_id and o.kind = 'pme'
                               where m.user_id = p_destinataire) > 1
                        then '?societe=' || p_tenant else '' end
           from seule s),
        '/pme/notifications')
    else notif.route_de_la_comptabilite(
      coalesce((select '/cabinet/piece/' || s.id from seule s), '/cabinet/notifications'),
      p_destinataire, p_tenant)
  end
  from espace e
$function$;

comment on function notif.chemin_de_l_avis(uuid, text, uuid) is
  'L''écran qu''ouvre un avis touché : la pièce s''il n''y en a qu''une à voir, sinon la liste des alertes.';

revoke all on function notif.chemin_de_l_avis(uuid, text, uuid) from public;

-- La file, depuis sa définition en vigueur : seul le chemin change.
create or replace function notif.reserver_avis(p_limite integer, p_duree interval, p_fraicheur interval)
 RETURNS TABLE(envois uuid[], code text, titre text, corps text, chemin text, appareils jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Une réservation à la fois, comme les courriels (`notif.reserver_courriels`).
  perform pg_advisory_xact_lock(hashtext('notif.reserver_avis'));

  return query
  with dus as (
    select e.id, e.destinataire, e.code, e.tenant_id, e.titre_rendu, e.corps_rendu, e.cree_le
      from notif.envois_v e
      join notif.preferences p on p.user_id = e.destinataire
     where e.canal = 'push'
       and e.decision = 'a_remettre'
       and e.cree_le > now() - p_fraicheur
       and e.etat in ('a_remettre', 'a_reessayer')
       and p.push_actif
       and notif.avis_peut_sonner(e.cree_le, p.cadence, p.silence_de, p.silence_a, p.fuseau, now())
       and exists (select 1 from notif.appareils_vivants(e.destinataire))
       and (e.tenant_id is null or e.destinataire in (select notif.candidats(e.tenant_id)))
       and not exists (
         select 1 from notif.reservations r
          where r.envoi_id = e.id and r.reserve_jusqu > now())
       -- Déjà lu (ou tranché) dans l'application : le téléphone n'a plus rien à dire.
       and not exists (
         select 1 from notif.envois a
           join notif.suites s on s.envoi_id = a.id
          where a.canal = 'app' and a.destinataire = e.destinataire and a.code = e.code
            and a.sujet_cle = e.sujet_cle and a.tenant_id is not distinct from e.tenant_id
            and a.cree_le = e.cree_le)
  ),
  groupes as (
    select d.destinataire, d.code, array_agg(d.id order by d.cree_le) as envois,
           (array_agg(d.id order by d.cree_le desc))[1] as dernier, min(d.cree_le) as depuis
      from dus d
     group by d.destinataire, d.code
     order by min(d.cree_le)
     limit p_limite
  ),
  posees as (
    insert into notif.reservations (envoi_id, reserve_jusqu)
    select unnest(g.envois), now() + p_duree from groupes g
    returning 1
  )
  select g.envois, g.code, d.titre_rendu, d.corps_rendu,
         notif.chemin_de_l_avis(g.destinataire, g.code, d.tenant_id),
         (select jsonb_agg(jsonb_build_object('id', v.appareil_id, 'adresse', v.adresse))
            from notif.appareils_vivants(g.destinataire) v)
    from groupes g
    join dus d on d.id = g.dernier
   order by g.depuis;
end
$function$;

commit;
