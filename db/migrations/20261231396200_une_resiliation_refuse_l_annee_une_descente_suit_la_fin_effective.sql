-- Une résiliation programmée refuse l'année (D12) ; une descente programmée suit la fin effective.
--
-- 1. `annuel_souscrire` : l'année est une montée (la période repart pour douze mois). D12 refuse toute
--    montée tant qu'une résiliation est programmée ; l'année échappait à ce refus et la licence se
--    serait fermée au milieu de l'année payée. Refus nommé `refus.annuel.resiliation_programmee`.
-- 2. Une période qui en remplace une autre (montée, année, place, société) déplace la fin effective :
--    la descente programmée prend effet à CETTE fin, pas à celle de la période remplacée (sinon
--    l'offre changerait en pleine période, ou l'année la refuserait). Le trigger recale la date,
--    laisse une trace d'audit, et ne touche jamais une descente déjà traitée.

CREATE OR REPLACE FUNCTION public.annuel_souscrire(p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_etat    jsonb := public.mon_annuel(p_tenant);
  v_licence uuid;
  v_devis   jsonb;
  v_res     jsonb;
  v_jour    date := case when exists (select 1 from facturation.emetteurs em where em.valide_des <= plateforme.jour_de_la_plateforme())
                         then plateforme.jour_de_la_plateforme() end;
  v_offre   text;
begin
  -- T8 : la licence du titulaire, sans hasard ; titulaire de plusieurs, il dit laquelle (21000).
  v_licence := facturation.ma_licence(p_tenant);
  if v_licence is null
     or not facturation.titulaire_de(v_licence)
     or not exists (select 1 from facturation.licence_organisations lo
                     where lo.licence_id = v_licence
                       and app.has_org_role(lo.tenant_id, array['dirigeant'])) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if v_etat -> 'en_cours' <> 'null'::jsonb then
    raise exception '%', app.refus_avec_valeurs('refus.annuel.ferme', 'motif', 'deja_engage') using errcode = 'check_violation';
  end if;
  if v_etat ->> 'ferme' is not null then
    raise exception '%', app.refus_avec_valeurs('refus.annuel.ferme', 'motif', (v_etat ->> 'ferme')::text) using errcode = 'check_violation';
  end if;
  if not plateforme.facturation_auto_ouverte('pme') then
    raise exception 'refus.forfait.perimetre_coupe' using errcode = 'check_violation';
  end if;

  -- D12 : une résiliation programmée refuse l'année, qui la contredirait (la licence se fermerait
  -- au milieu de l'année qui vient d'être payée).
  if exists (select 1 from facturation.resiliations r
              where r.licence_id = v_licence and r.statut = 'programmee') then
    raise exception 'refus.annuel.resiliation_programmee' using errcode = 'check_violation';
  end if;

  select c.offre_code into v_offre from facturation.forfait_courant_v c where c.licence_id = v_licence;
  v_devis := facturation.devis_de_periode(v_licence, 'annuel', v_jour,
                                          jsonb_build_object('annuel', true, 'offre', v_offre));
  if v_devis ? 'rien' then
    raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
  end if;
  v_res := facturation.montee_demandee_ouvrir(
    v_licence, p_tenant, v_devis,
    'Abonnement annuel ' || initcap(v_offre) || ' — du ' || to_char(v_jour, 'DD/MM/YYYY')
      || ' au ' || to_char((v_devis -> 'periode' ->> 'au_exclu')::date - 1, 'DD/MM/YYYY'),
    auth.uid(), null, 0);
  return jsonb_build_object('paiement', v_res -> 'paiement' ->> 'paiement_id', 'du', v_jour);
end $function$;

create or replace function facturation.la_descente_suit_la_fin_effective()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $fn$
declare
  r record;
begin
  if new.remplace_id is null then
    return null;
  end if;
  for r in
    update facturation.descentes_programmees d
       set effet_le = new.au_exclu
     where d.licence_id = new.licence_id and d.statut = 'programmee' and d.effet_le <> new.au_exclu
    returning d.id, d.offre_code, d.effet_le
  loop
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (facturation.societe_facturee(new.licence_id), auth.uid(), 'forfait.descente_recalee',
            'facturation', 'descentes_programmees', r.id,
            jsonb_build_object('offre', r.offre_code, 'effet_le', r.effet_le, 'periode', new.id));
  end loop;
  return null;
end
$fn$;
revoke all on function facturation.la_descente_suit_la_fin_effective() from public, anon, authenticated;

drop trigger if exists periodes_payees_la_descente_suit on facturation.periodes_payees;
create trigger periodes_payees_la_descente_suit
  after insert on facturation.periodes_payees
  for each row execute function facturation.la_descente_suit_la_fin_effective();
