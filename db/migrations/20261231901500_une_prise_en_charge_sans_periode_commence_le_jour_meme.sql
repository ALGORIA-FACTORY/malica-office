-- La comptabilité prend en charge un abonnement que plus rien ne couvre : elle le paie, et le dossier
-- s'ouvre, le jour de l'acceptation.
--
-- 1. `facturation.periode_couvre_le` : un cycle est couvert quand une comptabilité le paie. Un cycle où
--    personne ne doit rien n'est pas une période : la fin d'un essai n'en ouvre pas.
-- 2. `facturation.acces_prendre_effet` : une prise en charge déjà acceptée commence dès que plus rien ne
--    couvre le jour, sans attendre la frontière d'un cycle que personne ne paie.

begin;

CREATE OR REPLACE FUNCTION facturation.periode_couvre_le(p_licence uuid, p_jour date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e       record;
  f       date;
  v_ancre date;
  v_debut date;
  v_offert date;
  v_react date;
  k       integer := 0;
begin
  if exists (select 1 from facturation.periode_effective(p_licence, p_jour))
     or exists (select 1 from facturation.periodes_offertes_v o
                 where o.licence_id = p_licence and o.du <= p_jour and p_jour < o.fin) then
    return true;
  end if;
  select x.fin_effective, x.ancre into e
    from facturation.periodes_effectives_v x
   where x.licence_id = p_licence
   order by x.fin_effective desc, x.du desc
   limit 1;
  if e.fin_effective is not null then
    f := e.fin_effective;
    v_ancre := e.ancre;
    select min(x.du) into v_debut from facturation.periodes_payees x where x.licence_id = p_licence;
  else
    f := coalesce((select s.fin from facturation.essais s where s.licence_id = p_licence),
                  (select min(h.effet_du) from facturation.forfait_historique h
                    where h.licence_id = p_licence));
    v_ancre := f;
    v_debut := f;
  end if;
  -- Une durée offerte se lit comme une période servie.
  v_offert := facturation.offert_a_la_suite(p_licence, f, p_jour);
  if v_offert > f then
    f := v_offert;
    v_ancre := v_offert;
  end if;
  -- Une réactivation après la dernière période repart d'une ancre neuve, comme dans `frontiere_apres`.
  select max(x.le) into v_react
    from facturation.service_de_licence x
   where x.licence_id = p_licence and x.cause = 'reactivation' and x.le <= p_jour
     and (e.fin_effective is null or x.le >= e.fin_effective);
  if v_react > f then
    f := v_react;
    v_ancre := v_react;
  end if;
  if f is null or p_jour < v_debut or f > p_jour then
    return false;
  end if;
  while f <= p_jour loop
    k := k + 1;
    if k > 1200 then
      return false;
    end if;
    -- La société doit quelque chose pour ce cycle : il est dû, pas pris en charge.
    if exists (select 1 from facturation.part_du_titulaire_le(p_licence, f)) then
      return false;
    end if;
    -- Rien n'est dû ne veut pas dire pris en charge : il faut une comptabilité qui paie ce cycle.
    if not exists (select 1 from facturation.periodes_v pv
                    where pv.licence_id = p_licence and pv.part_cabinet_ht::numeric > 0
                      and pv.du <= f and (pv.au_exclu is null or pv.au_exclu > f)) then
      return false;
    end if;
    f := (facturation.echeance_de(v_ancre, f)).fin;
    v_offert := facturation.offert_a_la_suite(p_licence, f, p_jour);
    if v_offert > f then
      f := v_offert;
      v_ancre := v_offert;
    end if;
  end loop;
  return true;
end $function$;

CREATE OR REPLACE FUNCTION facturation.acces_prendre_effet(p_jour date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r   facturation.acces;
  v_b date;
  v_n integer := 0;
  v_par uuid := (plateforme.facturation_auto_en_vigueur('pme')).decide_par;
begin
  if p_jour is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if not plateforme.facturation_auto_ouverte('pme') then
    return 0;
  end if;

  for r in
    select a.* from facturation.acces a
     where a.statut in ('actif', 'suspendu') and a.fin_demandee_le is not null
     order by a.fin_demandee_le, a.id
       for update of a
  loop
    v_b := facturation.frontiere_apres(r.licence_id, r.fin_demandee_le);
    continue when v_b is null or v_b > p_jour;
    update facturation.acces
       set statut = 'termine', effet_au = greatest(v_b, r.effet_du), motif_fin = r.fin_demandee_motif
     where id = r.id;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (r.tenant_id, v_par, 'acces.fin_a_la_frontiere', 'facturation', 'acces', r.id,
            jsonb_build_object('cabinet', r.cabinet_tenant_id, 'offre', r.offre_code,
                               'demandee_le', r.fin_demandee_le, 'effet_au', v_b,
                               'motif', r.fin_demandee_motif, 'jour', p_jour));
    v_n := v_n + 1;
  end loop;

  for r in
    select a.* from facturation.acces a
     where a.statut = 'accepte'
     order by a.repondu_le, a.id
       for update of a
  loop
    v_b := facturation.frontiere_apres(r.licence_id, r.repondu_le);
    continue when v_b is null;
    if v_b > p_jour then
      -- Plus rien ne couvre ce jour (l'essai est fini, ou la période s'est arrêtée) : rien à attendre.
      continue when facturation.prise_d_effet_de_la_comptabilite(r.licence_id, p_jour) = 'frontiere';
      v_b := p_jour;
    end if;
    -- L'accès que celui-ci remplace n'a pas encore atteint sa propre frontière : l'arrivée attend.
    continue when exists (select 1 from facturation.acces s
                           where s.tenant_id = r.tenant_id and s.statut <> 'termine'
                             and s.fin_demandee_le is not null);
    update facturation.acces set statut = 'actif', effet_du = v_b where id = r.id;
    perform facturation.acces_ouvrir_son_offre(r.id, v_b);
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (r.tenant_id, v_par, 'acces.prend_effet', 'facturation', 'acces', r.id,
            jsonb_build_object('cabinet', r.cabinet_tenant_id, 'offre', r.offre_code,
                               'accepte_le', r.repondu_le, 'effet_du', v_b, 'jour', p_jour));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;

commit;
