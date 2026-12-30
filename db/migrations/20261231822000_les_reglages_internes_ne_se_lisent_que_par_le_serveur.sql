-- Les réglages internes de Malica ne se lisent que par le serveur.
--
-- La consigne du conseil et ses tarifs, la dépense du mois et son plafond, le débit et le mode de
-- relecture sont lus par le serveur avant d'appeler un modèle. Aucun écran ne les demande. Leurs
-- voisines (`assistant_configuration`, `assistant_chaine`) exigent déjà la marque du serveur ; ces
-- quatre-là l'exigent à leur tour, par une seule garde nommée.
--
-- Chaque corps est celui en vigueur, sans autre changement que la garde.

begin;

create or replace function app.exiger_le_serveur()
returns void
language plpgsql
stable
set search_path to ''
as $function$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
end
$function$;

comment on function app.exiger_le_serveur() is
  'Refuse un appel que le serveur ne conduit pas lui-même (`malica.origine`) : la garde des lectures internes.';
revoke all on function app.exiger_le_serveur() from public, anon;
grant execute on function app.exiger_le_serveur() to authenticated;

CREATE OR REPLACE FUNCTION public.conseil_cite_configuration()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform app.exiger_le_serveur();
  return (
    with c as (
      select k.id, k.texte, k.decide_le from plateforme.conseil_consignes k
       order by k.decide_le desc, k.id desc limit 1
    ), r as (
      select to_jsonb(g) - 'decide_par' as j, g.modele_courant, g.modele_difficile
        from plateforme.conseil_reglages g
       order by g.decide_le desc, g.id desc limit 1
    )
    select jsonb_build_object(
      'consigne', (select jsonb_build_object('id', c.id, 'texte', c.texte, 'decide_le', c.decide_le) from c),
      'reglage', (select r.j from r),
      -- Les tarifs en vigueur des deux modèles, par rôle : le coût d'une réponse
      -- se lit ici, jamais dans le code (R8).
      'tarifs', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'model', p.model, 'role', p.role,
                 'in', p.price_in_per_mtok, 'out', p.price_out_per_mtok)
               order by p.model, p.role)
          from agents.model_pricing p, r
         where p.model in (r.modele_courant, r.modele_difficile)
           and p.effective_from <= current_date
           and (p.effective_to is null or p.effective_to > current_date)), '[]'::jsonb),
      -- La hiérarchie des sources : un texte de référence stable, mis en cache
      -- avec la consigne.
      'sources', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'code', s.code, 'libelle', s.libelle, 'autorite', s.autorite,
                 'opposable_a', array_to_string(s.opposable_a, ', '), 'fondement', s.fondement)
               order by s.code)
          from legal.sources s), '[]'::jsonb)));
end
$function$;

CREATE OR REPLACE FUNCTION public.conseil_budget_exiger(p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plafond numeric;
  v_depense numeric;
begin
  perform app.exiger_le_serveur();
  if p_tenant not in (select app.member_orgs())
     and p_tenant not in (select app.engaged_orgs())
     and not app.is_platform() then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  v_plafond := app.plafond_ia_de(p_tenant);
  v_depense := app.depense_ia_du_mois(p_tenant);
  if v_depense >= v_plafond then
    raise exception 'refus.conseil.plafond'
      using errcode = '22023', hint = 'ia.plafond_atteint';
  end if;
  return jsonb_build_object('depense', v_depense, 'plafond', v_plafond);
end
$function$;

CREATE OR REPLACE FUNCTION public.assistant_debit_exiger()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_minute integer;
  v_jour   integer;
  v_pose   integer;
begin
  perform app.exiger_le_serveur();
  if auth.uid() is null then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  select r.par_minute, r.par_jour into v_minute, v_jour from app.assistant_debit_regle() r;
  if v_minute is null then
    -- R4 : aucun repli implicite. Sans réglage, on le dit.
    raise exception 'refus.assistant.debit_absent' using errcode = '22023';
  end if;
  select count(*) into v_pose
    from agents.assistant_questions q
   where q.user_id = auth.uid()
     and q.created_at > now() - interval '1 day';
  if v_pose >= v_jour then
    raise exception 'refus.assistant.quota_du_jour' using errcode = '22023';
  end if;
  insert into agents.assistant_questions (user_id) values (auth.uid());
  return jsonb_build_object('parMinute', v_minute, 'parJour', v_jour, 'duJour', v_pose);
end
$function$;

CREATE OR REPLACE FUNCTION public.conseil_relecture()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform app.exiger_le_serveur();
  return coalesce(
    (select l.mode from plateforme.assistant_relectures l
      order by l.decide_le desc, l.id desc limit 1),
    'retenir');
end
$function$;

commit;
