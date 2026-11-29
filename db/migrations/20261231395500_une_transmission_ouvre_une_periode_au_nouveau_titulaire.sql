-- Une transmission et un échec visible (lot P1, jalon J5).
--
-- Après une transmission de licence, le nouveau titulaire paie une période neuve dès le jour de la
-- reprise : `periode_due` (20261231395200) la voit, `licence_transmettre` la demande tout de suite. Et un changement
-- qui rend une période due ne se tait jamais quand il échoue : l'échec s'écrit à l'audit (la tour le
-- voit), le robot réessaie au passage suivant.

begin;

create or replace function facturation.facturer_sur_le_champ(p_licence uuid, p_jour date)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reglage plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('pme');
  v_jour    date;
  v_cle     text;
begin
  if p_licence is null or not coalesce(v_reglage.actif, false) then
    return null;
  end if;
  begin
    v_jour := (now() at time zone plateforme.fuseau_de_la_plateforme())::date;
    if p_jour is not null and p_jour > v_jour then
      return null;
    end if;
    -- D7 : un changement ne facture pas ; ce qu'il rend dû devient une demande à payer.
    return facturation.du_a_payer(p_licence, v_jour, v_reglage.decide_par);
  exception when others then
    -- Jamais un silence : le geste qui a rendu la période due n'est pas défait, l'échec est écrit
    -- à l'audit et le robot réessaiera au passage suivant.
    v_cle := left(split_part(sqlerrm, '?', 1), 200);
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    select facturation.societe_facturee(p_licence), v_reglage.decide_par, 'facturation.demande_en_echec',
           'facturation', 'licences', p_licence, jsonb_build_object('cle', v_cle, 'etat', sqlstate)
     where facturation.societe_facturee(p_licence) is not null;
    raise warning 'facturation.facturer_sur_le_champ(%) : %', p_licence, sqlerrm;
    return null;
  end;
end $$;

create or replace function public.licence_transmettre(p_tenant uuid, p_nouveau uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_licence uuid;
  v_ancien  uuid;
begin
  if not app.has_org_role(p_tenant, array['dirigeant']) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;

  select l.id, l.titulaire into v_licence, v_ancien
    from facturation.licences l
    join facturation.licence_organisations lo on lo.licence_id = l.id
   where lo.tenant_id = p_tenant;

  if v_licence is null then
    raise exception 'refus.licence.absente' using errcode = '22023';
  end if;
  if v_ancien is distinct from auth.uid() then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if p_nouveau = v_ancien then
    raise exception 'refus.licence.deja_titulaire' using errcode = '22023';
  end if;
  -- On transmet à un propriétaire : quelqu'un qui dirige déjà une société de la licence.
  if not exists (
    select 1 from facturation.licence_organisations lo
    join identity.memberships m on m.tenant_id = lo.tenant_id
    where lo.licence_id = v_licence and m.user_id = p_nouveau and m.role = 'dirigeant'
  ) then
    raise exception 'refus.licence.a_un_proprietaire' using errcode = '22023';
  end if;

  perform set_config('facturation.transmission', v_licence::text, true);
  update facturation.licences set titulaire = p_nouveau where id = v_licence;
  perform set_config('facturation.transmission', '', true);

  insert into facturation.transmissions (licence_id, de, a) values (v_licence, v_ancien, p_nouveau);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_tenant, auth.uid(), 'licence.transmise', 'facturation', 'licences', v_licence,
          jsonb_build_object('de', v_ancien, 'a', p_nouveau));

  -- Le nouveau titulaire paie une période neuve dès aujourd'hui : la demande à payer s'ouvre.
  perform facturation.facturer_sur_le_champ(v_licence, null);
  return v_licence;
end $$;

commit;
