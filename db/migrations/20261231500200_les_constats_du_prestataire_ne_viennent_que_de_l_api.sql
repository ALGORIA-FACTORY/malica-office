-- RC-3 (suite de 20261231398500) : un constat d'événement du prestataire ne vient que de l'API (ou de la tour).
--
-- Constat. `20261231398500` a fermé l'état « payé » (l'argent) : `public.paiement_inscrire` le refuse au
-- payeur (`refus.paiement.constat_reserve`) et `public.paiement_constat_de_l_api` (accordée à `malica_api`
-- seul) le pose. Restaient appelables par tout payeur authentifié, avec un jsonb libre :
--   - `public.paiement_signaler_anomalie` : écrit une ligne dans la file à régulariser que la tour lit (et
--     dont `paiement_trancher_anomalie` peut tirer un solde créditeur) sur la seule parole du payeur ;
--   - `public.paiement_inscrire(..., 'refuse', ...)` : un « refusé » est un constat d'événement que seul le
--     prestataire (donc l'API) peut dire.
-- Ni l'un ni l'autre ne fait entrer d'argent, mais ils polluent la file et la trace du paiement.
--
-- Ce que pose cette migration :
--   1. `paiement_signaler_anomalie` n'est plus accordée à `authenticated` mais à `malica_api` : la protection
--      est un PRIVILÈGE, pas une variable de session. L'API l'appelle après avoir quitté le rôle
--      d'application le temps du constat (les claims de la personne restent, `peut_payer` les relit) ;
--   2. `paiement_inscrire` refuse « refusé » hors API/tour (même clé que « payé ») ; la porte de service
--      `paiement_refus_de_l_api` (`malica_api` seul) le pose, par le même chemin et les mêmes contrôles
--      (référence d'un lien de CE prestataire pour CE paiement) ;
--   3. `paiement_inscrire` valide le contenu du lien que le payeur prépare : `lien_cree` n'admet aucun détail
--      libre (l'API n'en pose aucun). Le lien lui-même reste une porte du payeur (CGV acceptées, moyen
--      admis, hôte de la page autorisé par prestataire, référence exigée) : l'événement d'argent, lui, vient
--      de l'API. Le simulateur (aucun argent) est inchangé.
--
-- Limite dite : les gardes « payé » et « refusé » reposent sur une variable de session posée par la porte de
-- service. Relevé du 3 décembre 2026 : `/rpc` ne sert qu'un registre fermé de méthodes de dépôts ; aucune
-- n'exécute un SQL venu de l'appelant ni ne passe un nom choisi par lui à set_config (les claims du jeton se
-- posent sous le préfixe fixe `request.jwt.claim.`, jamais `malica.`) ; aucune fonction exécutable par
-- `authenticated` ne fait de set_config à nom variable ni d'EXECUTE dynamique. Ce n'est pas plus faible qu'un
-- privilège : la connexion de l'API a pour utilisateur de session `malica_api`, donc un SQL libre qui y
-- passerait pourrait aussi bien `reset role` et appeler les portes de service. La vraie frontière est
-- « aucun SQL libre derrière l'API » ; ces gardes en sont la défense en profondeur.

begin;

-- ---------------------------------------------------------------- 1. l'anomalie : un privilège
revoke all on function public.paiement_signaler_anomalie(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.paiement_signaler_anomalie(uuid, text, text, jsonb) to malica_api;
comment on function public.paiement_signaler_anomalie(uuid, text, text, jsonb) is
  'Constat d''une réponse incohérente du prestataire : porte de service de l''API (malica_api), jamais le payeur. RC-3.';

-- ---------------------------------------------------------------- 2 et 3. paiement_inscrire
do $mig$
declare
  v_def  text;
  v_neuf text;
begin
  v_def := pg_get_functiondef('public.paiement_inscrire(uuid,text,text,text,text,jsonb,text)'::regprocedure);
  v_neuf := replace(v_def,
    E'  -- Le lien se crée pour un moyen choisi,',
    E'  -- Un « refusé » est un constat du prestataire : il vient de l''API ou de la tour, jamais du payeur (RC-3).\n' ||
    E'  if p_etat = ''refuse''\n' ||
    E'     and coalesce(current_setting(''malica.constat_de_l_api'', true), '''') <> ''oui''\n' ||
    E'     and coalesce(current_setting(''malica.constat_par_la_tour'', true), '''') <> ''oui'' then\n' ||
    E'    raise exception ''refus.paiement.constat_reserve'' using errcode = ''42501'';\n' ||
    E'  end if;\n' ||
    E'  -- Le lien que prépare le payeur ne porte aucun détail libre : la référence et la page suffisent (RC-3).\n' ||
    E'  if p_etat = ''lien_cree'' and coalesce(p_detail, ''{}''::jsonb) <> ''{}''::jsonb then\n' ||
    E'    raise exception ''refus.saisie.mal_formee'' using errcode = ''22023'';\n' ||
    E'  end if;\n' ||
    E'  -- Le lien se crée pour un moyen choisi,');
  if v_neuf = v_def then raise exception 'paiement_inscrire : le point d''insertion est introuvable'; end if;
  execute v_neuf;
end
$mig$;

create function public.paiement_refus_de_l_api(
  p_paiement uuid, p_prestataire text, p_reference text, p_detail jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res jsonb;
begin
  perform set_config('malica.constat_de_l_api', 'oui', true);
  v_res := public.paiement_inscrire(p_paiement, 'refuse', p_prestataire, p_reference, null, p_detail, null);
  perform set_config('malica.constat_de_l_api', '', true);
  return v_res;
end $$;

revoke all on function public.paiement_refus_de_l_api(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.paiement_refus_de_l_api(uuid, text, text, jsonb) to malica_api;
comment on function public.paiement_refus_de_l_api(uuid, text, text, jsonb) is
  'Constat d''un refus du prestataire : porte de service de l''API (malica_api), après sa réponse. RC-3.';

commit;
