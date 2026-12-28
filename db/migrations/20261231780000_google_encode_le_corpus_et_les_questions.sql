-- =============================================================================
-- GOOGLE ENCODE LE CORPUS ET LES QUESTIONS.
--
-- Décision du dirigeant du 28 décembre 2026 : la recherche par le sens passe de Qwen à Google.
-- Qwen a bloqué la clé le même jour : plus aucune empreinte ne sortait, et la recherche ne
-- trouvait plus que par les mots.
--
-- ============================================================ DEUX ESPACES
--
-- Une empreinte n'a de sens qu'à côté d'empreintes du MÊME modèle. À la mise en ligne, les
-- fragments portent encore celles de Qwen ; `db/corpus/vectoriser.mjs` les refait une à une. Rien
-- n'est effacé ici : `app.espace_du_corpus()` dit quelles empreintes appartiennent au modèle en
-- vigueur. Tant qu'il en reste une d'un autre modèle, la recherche se fait par les mots et les
-- liens, comme aujourd'hui ; le sens revient quand la dernière est refaite.
--
-- ============================================================== LE MODÈLE
--
-- `gemini-embedding-001` : 2 048 jetons par texte, dimension réductible à celle de la colonne
-- (1 024). Tarif de 0,15 USD par million de jetons, relevé le 28 décembre 2026 dans la liste
-- publique de LiteLLM, qui cite la page de Google ; la page elle-même n'a pas pu être lue.
--
-- L'adresse est celle d'une région européenne : ce modèle ne se sert pas par l'adresse multi-région
-- « eu » du lecteur de pièces (page « Data residency » de Google, lue le 28 décembre 2026).
--
-- ============================================================ LE RÉGLAGE
--
-- `plateforme.reglages_encodeur` : l'adresse et le délai, en ajout seul, la dernière décision vaut.
-- À part des fournisseurs de la lecture (`plateforme.reglages_fournisseurs_ia`) : un encodeur ne
-- lit ni ne répond, et la tour ne doit pas le proposer pour cela.
--
-- REJEU (R11) : dates en littéral, `if not exists`, `create or replace`, semences gardées.
-- =============================================================================

insert into agents.model_pricing
  (provider, model, role, price_in_per_mtok, price_out_per_mtok, currency, sovereign, effective_from)
values ('vertex-eu', 'gemini-embedding-001', 'embedding', 0.150, 0.000, 'USD', false,
        date '2026-12-28')
on conflict (provider, model, role, effective_from) do nothing;

create table if not exists plateforme.reglages_encodeur (
  id          uuid primary key default gen_random_uuid(),
  -- Le jeton de la machine ne part que vers Google ; le serveur refait le contrôle.
  url         text not null check (url ~ '^https://([a-z0-9-]+\.)*googleapis\.com/'),
  delai_ms    integer not null check (delai_ms between 1000 and 600000),
  motif       text not null check (length(btrim(motif)) > 0),
  decide_par  uuid,
  decide_le   timestamptz not null default clock_timestamp()
);
comment on table plateforme.reglages_encodeur is
  'Comment appeler l''encodeur du corpus : adresse et délai. La dernière décision vaut ; rien ne se '
  'réécrit. Le modèle est celui de `agents.model_pricing` au rôle « embedding ».';
create index if not exists reglages_encodeur_idx
  on plateforme.reglages_encodeur (decide_le desc);

alter table plateforme.reglages_encodeur enable row level security;
revoke all on table plateforme.reglages_encodeur from public, anon;
grant select on table plateforme.reglages_encodeur to authenticated;
drop policy if exists reglages_encodeur_lire on plateforme.reglages_encodeur;
create policy reglages_encodeur_lire on plateforme.reglages_encodeur
  for select to authenticated using ((select app.is_platform()));
drop trigger if exists reglages_encodeur_ne_se_reecrivent_pas on plateforme.reglages_encodeur;
create trigger reglages_encodeur_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_encodeur
  for each row execute function app.deny_mutation();

insert into plateforme.reglages_encodeur (url, delai_ms, motif, decide_le)
select 'https://europe-west4-aiplatform.googleapis.com/v1/projects/malica-lecture/locations/europe-west4/publishers/google/models/{modele}:predict',
       12000,
       'Décision du dirigeant du 28 décembre 2026 : Google encode le corpus et les questions, à la place de Qwen.',
       timestamptz '2026-12-28 12:08:54+00'
 where not exists (select 1 from plateforme.reglages_encodeur);

-- L'encodeur en vigueur : le modèle tarifé, son adresse, et la dimension de la colonne elle-même.
-- Une seule lecture pour le script qui encode le corpus et pour le serveur qui encode la question.
create or replace function app.encodeur_du_corpus()
returns table (pricing_id uuid, provider text, model text, price_in_per_mtok numeric,
               currency text, sovereign boolean, dimensions integer, url text, delai_ms integer)
language sql stable security definer set search_path to ''
as $function$
  select p.id, p.provider, p.model, p.price_in_per_mtok, p.currency::text, p.sovereign,
         (select a.atttypmod from pg_catalog.pg_attribute a
           where a.attrelid = 'legal.chunks'::regclass and a.attname = 'embedding'),
         replace(r.url, '{modele}', p.model), r.delai_ms
    from (select * from agents.model_pricing m
           where m.role = 'embedding' and m.effective_from <= current_date
             and (m.effective_to is null or m.effective_to > current_date)
           order by m.effective_from desc limit 1) p
    cross join (select * from plateforme.reglages_encodeur e
                 order by e.decide_le desc, e.id desc limit 1) r
$function$;
revoke all on function app.encodeur_du_corpus() from public, anon, authenticated;

-- Les lignes de tarif du modèle en vigueur : une empreinte qui en porte une est dans l'espace de
-- la question. Un nouveau prix du même modèle ne change pas d'espace.
create or replace function app.espace_du_corpus()
returns setof uuid
language sql stable security definer set search_path to ''
as $function$
  select p.id from agents.model_pricing p
   where p.role = 'embedding' and p.model = (select e.model from app.encodeur_du_corpus() e)
$function$;
revoke all on function app.espace_du_corpus() from public, anon;
grant execute on function app.espace_du_corpus() to authenticated;

create or replace function public.corpus_encodeur()
returns jsonb
language plpgsql stable security definer set search_path to ''
as $function$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  return (select jsonb_build_object('model', e.model, 'dimensions', e.dimensions, 'url', e.url,
                                    'delaiMs', e.delai_ms)
            from app.encodeur_du_corpus() e);
end
$function$;
revoke all on function public.corpus_encodeur() from public, anon;
grant execute on function public.corpus_encodeur() to authenticated;
