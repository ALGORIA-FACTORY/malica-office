-- Les essais de connexion se comptent par provenance : le titulaire garde son accès.
--
-- Le compteur des mots de passe faux ne tenait qu'au compte, en mémoire de l'API : il fermait le
-- compte à tout le monde, son titulaire compris, et repartait de zéro à chaque redémarrage. Il
-- passe en base, et distingue d'où viennent les essais :
--   A · la provenance (un appareil connu, sinon l'adresse IP) : dix échecs en quinze minutes, et
--       elle seule attend la fin de ces quinze minutes ;
--   B · le compte, pour ses provenances inconnues : libre jusqu'à quatre échecs, puis une attente
--       qui double jusqu'à trente secondes ; trente échecs dans l'heure, et ces provenances
--       attendent la fin de l'heure ;
--   C · le compte, toujours pour ses provenances inconnues : cent échecs de suite, et le mot de
--       passe ne sert plus que depuis un appareil connu, jusqu'à sa réinitialisation par courriel.
--
-- Un appareil devient connu après une connexion réussie. Il ne connecte personne : il choisit
-- seulement le compteur. Dix échecs de suite lui retirent ce statut.
--
-- La base ne tient que des empreintes à clé, calculées par l'API : ni adresse électronique, ni
-- adresse IP, ni secret d'appareil. Une adresse sans compte se compte de la même façon. Un essai se
-- compte AVANT que son mot de passe soit vérifié, sous un verrou propre au compte : des essais
-- simultanés se suivent, et aucun ne passe entre deux compteurs. Une réussite efface.
--
-- Les seuils sont une donnée datée (R4), jamais du code. Cent échecs : NIST SP 800-63B-4, § 3.2.2.
-- Les autres sont raisonnés. Écart assumé avec ce texte : au centième échec, le mot de passe reste
-- valable depuis un appareil connu, lui-même borné à dix échecs.
--
-- Les tables suivent celles de l'authentification (`auth.refresh_tokens`) : hors RLS, lues par
-- aucun client ; ici, l'API n'y touche que par ses quatre portes.

begin;

create table auth.reglages_des_essais (
  id                        uuid primary key default gen_random_uuid(),
  echecs_par_provenance     integer not null check (echecs_par_provenance > 0),
  fenetre_provenance_s      integer not null check (fenetre_provenance_s > 0),
  echecs_libres             integer not null check (echecs_libres >= 0),
  attente_max_s             integer not null check (attente_max_s > 0),
  echecs_par_compte         integer not null check (echecs_par_compte > echecs_libres),
  fenetre_compte_s          integer not null check (fenetre_compte_s > 0),
  echecs_de_suite           integer not null check (echecs_de_suite >= echecs_par_compte),
  appareil_connu_jours      integer not null check (appareil_connu_jours > 0),
  avertir_toutes_les_heures integer not null check (avertir_toutes_les_heures > 0),
  conservation_jours        integer not null check (conservation_jours > 0),
  motif                     text not null check (length(btrim(motif)) > 0),
  decide_le                 timestamptz not null default now(),
  rang                      bigint generated always as identity
);
comment on table auth.reglages_des_essais is
  'Les seuils des essais de connexion. La dernière décision vaut ; aucune ne se réécrit.';
revoke all on auth.reglages_des_essais from public, anon, authenticated, malica_api;
create trigger reglages_des_essais_ne_se_reecrivent_pas
  before update or delete on auth.reglages_des_essais
  for each row execute function app.deny_mutation();

insert into auth.reglages_des_essais
  (echecs_par_provenance, fenetre_provenance_s, echecs_libres, attente_max_s, echecs_par_compte,
   fenetre_compte_s, echecs_de_suite, appareil_connu_jours, avertir_toutes_les_heures,
   conservation_jours, motif, decide_le)
values (10, 900, 4, 30, 30, 3600, 100, 180, 24, 180,
        'Livraison : cent échecs de suite selon NIST SP 800-63B-4 ; les autres seuils sont raisonnés.',
        timestamptz '2026-12-29 00:00:00+00');

create table auth.appareils_connus (
  empreinte bytea primary key,
  compte    bytea not null,
  cree_le   timestamptz not null default now(),
  expire_le timestamptz not null
);
comment on table auth.appareils_connus is
  'Les appareils d''où un compte s''est déjà connecté, par empreinte. Ils choisissent un compteur, ils n''ouvrent rien.';
create index appareils_connus_compte_idx on auth.appareils_connus (compte);
create index appareils_connus_expire_idx on auth.appareils_connus (expire_le);
revoke all on auth.appareils_connus from public, anon, authenticated, malica_api;

create table auth.essais_par_provenance (
  compte     bytea not null,
  provenance bytea not null,
  depuis     timestamptz not null,
  echecs     integer not null,
  de_suite   integer not null,
  dernier_le timestamptz not null,
  primary key (compte, provenance)
);
comment on table auth.essais_par_provenance is
  'Compteur A : les échecs d''une provenance sur un compte, dans la fenêtre en cours (`echecs`) et de suite (`de_suite`).';
create index essais_par_provenance_dernier_idx on auth.essais_par_provenance (dernier_le);
revoke all on auth.essais_par_provenance from public, anon, authenticated, malica_api;

create table auth.essais_par_compte (
  compte        bytea primary key,
  depuis        timestamptz not null,
  echecs        integer not null,
  de_suite      integer not null,
  attend_jusqua timestamptz,
  averti_le     timestamptz,
  dernier_le    timestamptz not null
);
comment on table auth.essais_par_compte is
  'Compteurs B (`echecs`, dans l''heure en cours) et C (`de_suite`) : les échecs des provenances inconnues d''un compte.';
create index essais_par_compte_dernier_idx on auth.essais_par_compte (dernier_le);
revoke all on auth.essais_par_compte from public, anon, authenticated, malica_api;

/* Les seuils en vigueur. */
create function auth.seuils_des_essais()
returns auth.reglages_des_essais
language sql
stable
security definer
set search_path to ''
as $function$
  select r from auth.reglages_des_essais r order by r.decide_le desc, r.rang desc limit 1
$function$;
revoke all on function auth.seuils_des_essais() from public, anon, authenticated;

/*
 * Compte un essai, ou dit pourquoi il ne se fera pas.
 *
 * `issue` : `permis`, `attendre` (`attente_s` secondes) ou `reinitialiser`. Un essai refusé ne se
 * compte pas. `connu` : l'essai vient d'un appareil connu. `avertir` : si cet essai échoue, son
 * titulaire reçoit un courriel.
 */
create function auth.essai_compter(p_compte bytea, p_adresse bytea, p_appareil bytea)
returns table (issue text, attente_s integer, connu boolean, avertir boolean)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_s          auth.reglages_des_essais;
  v_maintenant timestamptz;
  v_provenance bytea := p_adresse;
  v_a          auth.essais_par_provenance;
  v_b          auth.essais_par_compte;
begin
  perform pg_advisory_xact_lock(hashtextextended('essai_de_connexion:' || encode(p_compte, 'hex'), 0));
  v_maintenant := clock_timestamp();
  v_s := auth.seuils_des_essais();
  attente_s := 0;
  avertir := false;
  connu := exists (select 1 from auth.appareils_connus a
                    where a.empreinte = p_appareil and a.compte = p_compte
                      and a.expire_le > v_maintenant);

  -- Un appareil qui vient de perdre son statut finit d'abord son attente.
  if p_appareil is not null then
    select * into v_a from auth.essais_par_provenance e
     where e.compte = p_compte and e.provenance = p_appareil;
    if connu or (v_a.echecs >= v_s.echecs_par_provenance
                 and v_a.depuis + make_interval(secs => v_s.fenetre_provenance_s) > v_maintenant) then
      v_provenance := p_appareil;
    end if;
  end if;

  select * into v_a from auth.essais_par_provenance e
   where e.compte = p_compte and e.provenance = v_provenance;
  if v_a.compte is null then
    v_a := row(p_compte, v_provenance, v_maintenant, 0, 0, v_maintenant)::auth.essais_par_provenance;
  elsif v_a.depuis + make_interval(secs => v_s.fenetre_provenance_s) <= v_maintenant then
    v_a.depuis := v_maintenant;
    v_a.echecs := 0;
  end if;

  if not connu then
    select * into v_b from auth.essais_par_compte e where e.compte = p_compte;
    if v_b.compte is null then
      v_b := row(p_compte, v_maintenant, 0, 0, null, null, v_maintenant)::auth.essais_par_compte;
    elsif v_b.depuis + make_interval(secs => v_s.fenetre_compte_s) <= v_maintenant then
      v_b.depuis := v_maintenant;
      v_b.echecs := 0;
      v_b.attend_jusqua := null;
    end if;
    if v_b.de_suite >= v_s.echecs_de_suite then
      issue := 'reinitialiser';
      return next;
      return;
    end if;
  end if;

  attente_s := ceil(extract(epoch from greatest(
    case when v_a.echecs >= v_s.echecs_par_provenance
         then v_a.depuis + make_interval(secs => v_s.fenetre_provenance_s) end,
    v_b.attend_jusqua) - v_maintenant))::integer;
  if attente_s > 0 then
    issue := 'attendre';
    return next;
    return;
  end if;
  attente_s := 0;
  issue := 'permis';

  insert into auth.essais_par_provenance as e (compte, provenance, depuis, echecs, de_suite, dernier_le)
  values (p_compte, v_provenance, v_a.depuis, v_a.echecs + 1, v_a.de_suite + 1, v_maintenant)
  on conflict (compte, provenance) do update
     set depuis = excluded.depuis, echecs = excluded.echecs, de_suite = excluded.de_suite,
         dernier_le = excluded.dernier_le;

  if connu then
    if v_a.de_suite + 1 >= v_s.echecs_par_provenance then
      delete from auth.appareils_connus a where a.empreinte = p_appareil;
    end if;
    return next;
    return;
  end if;

  v_b.echecs := v_b.echecs + 1;
  v_b.de_suite := v_b.de_suite + 1;
  v_b.attend_jusqua := case
    when v_b.echecs >= v_s.echecs_par_compte
      then v_b.depuis + make_interval(secs => v_s.fenetre_compte_s)
    when v_b.echecs > v_s.echecs_libres
      then v_maintenant + make_interval(secs =>
             least(v_s.attente_max_s, power(2, least(v_b.echecs - v_s.echecs_libres, 30))))
  end;
  if (v_b.echecs >= v_s.echecs_par_compte or v_b.de_suite >= v_s.echecs_de_suite)
     and (v_b.averti_le is null
          or v_b.averti_le + make_interval(hours => v_s.avertir_toutes_les_heures) <= v_maintenant) then
    avertir := true;
    v_b.averti_le := v_maintenant;
  end if;
  insert into auth.essais_par_compte as e
         (compte, depuis, echecs, de_suite, attend_jusqua, averti_le, dernier_le)
  values (p_compte, v_b.depuis, v_b.echecs, v_b.de_suite, v_b.attend_jusqua, v_b.averti_le, v_maintenant)
  on conflict (compte) do update
     set depuis = excluded.depuis, echecs = excluded.echecs, de_suite = excluded.de_suite,
         attend_jusqua = excluded.attend_jusqua, averti_le = excluded.averti_le,
         dernier_le = excluded.dernier_le;
  return next;
end
$function$;
revoke all on function auth.essai_compter(bytea, bytea, bytea) from public, anon, authenticated;
grant execute on function auth.essai_compter(bytea, bytea, bytea) to malica_api;
comment on function auth.essai_compter(bytea, bytea, bytea) is
  'Compte un essai de connexion avant sa vérification, ou le refuse. Ne reçoit que des empreintes.';

/*
 * Une session s'ouvre : l'appareil devient connu, sous un secret neuf. Rend la durée de ce statut.
 *
 * `p_essai` : ce que `essai_compter` a dit de `connu`, quand la session s'ouvre par mot de passe. Un
 * appareil connu n'efface que son compteur ; une provenance inconnue efface ceux du compte. Nul
 * quand aucun mot de passe n'a servi : les compteurs restent.
 */
create function auth.appareil_reconnaitre(p_compte bytea, p_nouveau bytea, p_ancien bytea,
                                          p_essai boolean)
returns interval
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_duree interval := make_interval(days => (auth.seuils_des_essais()).appareil_connu_jours);
begin
  perform pg_advisory_xact_lock(hashtextextended('essai_de_connexion:' || encode(p_compte, 'hex'), 0));
  if p_essai then
    delete from auth.essais_par_provenance e where e.compte = p_compte and e.provenance = p_ancien;
  elsif not p_essai then
    delete from auth.essais_par_provenance e where e.compte = p_compte;
    delete from auth.essais_par_compte e where e.compte = p_compte;
  end if;
  delete from auth.appareils_connus a where a.empreinte = p_ancien and a.compte = p_compte;
  insert into auth.appareils_connus (empreinte, compte, expire_le)
  values (p_nouveau, p_compte, now() + v_duree);
  return v_duree;
end
$function$;
revoke all on function auth.appareil_reconnaitre(bytea, bytea, bytea, boolean)
  from public, anon, authenticated;
grant execute on function auth.appareil_reconnaitre(bytea, bytea, bytea, boolean) to malica_api;

/* Le mot de passe est réinitialisé : ses compteurs s'effacent, aucun appareil n'est plus connu. */
create function auth.essais_oublier(p_compte bytea)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('essai_de_connexion:' || encode(p_compte, 'hex'), 0));
  delete from auth.essais_par_provenance e where e.compte = p_compte;
  delete from auth.essais_par_compte e where e.compte = p_compte;
  delete from auth.appareils_connus a where a.compte = p_compte;
end
$function$;
revoke all on function auth.essais_oublier(bytea) from public, anon, authenticated;
grant execute on function auth.essais_oublier(bytea) to malica_api;

/*
 * Purge ce qui ne sert plus, par paquets, et rend le nombre de lignes parties. Un compte arrivé à
 * son plafond d'échecs de suite le garde : seule une réinitialisation l'efface.
 */
create function auth.essais_purger()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_s     auth.reglages_des_essais := auth.seuils_des_essais();
  v_n     integer;
  v_total integer := 0;
begin
  delete from auth.appareils_connus a
   where a.ctid = any (array(select x.ctid from auth.appareils_connus x
                              where x.expire_le <= now() limit 5000));
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;
  delete from auth.essais_par_provenance e
   where e.ctid = any (array(
           select x.ctid from auth.essais_par_provenance x
            where x.dernier_le < now() - make_interval(secs => v_s.fenetre_provenance_s)
              and not exists (select 1 from auth.appareils_connus a where a.empreinte = x.provenance)
            limit 5000));
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;
  delete from auth.essais_par_compte e
   where e.ctid = any (array(
           select x.ctid from auth.essais_par_compte x
            where x.dernier_le < now() - make_interval(days => v_s.conservation_jours)
              and x.de_suite < v_s.echecs_de_suite
            limit 5000));
  get diagnostics v_n = row_count;
  return v_total + v_n;
end
$function$;
revoke all on function auth.essais_purger() from public, anon, authenticated;
grant execute on function auth.essais_purger() to malica_api;

-- Le courriel au titulaire, dans les trois langues.
insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('essais.sujet', 'fr', 'Des connexions à votre accès ont échoué — Malica Office', date '2026-12-29'),
  ('essais.sujet', 'en', 'Sign-ins to your access have failed — Malica Office', date '2026-12-29'),
  ('essais.sujet', 'ar', 'فشلت محاولات للدخول إلى حسابكم — Malica Office', date '2026-12-29'),
  ('essais.apercu', 'fr', 'Votre accès reste ouvert depuis vos appareils habituels.', date '2026-12-29'),
  ('essais.apercu', 'en', 'Your access stays open from your usual devices.', date '2026-12-29'),
  ('essais.apercu', 'ar', 'يبقى حسابكم مفتوحًا من أجهزتكم المعتادة.', date '2026-12-29'),
  ('essais.titre', 'fr', 'Des connexions ont échoué.', date '2026-12-29'),
  ('essais.titre', 'en', 'Sign-ins have failed.', date '2026-12-29'),
  ('essais.titre', 'ar', 'فشلت محاولات للدخول.', date '2026-12-29'),
  ('essais.corps', 'fr', 'Trop de mots de passe faux ont été saisis pour votre accès Malica Office, depuis un appareil que nous ne connaissons pas. Ces essais sont suspendus. Vous entrez toujours depuis vos appareils habituels, ou en choisissant un nouveau mot de passe.', date '2026-12-29'),
  ('essais.corps', 'en', 'Too many wrong passwords were entered for your Malica Office access, from a device we do not know. These attempts are on hold. You can still sign in from your usual devices, or by choosing a new password.', date '2026-12-29'),
  ('essais.corps', 'ar', 'أُدخلت كلمات مرور خاطئة كثيرة لحسابكم على Malica Office من جهاز لا نعرفه. أُوقفت هذه المحاولات. يمكنكم دائمًا الدخول من أجهزتكم المعتادة، أو باختيار كلمة مرور جديدة.', date '2026-12-29'),
  ('essais.bouton', 'fr', 'Choisir un nouveau mot de passe', date '2026-12-29'),
  ('essais.bouton', 'en', 'Choose a new password', date '2026-12-29'),
  ('essais.bouton', 'ar', 'اختيار كلمة مرور جديدة', date '2026-12-29'),
  ('essais.note', 'fr', 'C''était vous ? Vous n''avez rien à faire. Sinon, choisissez un mot de passe que vous n''utilisez nulle part ailleurs.', date '2026-12-29'),
  ('essais.note', 'en', 'Was it you? There is nothing to do. If not, choose a password you use nowhere else.', date '2026-12-29'),
  ('essais.note', 'ar', 'هل كنتم أنتم؟ لا حاجة إلى أي إجراء. وإلا فاختاروا كلمة مرور لا تستعملونها في أي مكان آخر.', date '2026-12-29'),
  ('essais.raison', 'fr', 'Des connexions ont échoué sur l''accès Malica Office de cette adresse.', date '2026-12-29'),
  ('essais.raison', 'en', 'Sign-ins failed on the Malica Office access of this address.', date '2026-12-29'),
  ('essais.raison', 'ar', 'فشلت محاولات للدخول إلى حساب Malica Office المرتبط بهذا العنوان.', date '2026-12-29');

commit;
