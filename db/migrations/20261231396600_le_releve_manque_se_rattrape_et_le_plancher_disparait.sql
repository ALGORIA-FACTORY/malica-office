-- Le relevé de la comptabilité : l'effet se pose avant lui, le plancher disparaît, le manqué se rattrape (lot P4).
--
--  * `facturation_des_cabinets` pose d'abord l'effet des accès arrivés à leur frontière
--    (`acces_prendre_effet`, R6), puis établit les relevés. Un relevé manqué (le robot a sauté un
--    passage) est établi à la première occasion, un par mois civil, jamais deux fois (T15) : la
--    fenêtre part du mois qui suit le dernier relevé de la comptabilité ; une comptabilité sans
--    relevé ne remonte que de `rattrapage_mois` mois (rien n'est facturé d'office avant son premier).
--  * `lignes_a_facturer_cabinet` ne lit plus le « plancher » `paye_jusqu_au` : la comptabilité ne prend
--    effet qu'à la frontière de la période payée par le titulaire, il n'y a plus de jour payé par la
--    société que le relevé aurait à retrancher (spécification §3.7).

begin;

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

create or replace FUNCTION facturation.lignes_a_facturer_cabinet(p_cabinet uuid, p_periode date)
 RETURNS TABLE(licence_id uuid, tenant_id uuid, organisation text, reference text, offre_code text, jours integer, jours_du_mois integer, montant_ht app.money_t, du date, au_exclu date, offre_avant text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
  with mois as (
    select p_periode                                     as du,
           (p_periode + interval '1 month')::date         as au_exclu,
           ((p_periode + interval '1 month')::date - p_periode)::int as jours
  ),
  segments as (
    select pv.licence_id                         as licence_id,
           a.tenant_id                           as tenant_id,
           pv.acces_reference                    as reference,
           pv.part_offre_code                    as part_offre_code,
           pv.part_ht                            as part_ht,
           m.jours                               as jours_du_mois,
           greatest(pv.du, m.du)                 as seg_du,
           least(coalesce(pv.au_exclu, m.au_exclu), m.au_exclu) as seg_au_exclu
      from facturation.payeurs_v pv
      join facturation.acces a on a.id = pv.acces_id
      cross join mois m
     where pv.payeur_type = 'cabinet'
       and pv.payeur_tenant_id = p_cabinet
       and pv.du < m.au_exclu
       and (pv.au_exclu is null or pv.au_exclu > m.du)
  ),
  -- Un îlot : des segments qui se suivent sans jour d'écart, à la même offre et au même prix.
  marques as (
    select s.*,
           case when lag(s.seg_au_exclu) over w = s.seg_du
                 and lag(s.part_offre_code) over w = s.part_offre_code
                 and lag(s.part_ht) over w = s.part_ht
                then 0 else 1 end as nouveau
      from segments s
     where s.seg_du < s.seg_au_exclu
    window w as (partition by s.licence_id, s.tenant_id order by s.seg_du)
  ),
  ilots as (
    select x.*, sum(x.nouveau) over (partition by x.licence_id, x.tenant_id order by x.seg_du) as ilot
      from marques x
  ),
  lignes as (
    select i.licence_id, i.tenant_id, i.ilot,
           (array_agg(i.reference order by i.seg_du desc))[1] as reference,
           min(i.part_offre_code)                             as offre,
           min(i.seg_du)                                      as du,
           max(i.seg_au_exclu)                                as au_exclu,
           sum(i.seg_au_exclu - i.seg_du)::int                as jours,
           max(i.jours_du_mois)::int                          as jours_du_mois,
           round(sum(i.part_ht * (i.seg_au_exclu - i.seg_du) / i.jours_du_mois), 3) as ht
      from ilots i
     group by i.licence_id, i.tenant_id, i.ilot
  )
  select l.licence_id, l.tenant_id, o.name, l.reference, l.offre, l.jours, l.jours_du_mois,
         l.ht::app.money_t, l.du, l.au_exclu,
         -- Le passage : l'îlot d'avant, collé à celui-ci, portait une autre offre.
         case when lag(l.au_exclu) over w = l.du and lag(l.offre) over w <> l.offre
              then lag(l.offre) over w end
    from lignes l
    join identity.organizations o on o.id = l.tenant_id
  window w as (partition by l.licence_id, l.tenant_id order by l.du);
end
$function$;

commit;
