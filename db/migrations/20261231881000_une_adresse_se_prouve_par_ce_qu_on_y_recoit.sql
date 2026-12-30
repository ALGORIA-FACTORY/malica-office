-- Une adresse se prouve par ce qu'on y reçoit, sans étape de vérification.
--
-- Le dirigeant, 29 décembre 2026 : on entre dans Malica aussitôt. L'adresse se prouve quand la
-- personne touche un bouton reçu à cette adresse, ou par Google. D'ici là elle travaille chez elle ;
-- ce qui touche les autres (rejoindre, inviter, proposer un mandat, ouvrir une clé) attend la preuve.
--
-- Les comptes déjà ouverts ne changent pas : `preuve_attendue` ne vaut que pour ceux qui naissent
-- avec un courrier configuré, et pour ceux qui changent d'adresse.
--
-- Une adresse que quelqu'un prouve sans tenir le compte qui l'avait déclarée quitte ce compte
-- (`auth.adresse_rendre`) : ni l'un ni l'autre ne lit les données de l'autre.

begin;

/* ------------------------------------------------------------------ le compte */

alter table auth.users
  add column preuve_attendue boolean not null default false,
  add column adresse_rendue text,
  add column adresse_posee_le timestamptz not null default now(),
  add column rappels_envoyes integer not null default 0 check (rappels_envoyes >= 0),
  add column rappels_arretes_le timestamptz,
  add constraint users_adresse_ou_rendue check (adresse_rendue is null or email is null);
comment on column auth.users.preuve_attendue is
  'Ce compte doit prouver son adresse avant de toucher les autres (`app.adresse_prouvee_exiger`).';
comment on column auth.users.adresse_rendue is
  'L''adresse que ce compte avait déclarée et qu''un autre a prouvée depuis. Il en donne une autre.';
comment on column auth.users.adresse_posee_le is 'Depuis quand ce compte déclare son adresse : les rappels en partent.';
create index users_adresse_rendue_idx on auth.users (adresse_rendue) where adresse_rendue is not null;
create index users_a_rappeler_idx on auth.users (adresse_posee_le)
  where preuve_attendue and adresse_confirmee_le is null and email is not null;

/* Un secret ne prouve que l'adresse à laquelle il est parti. */
alter table auth.confirmations_adresse add column adresse text;
update auth.confirmations_adresse c set adresse = u.email from auth.users u where u.id = c.user_id;
delete from auth.confirmations_adresse where adresse is null;
alter table auth.confirmations_adresse alter column adresse set not null;
alter table auth.reinitialisations add column adresse text;
update auth.reinitialisations r set adresse = u.email from auth.users u where u.id = r.user_id;
delete from auth.reinitialisations where adresse is null;
alter table auth.reinitialisations alter column adresse set not null;

/* Un appareil connu l'est d'UN compte : une adresse passe d'un compte à l'autre, pas l'appareil. */
alter table auth.appareils_connus add column user_id uuid references auth.users (id) on delete cascade;
create index appareils_connus_user_idx on auth.appareils_connus (user_id);

create function auth.appareil_rattacher(p_empreinte bytea, p_user uuid)
returns void
language sql
security definer
set search_path to ''
as $function$
  update auth.appareils_connus a set user_id = p_user where a.empreinte = p_empreinte
$function$;
revoke all on function auth.appareil_rattacher(bytea, uuid) from public, anon, authenticated;
grant execute on function auth.appareil_rattacher(bytea, uuid) to malica_api;
comment on function auth.appareil_rattacher(bytea, uuid) is
  'Une session de ce compte s''ouvre sur cet appareil.';

create function auth.appareil_du_compte(p_empreinte bytea, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (select 1 from auth.appareils_connus a
                  where a.empreinte = p_empreinte and a.user_id = p_user and a.expire_le > now())
$function$;
revoke all on function auth.appareil_du_compte(bytea, uuid) from public, anon, authenticated;
grant execute on function auth.appareil_du_compte(bytea, uuid) to malica_api;
comment on function auth.appareil_du_compte(bytea, uuid) is
  'Ce compte, et lui seul, a-t-il déjà ouvert une session sur cet appareil ?';

/* Le mot de passe d'un compte sans adresse est juste : son essai ne pèse pas sur qui tient l'adresse. */
create function auth.essai_rendre(p_compte bytea, p_provenance bytea)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('essai_de_connexion:' || encode(p_compte, 'hex'), 0));
  update auth.essais_par_provenance e
     set echecs = greatest(e.echecs - 1, 0), de_suite = greatest(e.de_suite - 1, 0)
   where e.compte = p_compte and e.provenance = p_provenance;
  update auth.essais_par_compte e
     set echecs = greatest(e.echecs - 1, 0), de_suite = greatest(e.de_suite - 1, 0)
   where e.compte = p_compte;
end
$function$;
revoke all on function auth.essai_rendre(bytea, bytea) from public, anon, authenticated;
grant execute on function auth.essai_rendre(bytea, bytea) to malica_api;
comment on function auth.essai_rendre(bytea, bytea) is
  'Rend l''essai qu''un compte sans adresse vient de réussir ; les autres essais restent comptés.';

/* ----------------------------------------------------------------- le réglage */

create table auth.reglages_de_l_adresse (
  id                 uuid primary key default gen_random_uuid(),
  rappels_jours      integer[] not null
    check (cardinality(rappels_jours) <= 5 and array_position(rappels_jours, null) is null),
  comptes_par_jour   integer not null check (comptes_par_jour > 0),
  conservation_jours integer not null check (conservation_jours > 0),
  motif              text not null check (length(btrim(motif)) > 0),
  decide_par         uuid,
  decide_le          timestamptz not null default now(),
  rang               bigint generated always as identity
);
comment on table auth.reglages_de_l_adresse is
  'Quand rappeler une adresse à prouver (jours après sa déclaration), et combien de comptes naissent '
  'd''une même provenance par jour. La dernière décision vaut ; aucune ne se réécrit.';
revoke all on auth.reglages_de_l_adresse from public, anon, authenticated, malica_api;
create trigger reglages_de_l_adresse_ne_se_reecrivent_pas
  before update or delete on auth.reglages_de_l_adresse
  for each row execute function app.deny_mutation();
insert into auth.reglages_de_l_adresse
  (rappels_jours, comptes_par_jour, conservation_jours, motif, decide_le)
values ('{1,4,10}', 100, 30,
        'Livraison : trois rappels pendant l''essai de quatorze jours ; cent comptes par provenance, '
        'parce qu''un opérateur mobile en partage une entre beaucoup d''abonnés.',
        timestamptz '2026-12-29 00:00:00+00');

create function auth.reglage_de_l_adresse()
returns auth.reglages_de_l_adresse
language sql
stable
security definer
set search_path to ''
as $function$
  select r from auth.reglages_de_l_adresse r order by r.decide_le desc, r.rang desc limit 1
$function$;
revoke all on function auth.reglage_de_l_adresse() from public, anon, authenticated;

create function plateforme.adresse_reglage()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (select jsonb_build_object('rappels_jours', to_jsonb(r.rappels_jours),
                                    'comptes_par_jour', r.comptes_par_jour,
                                    'decide_le', r.decide_le)
            from auth.reglage_de_l_adresse() r);
end
$function$;
revoke all on function plateforme.adresse_reglage() from public, anon;
grant execute on function plateforme.adresse_reglage() to authenticated;
comment on function plateforme.adresse_reglage() is
  'La tour lit la cadence des rappels d''adresse et le plafond de comptes par provenance.';

create function plateforme.adresse_regler(p_rappels_jours integer[], p_comptes_par_jour integer, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_rappels_jours is null or p_comptes_par_jour is null or length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  -- Des jours croissants, à partir du lendemain, et cinq rappels au plus.
  if p_comptes_par_jour <= 0 or cardinality(p_rappels_jours) > 5
     or p_rappels_jours is distinct from
        coalesce((select array_agg(distinct j order by j) from unnest(p_rappels_jours) j where j > 0), '{}') then
    raise exception 'refus.adresse.reglage' using errcode = '22023';
  end if;
  insert into auth.reglages_de_l_adresse
    (rappels_jours, comptes_par_jour, conservation_jours, motif, decide_par)
  select p_rappels_jours, p_comptes_par_jour, r.conservation_jours, btrim(p_motif), auth.uid()
    from auth.reglage_de_l_adresse() r
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (plateforme.organisation_de_la_plateforme(), auth.uid(), 'adresse.reglee',
          'auth', 'reglages_de_l_adresse', v_id,
          jsonb_build_object('rappels_jours', to_jsonb(p_rappels_jours),
                             'comptes_par_jour', p_comptes_par_jour, 'motif', btrim(p_motif)));
  return plateforme.adresse_reglage();
end
$function$;
revoke all on function plateforme.adresse_regler(integer[], integer, text) from public, anon;
grant execute on function plateforme.adresse_regler(integer[], integer, text) to authenticated;
comment on function plateforme.adresse_regler(integer[], integer, text) is
  'La tour règle les rappels d''adresse et le plafond de comptes par provenance : daté, motivé.';

/* --------------------------------------------- les comptes qui naissent, comptés */

create table auth.naissances_par_provenance (
  provenance bytea not null,
  jour       date not null,
  nombre     integer not null,
  primary key (provenance, jour)
);
comment on table auth.naissances_par_provenance is
  'Les comptes ouverts par jour et par provenance (empreinte à clé, jamais l''adresse IP).';
create index naissances_par_provenance_jour_idx on auth.naissances_par_provenance (jour);
revoke all on auth.naissances_par_provenance from public, anon, authenticated, malica_api;

create function auth.naissance_compter(p_provenance bytea)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_r      auth.reglages_de_l_adresse := auth.reglage_de_l_adresse();
  v_jour   date := (now() at time zone 'UTC')::date;
  v_nombre integer;
begin
  delete from auth.naissances_par_provenance n where n.jour < v_jour - v_r.conservation_jours;
  insert into auth.naissances_par_provenance as n (provenance, jour, nombre)
  values (p_provenance, v_jour, 1)
  on conflict (provenance, jour) do update set nombre = n.nombre + 1
  returning n.nombre into v_nombre;
  return v_nombre <= v_r.comptes_par_jour;
end
$function$;
revoke all on function auth.naissance_compter(bytea) from public, anon, authenticated;
grant execute on function auth.naissance_compter(bytea) to malica_api;
comment on function auth.naissance_compter(bytea) is
  'Compte un compte qui naît de cette provenance ; faux au-delà du plafond du jour.';

/* ---------------------------------------------------- ce qui attend une preuve */

create function app.adresse_a_prouver(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (select 1 from auth.users u
                  where u.id = p_user and u.preuve_attendue and u.adresse_confirmee_le is null)
$function$;
revoke all on function app.adresse_a_prouver(uuid) from public, anon, authenticated;
comment on function app.adresse_a_prouver(uuid) is
  'Ce compte doit-il encore prouver son adresse ? Appelée par la base seule.';

create function app.adresse_prouvee_exiger()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if auth.uid() is not null and app.adresse_a_prouver(auth.uid()) then
    raise exception 'refus.adresse.a_prouver' using errcode = '42501';
  end if;
  return new;
end
$function$;
revoke all on function app.adresse_prouvee_exiger() from public, anon, authenticated;
comment on function app.adresse_prouvee_exiger() is
  'Ce qui touche les autres attend une adresse prouvée : une seule garde, quelle que soit la porte.';

create trigger adresse_prouvee before insert on identity.invitations
  for each row execute function app.adresse_prouvee_exiger();
create trigger adresse_prouvee before insert on identity.api_keys
  for each row execute function app.adresse_prouvee_exiger();
create trigger adresse_prouvee before insert on identity.engagements
  for each row when (new.status = 'propose') execute function app.adresse_prouvee_exiger();
create trigger adresse_prouvee_reprise before update of status on identity.engagements
  for each row when (new.status = 'propose' and old.status is distinct from 'propose')
  execute function app.adresse_prouvee_exiger();

/* Le courriel d'invitation porte une preuve, que l'API signe et que celui qui invite ne voit pas. */
create function auth.invitation_adressee(p_jeton text, p_adresse text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (select 1 from identity.invitations i
                  where i.token_hash = encode(sha256(convert_to(p_jeton, 'UTF8')), 'hex')
                    and lower(i.email) = lower(p_adresse)
                    and i.revoked_at is null and i.expires_at > now())
$function$;
revoke all on function auth.invitation_adressee(text, text) from public, anon, authenticated;
grant execute on function auth.invitation_adressee(text, text) to malica_api;
comment on function auth.invitation_adressee(text, text) is
  'Cette invitation, encore valable, est-elle partie à cette adresse ?';

/* ------------------------------------------------------ une adresse change de main */

create function auth.courriels_en_attente_refuser(p_user uuid, p_erreur text, p_transactionnels boolean)
returns void
language sql
security definer
set search_path to ''
as $function$
  insert into notif.remises (envoi_id, resultat, erreur)
  select e.id, 'refuse', p_erreur
    from notif.envois_v e
   where e.destinataire = p_user and e.canal = 'email' and e.etat in ('a_remettre', 'a_reessayer')
     and (p_transactionnels
          or not exists (select 1 from notif.codes_transactionnels t where t.code = e.code))
$function$;
revoke all on function auth.courriels_en_attente_refuser(uuid, text, boolean) from public, anon, authenticated;
grant execute on function auth.courriels_en_attente_refuser(uuid, text, boolean) to malica_api;
comment on function auth.courriels_en_attente_refuser(uuid, text, boolean) is
  'L''adresse d''un compte bouge : ce qui attendait de partir à l''ancienne ne part pas à la nouvelle.';

create function auth.adresse_rendre(p_user uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  update auth.users u
     set adresse_rendue = u.email, email = null, adresse_confirmee_le = null, preuve_attendue = true
   where u.id = p_user and u.email is not null;
  if not found then
    return;
  end if;
  update auth.confirmations_adresse c set utilise_le = now()
   where c.user_id = p_user and c.utilise_le is null;
  update auth.reinitialisations r set utilise_le = now()
   where r.user_id = p_user and r.utilise_le is null;
  delete from auth.appareils_connus a where a.user_id = p_user;
  -- Ce qui attendait de partir à cette adresse ne part plus : elle est à quelqu'un d'autre.
  perform auth.courriels_en_attente_refuser(p_user, 'refus.courriel.adresse_rendue', true);
end
$function$;
revoke all on function auth.adresse_rendre(uuid) from public, anon, authenticated;
grant execute on function auth.adresse_rendre(uuid) to malica_api;
comment on function auth.adresse_rendre(uuid) is
  'Quelqu''un d''autre a prouvé cette adresse : le compte la quitte et garde ses données.';

/* ------------------------------------------------------------------ les rappels */

create function auth.rappels_d_adresse_reserver(p_limite integer)
returns table (id uuid)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_jours integer[] := (auth.reglage_de_l_adresse()).rappels_jours;
begin
  return query
  with dus as (
    select u.id from auth.users u
     where u.preuve_attendue and u.adresse_confirmee_le is null and u.email is not null
       and u.rappels_arretes_le is null
       and u.rappels_envoyes < cardinality(v_jours)
       and u.adresse_posee_le + make_interval(days => v_jours[u.rappels_envoyes + 1]) <= now()
     order by u.adresse_posee_le
     limit p_limite
       for update skip locked)
  update auth.users u
     -- Un serveur arrêté longtemps n'envoie pas deux rappels de suite : les échéances passées comptent.
     set rappels_envoyes = (select count(*) from unnest(v_jours) j
                             where u.adresse_posee_le + make_interval(days => j) <= now())
    from dus where u.id = dus.id
  returning u.id;
end
$function$;
revoke all on function auth.rappels_d_adresse_reserver(integer) from public, anon, authenticated;
grant execute on function auth.rappels_d_adresse_reserver(integer) to malica_api;
comment on function auth.rappels_d_adresse_reserver(integer) is
  'Les comptes à rappeler maintenant, chacun compté une fois.';

create function auth.adresse_etat(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select jsonb_build_object(
           'confirmee', u.adresse_confirmee_le is not null,
           'adresse', u.email,
           'rendue', u.adresse_rendue,
           'attendue', u.preuve_attendue and u.adresse_confirmee_le is null,
           -- Les rappels sont finis et rien n'est venu : l'application le dit, discrètement.
           'bandeau', u.preuve_attendue and u.adresse_confirmee_le is null
                      and (u.email is null or u.rappels_arretes_le is not null
                           or u.rappels_envoyes >= cardinality(r.rappels_jours)),
           -- Changer d'adresse redemande le mot de passe : un compte Google n'en a pas.
           'mot_de_passe', u.encrypted_password is not null)
    from auth.users u cross join auth.reglage_de_l_adresse() r
   where u.id = p_user
$function$;
revoke all on function auth.adresse_etat(uuid) from public, anon, authenticated;
grant execute on function auth.adresse_etat(uuid) to malica_api;
comment on function auth.adresse_etat(uuid) is 'Où en est l''adresse d''un compte.';

/* ------------------------------------------- les courriels vers une adresse non prouvée */

alter table notif.envois drop constraint envois_motif_abandon_check;
alter table notif.envois add constraint envois_motif_abandon_check
  check (motif_abandon in ('cadence', 'silence', 'doublon', 'droit_perdu', 'canal_absent',
                           'canal_en_echec', 'adresse_a_prouver'));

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

  -- ─ une adresse que personne n'a encore prouvée peut être celle d'un inconnu (une faute de frappe) :
  --   seuls les courriels de paiement et d'abonnement y partent. Le reste se lit dans l'application.
  if v_abandon is null and p_canal = 'email'
     and app.adresse_a_prouver(p_destinataire)
     and not exists (select 1 from notif.codes_transactionnels t where t.code = p_code) then
    v_abandon := 'adresse_a_prouver';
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

-- Un compte peut ne plus avoir d'adresse : un seul vide dans la liste rendait le compte nul.
CREATE OR REPLACE FUNCTION facturation.places_engagees(p_licence uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select facturation.places_occupees(p_licence) + (
    select count(distinct lower(i.email))::int
      from identity.invitations i
      join facturation.licence_organisations lo on lo.tenant_id = i.tenant_id
     where lo.licence_id = p_licence
       and facturation.societe_comptee(lo.tenant_id)
       and i.role in ('dirigeant', 'collaborateur', 'assistant')
       and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
       -- Une adresse déjà assise sur la licence (dans une autre de ses
       -- sociétés) ou celle du titulaire n'occupera pas une place de plus.
       -- (Lu dans `auth.users` par la fonction elle-même : l'adresse ne sort pas.)
       and lower(i.email) not in (
         select lower(u.email::text)
           from facturation.licence_organisations lo2
           join identity.memberships m on m.tenant_id = lo2.tenant_id
           join auth.users u on u.id = m.user_id
          where lo2.licence_id = p_licence
            and facturation.societe_comptee(lo2.tenant_id)
            and m.role in ('dirigeant', 'collaborateur', 'assistant')
            and u.email is not null
         union all
         select lower(u.email::text)
           from facturation.licences l join auth.users u on u.id = l.titulaire
          where l.id = p_licence and u.email is not null))
$function$;

CREATE OR REPLACE FUNCTION facturation.places_comptable_engagees(p_licence uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with occupants as (
    select distinct m.user_id, lower(u.email::text) as email
      from facturation.licence_organisations lo
      join identity.memberships m on m.tenant_id = lo.tenant_id and m.role = 'comptable'
      join auth.users u on u.id = m.user_id
     where lo.licence_id = p_licence
       and facturation.societe_comptee(lo.tenant_id)
  )
  select (select count(*)::int from occupants)
       + (select count(distinct lower(i.email))::int
            from identity.invitations i
            join facturation.licence_organisations lo on lo.tenant_id = i.tenant_id
           where lo.licence_id = p_licence
             and facturation.societe_comptee(lo.tenant_id)
             and i.role = 'comptable'
             and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
             and lower(i.email) not in (select o.email from occupants o where o.email is not null))
$function$;

/* ------------------------------------------------------------------- les textes */

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('confirmation.sujet', 'fr', 'Bienvenue chez Malica', date '2026-12-29'),
  ('confirmation.sujet', 'en', 'Welcome to Malica', date '2026-12-29'),
  ('confirmation.sujet', 'ar', 'مرحبًا بكم في ماليكا', date '2026-12-29'),
  ('confirmation.apercu', 'fr', 'Votre espace est prêt.', date '2026-12-29'),
  ('confirmation.apercu', 'en', 'Your space is ready.', date '2026-12-29'),
  ('confirmation.apercu', 'ar', 'فضاؤكم جاهز.', date '2026-12-29'),
  ('confirmation.titre', 'fr', 'Bienvenue chez Malica.', date '2026-12-29'),
  ('confirmation.titre', 'en', 'Welcome to Malica.', date '2026-12-29'),
  ('confirmation.titre', 'ar', 'مرحبًا بكم في ماليكا.', date '2026-12-29'),
  ('confirmation.corps', 'fr', 'Votre espace est prêt. Photographiez une facture, je m''occupe du reste.', date '2026-12-29'),
  ('confirmation.corps', 'en', 'Your space is ready. Take a photo of an invoice, I will take care of the rest.', date '2026-12-29'),
  ('confirmation.corps', 'ar', 'فضاؤكم جاهز. صوّروا فاتورة وأنا أتكفّل بالباقي.', date '2026-12-29'),
  ('confirmation.bouton', 'fr', 'Ouvrir Malica', date '2026-12-29'),
  ('confirmation.bouton', 'en', 'Open Malica', date '2026-12-29'),
  ('confirmation.bouton', 'ar', 'فتح ماليكا', date '2026-12-29'),
  ('confirmation.note', 'fr', 'Vous n''avez rien ouvert ? Dites-le-nous :', date '2026-12-29'),
  ('confirmation.note', 'en', 'Did not open anything? Let us know:', date '2026-12-29'),
  ('confirmation.note', 'ar', 'لم تفتحوا أي حساب؟ أعلمونا:', date '2026-12-29'),
  ('confirmation.raison', 'fr', 'Un accès Malica Office a été créé avec cette adresse.', date '2026-12-29'),
  ('confirmation.raison', 'en', 'A Malica Office access was created with this address.', date '2026-12-29'),
  ('confirmation.raison', 'ar', 'أُنشئ حساب على Malica Office بهذا العنوان.', date '2026-12-29'),
  ('rappel.sujet', 'fr', 'Votre espace Malica vous attend', date '2026-12-29'),
  ('rappel.sujet', 'en', 'Your Malica space is waiting', date '2026-12-29'),
  ('rappel.sujet', 'ar', 'فضاؤكم في ماليكا في انتظاركم', date '2026-12-29'),
  ('rappel.apercu', 'fr', 'Ouvrez Malica depuis cet e-mail.', date '2026-12-29'),
  ('rappel.apercu', 'en', 'Open Malica from this e-mail.', date '2026-12-29'),
  ('rappel.apercu', 'ar', 'افتحوا ماليكا من هذه الرسالة.', date '2026-12-29'),
  ('rappel.titre', 'fr', 'Votre espace vous attend.', date '2026-12-29'),
  ('rappel.titre', 'en', 'Your space is waiting.', date '2026-12-29'),
  ('rappel.titre', 'ar', 'فضاؤكم في انتظاركم.', date '2026-12-29'),
  ('rappel.corps', 'fr', 'Ouvrez Malica depuis cet e-mail : vous pourrez aussi inviter votre comptable et retrouver votre accès si vous perdez votre mot de passe.', date '2026-12-29'),
  ('rappel.corps', 'en', 'Open Malica from this e-mail: you will also be able to invite your accountant, and to get your access back if you lose your password.', date '2026-12-29'),
  ('rappel.corps', 'ar', 'افتحوا ماليكا من هذه الرسالة: ستتمكّنون أيضًا من دعوة محاسبكم، ومن استعادة حسابكم إن فقدتم كلمة المرور.', date '2026-12-29'),
  ('rappel.bouton', 'fr', 'Ouvrir Malica', date '2026-12-29'),
  ('rappel.bouton', 'en', 'Open Malica', date '2026-12-29'),
  ('rappel.bouton', 'ar', 'فتح ماليكا', date '2026-12-29'),
  ('rappel.note', 'fr', 'Vous n''avez rien ouvert ? Dites-le-nous :', date '2026-12-29'),
  ('rappel.note', 'en', 'Did not open anything? Let us know:', date '2026-12-29'),
  ('rappel.note', 'ar', 'لم تفتحوا أي حساب؟ أعلمونا:', date '2026-12-29'),
  ('rappel.raison', 'fr', 'Un accès Malica Office a été créé avec cette adresse.', date '2026-12-29'),
  ('rappel.raison', 'en', 'A Malica Office access was created with this address.', date '2026-12-29'),
  ('rappel.raison', 'ar', 'أُنشئ حساب على Malica Office بهذا العنوان.', date '2026-12-29'),
  ('adresse.pasMoi', 'fr', 'ce n''est pas moi.', date '2026-12-29'),
  ('adresse.pasMoi', 'en', 'it was not me.', date '2026-12-29'),
  ('adresse.pasMoi', 'ar', 'لستُ أنا.', date '2026-12-29'),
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
