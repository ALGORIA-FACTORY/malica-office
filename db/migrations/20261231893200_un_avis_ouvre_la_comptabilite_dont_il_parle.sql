-- Une personne peut appartenir à plusieurs comptabilités. L'espace comptabilité s'ouvre sur la première ;
-- `?societe=` dit laquelle ouvrir (`cabinet.tsx`). Le lien d'un avis ne le disait pas : celui de la seconde
-- comptabilité s'ouvrait sur la première. Le lien le dit maintenant, pour qui en a plusieurs.

begin;

create or replace function notif.route_de_la_comptabilite(
  p_route text, p_destinataire uuid, p_tenant uuid
) returns text
language sql
stable security definer
set search_path to ''
as $function$
  with siennes as (
    select m.tenant_id as id
      from identity.memberships m
      join identity.organizations o on o.id = m.tenant_id and o.kind = 'cabinet'
     where m.user_id = p_destinataire
  ),
  -- L'avis est inscrit chez la comptabilité elle-même, ou chez une société qu'elle suit.
  la_sienne as (
    select s.id, 0 as rang from siennes s where s.id = p_tenant
    union all
    select s.id, 1
      from siennes s
      join identity.engagements e on e.cabinet_org_id = s.id and e.pme_org_id = p_tenant
     where app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
     order by 2, 1
     limit 1
  )
  select case when p_route ~ '^/cabinet(/|[?]|$)' and (select count(*) from siennes) > 1
              then p_route || coalesce(
                     (select case when position('?' in p_route) > 0 then '&' else '?' end
                             || 'societe=' || l.id from la_sienne l), '')
              else p_route end
$function$;

comment on function notif.route_de_la_comptabilite(text, uuid, uuid) is
  'La route d''un avis, avec la comptabilité à ouvrir quand son destinataire en a plusieurs.';

revoke all on function notif.route_de_la_comptabilite(text, uuid, uuid) from public;

-- Les deux files, depuis leur définition en vigueur : seule la route change.
create or replace function notif.reserver_courriels(p_limite integer, p_duree interval)
 RETURNS TABLE(envoi_id uuid, email text, locale text, titre text, corps text, action_libelle text, action_route text, ton text, code text, organisation text, donnees jsonb, sujet text, libelles jsonb, carte jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Une réservation à la fois (revue de #403, Codex P2). `skip locked` n'écarte que les
  -- verrous encore tenus : deux travailleurs partis sur le même instantané pouvaient,
  -- l'un ayant validé, prendre la même ligne — et le courriel partait deux fois. Le
  -- verrou consultatif tient jusqu'à la validation ; la requête qui suit prend son
  -- instantané APRÈS lui, et voit donc les réservations du précédent.
  perform pg_advisory_xact_lock(hashtext('notif.reserver_courriels'));

  return query
  with dus as (
    select e.id
      from notif.envois_v e
     where e.canal = 'email'
       and e.etat in ('a_remettre', 'a_reessayer')
       -- Un rappel d'impayé resté en file ne part jamais : la facture impayée n'existe plus (I4, R1).
       and e.code not like 'impaye.%'
       -- une réservation encore vivante : le courriel part ailleurs, ou tout à l'heure
       and not exists (
         select 1 from notif.reservations r
          where r.envoi_id = e.id and r.reserve_jusqu > now())
  ),
  pris as (
    select n.id, n.destinataire, n.gabarit_id, n.titre_rendu, n.corps_rendu, n.cree_le,
           n.code, n.tenant_id, n.donnees
      from notif.envois n
     where n.id in (select id from dus)
     order by n.cree_le
     limit p_limite
       for update of n skip locked
  ),
  posees as (
    insert into notif.reservations (envoi_id, reserve_jusqu)
    select p.id, now() + p_duree from pris p
    returning notif.reservations.envoi_id
  ),
  -- Une ligne réservée que la jointure ci-dessous ne rendrait pas (destinataire sans adresse, gabarit
  -- disparu) n'était rendue par personne et re-réservée sans fin, sans une trace. Son échec est
  -- une remise écrite (une seule fois par cause : on ne remplit pas la table à chaque tour) ; la tour la
  -- liste (`notif.courriels_bloques_v`).
  orphelines as (
    insert into notif.remises (envoi_id, resultat, erreur)
    select p.id, 'echoue', 'refus.courriel.destinataire_ou_gabarit_absent'
      from pris p
     where (not exists (select 1 from auth.users u where u.id = p.destinataire and u.email is not null)
            or not exists (select 1 from notif.gabarits g where g.id = p.gabarit_id))
       and coalesce((select r.erreur from notif.remises r where r.envoi_id = p.id
                      order by r.tente_le desc, r.id desc limit 1), '')
           is distinct from 'refus.courriel.destinataire_ou_gabarit_absent'
    returning 1
  )
  select p.id, u.email::text, g.locale, p.titre_rendu, p.corps_rendu,
         g.action_libelle,
         notif.route_de_la_comptabilite(g.action_route, p.destinataire, p.tenant_id), g.ton,
         p.code, o.name, p.donnees,
         -- L'objet du message (le gabarit le porte) ; ses jetons, le travailleur les remplit.
         g.sujet,
         -- Les textes du cadre, dans la langue du message.
         notif.libelles_du_courriel(g.locale),
         -- La carte du genre (`notif.cartes_courriel`), dans l'ordre ; les textes sont des clés.
         (select jsonb_agg(jsonb_build_object('genre', c.genre, 'libelle', c.libelle_cle,
                                              'valeur', c.valeur_cle) order by c.rang)
            from notif.cartes_courriel c where c.code = p.code)
    from pris p
    join notif.gabarits g on g.id = p.gabarit_id
    join auth.users u on u.id = p.destinataire and u.email is not null
    left join identity.organizations o on o.id = p.tenant_id
   order by p.cree_le;
end
$function$;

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
         -- L'écran des avis de son espace : celui de la société pour ses membres, sinon celui du cabinet.
         case when exists (
                select 1 from identity.memberships m
                  join identity.organizations o on o.id = m.tenant_id and o.kind = 'pme'
                 where m.user_id = g.destinataire and m.tenant_id = d.tenant_id)
              then '/pme/notifications'
              else notif.route_de_la_comptabilite('/cabinet/notifications', g.destinataire, d.tenant_id) end,
         (select jsonb_agg(jsonb_build_object('id', v.appareil_id, 'adresse', v.adresse))
            from notif.appareils_vivants(g.destinataire) v)
    from groupes g
    join dus d on d.id = g.dernier
   order by g.depuis;
end
$function$;

commit;
