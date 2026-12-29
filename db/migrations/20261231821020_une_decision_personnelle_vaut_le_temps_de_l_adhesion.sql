-- ======================================================================
--  Une décision personnelle vaut le temps de l'adhésion (29 décembre 2026).
--
--  CE QUI CLOCHAIT. `identity.droits_regles` garde toutes les décisions, en ajout seul. Celles
--  prises pour une personne partie valaient encore à son retour, quel que soit son nouveau rôle.
--
--  CE QUI CHANGE. Une décision prise pour un membre ne fait foi que si elle suit son entrée : la
--  vue `identity.decisions_des_membres_v` ne rend que celles-là, et les deux lecteurs s'y tiennent
--  (`app.orgs_avec_droit_de`, qui garde les portes, et `acces.droitsDuCabinet`, qui l'affiche).
--  La règle se lit sur la date d'entrée : elle vaut pour tout ce qui met fin à une adhésion (le
--  retrait d'un collaborateur, d'un comptable interne, la reprise d'une place) et pour les
--  personnes déjà parties, sans réécrire l'historique. Les décisions d'un rôle ne changent pas.
--
--  Corps repris de la définition en vigueur. Idempotent, aucune donnée écrite.
--
--  _Gardé par_ apps/api/src/une-decision-personnelle-part-avec-la-personne.test.ts.
-- ======================================================================

begin;

create or replace view identity.decisions_des_membres_v with (security_invoker = true) as
  select r.id, r.tenant_id, r.membre, r.droit, r.accorde, r.decide_le
    from identity.droits_regles r
    join identity.memberships m
      on m.tenant_id = r.tenant_id and m.user_id = r.membre
   where r.decide_le >= m.created_at;

comment on view identity.decisions_des_membres_v is
  'Les décisions prises pour un membre depuis son entrée : celles d''un passage précédent ne valent plus.';

revoke all on identity.decisions_des_membres_v from public, anon;
grant select on identity.decisions_des_membres_v to authenticated;

CREATE OR REPLACE FUNCTION app.orgs_avec_droit_de(p_personne uuid, p_droit text)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_reglable boolean;
begin
  select d.reglable into v_reglable from ref.droits d where d.code = p_droit;

  if not coalesce(v_reglable, false) then
    return query
    select m.tenant_id
      from app.adhesions_de(p_personne) m
      join identity.organizations o on o.id = m.tenant_id
      join ref.droits_des_roles d
        on d.org_kind = o.kind and d.role = m.role and d.droit = p_droit
       and d.valid_from <= current_date
       and (d.valid_to is null or d.valid_to > current_date);
    return;
  end if;

  -- Réglable : la décision du cabinet, sinon le référentiel. Le rôle qui a l'accès total (le
  -- responsable, le dirigeant) et l'accès total de la Tour gardent le référentiel seul.
  return query
  select m.tenant_id
    from app.adhesions_de(p_personne) m
    join identity.organizations o on o.id = m.tenant_id
    join ref.types_d_organisation t on t.code = o.kind
   where coalesce(
           case when not m.par_acces_total and m.role is distinct from t.role_d_acces_total then
             coalesce(
               (select r.accorde from identity.decisions_des_membres_v r
                 where r.tenant_id = m.tenant_id and r.droit = p_droit
                   and r.membre = p_personne
                 order by r.decide_le desc limit 1),
               (select r.accorde from identity.droits_regles r
                 where r.tenant_id = m.tenant_id and r.droit = p_droit
                   and r.role = m.role
                 order by r.decide_le desc limit 1))
           end,
           exists (select 1 from ref.droits_des_roles d
                    where d.org_kind = o.kind and d.role = m.role and d.droit = p_droit
                      and d.valid_from <= current_date
                      and (d.valid_to is null or d.valid_to > current_date)));
end
$function$;

commit;
