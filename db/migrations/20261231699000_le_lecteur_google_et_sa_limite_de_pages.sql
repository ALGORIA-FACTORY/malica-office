-- Le lecteur Google (Document AI) remplace Qwen en secours de lecture, sous une limite de pages
-- par mois réglable dans la tour (26 décembre 2026).
--
-- ================================================================== LA DÉCISION
--
-- Le dirigeant, le 26 décembre 2026 : Google au lieu de Qwen pour lire une page que notre lecteur
-- ne suffit pas à lire ; une limite de 1 000 pages par mois pour rester dans la partie gratuite ;
-- et cette limite se règle dans la tour.
--
-- Google ne sait pas refuser une page au-delà d'un nombre : ses quotas se comptent à la minute. La
-- limite est donc tenue ICI, avant l'envoi : une page se RÉSERVE en base, et sans réservation rien
-- ne part. Une réservation ne se rend jamais, même si Google échoue : le compte peut dire trop,
-- jamais trop peu.
--
-- ================================================================== CE QUI EST POSÉ
--
-- 1. `plateforme.reglages_lecteur_google` : en marche ou arrêté, pages par mois, comment l'appeler
--    (URL, modèle, délai), ce qui est gratuit et le prix au-delà. En ajout seul ; la dernière
--    décision vaut. Semé ARRÊTÉ, 1 000 pages : la migration n'envoie rien à personne.
-- 2. `plateforme.pages_lecteur_google` : le registre des pages réservées, en ajout seul. Les 123
--    pages de la mesure du 26 décembre 2026 y sont : elles ont entamé la partie gratuite.
-- 3. `public.lecture_google()` et `public.lecture_google_reserver(n)` : réservées au serveur.
-- 4. `plateforme.lecteur_google_regler` et `plateforme.lecteur_google_etat` : la tour.
-- 5. Le tarif du modèle, à zéro par jeton : Document AI se paie à la page, et la tour montre ce
--    coût depuis le registre. Sans ligne, `agents_run_log` refuserait d'inscrire l'appel (R8).
--
-- LE MOIS. La documentation de Google ne dit pas à quelle heure, dans quel fuseau, son compteur
-- repart. Une page posée près du changement de mois compte donc dans les DEUX mois où elle peut
-- tomber (de UTC-12 à UTC+14), et il suffit que l'un des deux soit plein pour refuser.
--
-- Tarifs lus le 26 décembre 2026 sur cloud.google.com/document-ai/pricing : Enterprise Document
-- OCR, 1 000 pages par mois gratuites par compte de facturation, puis 1,50 $ les 1 000 pages.
--
-- REJEU (R11) : dates en littéral, `if not exists`, `create or replace`, semences gardées.

begin;

-- --- 1. Le réglage ------------------------------------------------------------------------------

create table if not exists plateforme.reglages_lecteur_google (
  id              uuid primary key default gen_random_uuid(),
  en_marche       boolean not null,
  pages_par_mois  integer not null check (pages_par_mois between 0 and 100000),
  -- Le jeton de la machine ne part que vers Google ; le serveur refait le contrôle.
  url             text not null check (url ~ '^https://([a-z0-9-]+\.)*googleapis\.com/'),
  modele          text not null check (length(btrim(modele)) > 0),
  delai_ms        integer not null check (delai_ms between 1000 and 600000),
  pages_gratuites integer not null check (pages_gratuites >= 0),
  prix_mille_usd  numeric(12,4) not null check (prix_mille_usd >= 0),
  motif           text not null check (length(btrim(motif)) > 0),
  decide_par      uuid,
  decide_le       timestamptz not null default clock_timestamp()
);

comment on table plateforme.reglages_lecteur_google is
  'Le lecteur Google : en marche ou arrêté, et combien de pages par mois. La dernière décision '
  'vaut ; rien ne se réécrit. En marche, il remplace Qwen ; arrêté, rien ne change.';

create index if not exists reglages_lecteur_google_idx
  on plateforme.reglages_lecteur_google (decide_le desc);

-- --- 2. Le registre des pages -------------------------------------------------------------------

create table if not exists plateforme.pages_lecteur_google (
  id      uuid primary key default gen_random_uuid(),
  pages   integer not null check (pages > 0),
  nature  text not null check (nature in ('lecture', 'mesure')),
  le      timestamptz not null default clock_timestamp()
);

comment on table plateforme.pages_lecteur_google is
  'Les pages réservées pour le lecteur Google, avant leur envoi. Une réservation ne se rend pas.';

create index if not exists pages_lecteur_google_le_idx on plateforme.pages_lecteur_google (le);

alter table plateforme.reglages_lecteur_google enable row level security;
alter table plateforme.pages_lecteur_google enable row level security;
revoke all on table plateforme.reglages_lecteur_google, plateforme.pages_lecteur_google
  from public, anon;
grant select on table plateforme.reglages_lecteur_google, plateforme.pages_lecteur_google
  to authenticated;

drop policy if exists reglages_lecteur_google_lire on plateforme.reglages_lecteur_google;
create policy reglages_lecteur_google_lire on plateforme.reglages_lecteur_google
  for select to authenticated using ((select app.is_platform()));
drop policy if exists pages_lecteur_google_lire on plateforme.pages_lecteur_google;
create policy pages_lecteur_google_lire on plateforme.pages_lecteur_google
  for select to authenticated using ((select app.is_platform()));

drop trigger if exists reglages_lecteur_google_ne_se_reecrivent_pas
  on plateforme.reglages_lecteur_google;
create trigger reglages_lecteur_google_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_lecteur_google
  for each row execute function app.deny_mutation();
drop trigger if exists pages_lecteur_google_ne_se_reecrivent_pas on plateforme.pages_lecteur_google;
create trigger pages_lecteur_google_ne_se_reecrivent_pas
  before update or delete on plateforme.pages_lecteur_google
  for each row execute function app.deny_mutation();

insert into plateforme.reglages_lecteur_google
  (en_marche, pages_par_mois, url, modele, delai_ms, pages_gratuites, prix_mille_usd, motif,
   decide_le)
select false, 1000,
       'https://eu-documentai.googleapis.com/v1/projects/1086797183036/locations/eu/processors/ab6a5eb581050a01/processorVersions/{modele}:process',
       'pretrained-ocr-v2.1-2024-08-07', 60000, 1000, 1.50,
       'Livré arrêté. Limite de 1 000 pages par mois : la partie gratuite de Document AI (décision du dirigeant du 26 décembre 2026).',
       timestamptz '2026-12-26 00:00:00+00'
 where not exists (select 1 from plateforme.reglages_lecteur_google);

insert into plateforme.pages_lecteur_google (pages, nature, le)
select 123, 'mesure', timestamptz '2026-12-26 19:40:00+00'
 where not exists (select 1 from plateforme.pages_lecteur_google where nature = 'mesure');

insert into agents.model_pricing
  (provider, model, role, price_in_per_mtok, price_out_per_mtok, currency, sovereign,
   effective_from, effective_to)
values ('google-docai', 'pretrained-ocr-v2.1-2024-08-07', 'vision', 0, 0, 'USD', false,
        date '2026-12-26', null)
on conflict do nothing;

-- --- 3. Le réglage en vigueur, et le compte du mois ---------------------------------------------

create or replace function app.lecteur_google_en_vigueur()
returns plateforme.reglages_lecteur_google
language sql
stable
security definer
set search_path = ''
as $$
  select r from plateforme.reglages_lecteur_google r order by r.decide_le desc, r.id desc limit 1
$$;

-- Le plus plein des mois où une page envoyée maintenant peut tomber chez Google.
create or replace function app.pages_google_du_mois(p_a timestamptz)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(max(n.pages), 0)::integer
    from (select distinct date_trunc('month', (p_a at time zone 'UTC') + d.ecart) as debut
            from (values (interval '14 hours'), (interval '-12 hours')) as d (ecart)) m
    cross join lateral (
      select sum(p.pages) as pages
        from plateforme.pages_lecteur_google p
       where p.le >= (m.debut at time zone 'UTC') - interval '14 hours'
         and p.le < ((m.debut + interval '1 month') at time zone 'UTC') + interval '12 hours') n
$$;

revoke all on function app.lecteur_google_en_vigueur() from public, anon, authenticated;
revoke all on function app.pages_google_du_mois(timestamptz) from public, anon, authenticated;

-- Le lecteur, quand il est en marche ; nul quand il est arrêté.
create or replace function public.lecture_google()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  r plateforme.reglages_lecteur_google;
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  r := app.lecteur_google_en_vigueur();
  if r.en_marche is distinct from true then
    return null;
  end if;
  return jsonb_build_object(
    'url', replace(r.url, '{modele}', r.modele),
    'modele', r.modele,
    'delai_ms', r.delai_ms,
    'restantes', greatest(0, r.pages_par_mois - app.pages_google_du_mois(clock_timestamp())));
end
$function$;

-- Réserver des pages AVANT de les envoyer : toutes, ou aucune. Le verrou met les réservations
-- l'une derrière l'autre : deux lectures simultanées ne prennent pas la même dernière page.
create or replace function public.lecture_google_reserver(p_pages integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  r plateforme.reglages_lecteur_google;
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  if p_pages is null or p_pages < 1 then
    raise exception 'refus.google.saisie' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('plateforme.pages_lecteur_google', 0));
  r := app.lecteur_google_en_vigueur();
  if r.en_marche is distinct from true
     or app.pages_google_du_mois(clock_timestamp()) + p_pages > r.pages_par_mois then
    return false;
  end if;
  insert into plateforme.pages_lecteur_google (pages, nature) values (p_pages, 'lecture');
  return true;
end
$function$;

revoke all on function public.lecture_google() from public, anon;
revoke all on function public.lecture_google_reserver(integer) from public, anon;
grant execute on function public.lecture_google() to authenticated;
grant execute on function public.lecture_google_reserver(integer) to authenticated;

-- --- 4. La tour règle, et voit ------------------------------------------------------------------

create or replace function plateforme.lecteur_google_etat()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  r plateforme.reglages_lecteur_google;
  v_pages integer;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  r := app.lecteur_google_en_vigueur();
  v_pages := app.pages_google_du_mois(clock_timestamp());
  return jsonb_build_object(
    'en_marche', r.en_marche,
    'pages_par_mois', r.pages_par_mois,
    'pages', v_pages,
    'epuise', v_pages >= r.pages_par_mois,
    'mois', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-01'),
    'pages_gratuites', r.pages_gratuites,
    'prix_mille_usd', r.prix_mille_usd,
    'motif', r.motif,
    'decide_le', r.decide_le);
end
$function$;

-- L'adresse, le modèle et le prix ne se règlent pas à l'écran : ils suivent la dernière décision.
create or replace function plateforme.lecteur_google_regler(
  p_en_marche boolean, p_pages_par_mois integer, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  r plateforme.reglages_lecteur_google;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_en_marche is null or p_pages_par_mois is null
     or p_pages_par_mois not between 0 and 100000
     or coalesce(btrim(p_motif), '') = '' then
    raise exception 'refus.google.saisie' using errcode = 'check_violation';
  end if;
  r := app.lecteur_google_en_vigueur();
  insert into plateforme.reglages_lecteur_google
    (en_marche, pages_par_mois, url, modele, delai_ms, pages_gratuites, prix_mille_usd, motif,
     decide_par)
  values (p_en_marche, p_pages_par_mois, r.url, r.modele, r.delai_ms, r.pages_gratuites,
          r.prix_mille_usd, btrim(p_motif), auth.uid());
  return plateforme.lecteur_google_etat();
end
$function$;

revoke all on function plateforme.lecteur_google_etat() from public, anon;
revoke all on function plateforme.lecteur_google_regler(boolean, integer, text) from public, anon;
grant execute on function plateforme.lecteur_google_etat() to authenticated;
grant execute on function plateforme.lecteur_google_regler(boolean, integer, text)
  to authenticated;

insert into observabilite.gestes (depot, methode, etape, geste, objet_type, objet_chemin, dossier_chemin)
values ('tour', 'reglerLecteurGoogle', 'reglage', 'plateforme.lecteur_google_regler', 'plateforme',
        null, null)
on conflict do nothing;

commit;
