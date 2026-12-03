-- F-02 : un « payé » d'un prestataire qui fait entrer de l'argent ne se constate que par l'API, après la réponse
-- du prestataire, ou par la tour (`paiement_constater`).
--
-- `public.paiement_inscrire` est accordée à `authenticated` : le payeur lui-même pouvait inscrire « payé » sur sa
-- propre référence, avec le montant exact, sans que le prestataire ait rien encaissé : l'argent se « constatait »
-- sur la seule parole du payeur, et la facture naissait réglée. La base ne l'admet plus : pour un prestataire
-- `fait_entrer_argent`, l'état « payé » exige une déclaration de transaction que seule une porte de service
-- pose. Le lien et le refus restent ceux du payeur (rien n'y entre comme argent).
--
-- La porte de service, `public.paiement_constat_de_l_api`, n'est accordée qu'à `malica_api` (le rôle de
-- l'API, jamais aux rôles d'application) : l'API l'appelle après avoir interrogé le prestataire. Elle ne
-- remplace aucun contrôle : l'inscription passe toujours par `paiement_inscrire` (payeur, référence du lien,
-- montant encaissé, double paiement). Le simulateur (aucun argent) est inchangé.

begin;

do $mig$
declare
  v_def  text;
  v_neuf text;
begin
  v_def := pg_get_functiondef('public.paiement_inscrire(uuid,text,text,text,text,jsonb,text)'::regprocedure);
  v_neuf := replace(v_def,
    E'  -- Le lien se crée pour un moyen choisi,',
    E'  -- Un « payé » qui fait entrer de l''argent se constate par l''API (après la réponse du prestataire) ou par la\n' ||
    E'  -- tour : jamais sur la parole du payeur (F-02).\n' ||
    E'  if p_etat = ''paye'' and v_presta.fait_entrer_argent\n' ||
    E'     and coalesce(current_setting(''malica.constat_de_l_api'', true), '''') <> ''oui''\n' ||
    E'     and coalesce(current_setting(''malica.constat_par_la_tour'', true), '''') <> ''oui'' then\n' ||
    E'    raise exception ''refus.paiement.constat_reserve'' using errcode = ''42501'';\n' ||
    E'  end if;\n' ||
    E'  -- Le lien se crée pour un moyen choisi,');
  if v_neuf = v_def then raise exception 'paiement_inscrire : le point d''insertion est introuvable'; end if;
  execute v_neuf;
end
$mig$;

create function public.paiement_constat_de_l_api(
  p_paiement uuid, p_prestataire text, p_reference text, p_detail jsonb, p_moyen text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res jsonb;
begin
  perform set_config('malica.constat_de_l_api', 'oui', true);
  v_res := public.paiement_inscrire(p_paiement, 'paye', p_prestataire, p_reference, null, p_detail, p_moyen);
  perform set_config('malica.constat_de_l_api', '', true);
  return v_res;
end $$;

revoke all on function public.paiement_constat_de_l_api(uuid, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.paiement_constat_de_l_api(uuid, text, text, jsonb, text) to malica_api;
comment on function public.paiement_constat_de_l_api(uuid, text, text, jsonb, text) is
  'Constat d''un argent encaissé : porte de service de l''API (malica_api), appelée après la réponse du prestataire. F-02.';

commit;
