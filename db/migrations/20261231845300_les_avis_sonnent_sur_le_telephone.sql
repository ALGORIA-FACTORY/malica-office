-- Les avis de Malica sonnent sur le téléphone.
--
-- Le moteur décidait déjà des avis « push » ; rien ne les portait, et un avis décidé pendant les heures
-- de silence était abandonné pour toujours.
--
--   1. Un appareil appartient à une SESSION (`auth.refresh_tokens`), plus à une société : la session se
--      ferme (déconnexion, « partout », mot de passe refait, compte supprimé, expiration), il se tait.
--      Quand le jeton long tourne, l'appareil suit le nouveau.
--   2. `notif.poster` ne juge plus l'heure : l'avis reste en file. `notif.reserver_avis` le rend quand
--      la personne peut l'entendre (silence, « chaque matin »), s'il n'a pas été lu entre-temps.
--   3. Un appareil que Google ne connaît plus est retiré seul ; ceux de la même personne restent.
--   4. Les textes ne portent ni nom, ni montant : un écran verrouillé se lit par-dessus l'épaule.

begin;

/* ------------------------------------------------------------------ 1. l'appareil et sa session */

-- L'adresse d'un appareil n'est lue par aucun écran, pas même celui d'un collègue de la société.
drop policy collab_push_devices_sel on collab.push_devices;
drop policy collab_push_devices_ins on collab.push_devices;
drop policy collab_push_devices_upd on collab.push_devices;
drop policy collab_push_devices_del on collab.push_devices;
drop policy service_hors_perimetre on collab.push_devices;
revoke all on collab.push_devices from authenticated;

drop trigger une_societe_archivee_ne_s_ecrit_plus on collab.push_devices;
drop trigger service_hors_perimetre on collab.push_devices;
alter table collab.push_devices drop column tenant_id;
alter table collab.push_devices alter column user_id drop default;
alter table collab.push_devices add column session_id uuid
  references auth.refresh_tokens (id) on delete cascade;
create index push_devices_session_id_fk_idx on collab.push_devices (session_id);
-- Aucune porte n'a jamais inscrit d'appareil ; une ligne posée à la main n'a pas de session.
update collab.push_devices set revoked_at = now() where session_id is null and revoked_at is null;
alter table collab.push_devices add constraint push_devices_session_ou_retire
  check (session_id is not null or revoked_at is not null);
comment on table collab.push_devices is
  'Les téléphones qui reçoivent les avis de Malica, chacun lié à la session longue qu''il porte.';

create function notif.appareils_vivants(p_personne uuid)
returns table (appareil_id uuid, adresse text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.token
    from collab.push_devices d
    join auth.refresh_tokens t on t.id = d.session_id
   where d.user_id = p_personne and d.revoked_at is null
     and t.revoque_le is null and t.expire_le > now()
$$;
revoke all on function notif.appareils_vivants(uuid) from public;

create function notif.appareil_suit_la_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update collab.push_devices set session_id = new.remplace_par where session_id = new.id;
  return new;
end
$$;
revoke all on function notif.appareil_suit_la_session() from public;
create trigger appareil_suit_la_session
  after update of remplace_par on auth.refresh_tokens
  for each row when (new.remplace_par is not null)
  execute function notif.appareil_suit_la_session();

create function notif.appareil_inscrire(p_personne uuid, p_adresse text, p_session text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_session uuid;
begin
  if coalesce(length(p_adresse), 0) not between 1 and 4096 then
    raise exception 'refus.avis.adresse' using errcode = '22023';
  end if;
  -- La session doit être la sienne, et ouverte.
  select t.id into v_session
    from auth.refresh_tokens t
   where t.empreinte = p_session and t.user_id = p_personne
     and t.revoque_le is null and t.expire_le > now()
     for share;
  if v_session is null then
    raise exception 'refus.avis.session' using errcode = '42501';
  end if;
  -- Google change parfois l'adresse d'un téléphone : l'ancienne de cette session se tait.
  update collab.push_devices set revoked_at = now()
   where session_id = v_session and token <> p_adresse and revoked_at is null;
  -- Un téléphone qui change de mains suit la personne qui vient d'y ouvrir sa session.
  insert into collab.push_devices as d (user_id, platform, token, session_id)
  values (p_personne, 'android', p_adresse, v_session)
  on conflict (token) do update
     set user_id = excluded.user_id, session_id = excluded.session_id, revoked_at = null;
end
$$;
revoke all on function notif.appareil_inscrire(uuid, text, text) from public;
grant execute on function notif.appareil_inscrire(uuid, text, text) to portier;

create function notif.appareil_retirer(p_personne uuid, p_adresse text)
returns void
language sql
security definer
set search_path = ''
as $$
  update collab.push_devices set revoked_at = now()
   where token = p_adresse and user_id = p_personne and revoked_at is null
$$;
revoke all on function notif.appareil_retirer(uuid, text) from public;
grant execute on function notif.appareil_retirer(uuid, text) to portier;

create function public.mon_appareil_inscrire(p_adresse text, p_session text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  perform notif.appareil_inscrire(auth.uid(), p_adresse, p_session);
end
$$;
create function public.mon_appareil_retirer(p_adresse text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  perform notif.appareil_retirer(auth.uid(), p_adresse);
end
$$;
alter function public.mon_appareil_inscrire(text, text) owner to portier;
alter function public.mon_appareil_retirer(text) owner to portier;
revoke all on function public.mon_appareil_inscrire(text, text) from public;
revoke all on function public.mon_appareil_retirer(text) from public;
grant execute on function public.mon_appareil_inscrire(text, text) to authenticated;
grant execute on function public.mon_appareil_retirer(text) to authenticated;

/* ------------------------------------------------------------------ 2. décider, puis faire sonner */

CREATE OR REPLACE FUNCTION notif.poster(p_destinataire uuid, p_code text, p_sujet_cle text, p_jetons jsonb DEFAULT '{}'::jsonb, p_tenant uuid DEFAULT NULL::uuid, p_canal text DEFAULT 'push'::text, p_fenetre interval DEFAULT '24:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g          record;
  pref       record;
  v_locale   text;
  v_titre    text;
  v_jetons   jsonb;
  v_corps    text;
  v_abandon  text := null;
  v_id       uuid;
  k          text;
  v_passe_outre boolean;
begin
  -- ─ verrou 1 : le droit. Un destinataire sans membership sur le tenant
  --   concerné n'a plus rien à recevoir de ce tenant.
  if p_tenant is not null and p_destinataire not in (select notif.candidats(p_tenant)) then
    v_abandon := 'droit_perdu';
  end if;

  select * into pref from notif.preferences where user_id = p_destinataire;
  if pref.user_id is null then
    insert into notif.preferences (user_id) values (p_destinataire)
      on conflict do nothing;
    select * into pref from notif.preferences where user_id = p_destinataire;
  end if;

  -- ─ un courriel transactionnel (facture, reçu, dossier fermé) : si la tour a décidé qu'il passe outre
  --   les préférences (`notif.reglages_transactionnels`, ou une transmission signée), ni le canal fermé ni la
  --   cadence `jamais` ne l'arrêtent. Sinon la préférence se respecte, et l'abandon se dit (audit des
  --   silences S15) : compté par motif, listé par la tour avec sa porte.
  v_passe_outre := p_canal = 'email'
    and exists (select 1 from notif.codes_transactionnels t where t.code = p_code)
    and (notif.transactionnel_passe_outre(p_code)
         or coalesce(current_setting('notif.passer_outre', true), '') = 'on');

  -- ─ le canal ouvert. Une personne qui a fermé le courriel ou le push ne
  --   les reçoit pas ; l'application, elle, ne se ferme pas.
  if v_abandon is null and not v_passe_outre
     and ((p_canal = 'email' and not pref.email_actif)
          or (p_canal = 'push' and not pref.push_actif)) then
    v_abandon := 'canal_absent';
  end if;

  -- ─ verrou 2 : la cadence. `jamais` veut dire jamais, y compris pour une
  --   échéance fiscale — c'est son choix, et le produit le respecte.
  if v_abandon is null and not v_passe_outre and pref.cadence = 'jamais' and p_canal <> 'app' then
    v_abandon := 'cadence';
  end if;

  -- ─ le silence et le rendez-vous du matin ne se jugent plus ici : un avis décidé la nuit était
  --   perdu. Il reste en file, et `notif.reserver_avis` le fait sonner à l'heure de la personne.

  -- ─ verrou 3 : le doublon. La promesse « une fois, et je me tais ».
  -- Deux façons de s'être déjà exprimé, et il faut les deux :
  --
  --   REMIS        la personne l'a reçu ;
  --   À REMETTRE   c'est décidé, le travailleur ne l'a pas encore poussé.
  --
  -- Oublier le second a une conséquence mesurée : un ordonnanceur qui tourne
  -- toutes les heures repose la même relance vingt-quatre fois avant que le
  -- travailleur n'en ait poussé une seule, et le client reçoit vingt-quatre
  -- courriels d'un coup. C'est exactement la boucle que « une fois, et je me
  -- tais » existe pour empêcher.
  --
  -- Un envoi ABANDONNÉ, lui, ne compte pas : la même chose doit pouvoir repartir.
  if v_abandon is null and exists (
       select 1 from notif.envois_v e
        where e.destinataire = p_destinataire
          and e.code = p_code
          and e.canal = p_canal              -- la ligne de l'application n'est pas le courriel
          and e.sujet_cle = p_sujet_cle
          and e.decision = 'a_remettre'      -- décidé : remis, ou en attente
          and e.etat <> 'refuse'             -- refusé pour de bon : on peut redire
          and e.cree_le > now() - p_fenetre)
  then
    v_abandon := 'doublon';
  end if;

  -- Le canal doit exister. Un push sans appareil enregistré n'échoue pas :
  -- il s'abandonne, proprement, et la ligne le dit.
  if v_abandon is null and p_canal = 'push' and not exists (
       select 1 from notif.appareils_vivants(p_destinataire))
  then
    v_abandon := 'canal_absent';
  end if;

  -- Le gabarit, dans la langue de la personne, repli sur le français.
  select coalesce(pr.locale, 'fr') into v_locale
    from identity.profiles pr where pr.user_id = p_destinataire;
  v_locale := coalesce(v_locale, 'fr');

  select * into g from notif.gabarits
   where code = p_code and canal = p_canal
     and locale in (v_locale, 'fr')
     and effective_from <= current_date
   order by (locale = v_locale) desc, effective_from desc
   limit 1;

  if g.id is null then
    raise exception '%', app.refus_avec_valeurs('refus.referentiel.gabarit_absent', 'code', (p_code)::text, 'canal', (p_canal)::text)
      using errcode = 'no_data_found';
  end if;

  -- La substitution : {{jeton}} → valeur. Un jeton absent reste visible dans
  -- le texte rendu plutôt que de disparaître — on veut le voir en recette,
  -- pas découvrir une phrase amputée chez un client.
  -- Les jetons dits pour un lecteur : dates en toutes lettres, offres par leur
  -- nom et leurs droits, société par son nom (`notif.jetons_lisibles`).
  v_jetons := notif.jetons_lisibles(p_jetons, p_tenant, g.locale);

  v_titre := g.titre; v_corps := g.corps;
  for k in select jsonb_object_keys(v_jetons) loop
    v_titre := replace(v_titre, '{{' || k || '}}', coalesce(v_jetons ->> k, ''));
    v_corps := replace(v_corps, '{{' || k || '}}', coalesce(v_jetons ->> k, ''));
  end loop;

  insert into notif.envois
    (tenant_id, destinataire, code, canal, gabarit_id, sujet_cle,
     titre_rendu, corps_rendu, decision, motif_abandon, donnees)
  values
    (p_tenant, p_destinataire, p_code, p_canal, g.id, p_sujet_cle,
     v_titre, v_corps,
     case when v_abandon is null then 'a_remettre' else 'abandonne' end,
     v_abandon,
     -- Ce que l'événement a porté : le courriel en dessine ses données (montant,
     -- frise, échéance) et son objet.
     v_jetons)
  returning id into v_id;

  return jsonb_build_object('envoi_id', v_id, 'poste', v_abandon is null,
                            'motif', v_abandon, 'canal', p_canal);
end
$function$;

-- Peut-on faire sonner cet avis maintenant ? Tout se juge dans le fuseau de la personne.
create function notif.avis_peut_sonner(
  p_decide_le timestamptz, p_cadence text, p_silence_de time, p_silence_a time, p_fuseau text,
  p_maintenant timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  with ici as (
    select p_maintenant at time zone p_fuseau as maintenant, p_decide_le at time zone p_fuseau as decide
  )
  select case
    when p_cadence = 'jamais' then false
    -- La fenêtre de silence traverse souvent minuit, d'où les deux cas.
    when p_silence_de < p_silence_a
      and maintenant::time >= p_silence_de and maintenant::time < p_silence_a then false
    when p_silence_de > p_silence_a
      and (maintenant::time >= p_silence_de or maintenant::time < p_silence_a) then false
    -- « Chaque matin » : à la fin du silence qui suit la décision.
    when p_cadence = 'matin' then
      decide < maintenant::date + p_silence_a
               - case when maintenant::time < p_silence_a then interval '1 day' else interval '0' end
    else true
  end
  from ici
$$;
revoke all on function notif.avis_peut_sonner(timestamptz, text, time, time, text, timestamptz) from public;

-- Les avis à faire sonner, un par personne et par genre : dix pièces retournées d'un coup sonnent une
-- fois. Trop vieux (`p_fraicheur`), un avis ne sonne plus : il se lit dans l'application.
create function notif.reserver_avis(p_limite integer, p_duree interval, p_fraicheur interval)
returns table (envois uuid[], code text, titre text, corps text, chemin text, appareils jsonb)
language plpgsql
security definer
set search_path = ''
as $$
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
              then '/pme/notifications' else '/cabinet/notifications' end,
         (select jsonb_agg(jsonb_build_object('id', v.appareil_id, 'adresse', v.adresse))
            from notif.appareils_vivants(g.destinataire) v)
    from groupes g
    join dus d on d.id = g.dernier
   order by g.depuis;
end
$$;
revoke all on function notif.reserver_avis(integer, interval, interval) from public;
grant execute on function notif.reserver_avis(integer, interval, interval) to malica_api;

/* ------------------------------------------------------------------ 3. un appareil mort, lui seul */

CREATE OR REPLACE FUNCTION notif.remettre(p_envoi uuid, p_resultat text, p_erreur text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_dest uuid;
begin
  select destinataire into v_dest from notif.envois where id = p_envoi;
  if v_dest is null then
    raise exception 'refus.introuvable.envoi' using errcode = 'no_data_found';
  end if;

  insert into notif.remises (envoi_id, resultat, erreur)
  values (p_envoi, p_resultat, p_erreur);

  return jsonb_build_object('envoi_id', p_envoi, 'resultat', p_resultat);
end
$function$;

create function notif.appareil_perdu(p_appareil uuid, p_adresse text)
returns void
language sql
security definer
set search_path = ''
as $$
  update collab.push_devices set revoked_at = now()
   where id = p_appareil and token = p_adresse and revoked_at is null
$$;
revoke all on function notif.appareil_perdu(uuid, text) from public;
grant execute on function notif.appareil_perdu(uuid, text) to malica_api;

/* ------------------------------------------------------------------ 4. ce qui sonne, et ses mots */

insert into notif.gabarits (code, canal, locale, titre, corps, effective_from) values
  ('piece.retournee', 'push', 'fr', 'Une pièce à revoir', 'Votre comptabilité vous a retourné une pièce. Ouvrez Malica pour voir ce qui manque.', date '2026-12-29'),
  ('piece.retournee', 'push', 'en', 'A document to review', 'Your accounting team sent a document back. Open Malica to see what is missing.', date '2026-12-29'),
  ('piece.retournee', 'push', 'ar', 'وثيقة للمراجعة', 'أعادت إليكم المحاسبة وثيقة. افتحوا ماليكا لمعرفة ما ينقص.', date '2026-12-29'),
  ('piece.retournee_par_le_proprietaire', 'push', 'fr', 'Une pièce à revoir', 'Le client a retourné une pièce. Ouvrez Malica pour voir ce qui manque.', date '2026-12-29'),
  ('piece.retournee_par_le_proprietaire', 'push', 'en', 'A document to review', 'The client sent a document back. Open Malica to see what is missing.', date '2026-12-29'),
  ('piece.retournee_par_le_proprietaire', 'push', 'ar', 'وثيقة للمراجعة', 'أعاد الحريف وثيقة. افتحوا ماليكا لمعرفة ما ينقص.', date '2026-12-29'),
  ('piece.demande', 'push', 'fr', 'Une demande vous attend', 'Une demande concerne une pièce. Elle vous attend dans Malica.', date '2026-12-29'),
  ('piece.demande', 'push', 'en', 'A request is waiting', 'There is a request about a document. It is waiting for you in Malica.', date '2026-12-29'),
  ('piece.demande', 'push', 'ar', 'طلب في انتظاركم', 'هناك طلب يخص وثيقة. تجدونه في ماليكا.', date '2026-12-29'),
  ('piece.demande_tranchee', 'push', 'fr', 'Votre demande a sa réponse', 'Une demande sur une pièce a reçu une réponse. Elle est dans Malica.', date '2026-12-29'),
  ('piece.demande_tranchee', 'push', 'en', 'Your request has an answer', 'A request about a document has been answered. See it in Malica.', date '2026-12-29'),
  ('piece.demande_tranchee', 'push', 'ar', 'تمّ الرد على طلبكم', 'تلقّى طلب يخص وثيقة ردًّا. تجدونه في ماليكا.', date '2026-12-29'),
  ('piece.a_valider', 'push', 'fr', 'Une pièce à valider', 'Une pièce attend votre validation avant de partir en comptabilité.', date '2026-12-29'),
  ('piece.a_valider', 'push', 'en', 'A document to approve', 'A document needs your approval before it goes to accounting.', date '2026-12-29'),
  ('piece.a_valider', 'push', 'ar', 'وثيقة للمصادقة', 'وثيقة تنتظر مصادقتكم قبل إرسالها إلى المحاسبة.', date '2026-12-29'),
  ('piece.recue_du_siege', 'push', 'fr', 'Une pièce reçue', 'Votre comptabilité vous a envoyé une pièce. Elle est dans Malica.', date '2026-12-29'),
  ('piece.recue_du_siege', 'push', 'en', 'A document received', 'Your accounting team sent you a document. It is in Malica.', date '2026-12-29'),
  ('piece.recue_du_siege', 'push', 'ar', 'وصلتكم وثيقة', 'أرسلت إليكم المحاسبة وثيقة. تجدونها في ماليكا.', date '2026-12-29'),
  ('piece.reponse_client', 'push', 'fr', 'Un client a répondu', 'Un client a répondu sur une pièce. Sa réponse est dans Malica.', date '2026-12-29'),
  ('piece.reponse_client', 'push', 'en', 'A client replied', 'A client replied about a document. The reply is in Malica.', date '2026-12-29'),
  ('piece.reponse_client', 'push', 'ar', 'ردّ أحد الحرفاء', 'ردّ أحد الحرفاء بخصوص وثيقة. تجدون الرد في ماليكا.', date '2026-12-29'),
  ('piece.renvoyee', 'push', 'fr', 'Une pièce est revenue', 'Une pièce retournée vous a été renvoyée. Elle est dans Malica.', date '2026-12-29'),
  ('piece.renvoyee', 'push', 'en', 'A document came back', 'A document you sent back has been resubmitted. It is in Malica.', date '2026-12-29'),
  ('piece.renvoyee', 'push', 'ar', 'عادت وثيقة', 'أُعيد إرسال وثيقة كنتم قد أرجعتموها. تجدونها في ماليكا.', date '2026-12-29'),
  ('mandat.propose', 'push', 'fr', 'Un mandat vous est proposé', 'Une proposition de mandat attend votre réponse dans Malica.', date '2026-12-29'),
  ('mandat.propose', 'push', 'en', 'A mandate is offered to you', 'A mandate offer is waiting for your answer in Malica.', date '2026-12-29'),
  ('mandat.propose', 'push', 'ar', 'عُرض عليكم تكليف', 'عرض تكليف ينتظر ردّكم في ماليكا.', date '2026-12-29'),
  ('conseil.decide', 'push', 'fr', 'Votre comptable a répondu', 'La réponse à votre question est dans Malica.', date '2026-12-29'),
  ('conseil.decide', 'push', 'en', 'Your accountant replied', 'The answer to your question is in Malica.', date '2026-12-29'),
  ('conseil.decide', 'push', 'ar', 'ردّ محاسبكم', 'تجدون الإجابة عن سؤالكم في ماليكا.', date '2026-12-29'),
  ('echeance.approche', 'push', 'fr', 'Une échéance approche', 'Une déclaration est à déposer bientôt. La date est dans Malica.', date '2026-12-29'),
  ('echeance.approche', 'push', 'en', 'A deadline is coming up', 'A return is due soon. The date is in Malica.', date '2026-12-29'),
  ('echeance.approche', 'push', 'ar', 'اقترب موعد', 'هناك تصريح يجب إيداعه قريبًا. تجدون التاريخ في ماليكا.', date '2026-12-29')
on conflict (code, canal, locale, effective_from)
  do update set titre = excluded.titre, corps = excluded.corps;

insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('piece.retournee', 'push', 'piece.retournee', date '2026-12-29'),
  ('piece.retournee_par_le_proprietaire', 'push', 'piece.retournee_par_le_proprietaire', date '2026-12-29'),
  ('piece.demande', 'push', 'piece.demande', date '2026-12-29'),
  ('piece.demande_tranchee', 'push', 'piece.demande_tranchee', date '2026-12-29'),
  ('piece.a_valider', 'push', 'piece.a_valider', date '2026-12-29'),
  ('piece.recue_du_siege', 'push', 'piece.recue_du_siege', date '2026-12-29'),
  ('piece.reponse_client', 'push', 'piece.reponse_client', date '2026-12-29'),
  ('piece.renvoyee', 'push', 'piece.renvoyee', date '2026-12-29'),
  ('mandat.propose', 'push', 'mandat.propose', date '2026-12-29'),
  ('conseil.decide', 'push', 'conseil.decide', date '2026-12-29'),
  ('echeance.approche', 'push', 'echeance.approche', date '2026-12-29');

commit;
