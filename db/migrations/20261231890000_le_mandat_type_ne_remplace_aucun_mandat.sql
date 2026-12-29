-- Le mandat type s'applique aux clients sans mandat d'honoraires, et à eux seuls.
--
-- L'action groupée de la page Clients appelait `honoraires_mandat_definir` pour chaque client :
-- elle clôt le mandat ouvert et en ouvre un autre. Un mandat convenu ne se change qu'avec
-- l'accord du client (COC, art. 242), sur sa fiche. La porte ci-dessous le vérifie elle-même.
--
-- Les valeurs du mandat type sont les défauts des colonnes : une seule source, en base (R4, R10).

alter table collab.mandats_honoraires
  alter column mode set default 'forfait',
  alter column frequence set default 'mensuelle',
  alter column jour_facturation set default 1,
  alter column delai_paiement_jours set default 30;

create or replace function public.honoraires_mandat_type_appliquer(
  p_cabinet uuid, p_clients uuid[], p_forfait numeric)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_jour   date := (select plateforme.jour_de_la_plateforme());
  v_client uuid;
  v_mandat collab.mandats_honoraires;
  v_faits  jsonb := '[]'::jsonb;
  v_passes jsonb := '[]'::jsonb;
begin
  if p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;

  -- Toujours dans le même ordre : deux appels simultanés s'attendent, ils ne se bloquent pas.
  for v_client in
    select distinct c from unnest(p_clients) c where c is not null order by c
  loop
    -- Le verrou du client : le mandat s'y lit et s'y écrit sans qu'un autre appel passe entre.
    perform 1 from identity.engagements e
      where e.cabinet_org_id = p_cabinet and e.pme_org_id = v_client and e.status = 'actif'
        and e.starts_on <= v_jour and (e.ends_on is null or e.ends_on >= v_jour)
      for update;
    if not found then
      v_passes := v_passes
        || jsonb_build_object('client', v_client, 'raison', 'refus.mandat.hors_cabinet');
      continue;
    end if;
    if not app.honoraires_au_perimetre(p_cabinet, v_client) then
      raise exception 'refus.geste.non_permis' using errcode = '42501';
    end if;
    perform app.honoraires_droit_requis(p_cabinet, 'honoraires.mandat');

    v_mandat := null;
    if not exists (
      select 1 from collab.mandats_honoraires m
       where m.tenant_id = p_cabinet and m.client_tenant_id = v_client
         and (m.valid_to is null or m.valid_to > v_jour)
    ) then
      insert into collab.mandats_honoraires (tenant_id, client_tenant_id, forfait, valid_from)
      values (p_cabinet, v_client, p_forfait, v_jour)
      on conflict (tenant_id, client_tenant_id) where valid_to is null do nothing
      returning * into v_mandat;
    end if;
    if v_mandat.id is null then
      v_passes := v_passes || jsonb_build_object('client', v_client, 'raison', 'mandat_existant');
      continue;
    end if;

    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (p_cabinet, auth.uid(), 'honoraires.mandat_defini', 'collab', 'mandats_honoraires',
            v_mandat.id,
            jsonb_build_object('client', v_client, 'mode', v_mandat.mode,
                               'frequence', v_mandat.frequence, 'jour', v_mandat.jour_facturation,
                               'forfait', v_mandat.forfait, 'taux_horaire', v_mandat.taux_horaire,
                               'delai', v_mandat.delai_paiement_jours,
                               'couverture', to_jsonb(v_mandat.couverture), 'type', true));
    v_faits := v_faits || to_jsonb(v_client);
  end loop;

  return jsonb_build_object('faits', v_faits, 'passes', v_passes);
end;
$function$;

revoke all on function public.honoraires_mandat_type_appliquer(uuid, uuid[], numeric) from public, anon;
grant execute on function public.honoraires_mandat_type_appliquer(uuid, uuid[], numeric) to authenticated;
