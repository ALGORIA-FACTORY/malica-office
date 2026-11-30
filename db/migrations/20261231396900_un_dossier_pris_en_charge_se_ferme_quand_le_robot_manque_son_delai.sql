-- Une licence que la comptabilité prend en charge se ferme quand le robot manque son délai (lot P4, D2).
--
-- La référence ferme le dossier d'une licence dont le renouvellement passe plus tard que le délai de
-- fermeture, même quand la comptabilité paie le cycle en entier : le robot est alors le seul acte qui
-- renouvelle la période. La base ne le savait pas : un cycle sans rien à payer « passait » toujours, et
-- la comptabilité était facturée des jours où le dossier était fermé. Elle l'écrit désormais comme un arrêt
-- de service (suspension à la frontière manquée, réactivation au jour du passage) : la comptabilité n'est
-- facturée que des jours servis. Quand la société paie aussi une part, `periode_due` ouvre déjà la
-- réactivation à son paiement ; l'arrêt écrit ici cadre avec elle et exclut les mêmes jours du relevé.
--
-- INCERTAIN : le journal des passages commence au premier passage enregistré ; les frontières d'avant
-- ne sont jamais jugées (aucune fermeture rétroactive). À confirmer par le CEO avant la mise en
-- production : un robot à l'arrêt plus de 14 jours ferme alors aussi les dossiers couverts.

begin;

create or replace function facturation.frontiere_apres(p_licence uuid, p_apres date)
returns date
language plpgsql stable security definer set search_path = '' as $$
declare
  e       record;
  f       date;
  v_ancre date;
  v_essai date;
  v_react date;
  k       integer := 0;
begin
  select s.fin into v_essai
    from facturation.essais s where s.licence_id = p_licence and s.converti_le is null;
  if v_essai is not null and p_apres < v_essai then
    return v_essai;
  end if;
  select x.fin_effective, x.ancre into e
    from facturation.periodes_effectives_v x
   where x.licence_id = p_licence
   order by x.fin_effective desc, x.du desc
   limit 1;
  if e.fin_effective is not null then
    f := e.fin_effective;
    v_ancre := e.ancre;
  else
    f := coalesce((select s.fin from facturation.essais s where s.licence_id = p_licence),
                  (select min(h.effet_du) from facturation.forfait_historique h
                    where h.licence_id = p_licence));
    v_ancre := f;
  end if;
  if f is null then
    return null;
  end if;
  -- Un cycle que la comptabilité couvre en entier et que le robot a laissé passer son délai de fermeture :
  -- il repart d'une ancre neuve, le jour de la réactivation (D2). Une période ouverte à cette date a déjà
  -- sa propre fin : seule une réactivation APRÈS la dernière période déplace l'ancre.
  select max(x.le) into v_react
    from facturation.service_de_licence x
   where x.licence_id = p_licence and x.cause = 'reactivation'
     and (e.fin_effective is null or x.le >= e.fin_effective);
  if v_react is not null and v_react > f then
    f := v_react;
    v_ancre := v_react;
  end if;
  while f <= p_apres loop
    k := k + 1;
    if k > 1200 then
      return null;
    end if;
    f := (facturation.echeance_de(v_ancre, f)).fin;
  end loop;
  return f;
end $$;

-- Le robot est le « paiement » d'un cycle que la comptabilité prend en charge : rien n'est peut-être dû, mais le
-- passage du robot dans le délai de fermeture renouvelle la période. Un passage plus tardif ferme le
-- dossier à la frontière manquée et le rouvre au jour du passage, d'une ancre neuve : les jours entre
-- les deux ne sont pas servis, donc jamais facturés au cabinet (règle simple du 28 novembre 2026, D2 ;
-- l'oracle, `reference.ts`, ferme de même un cycle couvert). Les passages passés se lisent au journal
-- des facturations du jour (`fabrique.facturations_du_jour`), jamais dans une copie.
create function facturation.dossiers_pris_en_charge_fermer(p_jour date)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_delai   integer := (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer;
  v_premier date;
  v_par     uuid;
  l         record;
  v_debut   date;
  f         date;
  v_react   date;
  v_ferme   integer := 0;
  v_vu      boolean;
  pv        record;
  v_tenant  uuid;
begin
  if not plateforme.facturation_auto_ouverte('pme') then
    return 0;
  end if;
  select min(x.jour) into v_premier from fabrique.facturations_du_jour x;
  if v_premier is null then
    return 0;   -- aucun passage avant celui-ci : rien n'a pu être manqué
  end if;
  v_par := (plateforme.facturation_auto_en_vigueur('pme')).decide_par;
  for l in
    select distinct a.licence_id
      from facturation.acces a
     where a.canal = 'cabinet' and a.licence_id is not null and a.statut in ('actif', 'suspendu')
  loop
    if exists (select 1 from facturation.licences x where x.id = l.licence_id and x.statut = 'resiliee') then
      continue;
    end if;
    select max(x.le) into v_react
      from facturation.service_de_licence x
     where x.licence_id = l.licence_id and x.cause = 'reactivation';
    v_debut := greatest(v_premier - 1, coalesce(v_react, v_premier - 1));
    f := facturation.frontiere_apres(l.licence_id, v_debut);
    while f is not null and f <= p_jour loop
      select q.* into pv
        from facturation.periodes_v q
       where q.licence_id = l.licence_id and q.du <= f and (q.au_exclu is null or q.au_exclu > f)
       limit 1;
      if pv.licence_id is not null and pv.facturable and not pv.en_essai and not pv.non_servi
         and pv.part_cabinet_ht::numeric > 0 then
        -- Une frontière d'une licence que la comptabilité prend en charge est renouvelée par un
        -- passage dans [f, f + délai].
        select exists (select 1 from fabrique.facturations_du_jour x
                        where x.jour between f and f + v_delai) or p_jour <= f + v_delai
          into v_vu;
        if not v_vu then
          insert into facturation.service_de_licence (licence_id, le, servie, cause)
          values (l.licence_id, f, false, 'suspension'),
                 (l.licence_id, p_jour, true, 'reactivation');
          v_tenant := facturation.societe_facturee(l.licence_id);
          if v_tenant is not null then
            insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
            values (v_tenant, v_par, 'licence.fermee_faute_de_passage', 'facturation', 'licences', l.licence_id,
                    jsonb_build_object('frontiere', f, 'rouverte_le', p_jour));
          end if;
          v_ferme := v_ferme + 1;
          exit;
        end if;
      end if;
      f := facturation.frontiere_apres(l.licence_id, f);
    end loop;
  end loop;
  return v_ferme;
end $$;
revoke all on function facturation.dossiers_pris_en_charge_fermer(date) from public, anon, authenticated;

create or replace FUNCTION fabrique.facturation_des_cabinets(p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage  plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('cabinets');
  v_dernier  date;
  v_premier  date;
  r          record;
  v_res      jsonb;
  v_cle      text;
  v_demandes integer := 0;
  v_deja     integer := 0;
  v_rien     integer := 0;
  v_releves  jsonb := '[]'::jsonb;
  v_erreurs  jsonb := '[]'::jsonb;
begin
  -- La comptabilité qui arrive, change de part ou part prend effet à la frontière de période du
  -- titulaire (R6, D4) : avant tout relevé du passage, même si le périmètre des relevés est coupé.
  perform facturation.acces_prendre_effet(p_jour);
  -- Un dossier pris en charge se ferme quand le robot manque son délai (D2).
  perform facturation.dossiers_pris_en_charge_fermer(p_jour);
  if not coalesce(v_reglage.actif, false) then
    return jsonb_build_object('etat', 'coupee');
  end if;
  if exists (select 1 from fabrique.facturations_du_jour x
              where x.jour = p_jour and x.decision_id = v_reglage.id) then
    return jsonb_build_object('etat', 'deja_passee', 'decision', v_reglage.id);
  end if;

  v_dernier := (date_trunc('month', p_jour) - interval '1 month')::date;
  v_premier := (date_trunc('month', p_jour) - make_interval(months => v_reglage.rattrapage_mois))::date;

  -- T15 : un relevé manqué (le robot a sauté un passage) est établi à la première occasion, un par
  -- mois civil, jamais deux fois. La fenêtre part du mois qui suit le dernier relevé de la
  -- comptabilité ; une comptabilité qui n'en a encore aucun ne remonte que de `rattrapage_mois` mois
  -- (rien n'est facturé d'office sur des mois d'avant son premier relevé).
  for r in
    select c.cabinet, m.periode::date as periode
      from (select distinct pv.payeur_tenant_id as cabinet
              from facturation.payeurs_v pv
             where pv.payeur_type = 'cabinet') c
      cross join lateral (
        select coalesce(
                 (select (max(d.periode) + interval '1 month')::date
                    from (select x.periode from facturation.releves_cabinet x
                           where x.cabinet_id = c.cabinet
                          union all
                          select x.periode from facturation.factures x
                           where x.payeur_tenant_id = c.cabinet and x.licence_id is null
                             and x.avoir_de is null) d),
                 v_premier) as debut) w
      cross join lateral generate_series(
                   least(w.debut, v_dernier)::timestamp, v_dernier::timestamp,
                   interval '1 month') m(periode)
      join facturation.payeurs_v pv
        on pv.payeur_type = 'cabinet' and pv.payeur_tenant_id = c.cabinet
       and pv.du < (m.periode + interval '1 month')::date
       and (pv.au_exclu is null or pv.au_exclu > m.periode::date)
     group by c.cabinet, m.periode
     order by 2, 1
  loop
    if exists (select 1 from facturation.releves_cabinet x
                where x.cabinet_id = r.cabinet and x.periode = r.periode)
       or exists (select 1 from facturation.factures x
                where x.payeur_tenant_id = r.cabinet and x.periode = r.periode
                  and x.licence_id is null and x.avoir_de is null) then
      v_deja := v_deja + 1;
      continue;
    end if;
    begin
      -- D8 : le mois écoulé se dit par un relevé, à payer ; la facture naît au paiement.
      v_res := facturation.releve_etablir(r.cabinet, r.periode, v_reglage.decide_par);
      v_demandes := v_demandes + 1;
      v_releves := v_releves || jsonb_build_object(
        'releve_id', v_res -> 'releve_id', 'paiement', v_res -> 'paiement_id',
        'periode', r.periode, 'cabinet', r.cabinet);
    exception
      when unique_violation then
        v_deja := v_deja + 1;
      when others then
        v_cle := split_part(sqlerrm, '?', 1);
        if v_cle = 'refus.facturation.rien_a_facturer' then
          v_rien := v_rien + 1;
        else
          v_erreurs := v_erreurs || jsonb_build_object(
            'cabinet', r.cabinet, 'periode', r.periode, 'cle', left(v_cle, 200),
            'etat', sqlstate);
        end if;
    end;
  end loop;

  insert into fabrique.facturations_du_jour
    (perimetre, jour, decision_id, emises, deja_emises, rien_a_facturer, erreurs, demandes, detail)
  values ('cabinets', p_jour, v_reglage.id, 0, v_deja, v_rien, jsonb_array_length(v_erreurs),
          v_demandes,
          jsonb_build_object('releves', v_releves, 'erreurs', v_erreurs,
                             'mois', jsonb_build_object('du', v_premier, 'au', v_dernier)));

  return jsonb_build_object(
    'etat', 'passee', 'decision', v_reglage.id,
    'emises', 0, 'demandes', v_demandes, 'deja_emises', v_deja, 'rien_a_facturer', v_rien,
    'erreurs', jsonb_array_length(v_erreurs), 'a_payer', v_releves, 'detail_erreurs', v_erreurs);
end
$function$;

commit;
