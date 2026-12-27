-- =============================================================================
-- GOOGLE RÉPOND AUSSI DANS LA CONVERSATION.
--
-- Malica répond par Claude, par DeepSeek ou par Google,
-- avec les mêmes outils et la même garde. La chaîne de l'assistant ne rendait que les deux premiers.
--
-- Le choix de la conversation est À PART de celui de la lecture des pièces. Un modèle réglé pour lire
-- ne répond pas pour autant : une question porte des données du dossier, et les envoyer à un
-- fournisseur de plus se décide. `fournisseurs_de_la_conversation` dit qui répond ; il vaut Claude et
-- DeepSeek, comme avant, donc rien ne change à la livraison. Google n'y entre que par
-- `plateforme.conversation_regler`, datée et motivée, avec le modèle et le plafond de son dernier
-- réglage. L'ordre reste Claude, DeepSeek, puis Google (`assistant/agent.ts`).
--
-- L'arrêt aussi compte : Google arrêté pour les pièces ne répond plus dans la conversation. Claude et
-- DeepSeek, eux, y répondent toujours quand leur lecture est arrêtée (`20261231699200`).
--
-- Un fournisseur retiré ou qui ne parle plus `gemini` sort de la chaîne : l'assistant ne tombe pas
-- pour un troisième choix.
-- =============================================================================

alter table plateforme.conseil_reglages
  add column if not exists fournisseurs_de_la_conversation text[] not null
    default array['anthropic', 'deepseek']
    check (cardinality(fournisseurs_de_la_conversation) > 0);
comment on column plateforme.conseil_reglages.fournisseurs_de_la_conversation is
  'Qui répond dans la conversation. À part de la lecture des pièces : un modèle réglé pour lire ne répond que s''il est ici.';

-- Chaque réglage reconduit ce qu'il ne change pas.
create or replace function plateforme.conseil_reglage_reconduit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_dernier plateforme.conseil_reglages;
begin
  select * into v_dernier from plateforme.conseil_reglages order by decide_le desc, id desc limit 1;
  if not found then return new; end if;
  if current_setting('malica.reglage_de_lecture', true) is distinct from 'oui' then
    new.liens_max := v_dernier.liens_max;
    new.caracteres_max := v_dernier.caracteres_max;
  end if;
  if current_setting('malica.reglage_de_conversation', true) is distinct from 'oui' then
    new.fournisseurs_de_la_conversation := v_dernier.fournisseurs_de_la_conversation;
  end if;
  return new;
end $$;
revoke all on function plateforme.conseil_reglage_reconduit() from public, anon;

create or replace function plateforme.conversation_regler(p_fournisseurs text[], p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_fournisseurs) x
              where x is null or x not in (select fournisseur from app.fournisseurs_de_designation())) then
    raise exception 'refus.designation.modele_sans_tarif' using errcode = '22023';
  end if;
  perform set_config('malica.reglage_de_conversation', 'oui', true);
  insert into plateforme.conseil_reglages
    (modele_courant, modele_difficile, longueur_difficile, mots_difficiles,
     corpus_distincts_difficile, passages_max, distance_max, distance_max_mots,
     sortie_max_jetons, fournisseurs_de_la_conversation, motif, decide_par)
  select g.modele_courant, g.modele_difficile, g.longueur_difficile, g.mots_difficiles,
         g.corpus_distincts_difficile, g.passages_max, g.distance_max, g.distance_max_mots,
         g.sortie_max_jetons, p_fournisseurs, p_motif, auth.uid()
    from plateforme.conseil_reglages g
   order by g.decide_le desc, g.id desc limit 1
  returning id into v_id;
  perform set_config('malica.reglage_de_conversation', '', true);
  return (select to_jsonb(g) - 'decide_par' from plateforme.conseil_reglages g where g.id = v_id);
end $$;
revoke all on function plateforme.conversation_regler(text[], text) from public, anon;
grant execute on function plateforme.conversation_regler(text[], text) to authenticated;

create or replace function app.chaine_de_l_assistant()
returns jsonb
language sql stable security definer set search_path to ''
as $function$
  with derniers as (
    select distinct on (r.fournisseur) r.rang, r.fournisseur, r.modele, r.role, r.periode,
           r.plafond_usd, r.en_marche
      from plateforme.reglages_designation r
      join app.fournisseurs_de_designation() d on d.fournisseur = r.fournisseur
     where r.fournisseur = any (
             (select g.fournisseurs_de_la_conversation from plateforme.conseil_reglages g
               order by g.decide_le desc, g.id desc limit 1)::text[])
     order by r.fournisseur, r.decide_le desc, r.id desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'rang', e.rang, 'fournisseur', e.fournisseur, 'modele', e.modele, 'role', e.role,
           'periode', e.periode, 'plafond', e.plafond_usd, 'depense', d.depense,
           'epuise', d.depense >= e.plafond_usd,
           'protocole', f.protocole, 'url', replace(f.url, '{modele}', e.modele),
           'acces', f.acces, 'cle_env', f.cle_env, 'delai_ms', f.delai_ms)
           order by e.fournisseur), '[]'::jsonb)
    from derniers e
    left join app.fournisseurs_ia_en_vigueur() f on f.fournisseur = e.fournisseur
    cross join lateral (select app.depense_du_fournisseur(e.fournisseur, e.periode) as depense) d
   where e.fournisseur in ('anthropic', 'deepseek') or e.en_marche
$function$;
revoke all on function app.chaine_de_l_assistant() from public, anon, authenticated;
