-- La tour branche les lecteurs de zones : fournisseur, modèle et budget en base (10 décembre 2026).
--
-- ================================================================== LA DÉCISION
--
-- Le dirigeant, le 10 décembre 2026 : « quel que soit le modèle, il doit être géré par la tour,
-- plug and play » — fournisseur, modèle ET budget. Le repli de Claude pour lire les zones que le
-- moteur n'a pas lues (`20261231665030`, `20261231665040`) se choisit donc dans la tour, sans
-- code : Gemini sur Vertex AI (projet GCP dédié `malica-lecture`, plafond bloquant de 5 $ par
-- mois posé chez Google le même jour) se branche en réglant le rang 2, après la mesure.
--
-- ================================================================== CE QUI EST POSÉ
--
-- 1. LE REGISTRE DES FOURNISSEURS (`plateforme.fournisseurs_ia`, identité ; et
--    `plateforme.reglages_fournisseurs_ia`, comment l'appeler, en ajout seul) :
--      — le PROTOCOLE, que le serveur sait parler : `anthropic` (API Messages), `openai`
--        (chat/completions : DeepSeek, Mistral, OpenAI, l'endpoint compatible de Vertex…) et
--        `gemini` (generateContent de Google). Un protocole nouveau est du code ; un fournisseur
--        nouveau qui en parle un est une ligne ;
--      — l'URL (https ; `{modele}` y est remplacé par le modèle du maillon) ;
--      — l'ACCÈS : `cle` (le NOM d'une variable d'environnement du serveur, jamais sa valeur) ou
--        `gcp` (le jeton du compte de service de la machine, lu au serveur de métadonnées) ;
--      — le délai, qui est aussi le déclencheur de bascule.
--    GARDE-FOUS : une clé ne se nomme que parmi les clés d'IA (`ANTHROPIC_API_KEY`,
--    `DEEPSEEK_API_KEY`, ou `IA_…_API_KEY`) — jamais celle de Brevo, de la base ou des jetons ;
--    un jeton GCP ne part que vers `*.googleapis.com`. Le serveur refait les deux contrôles avant
--    tout appel. Chaque réglage est daté, motivé, signé, et ne se réécrit pas.
-- 2. LA CHAÎNE DES ZONES (`plateforme.reglages_zones`) : rang 1 le principal, rang 2 le repli,
--    comme la désignation, mais à part : changer le repli des zones ne touche ni la désignation
--    ni l'assistant. Semée À L'IDENTIQUE de ce qui tourne (Claude Haiku 5.5, puis
--    `deepseek-flash`, aux plafonds de la désignation) : la migration ne change aucun appel.
-- 3. `app.chaine_des_zones()` : chaque maillon avec son accès, sa dépense de la période (celle du
--    FOURNISSEUR, au journal) et son verdict `epuise`. `public.zones_chaine()` la sert au serveur.
-- 4. La tour règle et voit : `plateforme.zones_regler`, `plateforme.fournisseur_ia_regler`,
--    `plateforme.zones_etat`. Un modèle sans tarif `vision` en vigueur chez son fournisseur est
--    refusé (R8) ; deux fois le même fournisseur aussi.
-- 5. LES TARIFS DE GEMINI SUR VERTEX (fournisseur `vertex-eu`), relus le 10 décembre 2026 sur
--    cloud.google.com/vertex-ai/generative-ai/pricing, au tarif NON GLOBAL (+10 %, endpoint
--    multi-région `eu`), sortie réflexion comprise : 3.5 Flash-Lite 0,33 $ / 2,75 $ ; 3.5 Flash
--    1,65 $ / 9,90 $ ; 3.8 Flash 0,825 $ / 4,125 $ jusqu'au 31 décembre 2026, puis 1,65 $ / 8,25 $.
--    La page annonce des crédits de 50 % sur certains modèles : non comptés, le plafond mord donc
--    plus tôt, jamais plus tard.
--
-- REJEU (R11) : dates en littéral, `if not exists`, `create or replace`, `on conflict do nothing`,
-- semences gardées par `where not exists`.

begin;

-- --- 1. Le registre des fournisseurs ------------------------------------------------------------

create table if not exists plateforme.fournisseurs_ia (
  code      text primary key check (code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  cree_le   timestamptz not null default now()
);

comment on table plateforme.fournisseurs_ia is
  'Les fournisseurs d''IA que la tour peut brancher. Le code est celui de '
  '`agents.model_pricing.provider` : un modèle se tarife chez son fournisseur.';

create table if not exists plateforme.reglages_fournisseurs_ia (
  id          uuid primary key default gen_random_uuid(),
  fournisseur text not null references plateforme.fournisseurs_ia (code),
  protocole   text not null check (protocole in ('anthropic', 'openai', 'gemini')),
  url         text not null check (url ~ '^https://[a-z0-9.-]+(:[0-9]+)?/'),
  acces       text not null check (acces in ('cle', 'gcp')),
  cle_env     text,
  delai_ms    integer not null check (delai_ms between 1000 and 600000),
  motif       text not null check (length(btrim(motif)) > 0),
  decide_par  uuid,
  decide_le   timestamptz not null default now(),
  -- Une clé d'IA, jamais une autre ; un jeton GCP, seulement vers Google. `is not null` d'abord :
  -- une contrainte dont le test vaut NULL passe.
  constraint reglages_fournisseurs_ia_secret_check check (
    (acces = 'cle' and cle_env is not null
      and (cle_env in ('ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY')
           or cle_env ~ '^IA_[A-Z0-9]+(_[A-Z0-9]+)*_API_KEY$'))
    or (acces = 'gcp' and cle_env is null
        and url ~ '^https://([a-z0-9-]+\.)*googleapis\.com/'))
);

comment on table plateforme.reglages_fournisseurs_ia is
  'Comment appeler un fournisseur : protocole, URL, accès, délai. Par fournisseur, la dernière '
  'décision vaut ; rien ne se réécrit. `cle_env` est le NOM d''une variable d''environnement du '
  'serveur, jamais une clé.';

create index if not exists reglages_fournisseurs_ia_idx
  on plateforme.reglages_fournisseurs_ia (fournisseur, decide_le desc);

alter table plateforme.fournisseurs_ia enable row level security;
alter table plateforme.reglages_fournisseurs_ia enable row level security;
revoke all on table plateforme.fournisseurs_ia, plateforme.reglages_fournisseurs_ia
  from public, anon;
grant select on table plateforme.fournisseurs_ia, plateforme.reglages_fournisseurs_ia
  to authenticated;

drop policy if exists fournisseurs_ia_lire on plateforme.fournisseurs_ia;
create policy fournisseurs_ia_lire on plateforme.fournisseurs_ia
  for select to authenticated using ((select app.is_platform()));
drop policy if exists reglages_fournisseurs_ia_lire on plateforme.reglages_fournisseurs_ia;
create policy reglages_fournisseurs_ia_lire on plateforme.reglages_fournisseurs_ia
  for select to authenticated using ((select app.is_platform()));

drop trigger if exists fournisseurs_ia_ne_se_reecrivent_pas on plateforme.fournisseurs_ia;
create trigger fournisseurs_ia_ne_se_reecrivent_pas
  before update or delete on plateforme.fournisseurs_ia
  for each row execute function app.deny_mutation();
drop trigger if exists reglages_fournisseurs_ia_ne_se_reecrivent_pas
  on plateforme.reglages_fournisseurs_ia;
create trigger reglages_fournisseurs_ia_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_fournisseurs_ia
  for each row execute function app.deny_mutation();

-- Les fournisseurs de ce qui tourne, tels que le code les appelait le 10 décembre 2026
-- (`claude.ts`, `conseil/deepseek.ts`, délais de `vision.ts`), et Vertex AI, projet dédié.
insert into plateforme.fournisseurs_ia (code, cree_le) values
  ('anthropic', timestamptz '2026-12-10 00:00:00+00'),
  ('deepseek',  timestamptz '2026-12-10 00:00:00+00'),
  ('vertex-eu', timestamptz '2026-12-10 00:00:00+00')
on conflict do nothing;

insert into plateforme.reglages_fournisseurs_ia
  (fournisseur, protocole, url, acces, cle_env, delai_ms, motif, decide_le)
select v.fournisseur, v.protocole, v.url, v.acces, v.cle_env, v.delai_ms, v.motif,
       timestamptz '2026-12-10 00:00:00+00'
  from (values
    ('anthropic', 'anthropic', 'https://api.anthropic.com/v1/messages', 'cle',
     'ANTHROPIC_API_KEY', 90000,
     'Ce que le code appelait le 10 décembre 2026 : l''API Messages, délai de 90 s.'),
    ('deepseek', 'openai', 'https://api.deepseek.com/chat/completions', 'cle',
     'DEEPSEEK_API_KEY', 300000,
     'Ce que le code appelait le 10 décembre 2026 : chat/completions, délai de 300 s.'),
    ('vertex-eu', 'gemini',
     'https://aiplatform.eu.rep.googleapis.com/v1/projects/malica-lecture/locations/eu/publishers/google/models/{modele}:generateContent',
     'gcp', null, 90000,
     'Décision du dirigeant du 10 décembre 2026 : projet GCP dédié malica-lecture, plafond bloquant de 5 $ par mois chez Google ; l''endpoint multi-région UE est le seul européen qui sert Gemini 3.x Flash (sonde du 10 décembre 2026).')
  ) as v (fournisseur, protocole, url, acces, cle_env, delai_ms, motif)
 where not exists (select 1 from plateforme.reglages_fournisseurs_ia r
                    where r.fournisseur = v.fournisseur);

-- Les fournisseurs en vigueur : par fournisseur, le dernier réglage.
create or replace function app.fournisseurs_ia_en_vigueur()
returns table (fournisseur text, protocole text, url text, acces text, cle_env text,
               delai_ms integer, motif text, decide_le timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (r.fournisseur) r.fournisseur, r.protocole, r.url, r.acces, r.cle_env,
         r.delai_ms, r.motif, r.decide_le
    from plateforme.reglages_fournisseurs_ia r
   order by r.fournisseur, r.decide_le desc, r.id desc
$$;

revoke all on function app.fournisseurs_ia_en_vigueur() from public, anon, authenticated;

-- --- 2. Les tarifs de Gemini sur Vertex, endpoint UE ------------------------------------------

insert into agents.model_pricing
  (provider, model, role, price_in_per_mtok, price_out_per_mtok, currency, sovereign,
   effective_from, effective_to)
values
  ('vertex-eu', 'gemini-3.5-flash-lite', 'vision', 0.33,  2.75,  'USD', false, date '2026-12-10', null),
  ('vertex-eu', 'gemini-3.5-flash',      'vision', 1.65,  9.90,  'USD', false, date '2026-12-10', null),
  ('vertex-eu', 'gemini-3.8-flash',      'vision', 0.825, 4.125, 'USD', false, date '2026-12-10', date '2026-12-31'),
  ('vertex-eu', 'gemini-3.8-flash',      'vision', 1.65,  8.25,  'USD', false, date '2027-01-01', null)
on conflict do nothing;

-- --- 3. La chaîne des zones --------------------------------------------------------------------

create table if not exists plateforme.reglages_zones (
  id            uuid primary key default gen_random_uuid(),
  rang          smallint not null check (rang in (1, 2)),
  fournisseur   text not null references plateforme.fournisseurs_ia (code),
  modele        text not null check (length(btrim(modele)) > 0),
  periode       text not null check (periode in ('jour', 'mois')),
  plafond_usd   numeric(12,4) not null check (plafond_usd >= 0),
  motif         text not null check (length(btrim(motif)) > 0),
  decide_par    uuid,
  decide_le     timestamptz not null default now()
);

comment on table plateforme.reglages_zones is
  'La chaîne qui lit les zones que le moteur n''a pas lues : rang 1 le principal, rang 2 le '
  'repli. Par rang, la dernière décision vaut ; rien ne se réécrit. Le plafond est en dollars, '
  'sur la dépense du fournisseur et sa période. À part de la désignation et de l''assistant.';

create index if not exists reglages_zones_rang_idx
  on plateforme.reglages_zones (rang, decide_le desc);

alter table plateforme.reglages_zones enable row level security;
revoke all on table plateforme.reglages_zones from public, anon;
grant select on table plateforme.reglages_zones to authenticated;

drop policy if exists reglages_zones_lire on plateforme.reglages_zones;
create policy reglages_zones_lire on plateforme.reglages_zones
  for select to authenticated using ((select app.is_platform()));

drop trigger if exists reglages_zones_ne_se_reecrivent_pas on plateforme.reglages_zones;
create trigger reglages_zones_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_zones
  for each row execute function app.deny_mutation();

-- À l'identique de ce qui tournait : les zones suivaient la chaîne de la désignation EN VIGUEUR
-- (`20261231665040`), rang, fournisseur, période et plafond compris, et son modèle de lecture
-- d'image se déduisait du tarif. On reprend donc les réglages en vigueur, pas des valeurs semées :
-- un plafond que la tour a baissé ou mis à zéro reste tel quel. Le modèle se déduit comme avant
-- (`modele_vision`) : celui du maillon s'il est tarifé en `vision`, sinon le seul modèle `vision`
-- de son fournisseur ; aucun ou plusieurs, et le rang n'est pas semé, comme il était sauté.
-- R11 : la date du tarif est un littéral, celle de la séparation des deux chaînes.
insert into plateforme.reglages_zones (rang, fournisseur, modele, periode, plafond_usd, motif, decide_le)
with en_vigueur as (
  select distinct on (r.rang) r.rang, r.fournisseur, r.modele, r.periode, r.plafond_usd
    from plateforme.reglages_designation r
   order by r.rang, r.decide_le desc, r.id desc
),
vision as (
  select distinct p.provider, p.model
    from agents.model_pricing p
   where p.role = 'vision'
     and p.effective_from <= date '2026-12-10'
     and (p.effective_to is null or p.effective_to > date '2026-12-10')
)
select e.rang, e.fournisseur, m.modele, e.periode, e.plafond_usd,
       'Repris de la chaîne de la désignation en vigueur le 10 décembre 2026 (20261231665040), '
       || 'qui réglait aussi les zones. Les deux chaînes se règlent désormais à part dans la tour.',
       timestamptz '2026-12-10 00:00:00+00'
  from en_vigueur e
  cross join lateral (
    select coalesce(
      (select v.model from vision v where v.provider = e.fournisseur and v.model = e.modele),
      (select min(v.model) from vision v where v.provider = e.fournisseur having count(*) = 1)
    ) as modele
  ) m
 where m.modele is not null
   and e.fournisseur in (select f.code from plateforme.fournisseurs_ia f)
   and not exists (select 1 from plateforme.reglages_zones z where z.rang = e.rang);

create or replace function app.chaine_des_zones()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with en_vigueur as (
    select distinct on (r.rang) r.rang, r.fournisseur, r.modele, r.periode, r.plafond_usd,
           r.motif, r.decide_le
      from plateforme.reglages_zones r
     order by r.rang, r.decide_le desc, r.id desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'rang', e.rang,
           'fournisseur', e.fournisseur,
           'modele', e.modele,
           'periode', e.periode,
           'plafond', e.plafond_usd,
           'depense', d.depense,
           'epuise', d.depense >= e.plafond_usd,
           'motif', e.motif,
           'decide_le', e.decide_le,
           'protocole', f.protocole,
           'url', replace(f.url, '{modele}', e.modele),
           'acces', f.acces,
           'cle_env', f.cle_env,
           'delai_ms', f.delai_ms) order by e.rang), '[]'::jsonb)
    from en_vigueur e
    join app.fournisseurs_ia_en_vigueur() f on f.fournisseur = e.fournisseur
    cross join lateral (select app.depense_du_fournisseur(e.fournisseur, e.periode) as depense) d
$$;

revoke all on function app.chaine_des_zones() from public, anon, authenticated;

create or replace function public.zones_chaine()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  return app.chaine_des_zones();
end
$function$;

revoke all on function public.zones_chaine() from public, anon;
grant execute on function public.zones_chaine() to authenticated;

-- --- 4. La tour règle, et voit ------------------------------------------------------------------

create or replace function plateforme.fournisseur_ia_regler(
  p_fournisseur text, p_protocole text, p_url text, p_acces text, p_cle_env text,
  p_delai_ms integer, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
  v_cle text := nullif(btrim(coalesce(p_cle_env, '')), '');
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if coalesce(btrim(p_fournisseur), '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or coalesce(btrim(p_motif), '') = '' then
    raise exception 'refus.fournisseur_ia.saisie' using errcode = 'check_violation';
  end if;
  insert into plateforme.fournisseurs_ia (code) values (btrim(p_fournisseur))
  on conflict do nothing;
  begin
    insert into plateforme.reglages_fournisseurs_ia
      (fournisseur, protocole, url, acces, cle_env, delai_ms, motif, decide_par)
    values (btrim(p_fournisseur), p_protocole, btrim(p_url), p_acces,
            case when p_acces = 'gcp' then null else v_cle end, p_delai_ms, btrim(p_motif),
            auth.uid())
    returning id into v_id;
  exception when check_violation or not_null_violation then
    raise exception 'refus.fournisseur_ia.acces' using errcode = 'check_violation';
  end;
  return (select to_jsonb(r) - 'decide_par' from plateforme.reglages_fournisseurs_ia r
           where r.id = v_id);
end
$function$;

revoke all on function plateforme.fournisseur_ia_regler(text, text, text, text, text, integer, text)
  from public, anon;
grant execute on function plateforme.fournisseur_ia_regler(text, text, text, text, text, integer, text)
  to authenticated;

create or replace function plateforme.zones_regler(
  p_rang smallint, p_fournisseur text, p_modele text, p_periode text, p_plafond numeric,
  p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_autre text;
  v_id uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_rang is null or p_rang not in (1, 2)
     or p_periode is null or p_periode not in ('jour', 'mois')
     or p_plafond is null or p_plafond < 0
     or coalesce(btrim(p_motif), '') = '' then
    raise exception 'refus.zones.saisie' using errcode = 'check_violation';
  end if;
  -- Un fournisseur que la tour n'a pas branché ne s'appellerait pas.
  if not exists (select 1 from app.fournisseurs_ia_en_vigueur() f
                  where f.fournisseur = btrim(p_fournisseur)) then
    raise exception 'refus.zones.fournisseur_inconnu' using errcode = 'check_violation';
  end if;
  -- R8 : un modèle sans tarif de lecture d'image en vigueur chez CE fournisseur s'appellerait
  -- sans que son coût s'inscrive — et aucun plafond ne mordrait sur lui.
  if not exists (select 1 from agents.model_pricing p
                  where p.provider = btrim(p_fournisseur) and p.model = btrim(p_modele)
                    and p.role = 'vision'
                    and p.effective_from <= current_date
                    and (p.effective_to is null or p.effective_to >= current_date)) then
    raise exception 'refus.zones.modele_sans_tarif' using errcode = 'check_violation';
  end if;
  -- Deux maillons, deux fournisseurs : un repli chez le même ne couvre ni sa panne, ni son budget.
  select r.fournisseur into v_autre
    from plateforme.reglages_zones r
   where r.rang <> p_rang
   order by r.decide_le desc, r.id desc
   limit 1;
  if v_autre = btrim(p_fournisseur) then
    raise exception 'refus.zones.meme_fournisseur' using errcode = 'check_violation';
  end if;

  insert into plateforme.reglages_zones
    (rang, fournisseur, modele, periode, plafond_usd, motif, decide_par)
  values (p_rang, btrim(p_fournisseur), btrim(p_modele), p_periode, p_plafond, btrim(p_motif),
          auth.uid())
  returning id into v_id;
  return (select to_jsonb(r) - 'decide_par' from plateforme.reglages_zones r where r.id = v_id);
end
$function$;

revoke all on function plateforme.zones_regler(smallint, text, text, text, numeric, text)
  from public, anon;
grant execute on function plateforme.zones_regler(smallint, text, text, text, numeric, text)
  to authenticated;

/*
 * Ce que la tour voit : la chaîne des zones et ses dépenses, les fournisseurs branchés (jamais
 * une clé : le nom de sa variable seulement), les modèles tarifés en lecture d'image chez eux,
 * et les dernières pannes des zones au journal (`malica.lecture.zones`).
 */
create or replace function plateforme.zones_etat()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'maillons', app.chaine_des_zones(),
    'fournisseurs', (
      select coalesce(jsonb_agg(to_jsonb(f) order by f.fournisseur), '[]'::jsonb)
        from app.fournisseurs_ia_en_vigueur() f),
    'modeles', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'fournisseur', m.provider, 'modele', m.model,
               'prix_entree', m.price_in_per_mtok, 'prix_sortie', m.price_out_per_mtok)
               order by m.provider, m.model), '[]'::jsonb)
        from (select distinct on (p.provider, p.model) p.provider, p.model,
                     p.price_in_per_mtok, p.price_out_per_mtok
                from agents.model_pricing p
                join plateforme.fournisseurs_ia f on f.code = p.provider
               where p.role = 'vision'
                 and p.effective_from <= current_date
                 and (p.effective_to is null or p.effective_to >= current_date)
               order by p.provider, p.model, p.effective_from desc) m),
    'pannes', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'le', b.created_at, 'modele', b.model, 'erreur', left(coalesce(b.error, ''), 200))
               order by b.created_at desc), '[]'::jsonb)
        from (select r.created_at, r.model, r.error
                from agents.agent_runs r
               where r.agent = 'malica.lecture.zones'
                 and r.status = 'error'
                 and r.created_at >= now() - interval '30 days'
               order by r.created_at desc
               limit 30) b));
end
$function$;

revoke all on function plateforme.zones_etat() from public, anon;
grant execute on function plateforme.zones_etat() to authenticated;

insert into observabilite.gestes (depot, methode, etape, geste, objet_type, objet_chemin, dossier_chemin)
values
  ('tour', 'reglerZones', 'reglage', 'plateforme.zones_regler', 'plateforme', null, null),
  ('tour', 'reglerFournisseurIa', 'reglage', 'plateforme.fournisseur_ia_regler', 'plateforme', null, null)
on conflict do nothing;

commit;
