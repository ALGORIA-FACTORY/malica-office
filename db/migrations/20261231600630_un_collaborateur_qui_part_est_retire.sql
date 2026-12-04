-- Un collaborateur qui part est retiré de la comptabilité (recette famille F,
-- 3 décembre 2026, F-11).
--
-- CE QUI ÉTAIT FAUX. Une comptabilité ne pouvait pas retirer un collaborateur qui quitte le
-- cabinet : aucune porte, ni en base ni dans l'API. Le compte restait membre pour toujours,
-- réaffectable à tout moment. La société, elle, a déjà ses portes de sortie
-- (`siege_reprendre_sa_place`, `comptable_interne_retirer`).
--
-- CE QUE POSE CETTE MIGRATION. `public.cabinet_membre_retirer(p_cabinet, p_membre)`, le
-- pendant cabinet de ces portes, sans règle nouvelle :
--   - l'expert de la comptabilité seul retire (`refus.reserve.expert`) ;
--   - un collaborateur ou un assistant seulement : un expert ne se retire pas par ce geste
--     (`refus.equipe.expert_non_retirable`), la comptabilité garderait sinon des dossiers sans
--     expert ; le départ d'un expert reste une décision à prendre (corrections F, CEO) ;
--   - ses affectations actives s'éteignent (l'historique reste : `active = false`, comme
--     `collab_desaffecter`), l'adhésion part ; ses clés d'API partent avec elle
--     (`revoquer_les_cles_au_depart`) ; rien de ce qu'il a fait n'est effacé ;
--   - le journal d'audit de la comptabilité le dit (`equipe.membre_retire`).
-- Sans adhésion, `app.member_orgs()` ne rend plus la comptabilité : il ne lit plus aucun
-- dossier (`engaged_orgs`, `mes_archives` partent de là).
--
-- REJEU (R11) : `create or replace`. Aucune donnée écrite.

begin;

create or replace function public.cabinet_membre_retirer(p_cabinet uuid, p_membre uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_affectations integer;
begin
  if not exists (select 1 from identity.organizations o
                  where o.id = p_cabinet and o.kind = 'cabinet')
     or not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  select m.role into v_role
    from identity.memberships m
   where m.tenant_id = p_cabinet and m.user_id = p_membre
   for update;
  if v_role is null then
    raise exception 'refus.introuvable.membre' using errcode = '42501';
  end if;
  if v_role = 'expert' then
    raise exception 'refus.equipe.expert_non_retirable' using errcode = 'check_violation';
  end if;

  update collab.assignments
     set active = false
   where cabinet_tenant_id = p_cabinet and collaborator_id = p_membre and active;
  get diagnostics v_affectations = row_count;

  delete from identity.memberships
   where tenant_id = p_cabinet and user_id = p_membre;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_cabinet, auth.uid(), 'equipe.membre_retire', 'identity', 'memberships', p_membre,
          jsonb_build_object('role', v_role, 'affectations_eteintes', v_affectations));

  return jsonb_build_object('retire', true, 'affectations', v_affectations);
end
$$;

revoke all on function public.cabinet_membre_retirer(uuid, uuid) from public, anon;
grant execute on function public.cabinet_membre_retirer(uuid, uuid) to authenticated;

commit;
