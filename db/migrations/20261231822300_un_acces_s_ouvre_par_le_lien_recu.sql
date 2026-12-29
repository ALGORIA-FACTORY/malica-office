-- Un accès s'ouvre par le lien reçu : l'inscription répond la même chose pour toute adresse.
--
-- L'inscription ouvrait la session aussitôt : elle ne pouvait donc pas répondre pareil pour une
-- adresse libre et pour une adresse déjà inscrite. Quand le courrier est configuré, elle répond
-- désormais « regardez votre courrier » dans les deux cas, et le courriel dit la suite à la seule
-- personne qui le lit : confirmer un accès neuf, ou se connecter à celui qui existe.
--
-- D'ici là, un accès neuf ne s'ouvre pas par son mot de passe : la connexion y répond comme à un mot
-- de passe faux, sans quoi elle dirait ce que l'inscription tait. Le lien de confirmation, une
-- réinitialisation ou Google prouvent l'adresse et l'ouvrent. Sans courrier configuré (poste, CI),
-- rien ne change : l'accès s'ouvre aussitôt.
--
-- Une nouvelle inscription sur un accès jamais ouvert le remplace, avec ses liens : le mot de passe
-- qu'un autre aurait posé avant ne survit pas. Les comptes existants ne sont pas touchés.

begin;

alter table auth.users add column attend_sa_preuve boolean not null default false;
comment on column auth.users.attend_sa_preuve is
  'L''accès vient de naître et attend la preuve de son adresse (lien reçu, Google) : son mot de passe ne l''ouvre pas encore.';

create function auth.compte_creer(p_email text, p_mot_de_passe text, p_meta jsonb,
                                  p_attend_sa_preuve boolean)
returns table (id uuid, email text)
language plpgsql
security definer
set search_path to ''
as $function$
begin
  delete from auth.users u where u.email = p_email and u.attend_sa_preuve;
  return query
    insert into auth.users as u (email, encrypted_password, raw_user_meta_data, attend_sa_preuve)
    values (p_email, p_mot_de_passe, p_meta, p_attend_sa_preuve)
    on conflict on constraint users_email_key do nothing
    returning u.id, u.email;
end
$function$;
revoke all on function auth.compte_creer(text, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function auth.compte_creer(text, text, jsonb, boolean) to malica_api;
comment on function auth.compte_creer(text, text, jsonb, boolean) is
  'Crée un compte, ou ne rend rien si l''adresse en a déjà un. Un compte jamais ouvert se remplace.';

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('confirmation.corps', 'fr', 'Un accès Malica Office vient d''être créé avec cette adresse. Confirmez-la pour l''ouvrir et recevoir vos invitations : tant qu''elle n''est pas confirmée, aucune ne s''ouvre.', date '2026-12-29'),
  ('confirmation.corps', 'en', 'A Malica Office access has just been created with this address. Confirm it to open the access and receive your invitations: until it is confirmed, none of them opens.', date '2026-12-29'),
  ('confirmation.corps', 'ar', 'أُنشئ حساب على Malica Office بهذا العنوان. أكّدوه لفتح الحساب وتلقّي دعواتكم: لا تُفتح أي دعوة قبل تأكيده.', date '2026-12-29'),
  ('inscription.sujet', 'fr', 'Vous avez déjà un accès — Malica Office', date '2026-12-29'),
  ('inscription.sujet', 'en', 'You already have an access — Malica Office', date '2026-12-29'),
  ('inscription.sujet', 'ar', 'لديكم حساب بالفعل — Malica Office', date '2026-12-29'),
  ('inscription.apercu', 'fr', 'Connectez-vous avec votre mot de passe habituel.', date '2026-12-29'),
  ('inscription.apercu', 'en', 'Sign in with your usual password.', date '2026-12-29'),
  ('inscription.apercu', 'ar', 'سجّلوا الدخول بكلمة مروركم المعتادة.', date '2026-12-29'),
  ('inscription.titre', 'fr', 'Vous avez déjà un accès.', date '2026-12-29'),
  ('inscription.titre', 'en', 'You already have an access.', date '2026-12-29'),
  ('inscription.titre', 'ar', 'لديكم حساب بالفعل.', date '2026-12-29'),
  ('inscription.corps', 'fr', 'Une inscription à Malica Office vient d''être demandée avec cette adresse, qui a déjà un accès. Rien n''a changé : connectez-vous avec votre mot de passe habituel. S''il est perdu, la page de connexion permet d''en choisir un autre.', date '2026-12-29'),
  ('inscription.corps', 'en', 'A sign-up to Malica Office has just been requested with this address, which already has an access. Nothing has changed: sign in with your usual password. If you have lost it, the sign-in page lets you choose another one.', date '2026-12-29'),
  ('inscription.corps', 'ar', 'طُلب للتوّ التسجيل في Malica Office بهذا العنوان، وله حساب بالفعل. لم يتغيّر شيء: سجّلوا الدخول بكلمة مروركم المعتادة. وإن فقدتموها فصفحة الدخول تتيح اختيار كلمة أخرى.', date '2026-12-29'),
  ('inscription.bouton', 'fr', 'Se connecter', date '2026-12-29'),
  ('inscription.bouton', 'en', 'Sign in', date '2026-12-29'),
  ('inscription.bouton', 'ar', 'تسجيل الدخول', date '2026-12-29'),
  ('inscription.note', 'fr', 'Vous n''êtes pas à l''origine de cette demande ? Ignorez ce message : personne n''est entré.', date '2026-12-29'),
  ('inscription.note', 'en', 'Did not make this request? Ignore this message: nobody got in.', date '2026-12-29'),
  ('inscription.note', 'ar', 'لستم من قدّم هذا الطلب؟ تجاهلوا هذه الرسالة: لم يدخل أحد.', date '2026-12-29'),
  ('inscription.raison', 'fr', 'Une inscription a été demandée avec cette adresse.', date '2026-12-29'),
  ('inscription.raison', 'en', 'A sign-up was requested with this address.', date '2026-12-29'),
  ('inscription.raison', 'ar', 'طُلب التسجيل بهذا العنوان.', date '2026-12-29');

commit;
