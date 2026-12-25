-- ======================================================================
--  Un plafond de dépense arrête aussi ce que la lecture envoie.
--
--  POURQUOI. Une photo partait chez le modèle de vision sans qu'aucun plafond
--  soit regardé : un plafond arrêté à zéro, ou atteint, ne bornait que le
--  conseil et la désignation. La lecture continue sans envoi, avec le lecteur
--  local et le moteur ; ce qu'ils ne prouvent pas reste à vérifier.
--
--  LA RÈGLE, appliquée au seul point que la lecture consulte
--  (`public.lecture_envoi_externe`) :
--    - le plafond par organisation arrêté à ZÉRO (`plateforme.reglages_ia`), ou
--      TOUS les rangs de la désignation à zéro : rien ne part ;
--    - le plafond du mois ATTEINT par l'organisation : plus aucune image ne part.
--      Le texte garde ses propres plafonds, ceux de la chaîne de désignation.
--
--  CE QUI NE COUPE RIEN : un plafond absent, et le zéro de
--  `agents.budgets.monthly_cost_cap`, qui est le défaut de la colonne et veut
--  dire « non réglé » (`app.plafond_ia_de` le lit déjà ainsi). Aucun plafond ne
--  change ici.
--
--  LA DÉPENSE SE COMPTE D'ABORD. L'expert d'un cabinet engagé peut lancer la
--  lecture d'une pièce de son client et lire sa carte fiscale ; le journal
--  refusait la ligne, faute d'appartenance : l'appel était payé et n'entrait
--  dans aucun plafond. Le journal accepte donc, d'un cabinet engagé, les
--  dépenses de LECTURE seulement, écrites par le serveur. Une génération de
--  recette reste refusée : elle s'exécute et se paie chez le client.
-- ======================================================================

begin;

create policy agents_agent_runs_ins_lecture_engagee on agents.agent_runs
  for insert to authenticated
  with check ((agent like 'malica.lecture.%' or agent like 'malica.carte%')
              and tenant_id in (select app.engaged_orgs()));

create or replace function public.agents_run_log(
  p_tenant uuid, p_agent text, p_model text, p_role text, p_status text, p_latency_ms integer,
  p_tokens_in integer default null, p_tokens_out integer default null,
  p_piece uuid default null, p_error text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in app.money_t := 0;
  v_out app.money_t := 0;
  v_cost app.cout_modele_t := 0;
  v_sov boolean := false;
  v_id uuid;
begin
  if p_tenant not in (select app.member_orgs())
     -- La lecture lancée par un cabinet engagé se paie : elle se compte chez son client.
     and not ((p_agent like 'malica.lecture.%' or p_agent like 'malica.carte%')
              and p_tenant in (select app.engaged_orgs())
              and (p_piece is null or exists (
                    select 1 from capture.pieces c where c.id = p_piece and c.tenant_id = p_tenant)))
  then
    raise exception 'refus.geste.non_permis' using errcode = '42501';
  end if;

  select price_in_per_mtok, price_out_per_mtok, sovereign
    into v_in, v_out, v_sov
    from agents.model_pricing
   where model = p_model and role = p_role
     and effective_from <= current_date
     and (effective_to is null or effective_to >= current_date)
   order by effective_from desc
   limit 1;

  if v_in is null then
    raise exception '%', app.refus_avec_valeurs('refus.ia.tarif_absent', 'modele', (p_model)::text, 'role', (p_role)::text)
      using errcode = 'check_violation';
  end if;

  v_cost := round(
    (coalesce(p_tokens_in, 0)::numeric / 1000000) * v_in
  + (coalesce(p_tokens_out, 0)::numeric / 1000000) * v_out, 8);

  insert into agents.agent_runs (tenant_id, piece_id, agent, model, sovereign, cost,
                                latency_ms, tokens_in, tokens_out, status, error)
  values (p_tenant, p_piece, p_agent, p_model, v_sov, v_cost,
          greatest(coalesce(p_latency_ms, 0), 0), p_tokens_in, p_tokens_out,
          p_status, p_error)
  returning id into v_id;

  return v_id;
end $$;

/* L'organisation a-t-elle dépensé son plafond du mois ? Un plafond absent n'est jamais atteint. */
create function app.plafond_ia_atteint(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from plateforme.reglages_ia)
     and app.depense_ia_du_mois(p_tenant) >= app.plafond_ia_de(p_tenant)
$$;
revoke all on function app.plafond_ia_atteint(uuid) from public, anon, authenticated;

/* Le niveau réglé, ramené à ce que les plafonds laissent partir. */
create function app.envoi_sous_les_plafonds(p_tenant uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with rangs as (
    select distinct on (r.rang) r.plafond_usd
      from plateforme.reglages_designation r
     order by r.rang, r.decide_le desc, r.id desc
  )
  select case
    when (select r.plafond_usd_par_org_mois from plateforme.reglages_ia r
           order by r.decide_le desc, r.id desc limit 1) = 0
      or (select bool_and(plafond_usd = 0) from rangs)
      then 'aucun'
    when n.niveau = 'texte_et_image' and p_tenant is not null and app.plafond_ia_atteint(p_tenant)
      then 'texte'
    else n.niveau
  end
  from (select app.envoi_de_la_lecture(p_tenant) as niveau) n
$$;
revoke all on function app.envoi_sous_les_plafonds(uuid) from public, anon, authenticated;

create or replace function public.lecture_envoi_externe(p_tenant uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  if p_tenant is not null then
    return app.envoi_sous_les_plafonds(p_tenant);
  end if;
  return (
    select n.niveau
      from (select app.envoi_sous_les_plafonds(null) as niveau
            union all
            select app.envoi_sous_les_plafonds(o.id) from app.member_orgs() as o(id)) n
     order by array_position(array['aucun', 'texte', 'texte_et_image'], n.niveau)
     limit 1);
end
$$;

/* Les organisations dont le plafond du mois est atteint : la tour le montre sous le réglage. */
create function plateforme.plafonds_ia_atteints()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(o.name order by o.name), '[]'::jsonb)
      from identity.organizations o
     where o.archived_at is null
       and exists (select 1 from agents.agent_runs r
                    where r.tenant_id = o.id and r.created_at >= date_trunc('month', now()))
       and app.plafond_ia_atteint(o.id));
end
$$;
revoke all on function plateforme.plafonds_ia_atteints() from public, anon;
grant execute on function plateforme.plafonds_ia_atteints() to authenticated;

commit;
