-- =============================================================================
-- GOOGLE RÉPOND AUSSI DANS LA CONVERSATION.
--
-- Malica répond par Claude, par DeepSeek ou par Google,
-- avec les mêmes outils et la même garde. La chaîne de l'assistant ne rendait que les deux premiers.
--
-- Google y entre dès que la tour l'a réglé une fois à la désignation, comme les deux autres : le
-- dernier réglage de chaque fournisseur, son plafond et sa dépense. Aucun rang n'est posé ici, donc
-- rien ne change tant que la tour n'a pas choisi Google. L'ordre de la conversation reste Claude,
-- DeepSeek, puis Google (`assistant/agent.ts`).
--
-- Un fournisseur retiré ou qui ne parle plus `gemini` sort de la chaîne : l'assistant ne tombe pas
-- pour un troisième choix.
-- =============================================================================

create or replace function app.chaine_de_l_assistant()
returns jsonb
language sql stable security definer set search_path to ''
as $function$
  with derniers as (
    select distinct on (r.fournisseur) r.rang, r.fournisseur, r.modele, r.role, r.periode,
           r.plafond_usd
      from plateforme.reglages_designation r
      join app.fournisseurs_de_designation() d on d.fournisseur = r.fournisseur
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
$function$;
revoke all on function app.chaine_de_l_assistant() from public, anon, authenticated;
