-- Un courriel décidé qui ne part pas se dit (lot S1b, audit des silences S17 et S18 ; règle R8).
--
-- Cause. Quatre états sans issue ni voix : (1) une relance d'impayé arrivée au plafond d'essais restait
-- « à réessayer » pour toujours (la file ne la prend plus, personne ne le lit) ; (2) l'absence de réglage
-- des relances n'était qu'un `raise warning` du journal PostgreSQL, redit à chaque réservation ;
-- (3) une ligne réservée que la jointure de la file ne rendait pas (destinataire sans adresse, gabarit
-- disparu) était re-réservée toutes les dix minutes sans jamais partir ni échouer ; (4) sans clé du
-- transporteur, ou travailleur arrêté, rien ne part et rien ne le dit.
--
-- Ce que pose cette migration :
--   1. un délai d'alerte daté en table (`courriel.attente_alerte_minutes`) ;
--   2. `notif.courriels_bloques_v` : les courriels à remettre ou à réessayer qui sont bloqués ou
--      attendent plus que le délai, avec une cause NOMMÉE (jamais le texte brut d'une erreur) ;
--   3. `notif.reserver_courriels` : plus d'avertissement ; une ligne que la jointure écarterait devient
--      une remise « échouée » nommée, une fois par cause (le plus petit changement possible dans cette
--      fonction partagée : le reste est identique) ;
--   4. la porte `plateforme.relance_reprendre` : une relance au plafond repart avec ses essais à
--      zéro (une nouvelle ligne, copie de la décision), signée et motivée.
-- DÉCISION DU DIRIGEANT RESPECTÉE (20261227120000) : « pas de limite d'essais pour les courriels autres que
-- les relances d'impayé ». Ils ne sont donc PAS arrêtés ici : ils sont rendus visibles dès qu'ils
-- attendent plus que le délai. Si le dirigeant veut aussi un plafond pour eux, c'est une décision datée
-- à prendre (INCERTAIN) : le paramètre serait `relances.tentatives_max` appliqué à tous les codes.
-- _Gardé par_ apps/api/src/facturation/un-courriel-bloque-se-dit.test.ts.

begin;

-- ---------------------------------------------------------------- 1. le délai d'alerte
insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, 'courriel.attente_alerte_minutes', 60,
       'Politique d''exploitation ALGORIA (valeur à confirmer par le dirigeant)', date '2026-11-30'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN'
   and p.effective_from <= date '2026-11-30'
   and (p.effective_to is null or p.effective_to >= date '2026-11-30')
on conflict do nothing;

-- ---------------------------------------------------------------- 2. ce qui est bloqué
create view notif.courriels_bloques_v with (security_invoker = true) as
  with reglage as (select plateforme.relances_reglage() as r),
       seuil as (
         select sp.value_num::integer as minutes
           from ref.socle_params sp
          where sp.code = 'courriel.attente_alerte_minutes'
            and sp.valid_from <= current_date and (sp.valid_to is null or sp.valid_to >= current_date)
          order by sp.valid_from desc limit 1)
  select b.envoi_id, b.tenant_id, b.depuis, b.cle,
         case b.cle when 'refus.relances.plafond_atteint' then 'plateforme.relance_reprendre'
                    when 'refus.relances.reglage_absent' then 'plateforme.relances_regler'
         end as porte
    from (
      select e.id as envoi_id, e.tenant_id, e.cree_le as depuis,
             case
               when e.code like 'impaye.%' and (g.r ->> 'tentatives_max') is not null
                    and (g.r ->> 'actives')::boolean
                    and e.tentatives >= (g.r ->> 'tentatives_max')::integer
                 then 'refus.relances.plafond_atteint'
               when e.code like 'impaye.%'
                    and ((g.r ->> 'tentatives_max') is null or not (g.r ->> 'actives')::boolean)
                 then 'refus.relances.reglage_absent'
               when s.minutes is not null and e.cree_le <= now() - make_interval(mins => s.minutes)
                 then case
                        when e.tentatives = 0 then 'refus.courriel.non_remis'
                        else coalesce(
                               (select r.erreur from notif.remises r
                                 where r.envoi_id = e.id and r.erreur like 'refus.%'
                                 order by r.tente_le desc, r.id desc limit 1),
                               'refus.courriel.remise_en_echec')
                      end
             end as cle
        from notif.envois_v e
        cross join reglage g
        left join seuil s on true
       where e.canal = 'email'
         and e.etat in ('a_remettre', 'a_reessayer')
         -- Une ligne reprise (une copie plus récente du même sujet) n'est plus à traiter.
         and not exists (select 1 from notif.envois n
                          where n.destinataire = e.destinataire and n.code = e.code
                            and n.sujet_cle = e.sujet_cle and n.canal = e.canal
                            and n.id <> e.id and n.cree_le >= e.cree_le and n.decision = 'a_remettre')
    ) b
   where b.cle is not null;
revoke all on notif.courriels_bloques_v from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. la file
CREATE OR REPLACE FUNCTION notif.reserver_courriels(p_limite integer, p_duree interval)
 RETURNS TABLE(envoi_id uuid, email text, locale text, titre text, corps text, action_libelle text, action_route text, ton text, code text, organisation text, donnees jsonb, frise jsonb, sujet text, libelles jsonb, carte jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage jsonb;
begin
  -- Une réservation à la fois (revue de #403, Codex P2). `skip locked` n'écarte que les
  -- verrous encore tenus : deux travailleurs partis sur le même instantané pouvaient,
  -- l'un ayant validé, prendre la même ligne — et le courriel partait deux fois. Le
  -- verrou consultatif tient jusqu'à la validation ; la requête qui suit prend son
  -- instantané APRÈS lui, et voit donc les réservations du précédent.
  perform pg_advisory_xact_lock(hashtext('notif.reserver_courriels'));

  -- Le réglage de l'exploitant est la seule source du plafond. Absent, ce n'est plus un avertissement du
  -- journal du serveur redit chaque heure : les relances qu'il retient sont des lignes de la tour
  -- (`notif.courriels_bloques_v`, cause `refus.relances.reglage_absent`).
  select plateforme.relances_reglage() into v_reglage;

  return query
  with dus as (
    select e.id
      from notif.envois_v e
     where e.canal = 'email'
       and e.etat in ('a_remettre', 'a_reessayer')
       -- Les relances d'impayé : seulement avec le réglage, actif, et dans son plafond.
       -- Les autres courriels : sans plafond d'essais.
       and (e.code not like 'impaye.%'
            or (v_reglage ->> 'tentatives_max' is not null
                and (v_reglage ->> 'actives')::boolean
                and e.tentatives < (v_reglage ->> 'tentatives_max')::integer))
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
         g.action_libelle, g.action_route, g.ton,
         p.code, o.name, p.donnees,
         -- Les relances d'impayé dessinent leur frise : les paliers dans l'ordre, leur
         -- couleur, leur jour tiré du calendrier de recouvrement en vigueur (R4).
         case when exists (select 1 from notif.paliers_impaye x where x.code = p.code) then (
           select jsonb_agg(jsonb_build_object(
                    'code', pa.code, 'signal', pa.signal, 'repondre', pa.repondre,
                    'jour', (select max(sp.value_num) from ref.socle_params sp
                              where sp.code = pa.parametre
                                and sp.valid_from <= current_date
                                and (sp.valid_to is null or sp.valid_to >= current_date)))
                  order by pa.rang)
             from notif.paliers_impaye pa)
         end,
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

-- ---------------------------------------------------------------- 4. la porte
create function plateforme.relance_reprendre(p_envoi uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  e       notif.envois;
  v_nouv  uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('relance:' || p_envoi::text, 0));
  if not exists (select 1 from notif.courriels_bloques_v b
                  where b.envoi_id = p_envoi and b.cle = 'refus.relances.plafond_atteint') then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  select * into e from notif.envois where id = p_envoi;
  -- La même décision, une ligne neuve : ses essais repartent de zéro, l'ancienne reste dans l'histoire.
  insert into notif.envois (tenant_id, destinataire, code, canal, gabarit_id, sujet_cle,
                            titre_rendu, corps_rendu, decision, donnees)
  values (e.tenant_id, e.destinataire, e.code, e.canal, e.gabarit_id, e.sujet_cle,
          e.titre_rendu, e.corps_rendu, 'a_remettre', e.donnees)
  returning id into v_nouv;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(e.tenant_id, plateforme.organisation_de_la_plateforme()), auth.uid(),
          'notif.relance_reprise', 'notif', 'envois', p_envoi,
          jsonb_build_object('nouvel_envoi', v_nouv, 'code', e.code, 'motif', v_motif));
  return jsonb_build_object('envoi_id', v_nouv, 'repris', p_envoi);
end
$function$;
revoke all on function plateforme.relance_reprendre(uuid, text) from public, anon;
grant execute on function plateforme.relance_reprendre(uuid, text) to authenticated;

commit;
