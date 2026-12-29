-- Une facture mal établie se remplace dans le même geste.
--
-- La tour annule une facture par un avoir total et en émet une neuve aux mêmes dates : le nom, le matricule
-- et l'adresse se relisent dans le dossier, l'offre, les places et les sociétés se corrigent, et le montant
-- s'ensuit. L'argent de la première règle la seconde. L'abonnement ne connaît aucun trou : la période, l'année,
-- les déductions et le renouvellement suivent la facture neuve, et elle seule.
--
-- S'il manque de l'argent (le timbre de la facture neuve quand l'erreur n'est pas la nôtre, ou une offre plus
-- chère), rien ne s'émet : le client reçoit une demande pour le reste, la première facture vaut jusque-là, et
-- l'avoir naît avec la facture neuve, au paiement. La ligne attend dans « à traiter » pendant ce temps.
--
-- Cette suite ne s'ouvre que par une personne de la tour. Aucun robot ne refacture une période annulée.

begin;

alter table facturation.avoirs_suites
  drop constraint avoirs_suites_suite_check,
  add constraint avoirs_suites_suite_check check (suite in ('arret', 'geste', 'remplacee'));
alter table facturation.avoirs_demandes
  drop constraint avoirs_demandes_suite_check,
  add constraint avoirs_demandes_suite_check check (suite in ('arret', 'geste', 'remplacee')),
  add column correction jsonb;
comment on column facturation.avoirs_demandes.correction is
  'Ce que la facture neuve corrige : offre, places, societes. Vide : l''identité seule.';
-- Validée, une correction peut attendre le paiement du client : son avoir n'existe pas encore.
alter table facturation.avoirs_demandes_validees alter column avoir_id drop not null;
comment on table facturation.avoirs_suites is
  'Ce que devient l''abonnement après un avoir sur une période en cours : il continue (geste), s''arrête (arret), ou continue sur une facture neuve (remplacee).';
alter table facturation.periodes_payees
  drop constraint periodes_payees_cause_check,
  add constraint periodes_payees_cause_check check (cause in (
    'naissance', 'conversion_essai', 'renouvellement', 'montee', 'reactivation', 'reprise_titulaire',
    'annuel', 'existant', 'remplacement'));

create function facturation.periode_deduite(p_periode uuid)
 returns uuid
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- La période dont celle-ci a déduit le reste. Une facture corrigée porte la période d'avant elle : on
  -- remonte jusqu'à la première, qui dit d'où venait la déduction.
  with recursive chaine as (
    select p.id, p.cause, p.remplace_id from facturation.periodes_payees p where p.id = p_periode
    union all
    select q.id, q.cause, q.remplace_id
      from chaine c join facturation.periodes_payees q on q.id = c.remplace_id
     where c.cause = 'remplacement'
  )
  select c.remplace_id from chaine c where c.cause <> 'remplacement'
$function$;
revoke all on function facturation.periode_deduite(uuid) from public, anon, authenticated;

create function facturation.facture_de_remplacement(p_avoir uuid)
 returns uuid
 language sql
 stable security definer
 set search_path to ''
as $function$
  select n.facture_id
    from facturation.factures a
    join facturation.periodes_payees p on p.facture_id = a.avoir_de
    join facturation.periodes_payees n on n.remplace_id = p.id and n.cause = 'remplacement'
   where a.id = p_avoir
$function$;
revoke all on function facturation.facture_de_remplacement(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION facturation.deduction_consommee(p_periode uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 stable
 SET search_path TO ''
AS $function$
declare
  p         facturation.periodes_payees;
  s         facturation.periodes_payees;
  v_arret   date;
  v_u       numeric;
  v_utilise numeric;
  v_net     numeric;
begin
  -- La part de la facture précédente que cette période a prise pour de bon. Une période qui va à son terme
  -- la prend toute ; une période arrêtée rend d'abord sa propre facture, puis libère ce qu'elle n'a pas usé.
  select x.* into p from facturation.periodes_payees x where x.id = p_periode;
  if p.id is null then
    return 0;
  end if;
  select x.* into s from facturation.periodes_payees x where x.remplace_id = p.id;
  -- Remplacée par sa facture corrigée : la même période, dite par la neuve.
  if s.cause = 'remplacement' then
    return facturation.deduction_consommee(s.id);
  end if;
  select a.le into v_arret from facturation.periodes_arretees a where a.periode_id = p.id;
  if v_arret is not null then
    v_u := power(10::numeric, (select d.exposant from ref.devises d where d.code = p.devise));
    v_utilise := round(p.prix_cycle_ht::numeric * v_u * (v_arret - p.du) / (p.au_exclu - p.du)) / v_u;
  elsif s.id is not null then
    v_utilise := p.prix_cycle_ht::numeric - s.deduction_ht::numeric + facturation.deduction_consommee(s.id);
  else
    v_utilise := p.prix_cycle_ht::numeric;
  end if;
  select f.montant_ht::numeric + coalesce((select sum(a.montant_ht::numeric)
                                             from facturation.factures a where a.avoir_de = f.id), 0)
    into v_net from facturation.factures f where f.id = p.facture_id;
  return least(p.deduction_ht::numeric, greatest(0, v_utilise - v_net));
end $function$;

CREATE OR REPLACE FUNCTION facturation.devis_de_periode(p_licence uuid, p_cause text, p_le date, p_cible jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l          facturation.licences;
  v_offre    text;
  v_annuel   boolean := coalesce((p_cible ->> 'annuel')::boolean, false);
  v_ancre    date;
  v_au       date;
  v_places   integer;
  v_soc      integer;
  px         record;
  c          facturation.periodes_effectives_v;
  v_vnu      numeric;
  v_jr       integer;
  v_jn       integer;
  v_part_cab numeric;
  v_prix     numeric;
  v_ht       numeric;
  f          record;
  v_exp      smallint;
  v_tva      numeric;
  v_lignes   jsonb := '[]'::jsonb;
  v_ordinal  integer := 0;
  v_dates    text;
  v_recharge record;
  v_extra    numeric := 0;
  v_recharges jsonb := '[]'::jsonb;
  v_mois_offerts integer;
begin
  if p_cause not in ('naissance', 'conversion_essai', 'renouvellement', 'montee', 'reactivation',
                     'reprise_titulaire', 'annuel', 'remplacement') then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;
  v_offre := coalesce(p_cible ->> 'offre',
                      (select h.offre_code from facturation.forfait_courant_v h where h.licence_id = p_licence));
  -- Ce que le devis compte : les places et les sociétés ouvertes, et celles qui attendent quand l'offre
  -- visée les comprend, ou quand le devis est celui de la capacité en plus. Un devis repris (`places`,
  -- `societes`) garde celles qu'il annonçait.
  select coalesce((p_cible ->> 'societes')::integer,
                  case when p_cible ? 'capacite' then pv.organisations_payees + pv.organisations_en_attente
                       else least(pv.organisations_payees + pv.organisations_en_attente,
                                  greatest(pv.organisations_payees, oc.organisations_incluses)) end),
         coalesce((p_cible ->> 'places')::integer,
                  case when p_cible ? 'capacite' then pv.sieges_payes + pv.sieges_en_attente
                       else least(pv.sieges_payes + pv.sieges_en_attente,
                                  greatest(pv.sieges_payes, oc.sieges_inclus)) end)
    into v_soc, v_places
    from facturation.places_v pv
    left join lateral ref.offre_a(v_offre, p_le) oc on true
   where pv.licence_id = p_licence;
  v_soc := coalesce(v_soc, 1);
  v_places := coalesce(v_places, 0);

  -- La période qui court ce jour-là : une montée, un annuel ou une reprise la remplace.
  if p_cause in ('montee', 'annuel', 'reprise_titulaire') then
    select e.* into c from facturation.periode_effective(p_licence, p_le) e;
  end if;
  -- Une facture corrigée garde la période de la première : ses dates, son engagement, ce qu'elle a déduit.
  if p_cause = 'remplacement' then
    select e.* into c from facturation.periodes_effectives_v e
     where e.id = (p_cible ->> 'periode')::uuid and e.licence_id = p_licence;
    v_annuel := c.annuelle;
  end if;
  -- Une montée sur l'annuel relance 12 mois : l'annuel se lit sur la période qu'elle remplace.
  if p_cause = 'montee' and c.id is not null and c.annuelle then
    v_annuel := true;
  end if;

  select * into px from facturation.prix_du_cycle(p_licence, v_offre, p_le, v_places, v_soc);
  if v_annuel then
    v_mois_offerts := case when p_cause = 'remplacement'
      then (select e.mois_offerts from facturation.facture_annuels fa
              join facturation.engagements_annuels e on e.id = fa.engagement_id
             where fa.facture_id = c.facture_id)
      else (public.abonnement_reglage() ->> 'annuel_mois_offerts')::integer end;
    -- L'annuel : (12 − mois offerts) mois de l'offre, payés en une fois, sans part de comptabilité.
    v_prix := px.offre_ht * (12 - coalesce(v_mois_offerts, 0));
    v_part_cab := 0;
    v_ancre := p_le;
    v_au := (p_le + interval '12 months')::date;
  else
    -- Décision D4 : la part de la comptabilité ne change qu'à une frontière. Une montée au milieu d'une
    -- période garde la part de la période qu'elle remplace ; seule une frontière la relit.
    v_part_cab := case when p_cause in ('montee', 'remplacement') and c.id is not null
                       then least(c.part_cabinet_ht::numeric, px.total_ht)
                       else px.part_cabinet_ht end;
    v_prix := px.total_ht - v_part_cab;
    v_ancre := case when p_cause in ('renouvellement', 'naissance')
                    then coalesce((p_cible ->> 'ancre')::date, p_le) else p_le end;
    v_au := (facturation.echeance_de(v_ancre, p_le)).fin;
  end if;
  if p_cause = 'remplacement' then
    v_ancre := c.ancre;
    v_au := c.au_exclu;
  end if;
  if v_prix <= 0 then
    return jsonb_build_object('rien', true, 'raison', 'prise_en_charge_totale');
  end if;

  if c.id is not null and p_cause in ('montee', 'annuel') then
    select x.vnu, x.jours_restants, x.jours_du_cycle into v_vnu, v_jr, v_jn
      from facturation.valeur_non_utilisee(c.id, p_le) x;
  elsif p_cause = 'remplacement' and c.deduction_ht::numeric > 0 then
    v_vnu := c.deduction_ht::numeric;
    v_jr := c.jours_restants;
    v_jn := c.jours_du_cycle;
  end if;

  v_ht := v_prix - coalesce(v_vnu, 0);
  select t.taux, t.timbre, t.devise into f
    from facturation.fiscalite_en_vigueur(
           facturation.date_fiscale(case when p_cause = 'montee' then 'montee' else 'base' end,
                                    'titulaire', p_le, null, null)) t;
  v_exp := facturation.exposant_de_la_devise(f.devise);

  -- Les recharges d'avant « payer d'abord », jamais facturées ni payées : elles suivent la facture
  -- de la période suivante au lieu de se perdre (aucune ne naît plus sans paiement).
  for v_recharge in
    select x.id, x.lectures, x.prix_ht, x.achetee_le, x.origine
      from facturation.recharges x
     where p_cause <> 'remplacement' and x.licence_id = p_licence and x.achetee_le <= p_le
       and not exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = x.id)
       and not exists (select 1 from facturation.paiements_en_ligne pr where pr.recharge_id = x.id)
       and not exists (select 1 from facturation.recharges_retirees rt where rt.recharge_id = x.id)
     order by x.achetee_le, x.id
  loop
    v_extra := v_extra + v_recharge.prix_ht::numeric;
    v_recharges := v_recharges || jsonb_build_object('id', v_recharge.id);
  end loop;
  v_ht := v_ht + v_extra;

  if v_ht <= 0 then
    return jsonb_build_object('rien', true, 'raison', 'deja_couvert');
  end if;
  v_tva := round(v_ht * f.taux, v_exp);
  v_dates := 'du ' || to_char(p_le, 'DD/MM/YYYY') || ' au ' || to_char(v_au - 1, 'DD/MM/YYYY');

  v_ordinal := 1;
  v_lignes := jsonb_build_array(jsonb_build_object(
    'ordinal', 1,
    'libelle', case when v_annuel then 'Abonnement annuel ' else 'Abonnement ' end
               || coalesce(px.libelle, v_offre) || ' — ' || v_dates
               || case when v_annuel then ' (12 mois, ' || coalesce(v_mois_offerts, 0) || ' offerts)' else '' end,
    'montant_ht', v_prix));
  if v_vnu is not null then
    v_ordinal := v_ordinal + 1;
    v_lignes := v_lignes || jsonb_build_object(
      'ordinal', v_ordinal,
      'libelle', 'Valeur non utilisée de l''offre '
                 || coalesce((select (ref.offre_a(c.offre_code, c.du)).libelle), c.offre_code)
                 || ' — du ' || to_char(p_le, 'DD/MM/YYYY') || ' au ' || to_char(c.au_exclu - 1, 'DD/MM/YYYY')
                 || ' (' || v_jr || '/' || v_jn || ' jours)',
      'montant_ht', -v_vnu);
    -- La déduction reste celle de la première facture, dite dans les mêmes mots.
    if p_cause = 'remplacement' then
      v_lignes := jsonb_set(v_lignes, '{1,libelle}', to_jsonb((
        select x.libelle from facturation.facture_lignes x
         where x.facture_id = c.facture_id and x.montant_ht::numeric < 0 order by x.ordinal limit 1)));
    end if;
  end if;
  for v_recharge in
    select x.id, x.lectures, x.prix_ht, x.achetee_le, x.origine from facturation.recharges x
     where x.id in (select (e ->> 'id')::uuid from jsonb_array_elements(v_recharges) e)
     order by x.achetee_le, x.id
  loop
    v_ordinal := v_ordinal + 1;
    v_lignes := v_lignes || jsonb_build_object(
      'ordinal', v_ordinal,
      'libelle', facturation.libelle_de_recharge(v_recharge.lectures, v_recharge.origine, v_recharge.achetee_le),
      'montant_ht', v_recharge.prix_ht::numeric);
  end loop;

  return jsonb_build_object(
    'cause', p_cause,
    'licence', p_licence,
    'le', p_le,
    'periode', jsonb_build_object('du', p_le, 'au_exclu', v_au, 'ancre', v_ancre),
    'annuel', v_annuel,
    'mois_offerts', case when v_annuel then coalesce(v_mois_offerts, 0) end,
    'offre', v_offre,
    'places', v_places,
    'societes', v_soc,
    'prix_cycle_ht', v_prix,
    'part_cabinet_ht', v_part_cab,
    'reference', px.reference,
    'remplace_id', c.id,
    'deduction', case when v_vnu is null then null
                      else jsonb_build_object('vnu', v_vnu, 'jours_restants', v_jr,
                                              'jours_du_cycle', v_jn) end,
    'recharges', v_recharges,
    'ht', v_ht,
    'taux', f.taux,
    'tva', v_tva,
    'timbre', f.timbre,
    'ttc', v_ht + v_tva + f.timbre,
    'devise', f.devise,
    'lignes', v_lignes)
    || case when p_cible ? 'capacite' then jsonb_build_object('capacite', true) else '{}'::jsonb end;
end $function$;

create function facturation.timbres_de_l_avoir(p_facture uuid, p_reglage text, p_solde boolean, p_erreur boolean)
 returns table(timbre numeric, rendu numeric)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  f      facturation.factures;
  v_pris boolean;
begin
  -- Le timbre que l'avoir porte selon le réglage, une seule fois par facture ; et celui de la facture
  -- entièrement annulée par notre faute, qui revient au client, une fois.
  select x.* into f from facturation.factures x where x.id = p_facture;
  v_pris := exists (select 1 from facturation.factures a where a.avoir_de = f.id and a.timbre::numeric <> 0);
  timbre := case when v_pris then 0 else case p_reglage
              when 'identique' then f.timbre::numeric
              when 'reverse' then case when p_solde then -f.timbre::numeric else 0 end
              else 0 end end;
  rendu := case when p_solde and not v_pris and not (timbre <> 0)
                     and (p_erreur or exists (select 1 from facturation.avoirs_manuels m
                                               where m.origine_id = f.id and m.erreur_de_la_plateforme))
                then f.timbre::numeric else 0 end;
  return next;
end $function$;
revoke all on function facturation.timbres_de_l_avoir(uuid, text, boolean, boolean) from public, anon, authenticated;

create function facturation.remplacement_chiffrer(p_facture uuid, p_erreur boolean, p_correction jsonb)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_jour    date := facturation.jour_de_la_plateforme();
  f         facturation.factures;
  c         facturation.periodes_effectives_v;
  s         record;
  o         ref.offres;
  l         facturation.licences;
  org       identity.organizations;
  t         record;
  v_nom     text;
  v_places  integer;
  v_offre   text;
  v_p       integer;
  v_s       integer;
  v_emp     record;
  v_an      facturation.engagements_annuels;
  v_fisc    record;
  v_tva     numeric;
  v_devis   jsonb;
  v_encaisse numeric;
  v_rendu   numeric;
  v_solde   numeric;
begin
  select x.* into f from facturation.factures x where x.id = p_facture;
  if f.id is null then
    raise exception 'refus.introuvable.facture' using errcode = 'no_data_found';
  end if;
  select x.* into c from facturation.periodes_effectives_v x where x.facture_id = f.id;
  if c.id is null then
    raise exception 'refus.remplacement.sans_periode' using errcode = 'check_violation';
  end if;
  select n.cause, g.numero into s
    from facturation.periodes_payees n join facturation.factures g on g.id = n.facture_id
   where n.remplace_id = c.id;
  if s.cause is not null then
    raise exception '%', app.refus_avec_valeurs(
      case when s.cause = 'remplacement' then 'refus.remplacement.deja_fait'
           else 'refus.remplacement.deja_montee' end, 'numero', s.numero)
      using errcode = 'check_violation';
  end if;
  if c.fin_effective <= v_jour or c.fin_effective < c.au_exclu then
    raise exception 'refus.remplacement.periode_terminee' using errcode = 'check_violation';
  end if;
  if exists (select 1 from facturation.factures a where a.avoir_de = f.id) then
    raise exception 'refus.remplacement.deja_credite' using errcode = 'check_violation';
  end if;
  -- Une recharge ne se facture qu'une fois : la facture qui en porte une se corrige par un avoir partiel.
  if exists (select 1 from facturation.facture_recharges x where x.facture_id = f.id) then
    raise exception 'refus.remplacement.recharges' using errcode = 'check_violation';
  end if;
  select x.* into l from facturation.licences x where x.id = c.licence_id;
  if l.titulaire is distinct from f.payeur_personne then
    raise exception 'refus.remplacement.titulaire_change' using errcode = 'check_violation';
  end if;

  -- L'identité de la facture neuve est celle du dossier aujourd'hui.
  select x.* into org from identity.organizations x where x.id = facturation.societe_facturee(l.id);
  select p.display_name into v_nom from identity.profiles p where p.user_id = l.titulaire;
  if not facturation.coordonnees_completes(org.legal_id, org.adresse) then
    raise exception 'refus.facturation.coordonnees_incompletes' using errcode = 'check_violation';
  end if;

  -- Une période reprise de l'existant ne comptait que ses places en plus.
  v_places := c.places + case when c.cause = 'existant'
                              then (ref.offre_a(c.offre_code, c.du)).sieges_inclus else 0 end;
  v_offre := coalesce(p_correction ->> 'offre', c.offre_code);
  v_p := coalesce((p_correction ->> 'places')::integer, v_places);
  v_s := coalesce((p_correction ->> 'societes')::integer, c.societes);

  if v_offre = c.offre_code and v_p = v_places and v_s = c.societes then
    -- L'identité seule change : les montants et les lignes se recopient.
    select e.* into v_an from facturation.facture_annuels fa
      join facturation.engagements_annuels e on e.id = fa.engagement_id where fa.facture_id = f.id;
    select x.* into v_fisc from facturation.fiscalite_en_vigueur(facturation.date_fiscale(f)) x;
    v_tva := round(f.montant_ht::numeric * v_fisc.taux, facturation.exposant_de_la_devise(f.devise));
    v_devis := jsonb_build_object(
      'cause', 'remplacement', 'licence', l.id, 'le', c.du,
      'periode', jsonb_build_object('du', c.du, 'au_exclu', c.au_exclu, 'ancre', c.ancre),
      'annuel', c.annuelle, 'mois_offerts', v_an.mois_offerts, 'prix_mensuel_ht', v_an.prix_mensuel_ht,
      'offre', c.offre_code, 'places', v_places, 'societes', c.societes,
      'prix_cycle_ht', c.prix_cycle_ht, 'part_cabinet_ht', c.part_cabinet_ht,
      'reference', f.reference_abonne, 'remplace_id', c.id,
      'deduction', case when c.deduction_ht::numeric > 0
                        then jsonb_build_object('vnu', c.deduction_ht, 'jours_restants', c.jours_restants,
                                                'jours_du_cycle', c.jours_du_cycle) end,
      'recharges', '[]'::jsonb, 'ht', f.montant_ht, 'taux', v_fisc.taux, 'tva', v_tva,
      'timbre', v_fisc.timbre, 'ttc', f.montant_ht::numeric + v_tva + v_fisc.timbre, 'devise', f.devise,
      'lignes', (select jsonb_agg(jsonb_build_object('ordinal', x.ordinal, 'libelle', x.libelle,
                                                     'montant_ht', x.montant_ht) order by x.ordinal)
                   from facturation.facture_lignes x where x.facture_id = f.id));
  else
    o := ref.offre_a(v_offre, c.du);
    if v_p < 0 or v_p > o.sieges_max or v_s < 1 or v_s > o.organisations_max then
      raise exception 'refus.remplacement.hors_offre' using errcode = 'check_violation';
    end if;
    -- L'offre en vigueur change avec la facture : ses empêchements se disent avant, jamais au paiement.
    if v_offre <> c.offre_code
       and c.offre_code = (select h.offre_code from facturation.forfait_courant_v h where h.licence_id = l.id) then
      select e.code, e.chiffres into v_emp from facturation.empechement_de_forfait(l.id, v_offre, v_jour) e;
      if v_emp.code is not null then
        raise exception '%', app.refus_avec_valeurs('refus.forfait.empeche', 'motif', v_emp.code,
                                                    'chiffres', v_emp.chiffres::text)
          using errcode = 'check_violation';
      end if;
    end if;
    v_devis := facturation.devis_de_periode(l.id, 'remplacement', c.du, jsonb_build_object(
      'periode', c.id, 'offre', v_offre, 'places', v_p, 'societes', v_s));
    if v_devis ? 'rien' then
      raise exception 'refus.remplacement.nulle' using errcode = 'check_violation';
    end if;
  end if;

  -- Ce que l'avoir total rendra : l'encaissé, moins ce que la première facture garde (son timbre).
  select coalesce(sum(e.montant::numeric), 0) into v_encaisse
    from facturation.encaissements e where e.facture_id = f.id;
  select x.* into t
    from (select r.timbre from plateforme.reglages_avoirs r
           where r.valide_des <= v_jour order by r.valide_des desc, r.rang desc limit 1) r
    cross join lateral facturation.timbres_de_l_avoir(f.id, r.timbre, true, coalesce(p_erreur, false)) x;
  v_rendu := greatest(0, v_encaisse - f.timbre::numeric - coalesce(t.timbre, 0) + coalesce(t.rendu, 0));
  v_solde := facturation.solde_crediteur(l.id);
  return jsonb_build_object(
    'devis', v_devis,
    'rendu', v_rendu,
    'reste', greatest(0, (v_devis ->> 'ttc')::numeric - v_rendu - v_solde),
    'credit', greatest(0, v_rendu + v_solde - (v_devis ->> 'ttc')::numeric),
    'change', (f.client_nom, f.destinataire_legal_id, f.client_adresse, f.destinataire_nom, f.montant_ht::numeric,
               c.offre_code, v_places, c.societes::integer)
              is distinct from
              (org.name, org.legal_id, org.adresse, v_nom, (v_devis ->> 'ht')::numeric, v_offre, v_p, v_s),
    'offre', v_offre, 'places', v_p, 'societes', v_s,
    'avant', jsonb_build_object('nom', f.client_nom, 'matricule', f.destinataire_legal_id,
                                'adresse', f.client_adresse, 'a_l_attention', f.destinataire_nom),
    'apres', jsonb_build_object('nom', org.name, 'matricule', org.legal_id,
                                'adresse', org.adresse, 'a_l_attention', v_nom),
    'nature', f.nature, 'numero', f.numero, 'offre_avant', c.offre_code, 'licence', l.id);
end $function$;
revoke all on function facturation.remplacement_chiffrer(uuid, boolean, jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION facturation.periode_ouvrir(p_licence uuid, p_devis jsonb, p_paiement uuid, p_jour date, p_acteur uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l          facturation.licences;
  v_du       date;
  v_au       date;
  v_ancre    date;
  v_nature   text;
  v_remplace uuid := nullif(p_devis ->> 'remplace_id', '')::uuid;
  v_nom      text;
  v_numero   text;
  v_facture  uuid;
  v_periode  uuid;
  v_sieges   integer;
  v_exp      smallint;
  v_ht       numeric := (p_devis ->> 'ht')::numeric;
  v_tva      numeric := (p_devis ->> 'tva')::numeric;
  v_timbre   numeric := (p_devis ->> 'timbre')::numeric;
  v_ded      jsonb := p_devis -> 'deduction';
  v_ligne    jsonb;
  v_src      record;
  v_reste_du numeric;
  v_impute   numeric;
  v_enc      uuid;
  v_restant  numeric;
  v_engagement uuid;
  v_offerts  jsonb;
  -- Une facture corrigée : ce qu'elle remplace, et l'avoir qui annule la première.
  v_corrige  jsonb := p_devis -> 'remplacement';
  v_avoir    jsonb;
  v_acteur   uuid := p_acteur;
begin
  if p_devis is null or not (p_devis ? 'periode') then
    raise exception 'refus.periode.devis_inconnu' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));

  -- Un paiement n'ouvre qu'une période : le même paiement rejoué ne fait rien de plus.
  if p_paiement is not null and exists (select 1 from facturation.periodes_payees x
                                         where x.paiement_id = p_paiement) then
    return jsonb_build_object('deja', true);
  end if;

  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;
  v_du := (p_devis -> 'periode' ->> 'du')::date;
  v_au := (p_devis -> 'periode' ->> 'au_exclu')::date;
  v_ancre := (p_devis -> 'periode' ->> 'ancre')::date;

  -- Le devis dit ce qu'il remplace : si la licence n'est plus dans l'état où il l'a chiffré, il est
  -- périmé (jamais deux périodes pour un jour, jamais une déduction sur une période qui n'est plus).
  if v_remplace is distinct from (select c.id from facturation.periode_effective(p_licence, v_du) c)
     or v_corrige is not null and exists (select 1 from facturation.periodes_payees s
                                           where s.remplace_id = v_remplace) then
    raise exception 'refus.periode.devis_obsolete' using errcode = 'check_violation';
  end if;

  if p_devis ->> 'cause' = 'reactivation' then
    v_offerts := facturation.jours_offerts_apres_l_echeance(p_licence, facturation.dette_de(p_licence,
      (select p.montee_demandee_id from facturation.paiements_en_ligne p where p.id = p_paiement)));
  end if;
  select p.display_name into v_nom from identity.profiles p where p.user_id = l.titulaire;
  if v_nom is null or length(btrim(v_nom)) = 0 then
    raise exception '%', app.refus_avec_valeurs('refus.facturation.destinataire_sans_nom',
                                                'destinataire', (l.titulaire)::text)
      using errcode = 'no_data_found';
  end if;
  if v_corrige is null then
    v_nature := case when v_remplace is not null then 'montee' else 'base' end;
  else
    -- L'avoir et la facture neuve naissent ensemble, ou aucun des deux : l'argent de l'un règle l'autre.
    v_nature := v_corrige ->> 'nature';
    v_acteur := (v_corrige ->> 'souscrit_par')::uuid;
    v_avoir := facturation.avoir_creer(
      (v_corrige ->> 'facture')::uuid, v_corrige ->> 'raison', null, (v_corrige ->> 'emis_par')::uuid,
      (v_corrige ->> 'valide_par')::uuid, (v_corrige ->> 'demande')::uuid,
      (v_corrige ->> 'erreur')::boolean, 'remplacee', null);
  end if;
  v_sieges := greatest(0, (p_devis ->> 'places')::integer
                          - (ref.offre_a(p_devis ->> 'offre', v_du)).sieges_inclus);
  v_numero := facturation.numero_de_facture(p_jour);

  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations, sieges_payants,
     montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, payeur_type, payeur_personne,
     destinataire_nom, reference_abonne, nature, couvre_du, couvre_au, ancre, part_mensuelle_ht,
     inclut_la_base, rang_du_debut)
  values
    (p_licence, v_numero, date_trunc('month', v_du)::date, p_jour, p_jour + facturation.jours_d_echeance(p_jour),
     p_devis ->> 'offre', (p_devis ->> 'societes')::smallint, v_sieges,
     v_ht, (p_devis ->> 'taux')::numeric, v_tva, v_timbre, v_ht + v_tva + v_timbre,
     p_devis ->> 'devise', 'titulaire', l.titulaire, v_nom, p_devis ->> 'reference', v_nature,
     v_du, v_au, v_ancre, (p_devis ->> 'prix_cycle_ht')::numeric,
     -- Tant que la comptabilité paie une part de la base, la facture du titulaire ne la contient pas
     -- (le relevé de la comptabilité la porte).
     (p_devis ->> 'part_cabinet_ht')::numeric = 0,
     (select count(*) from facturation.periodes_payees x
        left join facturation.periodes_arretees a on a.periode_id = x.id and a.le = x.du
        left join facturation.periodes_payees n on n.remplace_id = x.id and n.cause = 'remplacement'
       where x.licence_id = p_licence and x.du = v_du
         and (a.periode_id is not null or n.id is not null or x.id = v_remplace and v_corrige is not null)))
  returning id into v_facture;

  for v_ligne in select e from jsonb_array_elements(p_devis -> 'lignes') e loop
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
    values (v_facture, (v_ligne ->> 'ordinal')::smallint, v_ligne ->> 'libelle', 1,
            (v_ligne ->> 'montant_ht')::numeric, (v_ligne ->> 'montant_ht')::numeric);
  end loop;
  insert into facturation.facture_recharges (facture_id, recharge_id)
  select v_facture, (e ->> 'id')::uuid from jsonb_array_elements(p_devis -> 'recharges') e;

  insert into facturation.periodes_payees
    (licence_id, cause, du, au_exclu, ancre, offre_code, places, societes, prix_cycle_ht,
     part_cabinet_ht, remplace_id, deduction_ht, jours_restants, jours_du_cycle, annuelle, devise,
     facture_id, paiement_id, couvert_par_solde)
  values
    (p_licence, p_devis ->> 'cause', v_du, v_au, v_ancre, p_devis ->> 'offre',
     (p_devis ->> 'places')::smallint, (p_devis ->> 'societes')::smallint,
     (p_devis ->> 'prix_cycle_ht')::numeric, (p_devis ->> 'part_cabinet_ht')::numeric, v_remplace,
     coalesce((v_ded ->> 'vnu')::numeric, 0), (v_ded ->> 'jours_restants')::integer,
     (v_ded ->> 'jours_du_cycle')::integer, coalesce((p_devis ->> 'annuel')::boolean, false),
     p_devis ->> 'devise', v_facture, p_paiement, p_paiement is null)
  returning id into v_periode;

  -- La période payée passe d'abord ; les jours offerts qui restaient viennent ensuite.
  -- Une facture corrigée ne change aucun jour : ils sont déjà à leur place.
  if v_corrige is null then
    perform facturation.offertes_decaler(p_licence, v_du, v_au);
  end if;

  -- L'année est un engagement : 12 mois, au prix et aux mois offerts du jour de souscription. Il
  -- naît avec sa période et se lie à sa facture (la même fenêtre : du, du + 12 mois).
  if coalesce((p_devis ->> 'annuel')::boolean, false) then
    insert into facturation.engagements_annuels
      (licence_id, offre_code, du, au, prix_mensuel_ht, mois_offerts, montant_ht, souscrit_par)
    values (p_licence, p_devis ->> 'offre', v_du, v_au - 1,
            coalesce((p_devis ->> 'prix_mensuel_ht')::numeric,
                     (ref.offre_a(p_devis ->> 'offre', v_du)).prix_mensuel_ht::numeric),
            (p_devis ->> 'mois_offerts')::smallint, (p_devis ->> 'prix_cycle_ht')::numeric,
            coalesce(v_acteur, l.titulaire))
    returning id into v_engagement;
    insert into facturation.facture_annuels (facture_id, engagement_id)
    values (v_facture, v_engagement);
    -- Le choix de repartir pour un an suit la facture neuve.
    insert into facturation.annuels_a_repartir (licence_id, engagement_id, choisi_par, choisi_le)
    select r.licence_id, v_engagement, r.choisi_par, r.choisi_le
      from facturation.annuels_a_repartir r
      join facturation.facture_annuels fa on fa.engagement_id = r.engagement_id
     where fa.facture_id = (v_corrige ->> 'facture')::uuid and r.annule_le is null;
  end if;

  -- L'argent : le paiement de la demande d'abord, puis ce qui reste de dû se règle par les soldes
  -- créditeurs (un paiement reçu sans effet, un paiement en double, un avoir). Jamais deux fois le même euro.
  for v_src in
    select p.id, p.montant_ttc - coalesce(deja.montant, 0) as reste, e.reference, e.prestataire,
           e.le::date as le, facturation.moyen_encaissement_du_paiement(p.id) as moyen
      from facturation.paiements_en_ligne p
      join facturation.paiement_evenements e on e.paiement_id = p.id and e.etat = 'paye'
      join facturation.prestataires_paiement pp on pp.code = e.prestataire and pp.fait_entrer_argent
      left join lateral (select sum(en.montant) as montant
                           from facturation.paiement_imputations i
                           join facturation.encaissements en on en.id = i.encaissement_id
                          where i.paiement_id = p.id) impute on true
      left join lateral (select coalesce(impute.montant, 0)
                                + facturation.rembourse_sur(p.id, null) as montant) deja on true
     where p.licence_id = p_licence and p.objet <> 'facture'
       and p.montant_ttc > coalesce(deja.montant, 0)
     order by (p.id is not distinct from p_paiement) desc, e.le, p.id
  loop
    select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
    exit when v_reste_du <= 0;
    v_impute := least(v_src.reste, v_reste_du);
    insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
    values (v_facture, v_impute, v_src.moyen,
            v_src.prestataire || ' ' || coalesce(v_src.reference, v_src.id::text), v_src.le,
            coalesce(auth.uid(), p_acteur))
    returning id into v_enc;
    insert into facturation.paiement_imputations (paiement_id, encaissement_id) values (v_src.id, v_enc);
  end loop;
  for v_src in
    select x.id, x.montant - coalesce(deja.montant, 0) as reste, x.reference, x.prestataire,
           x.constate_le::date as le, facturation.moyen_encaissement_du_paiement(x.paiement_id) as moyen
      from facturation.paiements_en_double x
      left join lateral (select sum(en.montant) as montant
                           from facturation.double_imputations i
                           join facturation.encaissements en on en.id = i.encaissement_id
                          where i.double_id = x.id) impute on true
      left join lateral (select coalesce(impute.montant, 0)
                                + facturation.rembourse_sur(null, x.id) as montant) deja on true
     where x.licence_id = p_licence and x.montant > coalesce(deja.montant, 0)
     order by x.constate_le, x.id
  loop
    select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
    exit when v_reste_du <= 0;
    v_impute := least(v_src.reste, v_reste_du);
    insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
    values (v_facture, v_impute, v_src.moyen, v_src.prestataire || ' ' || v_src.reference, v_src.le,
            coalesce(auth.uid(), p_acteur))
    returning id into v_enc;
    insert into facturation.double_imputations (double_id, encaissement_id) values (v_src.id, v_enc);
  end loop;
  -- L'argent rendu par un avoir règle par compensation : aucun paiement nouveau n'entre.
  for v_src in
    select x.avoir_id as id, x.reste, a.numero as reference, a.emise_le as le
      from facturation.sources_de_solde(p_licence, null) x
      join facturation.factures a on a.id = x.avoir_id
     order by a.created_at, a.numero
  loop
    select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
    exit when v_reste_du <= 0;
    v_impute := least(v_src.reste, v_reste_du);
    insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
    values (v_facture, v_impute, 'compensation', v_src.reference, p_jour, coalesce(auth.uid(), p_acteur))
    returning id into v_enc;
    insert into facturation.avoir_imputations (avoir_id, encaissement_id) values (v_src.id, v_enc);
  end loop;
  select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
  if v_reste_du > 0 then
    -- Payé moins que le devis : aucune demi-période. L'appelant dit l'échec ; l'argent reste là.
    raise exception 'refus.periode.paiement_insuffisant' using errcode = 'check_violation',
      detail = format('reste %s sur la facture %s', v_reste_du, v_numero);
  end if;
  -- Payé plus que le devis : le surplus reste un solde créditeur, imputé à la période suivante.
  if p_paiement is not null then
    select p.montant_ttc - coalesce(sum(en.montant), 0) into v_restant
      from facturation.paiements_en_ligne p
      left join facturation.paiement_imputations i on i.paiement_id = p.id
      left join facturation.encaissements en on en.id = i.encaissement_id
     where p.id = p_paiement group by p.montant_ttc;
    if v_restant > 0 then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (facturation.societe_facturee(p_licence), p_acteur, 'paiement.trop_percu', 'facturation',
              'paiements_en_ligne', p_paiement,
              jsonb_build_object('facture_id', v_facture, 'trop_percu', v_restant,
                                 'motif', 'surplus_du_devis'));
    end if;
  end if;

  -- Toute autre demande encore ouverte est obsolète : elle se retire, nommée, et ne s'ouvre plus.
  perform facturation.demandes_a_retirer(
    p_licence, 'remplacee_par_une_periode',
    (select p.montee_demandee_id from facturation.paiements_en_ligne p where p.id = p_paiement));

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  select lo.tenant_id, p_acteur, 'facture.emise', 'facturation', 'factures', v_facture,
         jsonb_build_object('numero', v_numero, 'nature', v_nature, 'cause', p_devis ->> 'cause',
                            'du', v_du, 'au', v_au - 1, 'ttc', v_ht + v_tva + v_timbre,
                            'par', 'periode_ouvrir')
         || case when v_offerts is null then '{}'::jsonb
                 else jsonb_build_object('jours_offerts', v_offerts) end
    from (select facturation.societe_facturee(p_licence) as tenant_id) lo;
  if v_corrige is null then
    perform facturation.avertir_de_la_facture(v_facture);
  else
    -- L'offre corrigée s'ouvre aujourd'hui, une fois sa période payée : rien d'autre ne devient dû.
    if p_devis ->> 'offre' <> v_corrige ->> 'offre'
       and v_corrige ->> 'offre' = (select c.offre_code from facturation.forfait_courant_v c
                                     where c.licence_id = p_licence) then
      perform facturation.forfait_inscrire(p_licence, p_devis ->> 'offre', p_jour);
    end if;
    -- Un seul avis : l'avoir, la facture neuve, et l'abonnement qui continue.
    perform facturation.avoir_dire((v_avoir ->> 'avoir_id')::uuid);
  end if;

  return coalesce(jsonb_build_object('avoir', v_avoir), '{}'::jsonb) || jsonb_build_object('facture_id', v_facture, 'periode_id', v_periode, 'numero', v_numero,
                            'nature', v_nature, 'du', v_du, 'au_exclu', v_au,
                            'ttc', v_ht + v_tva + v_timbre);
end $function$;

CREATE OR REPLACE FUNCTION facturation.demande_poser(p_licence uuid, p_devis jsonb, p_due_depuis date, p_jour date, p_acteur uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid := facturation.societe_facturee(p_licence);
  v_ttc    numeric := (p_devis ->> 'ttc')::numeric;
  v_credit numeric;
  v_res    jsonb;
begin
  -- Une licence dont la société a disparu ne se facture à personne : l'échec est nommé, la tour liste la
  -- licence et sa porte désigne la société (S10), plutôt qu'une violation de contrainte sans nom.
  if v_tenant is null then
    raise exception 'refus.facturation.licence_sans_societe' using errcode = 'check_violation';
  end if;
  -- Une facture attend sa correction : elle se règle d'abord, sinon la demande se perdrait.
  if not (p_devis ? 'remplacement') and p_due_depuis is null
     and (select o.devis ? 'remplacement' from facturation.demande_ouverte(p_licence) o) then
    raise exception 'refus.forfait.facture_a_corriger' using errcode = 'check_violation';
  end if;
  -- Le solde créditeur (argent déjà reçu, pas encore imputé) ne se redemande jamais : il couvre tout,
  -- la période s'ouvre tout de suite, réglée par lui ; il en couvre une part, on ne demande que le reste.
  -- Une facture corrigée se règle aussi avec ce que l'avoir de la première rendra dans le même geste.
  v_credit := facturation.solde_crediteur(p_licence) + coalesce((p_devis -> 'remplacement' ->> 'rendu')::numeric, 0);
  if v_credit >= v_ttc then
    perform facturation.demandes_a_retirer(p_licence, 'plus_rien_a_payer', null, true);
    v_res := facturation.periode_ouvrir(p_licence, p_devis, null, p_jour, p_acteur);
    return jsonb_build_object('par_acompte', true, 'periode', v_res);
  end if;
  v_res := facturation.montee_demandee_ouvrir(
    p_licence, v_tenant, p_devis,
    coalesce('Remplacement de la facture ' || (p_devis -> 'remplacement' ->> 'numero') || ' — ', '')
    || facturation.libelle_d_abonnement(p_devis ->> 'offre', (p_devis -> 'periode' ->> 'du')::date,
                                     (p_devis -> 'periode' ->> 'au_exclu')::date - 1),
    (select l.titulaire from facturation.licences l where l.id = p_licence), p_due_depuis, v_credit);
  if coalesce((v_res ->> 'deja')::boolean, false) then
    return v_res;
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, p_acteur, 'abonnement.a_payer', 'facturation', 'paiements_en_ligne',
          (v_res -> 'paiement' ->> 'paiement_id')::uuid,
          jsonb_build_object('ttc', v_ttc, 'credit_deduit', v_credit, 'cause', p_devis ->> 'cause',
                             'du', p_devis -> 'periode' ->> 'du',
                             'au', (p_devis -> 'periode' ->> 'au_exclu')::date - 1,
                             'due_depuis', p_due_depuis));
  return v_res;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.montee_demandee_ouvrir(p_licence uuid, p_tenant uuid, p_devis jsonb, p_libelle text, p_par uuid, p_due_depuis date, p_credit numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_le   date := (p_devis ->> 'le')::date;
  v_ttc  numeric := (p_devis ->> 'ttc')::numeric;
  v_dem  uuid;
  v_id   uuid;
begin
  -- Une demande à la fois par licence : la seconde attend la première, puis la voit (B-02).
  perform pg_advisory_xact_lock(hashtextextended('facturation.montee_demandee:' || p_licence::text, 0));

  -- Une facture attend sa correction : elle se règle d'abord, sinon la demande se perdrait.
  if not (p_devis ? 'remplacement') and p_due_depuis is null
     and (select o.devis ? 'remplacement' from facturation.demande_ouverte(p_licence) o) then
    raise exception 'refus.forfait.facture_a_corriger' using errcode = 'check_violation';
  end if;

  -- Une facture a un destinataire nommé : sans nom, aucune demande ne s'ouvre (nommé, avant tout
  -- paiement), plutôt qu'un lien payé pour une facture qu'on ne saurait pas émettre.
  if not exists (select 1 from identity.profiles pr
                  where pr.user_id = (select l.titulaire from facturation.licences l where l.id = p_licence)
                    and length(btrim(coalesce(pr.display_name, ''))) > 0) then
    raise exception '%', app.refus_avec_valeurs(
      'refus.facturation.destinataire_sans_nom', 'destinataire',
      coalesce((select l.titulaire::text from facturation.licences l where l.id = p_licence), ''))
      using errcode = 'no_data_found';
  end if;

  -- La même demande, encore à payer : on la rend telle quelle.
  select p.id into v_id
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where d.licence_id = p_licence and d.le = v_le and d.devis = p_devis
     and p.montant_ttc = v_ttc - p_credit
     and d.due_depuis is not distinct from p_due_depuis
     and v.etat in ('a_payer', 'lien_cree', 'non_abouti', 'refuse')
   order by d.cree_le desc limit 1;
  if v_id is not null then
    return jsonb_build_object('change', false, 'deja', true, 'paiement',
      (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id));
  end if;

  -- Une demande qui en remplace une autre la retire (T08) : un seul lien ouvert par licence.
  perform facturation.demandes_a_retirer(p_licence, 'devis_perime');

  insert into facturation.montees_demandees
    (licence_id, par_societe, offre_code, le, demande_par, due_depuis, devis)
  values (p_licence, p_tenant, p_devis ->> 'offre', v_le, p_par, p_due_depuis, p_devis)
  returning id into v_dem;

  insert into facturation.paiements_en_ligne
    (licence_id, objet, montee_demandee_id, libelle, montant_ht, taux_tva, montant_tva, timbre,
     credit_deduit, montant_ttc, devise, cree_par)
  values
    (p_licence, 'montee_demandee', v_dem, p_libelle, (p_devis ->> 'ht')::numeric,
     (p_devis ->> 'taux')::numeric, (p_devis ->> 'tva')::numeric, (p_devis ->> 'timbre')::numeric,
     p_credit, v_ttc - p_credit, p_devis ->> 'devise', p_par)
  returning id into v_id;

  return jsonb_build_object('change', false, 'paiement',
    (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id));
end $function$;

CREATE OR REPLACE FUNCTION facturation.demande_ouvrir_sa_periode(p_demande uuid, p_paiement uuid, p_devis jsonb, p_reference text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d        facturation.montees_demandees;
  v_rendu  text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_jour   date;
  v_ouvert uuid;
  v_devis  jsonb;
  v_le     date;
begin
  select m.* into d from facturation.montees_demandees m where m.id = p_demande;
  v_jour := greatest((select facturation.jour_de_la_plateforme()), d.le);
  perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
  -- Un seul paiement à la fois par licence : la période se vérifie sur l'état que le précédent a laissé.
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
  if p_devis is null or not (p_devis ? 'periode') then
    raise exception 'refus.periode.devis_inconnu' using errcode = 'check_violation';
  end if;
  v_devis := facturation.devis_au_jour_du_paiement(p_demande, p_devis, v_jour);
  v_le := (v_devis ->> 'le')::date;
  if v_devis <> p_devis and (v_devis ->> 'ttc')::numeric > (p_devis ->> 'ttc')::numeric then
    -- Un règlement groupé se refuse entier : ses recharges non plus ne s'ouvrent pas à un prix périmé.
    if p_devis <> d.devis then
      raise exception 'refus.paiement.montant_perime' using errcode = 'check_violation';
    end if;
    -- Payé moins que le prix d'aujourd'hui : rien ne s'ouvre à un montant périmé. L'argent reste un
    -- solde créditeur, et une demande porte la différence.
    insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, 'devis_perime')
    on conflict (montee_id) do nothing;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (d.par_societe, d.demande_par, 'paiement.trop_percu', 'facturation', 'paiements_en_ligne', p_paiement,
            jsonb_build_object('motif', 'devis_perime', 'reference', p_reference,
                               'demande', v_devis -> 'ttc', 'paye', p_devis -> 'ttc'));
    perform facturation.demande_poser(d.licence_id, v_devis, d.due_depuis, v_jour, d.demande_par);
    perform set_config('request.jwt.claim.sub', v_rendu, true);
    return;
  end if;
  -- Le paiement qui met fin à un essai l'arrête au premier jour payé.
  perform facturation.essai_clore(d.licence_id, v_le, 'paiement');
  -- Une montée ouvre son offre ; une demande DUE, ou celle d'une place en plus, règle sans rien
  -- changer : une descente faite entre-temps reste faite. Une facture corrigée pose l'offre avec sa période.
  if d.due_depuis is null and not (d.devis ? 'capacite') and not (d.devis ? 'remplacement')
     and d.offre_code is distinct from (select c.offre_code from facturation.forfait_courant_v c
                                         where c.licence_id = d.licence_id) then
    perform public.forfait_changer(d.offre_code, d.par_societe, v_le);
  end if;
  perform set_config('malica.paye_d_abord_le', v_jour::text, true);
  perform set_config('malica.reference_du_paiement', p_reference, true);
  perform facturation.periode_ouvrir(d.licence_id, v_devis, p_paiement, v_jour, d.demande_par);
  perform set_config('malica.paye_d_abord_le', '', true);
  perform set_config('malica.reference_du_paiement', '', true);
  select c.id into v_ouvert from facturation.forfait_courant_v c where c.licence_id = d.licence_id;
  -- Reprise d'une ouverture refusée : la ligne du refus reste (ajout seul), la période dit le vrai.
  insert into facturation.montees_ouvertes (montee_id, forfait_id) values (d.id, v_ouvert)
  on conflict (montee_id) do nothing;
  -- Une place qui attendait encore se propose aussitôt sur la période neuve. Un échec ici se nomme et
  -- se rejoue : il ne défait pas la période payée.
  begin
    perform facturation.facturer_sur_le_champ(d.licence_id, v_jour);
  exception when others then
    perform facturation.blocage_inscrire(
      'demande_non_posee', d.licence_id, facturation.societe_facturee(d.licence_id),
      facturation.cle_du_refus(sqlerrm), jsonb_build_object('table', 'periodes_payees', 'etat', sqlstate));
  end;
  perform set_config('request.jwt.claim.sub', v_rendu, true);
end
$function$;

CREATE OR REPLACE FUNCTION facturation.devis_au_jour_du_paiement(p_demande uuid, p_devis jsonb, p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d       facturation.montees_demandees;
  v_cause text;
  v_neuf  jsonb;
  v_ht    numeric;
  v_tva   numeric;
begin
  select m.* into d from facturation.montees_demandees m where m.id = p_demande;
  v_cause := d.devis ->> 'cause';
  -- Une facture corrigée garde les dates de la première : son prix ne dépend pas du jour.
  if p_jour <= d.le or d.devis ? 'remplacement'
     or not (v_cause = 'conversion_essai' and facturation.essai_ouvert(d.licence_id)
             or facturation.dossier_ferme_entre(
                  d.licence_id, facturation.dette_de(d.licence_id, d.id), d.le, p_jour)) then
    return p_devis;
  end if;
  -- Ce qui était dû et n'a pas été payé à temps repart d'une ancre neuve ; le reste garde sa cause.
  if v_cause in ('renouvellement', 'naissance') or v_cause = 'conversion_essai' and d.due_depuis is not null then
    v_cause := 'reactivation';
  end if;
  v_neuf := facturation.devis_de_periode(d.licence_id, v_cause, p_jour, jsonb_strip_nulls(jsonb_build_object(
              'offre', d.devis ->> 'offre', 'ancre', p_jour, 'annuel', d.devis -> 'annuel',
              'capacite', d.devis -> 'capacite', 'places', d.devis -> 'places',
              'societes', d.devis -> 'societes')));
  if v_neuf ? 'rien' or p_devis = d.devis then
    return case when v_neuf ? 'rien' then p_devis else v_neuf end;
  end if;
  -- Un règlement groupé ajoute ses recharges au devis de la période : leurs lignes suivent.
  v_ht := (v_neuf ->> 'ht')::numeric + (p_devis ->> 'ht')::numeric - (d.devis ->> 'ht')::numeric;
  v_tva := round(v_ht * (v_neuf ->> 'taux')::numeric, facturation.exposant_de_la_devise(v_neuf ->> 'devise'));
  return v_neuf || jsonb_build_object(
    'lignes', (v_neuf -> 'lignes') || coalesce(
      (select jsonb_agg(l.ligne order by l.rang)
         from jsonb_array_elements(p_devis -> 'lignes') with ordinality l(ligne, rang)
        where l.rang > jsonb_array_length(d.devis -> 'lignes')), '[]'::jsonb),
    'recharges', p_devis -> 'recharges',
    'ht', v_ht, 'tva', v_tva, 'ttc', v_ht + v_tva + (v_neuf ->> 'timbre')::numeric);
end
$function$;

CREATE OR REPLACE FUNCTION facturation.demande_a_rechiffrer(p_demande uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d       facturation.montees_demandees;
  v_jour  date := facturation.jour_de_la_plateforme();
  v_due   jsonb;
  v_devis jsonb;
begin
  -- Le devis d'aujourd'hui s'il n'est plus celui de la demande ; vide : la demande est à jour.
  select m.* into d from facturation.montees_demandees m where m.id = p_demande;
  if d.devis ? 'remplacement' then
    return null;
  elsif d.devis ? 'capacite' then
    v_due := facturation.capacite_a_proposer(d.licence_id, v_jour);
  elsif d.due_depuis is not null then
    v_due := facturation.periode_due(d.licence_id, v_jour);
  elsif d.devis ? 'cause' and v_jour > d.le then
    v_due := jsonb_build_object('cause', d.devis ->> 'cause', 'le', v_jour, 'ancre', v_jour,
                                'offre', d.devis ->> 'offre', 'annuel', d.devis -> 'annuel');
  end if;
  if v_due is null then
    return null;
  end if;
  v_devis := facturation.devis_de_periode(d.licence_id, v_due ->> 'cause', (v_due ->> 'le')::date,
                                          jsonb_strip_nulls(v_due - 'cause' - 'le'));
  return case when v_devis ? 'rien' or v_devis = d.devis then null else v_devis end;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.capacite_proposer(p_licence uuid, p_jour date, p_acteur uuid, p_rechiffrer boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_due    jsonb := facturation.capacite_a_proposer(p_licence, p_jour);
  v_devis  jsonb;
  o        record;
  c        record;
  v_res    jsonb;
  v_tenant uuid;
  v_pid    uuid;
  v_cle    text;
  a        record;
  l        facturation.licences;
begin
  select * into o from facturation.demande_ouverte(p_licence);
  if v_due is not null then
    v_devis := facturation.devis_de_periode(p_licence, 'montee', p_jour, v_due - 'cause' - 'le');
  end if;
  if v_devis is null or v_devis ? 'rien' then
    -- La place est partie ou payée : sa demande disparaît avec elle.
    if o.devis ? 'capacite' then
      insert into facturation.demandes_retirees (demande_id, motif) values (o.demande_id, 'plus_rien_a_payer')
      on conflict (demande_id) do nothing;
    end if;
    return null;
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence;
  -- Qui attend, le dernier arrivé d'abord : une société, sinon une personne.
  select x.genre, x.nom, x.depuis into a
    from (select 'societe' as genre, org.name as nom, lo.rattachee_le as depuis
            from facturation.societes_en_attente_v s
            join facturation.licence_organisations lo on lo.tenant_id = s.tenant_id
            join identity.organizations org on org.id = s.tenant_id
           where s.licence_id = p_licence
          union all
          select 'place', coalesce(nullif(btrim(pr.display_name), ''), u.email::text), m.created_at
            from facturation.places_en_attente_v s
            join identity.memberships m on m.id = s.membership_id
            join auth.users u on u.id = s.user_id
            left join identity.profiles pr on pr.user_id = s.user_id
           where s.licence_id = p_licence) x
   order by x.depuis desc, x.genre desc limit 1;
  if o.demande_id is not null then
    if o.devis ? 'capacite' then
      -- La même capacité, sur la même période : une seule demande, que la nuit ne rechiffre pas.
      if not p_rechiffrer
         and o.devis -> 'places' = v_devis -> 'places' and o.devis -> 'societes' = v_devis -> 'societes'
         and o.devis -> 'offre' = v_devis -> 'offre'
         and o.devis -> 'remplace_id' is not distinct from v_devis -> 'remplace_id' then
        return jsonb_build_object('change', false, 'deja', true, 'paiement',
          (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = o.paiement_id));
      end if;
    elsif o.devis ? 'remplacement' or o.cree_le >= a.depuis then
      -- La facture à corriger, ou l'offre que le titulaire vient de choisir passe d'abord ; la place se proposera ensuite.
      return null;
    end if;
  end if;
  v_res := facturation.demande_poser(p_licence, v_devis, null, p_jour, p_acteur);
  if v_res ? 'par_acompte' then
    return v_res;
  end if;
  v_tenant := facturation.societe_facturee(p_licence);
  v_pid := (v_res -> 'paiement' ->> 'paiement_id')::uuid;
  v_cle := facturation.cle_de_la_capacite(p_licence, v_devis);
  select * into c from facturation.capacite_payee(p_licence);
  -- Le titulaire, une fois par capacité demandée : un montant qui bouge ne se redit pas.
  if not notif.deja_dit('abonnement.' || a.genre || '_en_attente', v_cle || ':demande') then
    perform notif.emettre(v_tenant, 'abonnement.' || a.genre || '_en_attente',
      jsonb_build_object('paiement_id', v_pid, 'nom', a.nom,
                         'nombre', case a.genre when 'societe' then c.societes else c.places end,
                         'ttc', facturation.montant_en_texte((v_res -> 'paiement' ->> 'montant_ttc')::numeric,
                                                             v_devis ->> 'devise'),
                         'devise', v_devis ->> 'devise'),
      l.titulaire, v_cle || ':demande', notif.fenetre_de('rappel_annuel'));
  end if;
  -- La personne qui attend, une fois, dans l'application seulement.
  for a in
    select s.user_id, s.tenant_id, 'place:' || s.membership_id::text as cle
      from facturation.places_en_attente_v s where s.licence_id = p_licence
  loop
    if not notif.deja_dit('place.en_attente', a.cle) then
      perform notif.emettre(a.tenant_id, 'place.en_attente', '{}'::jsonb, a.user_id, a.cle,
                            notif.fenetre_de('rappel_annuel'));
    end if;
  end loop;
  return v_res;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.resiliation_poser(p_licence uuid, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_jour   date;
  v_statut text;
  v_prog   facturation.resiliations;
  v_fin    date;
  v_annee  date;
  v_effet  date;
  v_id     uuid;
  v_tenant uuid;
begin
  v_jour := facturation.jour_de_la_plateforme();
  select l.statut into v_statut from facturation.licences l where l.id = p_licence for update;
  if v_statut = 'resiliee' then
    return jsonb_build_object(
      'resiliee', true, 'immediate', true,
      'effet_le', (select r.effet_le from facturation.resiliations r
                    where r.licence_id = p_licence and r.statut = 'appliquee'
                    order by r.effet_le desc limit 1));
  end if;
  select r.* into v_prog from facturation.resiliations r
   where r.licence_id = p_licence and r.statut = 'programmee';
  if v_prog.id is not null then
    return jsonb_build_object('resiliee', false, 'immediate', false, 'effet_le', v_prog.effet_le);
  end if;

  v_fin := (facturation.periode_payee_d_avance(p_licence, v_jour)).fin;
  select max(e.au) + 1 into v_annee from facturation.engagements_en_vigueur_v e
   where e.licence_id = p_licence and e.au >= v_jour;
  -- Une durée offerte va jusqu'à son terme, comme une période payée.
  v_effet := facturation.offert_a_la_suite(
    p_licence, greatest(coalesce(v_fin, v_jour), coalesce(v_annee, v_jour), v_jour), v_jour);

  insert into facturation.resiliations (licence_id, effet_le, demandee_par)
  values (p_licence, v_effet, auth.uid())
  returning id into v_id;
  insert into facturation.demandes_retirees (demande_id, motif)
  select o.demande_id, 'resiliation' from facturation.demande_ouverte(p_licence) o
   where o.due_depuis is null and not (o.devis ? 'remplacement')
  on conflict (demande_id) do nothing;
  insert into facturation.service_de_licence (licence_id, le, servie, cause)
  values (p_licence, v_effet, false, 'resiliation');
  -- Une licence sans société n'a pas de locataire : l'acte se journalise chez la plateforme.
  v_tenant := coalesce(p_tenant, facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.resiliation', 'facturation', 'resiliations', v_id,
            jsonb_build_object('effet_le', v_effet, 'immediate', v_effet <= v_jour));
  end if;

  if v_effet <= v_jour then
    perform facturation.resiliation_appliquer(p_licence, v_effet);
    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = v_id;
    perform facturation.resiliation_dire(v_id, 'abonnement.resilie');
  else
    perform facturation.resiliation_dire(v_id, 'abonnement.resiliation_programmee');
  end if;
  return jsonb_build_object('resiliee', v_effet <= v_jour, 'immediate', v_effet <= v_jour,
                            'effet_le', v_effet);
end $function$;

CREATE OR REPLACE FUNCTION plateforme.demande_retirer(p_demande uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  d        facturation.montees_demandees;
  v_etat   text;
  v_n      integer;
  v_tenant uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into d from facturation.montees_demandees x where x.id = p_demande;
  if d.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = 'no_data_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
  select v.etat into v_etat
    from facturation.paiements_en_ligne_v v
   where v.objet = 'montee_demandee'
     and v.paiement_id = (select p.id from facturation.paiements_en_ligne p
                           where p.montee_demandee_id = d.id order by p.cree_le desc limit 1);
  if v_etat = 'paye' or exists (select 1 from facturation.montees_ouvertes o where o.montee_id = d.id) then
    raise exception 'refus.demande.deja_payee' using errcode = 'check_violation';
  end if;
  -- Une facture à corriger dont la demande a déjà cédé la place : la tour y renonce, sans toucher l'autre.
  if v_etat = 'remplace' and d.devis ? 'remplacement'
     and exists (select 1 from plateforme.a_traiter_de_la_facture_a_corriger() x where x.objet_id = d.id) then
    insert into plateforme.interventions (licence_id, acte, motif, valeur_text)
    values (d.licence_id, 'retrait_demande', v_motif, p_demande::text);
    return jsonb_build_object('demande', p_demande, 'change', true, 'retirees', 0);
  end if;
  if v_etat is null or v_etat = 'remplace' then
    return jsonb_build_object('demande', p_demande, 'change', false, 'retirees', 0);
  end if;

  v_n := facturation.demandes_a_retirer(d.licence_id, 'retiree_par_la_tour');
  insert into plateforme.interventions (licence_id, acte, motif, valeur_text)
  values (d.licence_id, 'retrait_demande', v_motif, p_demande::text);
  v_tenant := coalesce(facturation.societe_facturee(d.licence_id),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.demande_retiree', 'facturation', 'montees_demandees',
            p_demande, jsonb_build_object('motif', v_motif, 'licence', d.licence_id, 'retirees', v_n));
  end if;
  return jsonb_build_object('demande', p_demande, 'change', true, 'retirees', v_n);
end $function$;

-- Écrire l'offre d'une licence : ses empêchements et son historique, une seule fois pour toutes les portes.
create function facturation.forfait_inscrire(p_licence uuid, p_offre text, p_le date)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_emp     record;
  v_courant record;
  v_cible   record;
  v_motif   text;
begin
  select e.code, e.chiffres into v_emp
    from facturation.empechement_de_forfait(p_licence, p_offre, p_le) e;

  if v_emp.code is not null then
    raise exception '%', app.refus_avec_valeurs('refus.forfait.empeche', 'motif', (v_emp.code)::text, 'chiffres', (v_emp.chiffres)::text)
      using errcode = 'check_violation';
  end if;

  select f.id, f.offre_code, f.canal, f.effet_du into v_courant
    from facturation.forfait_courant_v f where f.licence_id = p_licence;

  select o.rang into v_cible
    from ref.offres o
   where o.code = p_offre and o.effective_from <= p_le
   order by o.effective_from desc limit 1;

  select case when v_cible.rang > o.rang then 'montee' else 'descente' end into v_motif
    from ref.offres o
   where o.code = v_courant.offre_code and o.effective_from <= p_le
   order by o.effective_from desc limit 1;

  update facturation.forfait_historique
     set effet_au = p_le
   where licence_id = p_licence and effet_au is null;

  insert into facturation.forfait_historique
    (licence_id, offre_code, offre_depuis, canal, effet_du, motif, decide_par)
  values
    (p_licence, p_offre, p_le, v_courant.canal, p_le, v_motif, auth.uid());
end $function$;
revoke all on function facturation.forfait_inscrire(uuid, text, date) from public, anon, authenticated;
grant execute on function facturation.forfait_inscrire(uuid, text, date) to portier;
-- Le portier passe par elle : il n'écrit plus l'historique lui-même.
revoke insert, update on facturation.forfait_historique from portier;

CREATE OR REPLACE FUNCTION public.forfait_changer(p_offre text, p_tenant uuid DEFAULT NULL::uuid, p_le date DEFAULT NULL::date)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  p_le      date := coalesce($3, plateforme.jour_de_la_plateforme());
begin
  -- Un engagement à l'année ferme la DESCENTE ; la montée reste ouverte : elle relance l'année
  -- (`devis_de_periode`), elle ne s'écrit plus à part.
  if exists (select 1 from facturation.engagements_en_vigueur_v e
              where e.licence_id = v_licence and e.au >= p_le)
     and (ref.offre_a(p_offre, p_le)).rang
         <= (select (ref.offre_a(f.offre_code, p_le)).rang
               from facturation.forfait_courant_v f where f.licence_id = v_licence) then
    raise exception '%', app.refus_avec_valeurs('refus.forfait.empeche', 'motif', 'engagement_annuel', 'chiffres', '{}') using errcode = 'check_violation';
  end if;

  perform facturation.forfait_inscrire(v_licence, p_offre, p_le);
  return true;
end $function$;

CREATE OR REPLACE FUNCTION facturation.avoir_chiffrer(p_facture uuid, p_raison text, p_montant_ht numeric, p_demande uuid, p_erreur boolean, p_suite text, p_arret_le date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f          facturation.factures;
  r          plateforme.reglages_avoirs;
  v_jour     date := facturation.jour_de_la_plateforme();
  v_raison   text := nullif(btrim(coalesce(p_raison, '')), '');
  v_cle      text;
  v_exp      integer;
  v_credite  numeric;
  v_tva_prec numeric;
  v_reste    numeric;
  v_ht       numeric;
  v_apres    numeric;
  v_tva      numeric;
  v_timbre   numeric := 0;
  v_rendu    numeric := 0;
  v_max      numeric;
  v_en_cours boolean;
  v_tenant   uuid;
begin
  select x.* into f from facturation.factures x where x.id = p_facture;
  if f.id is null then
    raise exception 'refus.introuvable.facture' using errcode = 'no_data_found';
  end if;
  -- Une facture née est émise ; reste ce qui n'en est pas une : un avoir (on ne corrige pas un
  -- avoir, on émet une facture) et les anciennes valeurs de statut qui la disent annulée.
  if f.avoir_de is not null or f.statut in ('annulee', 'irrecouvrable') then
    raise exception 'refus.avoir.facture_non_emise' using errcode = 'check_violation';
  end if;

  select x.* into r from plateforme.reglages_avoirs x
   where x.valide_des <= v_jour order by x.valide_des desc, x.rang desc limit 1;
  if r.id is null then
    raise exception 'refus.facturation.serie_absente' using errcode = 'no_data_found';
  end if;

  if v_raison is null or char_length(v_raison) < r.raison_min then
    raise exception '%', app.refus_avec_valeurs('refus.avoir.raison_trop_courte',
                                                'min', r.raison_min::text)
      using errcode = 'check_violation';
  end if;
  v_cle := lower(regexp_replace(v_raison, '\s+', ' ', 'g'));

  if exists (select 1 from facturation.avoirs_manuels m
              where m.origine_id = f.id and m.motif_cle = v_cle)
     or exists (select 1 from facturation.avoirs_demandes d
                 where d.origine_id = f.id and d.motif_cle = v_cle
                   and d.id is distinct from p_demande
                   and not exists (select 1 from facturation.avoirs_demandes_validees v
                                    where v.demande_id = d.id)) then
    raise exception 'refus.avoir.motif_deja_credite' using errcode = 'check_violation';
  end if;

  select d.exposant into v_exp from ref.devises d where d.code = f.devise;
  select coalesce(sum(-a.montant_ht::numeric), 0), coalesce(sum(-a.montant_tva::numeric), 0)
    into v_credite, v_tva_prec
    from facturation.factures a where a.avoir_de = f.id;
  v_reste := facturation.credit_restant(f.id);
  -- La période qui court encore : l'avoir ne dit pas, seul, si l'abonnement continue.
  v_en_cours := exists (select 1 from facturation.periodes_effectives_v e
                         where e.facture_id = f.id and e.fin_effective > v_jour);
  -- L'arrêt ne rend que les jours qui ne seront pas servis.
  v_max := case when p_suite = 'arret' and v_reste > 0
                then plateforme.credit_a_l_arret(f.id, p_arret_le) else v_reste end;
  v_ht := coalesce(p_montant_ht, v_max);
  if v_ht <= 0 and v_reste > 0 or v_ht <> round(v_ht, v_exp) then
    raise exception 'refus.avoir.montant_invalide' using errcode = 'check_violation';
  end if;
  if v_ht > v_reste or v_reste <= 0 then
    raise exception '%', app.refus_avec_valeurs('refus.avoir.depasse_le_reste',
                                                'reste', v_reste::text, 'devise', f.devise)
      using errcode = 'check_violation';
  end if;

  if v_ht > v_max then
    raise exception '%', app.refus_avec_valeurs('refus.avoir.depasse_les_jours_non_servis',
                                                'max', v_max::text, 'devise', f.devise)
      using errcode = 'check_violation';
  end if;
  -- Deux réponses que personne ne devine : à qui est l'erreur, et ce que devient l'abonnement.
  if p_erreur is null then
    raise exception 'refus.avoir.erreur_non_dite' using errcode = 'check_violation';
  end if;
  -- Une facture neuve ne remplace que toute la première.
  if p_suite = 'remplacee' and v_ht <> f.montant_ht::numeric then
    raise exception 'refus.remplacement.deja_credite' using errcode = 'check_violation';
  end if;
  -- Une correction demandée sur cette facture va jusqu'au bout, ou la tour la retire d'abord.
  if p_suite is distinct from 'remplacee'
     and exists (select 1 from facturation.demande_ouverte(f.licence_id) o
                  where o.devis -> 'remplacement' ->> 'facture' = f.id::text) then
    raise exception 'refus.avoir.correction_en_attente' using errcode = 'check_violation';
  end if;
  if v_en_cours and coalesce(p_suite not in ('arret', 'geste', 'remplacee'), true) then
    raise exception 'refus.avoir.suite_non_choisie' using errcode = 'check_violation';
  end if;

  v_apres := v_credite + v_ht;
  -- Le dernier avoir solde la TVA au centime près : la somme des avoirs vaut la facture.
  v_tva := case when v_apres = f.montant_ht::numeric
                then f.montant_tva::numeric - v_tva_prec
                else least(round(v_ht * f.taux_tva, v_exp), f.montant_tva::numeric - v_tva_prec)
           end;

  -- Le timbre : une seule fois par facture d'origine, selon le réglage ; à la charge de l'émetteur, il ne touche pas
  -- le total et se compte une fois par avoir, au tarif du jour.
  select x.timbre, x.rendu into v_timbre, v_rendu
    from facturation.timbres_de_l_avoir(f.id, r.timbre, v_apres = f.montant_ht::numeric, p_erreur) x;

  v_tenant := coalesce(f.payeur_tenant_id, facturation.societe_facturee(f.licence_id));
  if v_tenant is null then
    raise exception 'refus.avoir.societe_introuvable' using errcode = 'no_data_found';
  end if;

  return jsonb_build_object(
    'origine', f.id, 'numero_origine', f.numero, 'raison', v_raison, 'motif_cle', v_cle,
    'reste_avant', v_reste, 'montant_ht', v_ht, 'montant_tva', v_tva, 'timbre', v_timbre,
    'devise', f.devise,
    'timbre_declare', case when r.timbre = 'a_charge_emetteur'
                           then (select x.timbre from facturation.fiscalite_en_vigueur(v_jour) x) else 0 end,
    'timbre_rendu', v_rendu,
    'erreur', p_erreur, 'suite', case when v_en_cours or p_suite = 'remplacee' then p_suite end,
    'arret_le', case when v_en_cours and p_suite = 'arret' then p_arret_le end,
    'total', (v_credite = 0 and v_ht = f.montant_ht::numeric),
    'tenant', v_tenant, 'jour', v_jour, 'serie', r.serie, 'chiffres', r.chiffres,
    'intitule', r.intitule, 'mention', r.mention, 'double_validation', r.double_validation,
    'mois_tva', case r.imputation_tva
                  when 'mois_de_la_facture' then date_trunc('month', f.emise_le::timestamptz)::date
                  else date_trunc('month', v_jour::timestamptz)::date end);
end
$function$;

CREATE OR REPLACE FUNCTION facturation.avoir_creer(p_facture uuid, p_raison text, p_montant_ht numeric, p_emis_par uuid, p_valide_par uuid, p_demande uuid, p_erreur boolean, p_suite text, p_arret_le date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f        facturation.factures;
  c        jsonb;
  v_id     uuid;
  v_ht     numeric;
  v_tva    numeric;
  v_timbre numeric;
begin
  select x.* into f from facturation.factures x where x.id = p_facture;
  -- L'argent rendu et l'argent dû d'un même payeur s'écrivent l'un après l'autre.
  perform pg_advisory_xact_lock(hashtextextended(
    case when f.payeur_type = 'cabinet' then 'facturation.cabinet:' || f.payeur_tenant_id::text
         else 'facturation.licence:' || f.licence_id::text end, 0));
  -- Deux avoirs de la même facture se suivent : le plafond se lit sur ce que le premier a écrit.
  perform pg_advisory_xact_lock(hashtextextended('avoir:' || p_facture::text, 0));
  c := facturation.avoir_chiffrer(p_facture, p_raison, p_montant_ht, p_demande, p_erreur, p_suite, p_arret_le);
  v_ht := (c ->> 'montant_ht')::numeric;
  v_tva := (c ->> 'montant_tva')::numeric;
  v_timbre := (c ->> 'timbre')::numeric;

  perform set_config('malica.avoir_porte', 'ouvert', true);
  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
     sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, avoir_de,
     payeur_type, payeur_tenant_id, payeur_personne, destinataire_nom, destinataire_legal_id,
     reference_abonne, nature, couvre_du, couvre_au, client_nom, client_adresse)
  values
    (f.licence_id,
     facturation.numero_de_serie((c ->> 'serie'), (c ->> 'chiffres')::smallint,
                                 (c ->> 'jour')::date),
     f.periode, (c ->> 'jour')::date, (c ->> 'jour')::date, f.offre_code, f.organisations,
     f.sieges_payants, -v_ht, f.taux_tva, -v_tva, v_timbre, -v_ht - v_tva + v_timbre, f.devise,
     f.id, f.payeur_type, f.payeur_tenant_id, f.payeur_personne, f.destinataire_nom,
     f.destinataire_legal_id, f.reference_abonne, 'avoir', f.couvre_du, f.couvre_au,
     f.client_nom, f.client_adresse)
  returning id into v_id;
  perform set_config('malica.avoir_porte', '', true);

  -- Un avoir total reprend les lignes de la facture, en négatif ; un avoir partiel dit sa part.
  if (c ->> 'total')::boolean then
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht, licence_id, tenant_id)
    select v_id, l.ordinal, l.libelle, l.quantite, -l.prix_unitaire::numeric,
           -l.montant_ht::numeric, l.licence_id, l.tenant_id
      from facturation.facture_lignes l where l.facture_id = f.id;
  else
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht, licence_id)
    values (v_id, 1, (c ->> 'intitule') || ' — ' || (c ->> 'raison'), 1, -v_ht, -v_ht,
            f.licence_id);
  end if;

  insert into facturation.avoirs_manuels
    (avoir_id, origine_id, raison, motif_cle, emis_par, valide_par, mois_tva, intitule, mention,
     timbre_rendu, timbre_declare, erreur_de_la_plateforme)
  values (v_id, f.id, c ->> 'raison', c ->> 'motif_cle', p_emis_par, p_valide_par,
          (c ->> 'mois_tva')::date, c ->> 'intitule', c ->> 'mention',
          (c ->> 'timbre_rendu')::numeric, (c ->> 'timbre_declare')::numeric, p_erreur);
  if c ->> 'suite' is not null then
    insert into facturation.avoirs_suites (avoir_id, suite, arret_le, dite_par)
    values (v_id, c ->> 'suite', (c ->> 'arret_le')::date, p_emis_par);
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  values ((c ->> 'tenant')::uuid, auth.uid(), 'avoir.emis', 'facturation', 'factures', v_id,
          jsonb_build_object('origine', f.id, 'numero_origine', f.numero,
                             'raison', c ->> 'raison', 'montant_ht', v_ht,
                             'emis_par', p_emis_par, 'valide_par', p_valide_par,
                             'mois_tva', c ->> 'mois_tva', 'erreur_de_la_plateforme', p_erreur,
                             'suite', c ->> 'suite', 'arret_le', c ->> 'arret_le'));

  -- Remplacée : l'avis attend la facture neuve, qu'il nomme.
  if c ->> 'suite' is distinct from 'remplacee' then
    perform facturation.avoir_dire(v_id);
  end if;
  if c ->> 'suite' = 'arret' then
    perform facturation.periode_arreter(v_id, p_emis_par);
  end if;

  return jsonb_build_object(
    'avoir_id', v_id, 'numero', (select a.numero from facturation.factures a where a.id = v_id),
    'origine_id', f.id, 'montant_ht', -v_ht, 'montant_tva', -v_tva,
    'montant_ttc', -v_ht - v_tva + v_timbre, 'devise', f.devise, 'mois_tva', c ->> 'mois_tva',
    'timbre_rendu', (c ->> 'timbre_rendu')::numeric, 'suite', c ->> 'suite', 'arret_le', c ->> 'arret_le',
    -- Ce que la période arrêtée devait à la facture d'avant se crédite sur celle-là.
    'a_crediter_aussi', (select jsonb_build_object('numero', a.numero, 'montant_ht', k.reste::text)
                           from facturation.periodes_payees p
                           join facturation.periodes_payees q on q.id = facturation.periode_deduite(p.id)
                           join facturation.factures a on a.id = q.facture_id
                           cross join lateral (select least(p.deduction_ht::numeric - facturation.deduction_consommee(p.id),
                                                            facturation.credit_restant(a.id)) as reste) k
                          where p.facture_id = f.id and c ->> 'suite' = 'arret' and k.reste > 0),
    'en_attente', false);
end
$function$;

create function facturation.facture_remplacer(p_facture uuid, p_raison text, p_emis_par uuid, p_valide_par uuid, p_demande uuid, p_erreur boolean, p_correction jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_jour    date := facturation.jour_de_la_plateforme();
  v_licence uuid;
  x         jsonb;
  c         jsonb;
  v_devis   jsonb;
  v_res     jsonb;
  v_pay     uuid;
  v_cle     text;
begin
  -- Deux clics se suivent : le second lit ce que le premier a écrit.
  select f.licence_id into v_licence from facturation.factures f where f.id = p_facture;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || v_licence::text, 0));
  x := facturation.remplacement_chiffrer(p_facture, p_erreur, p_correction);
  if not (x ->> 'change')::boolean then
    raise exception 'refus.remplacement.rien_a_corriger' using errcode = 'check_violation';
  end if;
  c := facturation.avoir_chiffrer(p_facture, p_raison, null, p_demande, p_erreur, 'remplacee', null);
  v_devis := (x -> 'devis') || jsonb_build_object('remplacement', jsonb_build_object(
    'facture', p_facture, 'numero', x -> 'numero', 'offre', x -> 'offre_avant', 'nature', x -> 'nature',
    'raison', c -> 'raison', 'erreur', p_erreur, 'emis_par', p_emis_par, 'valide_par', p_valide_par,
    'demande', p_demande, 'rendu', x -> 'rendu',
    'souscrit_par', (select e.souscrit_par from facturation.facture_annuels fa
                       join facturation.engagements_annuels e on e.id = fa.engagement_id
                      where fa.facture_id = p_facture)));
  -- Un corrigé redemandé remplace la demande précédente : jamais deux liens pour la même facture.
  v_res := facturation.demande_poser(v_licence, v_devis, null, v_jour, p_emis_par);
  if coalesce((v_res ->> 'par_acompte')::boolean, false) then
    v_res := v_res -> 'periode';
    return (v_res -> 'avoir') || jsonb_build_object('nouvelle', jsonb_build_object(
      'facture_id', v_res -> 'facture_id', 'numero', v_res -> 'numero',
      'montant_ttc', (v_res ->> 'ttc')::numeric::text));
  end if;

  v_pay := (v_res -> 'paiement' ->> 'paiement_id')::uuid;
  v_cle := 'remplacement:' || v_pay::text;
  if not notif.deja_dit('facture.a_remplacer.pme', v_cle) then
    perform notif.emettre(
      facturation.societe_facturee(v_licence), 'facture.a_remplacer.pme',
      jsonb_build_object('paiement_id', v_pay, 'origine', x ->> 'numero',
                         'reste', facturation.montant_en_texte((v_res -> 'paiement' ->> 'montant_ttc')::numeric,
                                                               v_devis ->> 'devise'),
                         'devise', v_devis ->> 'devise'),
      (select l.titulaire from facturation.licences l where l.id = v_licence),
      v_cle, notif.fenetre_de('rappel_annuel'));
  end if;
  return jsonb_build_object(
    'avoir_id', null, 'origine_id', p_facture, 'devise', v_devis -> 'devise', 'en_attente', false,
    'a_regler', (v_res -> 'paiement' ->> 'montant_ttc')::numeric::text);
end $function$;
revoke all on function facturation.facture_remplacer(uuid, text, uuid, uuid, uuid, boolean, jsonb) from public, anon, authenticated;

create function plateforme.remplacement_lire(p_facture uuid, p_erreur boolean, p_correction jsonb)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  x jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  x := facturation.remplacement_chiffrer(p_facture, p_erreur, p_correction);
  return jsonb_build_object(
    'offre', x -> 'offre', 'places', x -> 'places', 'societes', x -> 'societes',
    'avant', x -> 'avant', 'apres', x -> 'apres', 'change', x -> 'change',
    'montant_ttc', (x -> 'devis' ->> 'ttc')::numeric::text,
    'reste', (x ->> 'reste')::numeric::text, 'credit', (x ->> 'credit')::numeric::text,
    'devise', x -> 'devis' -> 'devise',
    'offres', (select jsonb_agg(jsonb_build_object('code', o.code, 'libelle', o.libelle) order by o.rang)
                 from ref.offre_codes k
                 cross join lateral ref.offre_a(k.code, (x -> 'devis' -> 'periode' ->> 'du')::date) o
                where o.code is not null));
end $function$;
revoke all on function plateforme.remplacement_lire(uuid, boolean, jsonb) from public, anon;
grant execute on function plateforme.remplacement_lire(uuid, boolean, jsonb) to authenticated;
comment on function plateforme.remplacement_lire(uuid, boolean, jsonb) is
  'Ce que serait la facture neuve : l''identité du dossier aujourd''hui, le montant de l''offre corrigée, et ce qui resterait à régler. Rien n''est écrit.';

create function plateforme.a_traiter_de_la_facture_a_corriger()
 returns table(famille text, objet_id uuid, societe uuid, montant numeric, devise text, depuis timestamp with time zone, cle_du_refus text, porte text)
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- Une facture à remplacer qui attend le reste à régler : la première vaut encore, la neuve n'existe pas.
  select 'facture_a_corriger'::text, d.id, facturation.societe_facturee(d.licence_id), p.montant_ttc::numeric,
         p.devise, d.cree_le, null::text, 'plateforme.demande_retirer'::text
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
   where d.devis ? 'remplacement'
     and not exists (select 1 from facturation.montees_demandees s
                      where s.licence_id = d.licence_id and s.cree_le > d.cree_le
                        and s.devis -> 'remplacement' ->> 'facture' = d.devis -> 'remplacement' ->> 'facture')
     and not exists (select 1 from facturation.avoirs_manuels m
                      where m.origine_id = (d.devis -> 'remplacement' ->> 'facture')::uuid)
     and not exists (select 1 from facturation.demandes_retirees r
                      where r.demande_id = d.id and r.motif = 'retiree_par_la_tour')
     and not exists (select 1 from plateforme.interventions i
                      where i.licence_id = d.licence_id and i.acte = 'retrait_demande'
                        and i.valeur_text = d.id::text)
$function$;
revoke all on function plateforme.a_traiter_de_la_facture_a_corriger() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION facturation.avoir_dire(p_avoir uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a         record;
  v_code    text;
  v_cle     text := 'avoir:' || p_avoir::text;
  v_donnees jsonb;
  v_suite   text;
  n         facturation.factures;
begin
  select f.id, f.numero, f.emise_le, f.devise, f.licence_id, f.payeur_type, f.payeur_tenant_id, f.payeur_personne,
         -f.montant_ht::numeric as ht, -f.montant_tva::numeric as tva, -f.montant_ttc::numeric as ttc,
         m.raison, o.numero as origine, o.emise_le as origine_le, s.suite, s.arret_le,
         coalesce((select x.reste
                     from facturation.sources_de_solde(
                            case when f.payeur_type = 'cabinet' then null else f.licence_id end,
                            case when f.payeur_type = 'cabinet' then f.payeur_tenant_id end) x
                    where x.avoir_id = f.id), 0) as rendu
    into a
    from facturation.factures f
    join facturation.avoirs_manuels m on m.avoir_id = f.id
    join facturation.factures o on o.id = f.avoir_de
    left join facturation.avoirs_suites s on s.avoir_id = f.id
   where f.id = p_avoir;
  v_code := case when a.suite = 'remplacee' then 'facture.remplacee.pme'
                 when a.payeur_type = 'cabinet' then 'facture.avoir.cabinet' else 'facture.avoir.pme' end;
  -- Le même avoir ne se redit pas.
  if notif.deja_dit(v_code, v_cle) then
    return;
  end if;
  v_donnees := jsonb_build_object(
    'facture_id', a.id, 'numero', a.numero, 'le', to_char(a.emise_le, 'DD/MM/YYYY'),
    'origine', a.origine, 'origine_le', to_char(a.origine_le, 'DD/MM/YYYY'), 'raison', a.raison,
    'ht', facturation.montant_en_texte(a.ht, a.devise), 'tva', facturation.montant_en_texte(a.tva, a.devise),
    'ttc', facturation.montant_en_texte(a.ttc, a.devise),
    'rendu', facturation.montant_en_texte(a.rendu, a.devise), 'devise', a.devise);
  -- Remplacée : l'avis nomme l'avoir et la facture neuve, et dit ce qui reste au crédit du client.
  if a.suite = 'remplacee' then
    select x.* into n from facturation.factures x
     where x.id = facturation.facture_de_remplacement(p_avoir);
    perform notif.emettre(
      facturation.societe_facturee(a.licence_id), 'facture.remplacee.pme',
      v_donnees || jsonb_build_object(
        'facture_id', n.id, 'nouvelle', n.numero,
        'nouvelle_ttc', facturation.montant_en_texte(n.montant_ttc, n.devise),
        'suite', case when a.rendu > 0
          then coalesce(' ' || replace(replace(
                 notif.libelles_du_courriel(notif.langue_de_la_personne(a.payeur_personne)) ->> 'avoir.reste_au_credit',
                 '{{reste}}', facturation.montant_en_texte(a.rendu, a.devise)), '{{devise}}', a.devise), '')
          else '' end),
      a.payeur_personne, v_cle, notif.fenetre_de('reprise_quotidienne'));
    return;
  end if;
  if a.payeur_type = 'cabinet' then
    perform notif.emettre_aux_experts(a.payeur_tenant_id, v_code, v_donnees, v_cle,
                                      notif.fenetre_de('reprise_quotidienne'));
    return;
  end if;
  -- Ce que devient l'abonnement, dans la langue du titulaire ; rien quand la période est finie.
  v_suite := coalesce(replace(notif.libelles_du_courriel(notif.langue_de_la_personne(a.payeur_personne))
                                ->> ('avoir.abonnement.' || a.suite),
                              '{{arret}}', to_char(a.arret_le, 'DD/MM/YYYY')),
                      notif.libelles_du_courriel(notif.langue_de_la_personne(a.payeur_personne))
                                ->> ('avoir.abonnement.' || a.suite));
  perform notif.emettre(facturation.societe_facturee(a.licence_id), v_code,
                        v_donnees || jsonb_build_object('suite', coalesce(' ' || v_suite, '')),
                        a.payeur_personne, v_cle, notif.fenetre_de('reprise_quotidienne'));
end $function$;

drop function plateforme.avoir_emettre(uuid, text, numeric, boolean, text, date);
CREATE OR REPLACE FUNCTION plateforme.avoir_emettre(p_facture uuid, p_raison text, p_montant_ht numeric DEFAULT NULL::numeric, p_erreur boolean DEFAULT NULL::boolean, p_suite text DEFAULT NULL::text, p_arret_le date DEFAULT NULL::date, p_correction jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c         jsonb;
  v_demande uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_suite = 'remplacee' then
    if p_montant_ht is not null then
      raise exception 'refus.avoir.montant_invalide' using errcode = 'check_violation';
    end if;
    -- Ce qui empêche la facture neuve se dit avant ce qui empêcherait l'avoir.
    perform facturation.remplacement_chiffrer(p_facture, p_erreur, p_correction);
  end if;
  c := facturation.avoir_chiffrer(p_facture, p_raison, p_montant_ht, null, p_erreur, p_suite, p_arret_le);
  if not (c ->> 'double_validation')::boolean then
    if p_suite = 'remplacee' then
      return facturation.facture_remplacer(p_facture, p_raison, auth.uid(), null, null, p_erreur, p_correction);
    end if;
    return facturation.avoir_creer(p_facture, p_raison, p_montant_ht, auth.uid(), null, null,
                                   p_erreur, p_suite, p_arret_le);
  end if;
  -- Double validation ouverte : la demande attend une seconde personne de la tour.
  insert into facturation.avoirs_demandes (origine_id, raison, motif_cle, montant_ht, demandee_par,
                                          erreur_de_la_plateforme, suite, arret_le, correction)
  values (p_facture, c ->> 'raison', c ->> 'motif_cle', (c ->> 'montant_ht')::numeric, auth.uid(),
          p_erreur, c ->> 'suite', (c ->> 'arret_le')::date, p_correction)
  returning id into v_demande;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  values ((c ->> 'tenant')::uuid, auth.uid(), 'avoir.demande', 'facturation',
          'avoirs_demandes', v_demande,
          jsonb_build_object('origine', p_facture, 'raison', c ->> 'raison',
                             'montant_ht', (c ->> 'montant_ht')::numeric));
  return jsonb_build_object('en_attente', true, 'demande_id', v_demande,
                            'origine_id', p_facture);
end
$function$;
revoke all on function plateforme.avoir_emettre(uuid, text, numeric, boolean, text, date, jsonb) from public, anon;
grant execute on function plateforme.avoir_emettre(uuid, text, numeric, boolean, text, date, jsonb) to authenticated;
comment on function plateforme.avoir_emettre(uuid, text, numeric, boolean, text, date, jsonb) is
  'La tour émet un avoir : la raison, si l''erreur est la nôtre, et, quand la période court encore, si l''abonnement continue, s''arrête, ou continue sur une facture corrigée.';

CREATE OR REPLACE FUNCTION plateforme.avoir_valider(p_demande uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d facturation.avoirs_demandes;
  r jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('avoir-demande:' || p_demande::text, 0));
  select x.* into d from facturation.avoirs_demandes x where x.id = p_demande;
  if d.id is null then
    raise exception 'refus.avoir.demande_introuvable' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from facturation.avoirs_demandes_validees v where v.demande_id = d.id) then
    raise exception 'refus.avoir.demande_deja_validee' using errcode = 'check_violation';
  end if;
  if d.demandee_par = auth.uid() then
    raise exception 'refus.avoir.validation_par_un_autre' using errcode = 'check_violation';
  end if;
  -- Rechiffrée à la validation : si la facture a changé d'état depuis (un autre avoir), la
  -- demande échoue, nommément. Son propre motif ne la bloque pas.
  if d.suite = 'remplacee' then
    r := facturation.facture_remplacer(d.origine_id, d.raison, d.demandee_par, auth.uid(), d.id,
                                       d.erreur_de_la_plateforme, d.correction);
  else
    r := facturation.avoir_creer(d.origine_id, d.raison, d.montant_ht, d.demandee_par, auth.uid(),
                                 d.id, d.erreur_de_la_plateforme, d.suite, d.arret_le);
  end if;
  insert into facturation.avoirs_demandes_validees (demande_id, avoir_id, valide_par)
  values (d.id, (r ->> 'avoir_id')::uuid, auth.uid());
  return r;
end
$function$;

CREATE OR REPLACE FUNCTION plateforme.a_traiter_suite()
 RETURNS TABLE(famille text, objet_id uuid, societe uuid, montant numeric, devise text, depuis timestamp with time zone, cle_du_refus text, porte text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select * from plateforme.a_traiter_du_dossier_ferme()
  union all
  select * from plateforme.a_traiter_du_releve_partiel()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_societe()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_titulaire()
  union all
  select * from plateforme.a_traiter_de_l_echeance_hors_fenetre()
  union all
  select * from plateforme.a_traiter_du_perimetre_coupe()
  union all
  select * from plateforme.a_traiter_du_courriel_transactionnel()
  union all
  select * from plateforme.a_traiter_de_la_notification_inconnue()
  union all
  select * from plateforme.a_traiter_de_la_societe_sans_licence()
  union all
  select * from plateforme.a_traiter_des_licences_sans_societe_servie()
  union all
  select * from plateforme.a_traiter_des_reglages_manquants()
  union all
  select * from plateforme.a_traiter_de_la_periode_creditee()
  union all
  select * from plateforme.a_traiter_de_la_facture_a_corriger()
$function$;

-- ------------------------------------------------------------------------------------- Les avis

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('avoir.reste_au_credit', 'fr', 'Il vous reste {{reste}} {{devise}}, déduits de votre prochaine échéance ou rendus si vous le demandez.', '2026-12-01'),
  ('avoir.reste_au_credit', 'en', 'You have {{reste}} {{devise}} left, taken off your next payment or refunded if you ask for it.', '2026-12-01'),
  ('avoir.reste_au_credit', 'ar', 'بقي لكم {{reste}} {{devise}}، تُطرح من دفعتكم القادمة أو تُعاد إليكم إذا طلبتم ذلك.', '2026-12-01');
insert into notif.codes_transactionnels (code, categorie) values
  ('facture.remplacee.pme', 'facture_paiement'),
  ('facture.a_remplacer.pme', 'facture_paiement');
insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('facture.remplacee.pme', 'email', 'facture.remplacee.pme', '2026-12-01'),
  ('facture.a_remplacer.pme', 'email', 'facture.a_remplacer.pme', '2026-12-01');
insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton) values
  ('facture.remplacee.pme', 'app', 'fr', null, 'Facture corrigée : {{nouvelle}}', 'La facture {{nouvelle}} remplace la facture {{origine}}, annulée par l''avoir {{numero}}. Votre abonnement continue.{{suite}}', 'Voir mes factures', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.remplacee.pme', 'email', 'fr', 'Malica Office — votre facture corrigée {{nouvelle}}', 'La facture {{nouvelle}} remplace la facture {{origine}}', 'L''avoir {{numero}} du {{le_longue}} annule votre facture {{origine}} du {{origine_le_longue}}. Motif : {{raison}}. La facture {{nouvelle}} la remplace pour les mêmes dates : {{nouvelle_ttc}} {{devise}} TTC, déjà réglés. Votre abonnement continue.{{suite}} Si vous avez déduit la TVA de la première facture, votre comptabilité la corrige avec ces deux documents. Ils se téléchargent en PDF dans vos réglages, rubrique Abonnement.', 'Voir mes factures', '/pme/abonnement', '2026-12-01', 'neutre'),
  ('facture.remplacee.pme', 'app', 'en', null, 'Corrected invoice: {{nouvelle}}', 'Invoice {{nouvelle}} replaces invoice {{origine}}, cancelled by credit note {{numero}}. Your subscription continues.{{suite}}', 'View my invoices', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.remplacee.pme', 'email', 'en', 'Malica Office — your corrected invoice {{nouvelle}}', 'Invoice {{nouvelle}} replaces invoice {{origine}}', 'Credit note {{numero}} of {{le_longue}} cancels your invoice {{origine}} of {{origine_le_longue}}. Reason: {{raison}}. Invoice {{nouvelle}} replaces it for the same dates: {{nouvelle_ttc}} {{devise}} incl. VAT, already paid. Your subscription continues.{{suite}} If you deducted the VAT of the first invoice, your accountant corrects it with these two documents. They can be downloaded as PDFs from your settings, under Subscription.', 'View my invoices', '/pme/abonnement', '2026-12-01', 'neutre'),
  ('facture.remplacee.pme', 'app', 'ar', null, 'فاتورة مصحّحة: {{nouvelle}}', 'الفاتورة {{nouvelle}} تعوّض الفاتورة {{origine}} التي ألغاها الإشعار الدائن {{numero}}. اشتراككم مستمر.{{suite}}', 'عرض فواتيري', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.remplacee.pme', 'email', 'ar', 'Malica Office — فاتورتكم المصحّحة {{nouvelle}}', 'الفاتورة {{nouvelle}} تعوّض الفاتورة {{origine}}', 'الإشعار الدائن {{numero}} بتاريخ {{le_longue}} يلغي فاتورتكم {{origine}} بتاريخ {{origine_le_longue}}. السبب: {{raison}}. تعوّضها الفاتورة {{nouvelle}} للتواريخ نفسها: {{nouvelle_ttc}} {{devise}} باعتبار كل الأداءات، وهي خالصة. اشتراككم مستمر.{{suite}} إذا سبق لكم طرح الأداء على القيمة المضافة للفاتورة الأولى، فمحاسبتكم تصحّحه بهاتين الوثيقتين. تُنزَّلان بصيغة PDF من إعداداتكم، قسم الاشتراك.', 'عرض فواتيري', '/pme/abonnement', '2026-12-01', 'neutre'),
  ('facture.a_remplacer.pme', 'app', 'fr', null, 'Votre facture {{origine}} va être corrigée', 'Reste à régler : {{reste}} {{devise}} TTC, une fois compté ce que vous avez déjà payé. La facture corrigée naît au paiement. Votre dossier reste ouvert.', 'Payer', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('facture.a_remplacer.pme', 'email', 'fr', 'Malica Office — votre facture {{origine}} va être corrigée', 'Votre facture {{origine}} va être corrigée', 'Une facture corrigée remplacera votre facture {{origine}}, pour les mêmes dates. Reste à régler : {{reste}} {{devise}} TTC, une fois compté ce que vous avez déjà payé. L''avoir et la facture corrigée naissent au paiement. Votre dossier reste ouvert, et votre abonnement continue.', 'Payer en ligne', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('facture.a_remplacer.pme', 'app', 'en', null, 'Your invoice {{origine}} will be corrected', 'Left to pay: {{reste}} {{devise}} incl. VAT, after counting what you have already paid. The corrected invoice is issued on payment. Your file stays open.', 'Pay', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('facture.a_remplacer.pme', 'email', 'en', 'Malica Office — your invoice {{origine}} will be corrected', 'Your invoice {{origine}} will be corrected', 'A corrected invoice will replace your invoice {{origine}}, for the same dates. Left to pay: {{reste}} {{devise}} incl. VAT, after counting what you have already paid. The credit note and the corrected invoice are issued on payment. Your file stays open and your subscription continues.', 'Pay online', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('facture.a_remplacer.pme', 'app', 'ar', null, 'ستُصحَّح فاتورتكم {{origine}}', 'المتبقّي للدفع: {{reste}} {{devise}} باعتبار كل الأداءات، بعد احتساب ما سبق أن دفعتموه. تصدر الفاتورة المصحّحة عند الدفع. ملفكم يبقى مفتوحًا.', 'الدفع', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('facture.a_remplacer.pme', 'email', 'ar', 'Malica Office — ستُصحَّح فاتورتكم {{origine}}', 'ستُصحَّح فاتورتكم {{origine}}', 'ستعوّض فاتورة مصحّحة فاتورتكم {{origine}} للتواريخ نفسها. المتبقّي للدفع: {{reste}} {{devise}} باعتبار كل الأداءات، بعد احتساب ما سبق أن دفعتموه. يصدر الإشعار الدائن والفاتورة المصحّحة عند الدفع. ملفكم يبقى مفتوحًا واشتراككم مستمر.', 'الدفع عبر الإنترنت', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours');

commit;
