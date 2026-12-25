-- ======================================================================
--  La question posée par un cabinet engagé sur le dossier de son client se compte.
--
--  CE QUI CLOCHAIT. Le même trou que la lecture (20261231681700). `conseil_budget_exiger` et
--  `conversations_ins` ouvrent « Demander à Malica » au cabinet engagé, sur le dossier du client ;
--  le modèle était payé, puis le journal refusait la ligne et l'appelant avalait ce refus. La
--  dépense n'existait nulle part, et le plafond du dossier ne pouvait pas l'arrêter.
--
--  CE QU'ON OUVRE, ET RIEN D'AUTRE. Le seul agent `malica.conseil`. Le conseil cité, l'assistant et
--  la question libre au corpus refusent un non-membre AVANT tout appel ; le procès-verbal se compte
--  chez le cabinet, qui en est membre ; `fabrique.generateur` se lance et se paie chez le client.
-- ======================================================================

begin;

drop policy agents_agent_runs_ins_lecture_engagee on agents.agent_runs;
create policy agents_agent_runs_ins_cabinet_engage on agents.agent_runs
  for insert to authenticated
  with check ((agent like 'malica.lecture.%' or agent like 'malica.carte%'
               or agent = 'malica.conseil')
              and tenant_id in (select app.engaged_orgs()));

CREATE OR REPLACE FUNCTION public.agents_run_log(p_tenant uuid, p_agent text, p_model text, p_role text, p_status text, p_latency_ms integer, p_tokens_in integer DEFAULT NULL::integer, p_tokens_out integer DEFAULT NULL::integer, p_piece uuid DEFAULT NULL::uuid, p_error text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_in app.money_t := 0;
  v_out app.money_t := 0;
  v_cost app.cout_modele_t := 0;
  v_sov boolean := false;
  v_id uuid;
begin
  if p_tenant not in (select app.member_orgs())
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
end $function$;

commit;
