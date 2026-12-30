-- ======================================================================
--  Une invitation d'équipe part par courriel (29 décembre 2026).
--
--  CE QUI CLOCHAIT. Inviter un collègue, un salarié ou un comptable interne écrivait l'invitation
--  sans que rien ne parte vers la personne, et sans lien à lui transmettre.
--
--  CE QUI CHANGE.
--   * Les textes de ce courriel, dans les trois langues : on y rejoint une équipe, on n'y ouvre
--     pas un dossier. La note du lien (personnel, daté) est celle qui existe déjà.
--   * `public.invitation_par_lien_lire` dit qui invite : pour une équipe, la personne ; pour un
--     dossier, sa comptabilité, comme avant. `pourUneEquipe` permet à la page de le dire.
--
--  Corps repris de la définition en vigueur. Idempotent : `create or replace`, `on conflict`.
--
--  _Gardé par_ apps/api/src/une-invitation-d-equipe-part-par-courriel.test.ts.
-- ======================================================================

begin;

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('invitation.membre.sujet', 'fr', '{{pme}} vous invite à rejoindre son équipe sur Malica', date '2026-12-29'),
  ('invitation.membre.sujet', 'en', '{{pme}} invites you to join its team on Malica', date '2026-12-29'),
  ('invitation.membre.sujet', 'ar', 'تدعوكم {{pme}} للانضمام إلى فريقها على Malica', date '2026-12-29'),
  ('invitation.membre.apercu', 'fr', 'Votre accès est prêt. Lien valable jusqu''au {{date}}.', date '2026-12-29'),
  ('invitation.membre.apercu', 'en', 'Your access is ready. Link valid until {{date}}.', date '2026-12-29'),
  ('invitation.membre.apercu', 'ar', 'حسابكم جاهز. الرابط صالح حتى {{date}}.', date '2026-12-29'),
  ('invitation.membre.titre', 'fr', 'Vous êtes attendu dans une équipe.', date '2026-12-29'),
  ('invitation.membre.titre', 'en', 'A team is expecting you.', date '2026-12-29'),
  ('invitation.membre.titre', 'ar', 'فريق في انتظاركم.', date '2026-12-29'),
  ('invitation.membre.corps', 'fr', '{{invitant}} vous invite à rejoindre l''équipe de {{pme}} sur Malica Office.', date '2026-12-29'),
  ('invitation.membre.corps', 'en', '{{invitant}} invites you to join the team of {{pme}} on Malica Office.', date '2026-12-29'),
  ('invitation.membre.corps', 'ar', 'يدعوكم {{invitant}} للانضمام إلى فريق {{pme}} على Malica Office.', date '2026-12-29'),
  ('invitation.membre.corpsSansInvitant', 'fr', '{{pme}} vous invite à rejoindre son équipe sur Malica Office.', date '2026-12-29'),
  ('invitation.membre.corpsSansInvitant', 'en', '{{pme}} invites you to join its team on Malica Office.', date '2026-12-29'),
  ('invitation.membre.corpsSansInvitant', 'ar', 'تدعوكم {{pme}} للانضمام إلى فريقها على Malica Office.', date '2026-12-29'),
  ('invitation.membre.bouton', 'fr', 'Rejoindre l''équipe', date '2026-12-29'),
  ('invitation.membre.bouton', 'en', 'Join the team', date '2026-12-29'),
  ('invitation.membre.bouton', 'ar', 'الانضمام إلى الفريق', date '2026-12-29')
on conflict (cle, locale, effective_from) do nothing;

CREATE OR REPLACE FUNCTION public.invitation_par_lien_lire(p_jeton text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
           'pme', o.name,
           -- Qui invite : dans une équipe, la personne ; pour un dossier, la comptabilité.
           'cabinet', case when e.equipe
                           then coalesce((select nullif(btrim(p.display_name), '')
                                            from identity.profiles p where p.user_id = i.invited_by),
                                         o.name)
                           else (select c.name
                                   from identity.engagements e
                                   join identity.organizations c on c.id = e.cabinet_org_id
                                  where e.pme_org_id = i.tenant_id and e.status = 'actif'
                                  order by e.created_at limit 1) end,
           'email', i.email,
           -- La société invite sa comptabilité : l'écran choisit la comptabilité.
           'pourLaComptabilite', i.role = 'expert' and o.kind = 'pme',
           -- Une équipe invite un collègue ou un salarié : personne n'ouvre de dossier.
           'pourUneEquipe', e.equipe,
           'statut', app.statut_invitation(i.accepted_at, i.revoked_at, i.expires_at),
           'valable', app.statut_invitation(i.accepted_at, i.revoked_at, i.expires_at) = 'en_attente')
    from identity.invitations i
    join identity.organizations o on o.id = i.tenant_id
   cross join lateral (
     select i.pour_cabinet is null and not (i.role = 'expert' and o.kind = 'pme') as equipe) e
   where auth.uid() is not null
     and i.token_hash = encode(sha256(convert_to(coalesce(p_jeton, ''), 'UTF8')), 'hex')
$function$;

commit;
