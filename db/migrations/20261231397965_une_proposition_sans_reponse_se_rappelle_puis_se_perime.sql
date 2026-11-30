-- Une proposition d'accès sans réponse se rappelle, puis se périme (audit des silences S26, lot S1b, R8).
--
-- `facturation.acces` : une proposition « à répondre » restait ouverte indéfiniment (aucun délai) et
-- empêchait toute nouvelle proposition au même client (`refus.abonnement.deja_propose`). Maintenant :
--   1. deux délais datés en table : `acces.proposition_rappel_jours` et
--      `acces.proposition_peremption_jours` (politique d'exploitation ALGORIA, à confirmer) ;
--   2. un motif de fin nommé, `proposition_perimee` (table `ref.fin_motifs`) ;
--   3. `facturation.propositions_traiter()` : rappelle une fois (même notification que la proposition,
--      marquée « rappel »), puis périme au bout du second délai (état « termine », audit
--      `acces.perimee`). Appelée par le tour des relances (apps/api/src/relances/travailleur.ts).
-- Aucune facture, aucun avoir : pas d'argent en jeu.
-- _Gardé par_ apps/api/src/facturation/une-proposition-sans-reponse-se-rappelle.test.ts.

begin;

insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, x.code, x.valeur,
       'Politique d''exploitation ALGORIA (valeur à confirmer par le dirigeant)', date '2026-11-30'
  from ref.jurisdiction_packs p
 cross join (values ('acces.proposition_rappel_jours', 7),
                    ('acces.proposition_peremption_jours', 30)) as x(code, valeur)
 where p.jurisdiction = 'TN'
   and p.effective_from <= date '2026-11-30'
   and (p.effective_to is null or p.effective_to >= date '2026-11-30')
on conflict do nothing;

insert into ref.fin_motifs (code, libelle, sort_order, active)
values ('proposition_perimee', 'Proposition restée sans réponse', 90, true)
on conflict (code) do nothing;

create function facturation.propositions_traiter()
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_rappel integer;
  v_perime integer;
  r        record;
  v_rap    integer := 0;
  v_per    integer := 0;
begin
  select sp.value_num::integer into v_rappel from ref.socle_params sp
   where sp.code = 'acces.proposition_rappel_jours'
     and sp.valid_from <= current_date and (sp.valid_to is null or sp.valid_to >= current_date)
   order by sp.valid_from desc limit 1;
  select sp.value_num::integer into v_perime from ref.socle_params sp
   where sp.code = 'acces.proposition_peremption_jours'
     and sp.valid_from <= current_date and (sp.valid_to is null or sp.valid_to >= current_date)
   order by sp.valid_from desc limit 1;
  if v_rappel is null or v_perime is null then
    return jsonb_build_object('actives', false, 'rappelees', 0, 'perimees', 0);
  end if;

  -- La péremption d'abord : une proposition périmée ne reçoit pas de rappel.
  for r in
    select a.id, a.tenant_id, a.cabinet_tenant_id
      from facturation.acces a
     where a.statut = 'propose' and a.propose_le <= current_date - v_perime
     order by a.propose_le, a.id
       for update
  loop
    update facturation.acces
       set statut = 'termine',
           licence_id = (select lo.licence_id from facturation.licence_organisations lo
                          where lo.tenant_id = r.tenant_id),
           effet_du = current_date, effet_au = current_date, motif_fin = 'proposition_perimee'
     where id = r.id;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (r.tenant_id, coalesce(auth.uid(), (select a.propose_par from facturation.acces a where a.id = r.id)),
            'acces.perimee', 'facturation', 'acces', r.id,
            jsonb_build_object('cabinet', r.cabinet_tenant_id, 'delai_jours', v_perime));
    v_per := v_per + 1;
  end loop;

  for r in
    select a.id, a.tenant_id, a.cabinet_tenant_id, a.offre_code, a.propose_par
      from facturation.acces a
     where a.statut = 'propose' and a.propose_le <= current_date - v_rappel
       and not exists (select 1 from audit.event_log e
                        where e.object_id = a.id and e.action = 'acces.rappel')
     order by a.propose_le, a.id
  loop
    perform notif.emettre(
      r.tenant_id, 'acces.propose',
      jsonb_build_object('acces_id', r.id, 'offre', r.offre_code, 'rappel', true,
                         'cabinet', (select name from identity.organizations where id = r.cabinet_tenant_id)),
      null, 'rappel:' || r.id);
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (r.tenant_id, coalesce(auth.uid(), r.propose_par), 'acces.rappel', 'facturation', 'acces', r.id,
            jsonb_build_object('cabinet', r.cabinet_tenant_id, 'delai_jours', v_rappel));
    v_rap := v_rap + 1;
  end loop;

  return jsonb_build_object('actives', true, 'rappelees', v_rap, 'perimees', v_per);
end
$function$;
revoke all on function facturation.propositions_traiter() from public, anon, authenticated;
grant execute on function facturation.propositions_traiter() to malica_api;

commit;
