-- ======================================================================
--  Ce que coûte l'IA se compte sans trou (26 décembre 2026).
--
--  CE QUI CLOCHAIT. Trois dépenses échappaient au journal des agents, donc aux plafonds :
--   1. la carte fiscale lue AVANT que son dossier existe : le journal exigeait un dossier ;
--   2. l'appel coupé par un délai : le fournisseur ne dit pas ce qu'il facture, la ligne valait
--      zéro ;
--   3. la recherche sur internet de l'assistant, facturée à l'unité EN PLUS des jetons.
--
--  CE QUI CHANGE.
--   1. `agent_runs.tenant_id` devient facultatif, pour le seul agent de la carte. La ligne porte
--      la personne (`created_by`) ; elle compte dans le plafond du fournisseur.
--   2. Une ligne dite « coupée » prend, pour chaque compte de jetons que le fournisseur n'a pas
--      dit, la moyenne des derniers appels aboutis du même modèle et du même rôle (du même organe
--      d'abord). Elle est marquée `estime` : c'est une mesure de prudence, pas une facture. Sans
--      aucun appel abouti à moyenner, elle vaut zéro et reste marquée.
--   3. La recherche a son tarif et son rôle. Prix public d'Anthropic, lu le 26 décembre 2026 sur
--      platform.claude.com/docs/en/about-claude/pricing : 10 USD les 1 000 recherches, une
--      recherche en erreur n'est pas facturée. Le tarif se lit par million d'unités comme les
--      autres : l'unité est ici la recherche, et `tokens_in` en porte le nombre.
--
--  _Gardé par_ apps/api/src/ce-que-coute-l-ia-se-compte-sans-trou.test.ts.
-- ======================================================================

begin;

alter table agents.agent_runs
  alter column tenant_id drop not null,
  add column role text,
  add column estime boolean not null default false,
  add constraint agent_runs_dossier_sauf_carte
    check (tenant_id is not null or (agent like 'malica.carte%' and piece_id is null));

comment on column agents.agent_runs.role is
  'Le rôle tarifé (`agents.model_pricing.role`) ; nul avant le 26 décembre 2026.';
comment on column agents.agent_runs.estime is
  'Vrai quand l''appel a été coupé et que ses jetons sont une moyenne, pas un compte du fournisseur.';

create index agent_runs_moyenne_idx on agents.agent_runs (model, role, created_at desc)
  where status <> 'error' and not estime;

create policy agents_agent_runs_ins_carte_sans_dossier on agents.agent_runs
  for insert to authenticated
  with check (tenant_id is null and agent like 'malica.carte%' and created_by = (select auth.uid()));
create policy agents_agent_runs_sel_carte_sans_dossier on agents.agent_runs
  for select to authenticated
  using (tenant_id is null and created_by = (select auth.uid()));

create or replace view public.agent_runs_v with (security_invoker = true) as
  select id, tenant_id, piece_id, agent, model, sovereign, cost, latency_ms, tokens_in, tokens_out,
         status, error, created_by, created_at, role, estime
    from agents.agent_runs;

-- ------------------------------------------------ le tarif de la recherche

alter table agents.model_pricing drop constraint model_pricing_role_check;
alter table agents.model_pricing add constraint model_pricing_role_check
  check (role in ('reasoner', 'chat', 'vision', 'cache', 'cache_ecriture', 'embedding', 'recette',
                  'generateur', 'sudoku', 'recherche_web'));

insert into agents.model_pricing
  (provider, model, role, price_in_per_mtok, price_out_per_mtok, currency, sovereign, effective_from)
values ('anthropic', 'web_search', 'recherche_web', 10000, 0, 'USD', false, date '2026-12-01');

-- ------------------------------------------------ la moyenne d'un appel

-- Lit au-delà du dossier appelant : une moyenne de jetons ne dit rien de personne. Réservée à la
-- porte du journal.
create function app.moyenne_d_un_appel(p_agent text, p_model text, p_role text)
returns table (entree integer, sortie integer)
language sql stable security definer set search_path to '' as $$
  -- L'organe sans ce que le journal ajoute aux appels perdus ou écartés.
  with o as (select regexp_replace(p_agent, '\.(perdu|ecartee)$', '') as organe),
  derniers as (
    select r.tokens_in, r.tokens_out, r.agent = o.organe as du_meme_organe
      from agents.agent_runs r, o
     where r.model = p_model and r.role = p_role and r.status <> 'error' and not r.estime
       and r.tokens_in is not null
     order by r.created_at desc limit 200
  )
  select coalesce(round(avg(d.tokens_in) filter (where d.du_meme_organe)), round(avg(d.tokens_in)))::integer,
         coalesce(round(avg(d.tokens_out) filter (where d.du_meme_organe)), round(avg(d.tokens_out)))::integer
    from derniers d
$$;
revoke all on function app.moyenne_d_un_appel(text, text, text) from public, anon, authenticated;
grant execute on function app.moyenne_d_un_appel(text, text, text) to portier;

-- ------------------------------------------------ la porte du journal

drop function public.agents_run_log(uuid, text, text, text, text, integer, integer, integer, uuid, text);
create function public.agents_run_log(
  p_tenant uuid, p_agent text, p_model text, p_role text, p_status text, p_latency_ms integer,
  p_tokens_in integer default null, p_tokens_out integer default null, p_piece uuid default null,
  p_error text default null, p_coupe boolean default false)
returns uuid
language plpgsql security definer set search_path to '' as $$
declare
  v_in app.money_t := 0;
  v_out app.money_t := 0;
  v_sov boolean := false;
  v_entree integer := p_tokens_in;
  v_sortie integer := p_tokens_out;
  v_estime boolean := coalesce(p_coupe, false) and (p_tokens_in is null or p_tokens_out is null);
  v_id uuid;
begin
  if p_tenant is null then
    -- La carte se lit avant que son dossier existe ; rien d'autre ne se paie sans dossier.
    if p_agent not like 'malica.carte%' or p_piece is not null or auth.uid() is null then
      raise exception 'refus.geste.non_permis' using errcode = '42501';
    end if;
  elsif p_tenant not in (select app.member_orgs())
     -- La lecture ou la question d'un cabinet engagé se paie : elle se compte chez son client.
     and not ((p_agent like 'malica.lecture.%' or p_agent like 'malica.carte%'
               or p_agent = 'malica.conseil')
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

  if v_estime then
    select coalesce(p_tokens_in, m.entree), coalesce(p_tokens_out, m.sortie)
      into v_entree, v_sortie
      from app.moyenne_d_un_appel(p_agent, p_model, p_role) m;
  end if;

  insert into agents.agent_runs (tenant_id, piece_id, agent, model, role, sovereign, cost,
                                latency_ms, tokens_in, tokens_out, status, error, estime)
  values (p_tenant, p_piece, p_agent, p_model, p_role, v_sov,
          round((coalesce(v_entree, 0)::numeric / 1000000) * v_in
              + (coalesce(v_sortie, 0)::numeric / 1000000) * v_out, 8),
          greatest(coalesce(p_latency_ms, 0), 0), v_entree, v_sortie,
          p_status, p_error, v_estime)
  returning id into v_id;

  return v_id;
end $$;
revoke all on function public.agents_run_log(uuid, text, text, text, text, integer, integer, integer, uuid, text, boolean) from public, anon;
grant execute on function public.agents_run_log(uuid, text, text, text, text, integer, integer, integer, uuid, text, boolean) to authenticated;
alter function public.agents_run_log(uuid, text, text, text, text, integer, integer, integer, uuid, text, boolean) owner to portier;

-- ------------------------------------------------ l'assistant connaît ce tarif

-- Le dossier voit le coût d'une réponse : la recherche doit y figurer.
do $$
declare
  v_def text := pg_get_functiondef('public.assistant_configuration()'::regprocedure);
  v_avant constant text := 'where p.model in (r.modele_courant, r.modele_difficile)';
  v_apres constant text := 'where (p.model in (r.modele_courant, r.modele_difficile) or p.role = ''recherche_web'')';
begin
  if position(v_avant in v_def) = 0 then
    raise exception 'assistant_configuration n''a plus la forme attendue';
  end if;
  execute replace(v_def, v_avant, v_apres);
end $$;

commit;
