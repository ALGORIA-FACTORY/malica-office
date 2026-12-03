-- Le devis d'une période se chiffre sans rien écrire (lot P1, jalon J1).
--
-- Un seul calcul, pur (STABLE), qui dit ce qu'une période coûtera : le prix du cycle, la valeur non
-- utilisée de la période qu'elle remplace, la TVA et le timbre du jour où elle COMMENCE, les lignes
-- de la facture. Le paiement ouvre la période depuis ce devis, sans le recalculer ; plus de
-- « jouer l'émission puis la défaire par une exception » (`facture_jouee`, supprimée plus bas).
--
--   VNU = floor((2·P·r + n) / (2·n))      P = prix BRUT du cycle remplacé, n = ses jours, r = jours
--                                         restants (le jour de la montée compte comme non utilisé).
--   HT  = prix du cycle de la nouvelle offre − VNU     (un seul arrondi, sur la déduction)
--   TVA = round(HT × taux)                            (une seule TVA, sur le HT net)
--
-- Le prix de la période est celui de la grille du jour où elle commence (R9) ; le taux et le timbre
-- sont lus en un seul point, `facturation.date_fiscale` (R5). Un prix, un taux, un timbre manquant
-- est un échec nommé, jamais un zéro.

begin;

-- ---------------------------------------------------------------- la valeur non utilisée
create function facturation.valeur_non_utilisee(p_periode uuid, p_jour date)
returns table (vnu numeric, jours_restants integer, jours_du_cycle integer, prix_cycle_ht numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  e   facturation.periodes_effectives_v;
  v_u numeric;
  v_n integer;
  v_r integer;
begin
  select x.* into e from facturation.periodes_effectives_v x where x.id = p_periode;
  if e.id is null then
    raise exception 'refus.periode.introuvable' using errcode = 'no_data_found';
  end if;
  if p_jour < e.du or p_jour >= e.au_exclu then
    raise exception 'refus.periode.jour_hors_periode' using errcode = 'check_violation';
  end if;
  v_u := power(10::numeric, facturation.exposant_de_la_devise(e.devise));
  v_n := e.au_exclu - e.du;
  v_r := e.au_exclu - p_jour;
  vnu := floor((2 * (e.prix_cycle_ht::numeric * v_u) * v_r + v_n) / (2 * v_n)) / v_u;
  jours_restants := v_r;
  jours_du_cycle := v_n;
  prix_cycle_ht := e.prix_cycle_ht::numeric;
  return next;
end $$;
revoke all on function facturation.valeur_non_utilisee(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- l'état chiffrable d'une licence
-- Ce qui fait le prix d'un cycle un jour donné : la grille de l'offre à ce jour, les places et les
-- sociétés au-delà de l'inclus, la part qu'une comptabilité paie. Aucun repli : sans grille, échec.
create function facturation.prix_du_cycle(p_licence uuid, p_offre text, p_le date,
                                          p_sieges integer, p_societes integer)
returns table (total_ht numeric, offre_ht numeric, supplement_ht numeric, part_cabinet_ht numeric,
               libelle text, reference text)
language plpgsql stable security definer set search_path = '' as $$
declare
  g facturation.licences;
  o ref.offres;
begin
  o := ref.offre_a(p_offre, p_le);
  if o.code is null then
    raise exception '%', app.refus_avec_valeurs('refus.facturation.licence_sans_tarif',
                                                'offre', coalesce(p_offre, ''), 'le', p_le::text)
      using errcode = 'no_data_found';
  end if;
  offre_ht := o.prix_mensuel_ht::numeric;
  supplement_ht := o.prix_siege_sup::numeric * greatest(0, p_sieges - o.sieges_inclus)
                   + o.prix_organisation_sup::numeric * greatest(0, p_societes - o.organisations_incluses);
  total_ht := offre_ht + supplement_ht;
  libelle := o.libelle;
  -- La part de la comptabilité qui paie ce jour-là (comme `periodes_v`, jusqu'au lot P4).
  select coalesce(sum(oa.prix_mensuel_ht::numeric
                      - case when a.franchise_jusqu_au > p_le then a.franchise_ht::numeric else 0 end), 0)
    into part_cabinet_ht
    from facturation.acces a
    cross join lateral ref.offre_a(a.offre_code, a.offre_depuis) oa
   where a.licence_id = p_licence and a.canal = 'cabinet'
     and a.effet_du is not null and a.effet_du <= p_le
     and (a.effet_au is null or a.effet_au > p_le);
  part_cabinet_ht := least(part_cabinet_ht, total_ht);
  select (array_agg(a.reference order by oa.rang desc))[1] into reference
    from facturation.acces a
    cross join lateral ref.offre_a(a.offre_code, a.offre_depuis) oa
   where a.licence_id = p_licence
     and a.effet_du is not null and a.effet_du <= p_le
     and (a.effet_au is null or a.effet_au > p_le);
  return next;
end $$;
revoke all on function facturation.prix_du_cycle(uuid, text, date, integer, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------- le devis
-- `p_cause` : naissance, conversion_essai, renouvellement, montee, reactivation, reprise_titulaire,
-- annuel. `p_le` : le jour du devis, premier jour de la période. `p_cible` : { offre, ancre }.
-- Rend { rien: true, raison } quand rien n'est dû, sinon le devis figé.
create function facturation.devis_de_periode(p_licence uuid, p_cause text, p_le date, p_cible jsonb default '{}')
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
                     'reprise_titulaire', 'annuel') then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;
  v_offre := coalesce(p_cible ->> 'offre',
                      (select h.offre_code from facturation.forfait_courant_v h where h.licence_id = p_licence));
  select pv.organisations, pv.sieges_occupes into v_soc, v_places
    from facturation.places_v pv where pv.licence_id = p_licence;
  v_soc := coalesce(v_soc, 1);
  v_places := coalesce(v_places, 0);

  -- La période qui court ce jour-là : une montée, un annuel ou une reprise la remplace.
  if p_cause in ('montee', 'annuel', 'reprise_titulaire') then
    select e.* into c from facturation.periode_effective(p_licence, p_le) e;
  end if;
  -- Une montée sur l'annuel relance 12 mois : l'annuel se lit sur la période qu'elle remplace.
  if p_cause = 'montee' and c.id is not null and c.annuelle then
    v_annuel := true;
  end if;

  select * into px from facturation.prix_du_cycle(p_licence, v_offre, p_le, v_places, v_soc);
  if v_annuel then
    select (public.abonnement_reglage() ->> 'annuel_mois_offerts')::integer into v_mois_offerts;
    -- L'annuel : (12 − mois offerts) mois de l'offre, payés en une fois, sans part de comptabilité.
    v_prix := px.offre_ht * (12 - coalesce(v_mois_offerts, 0));
    v_part_cab := 0;
    v_ancre := p_le;
    v_au := (p_le + interval '12 months')::date;
  else
    -- Décision D4 : la part de la comptabilité ne change qu'à une frontière. Une montée au milieu d'une
    -- période garde la part de la période qu'elle remplace ; seule une frontière la relit.
    v_part_cab := case when p_cause = 'montee' and c.id is not null
                       then least(c.part_cabinet_ht::numeric, px.total_ht)
                       else px.part_cabinet_ht end;
    v_prix := px.total_ht - v_part_cab;
    v_ancre := case when p_cause = 'renouvellement'
                    then coalesce((p_cible ->> 'ancre')::date, p_le) else p_le end;
    v_au := (facturation.echeance_de(v_ancre, p_le)).fin;
  end if;
  if v_prix <= 0 then
    return jsonb_build_object('rien', true, 'raison', 'prise_en_charge_totale');
  end if;

  if c.id is not null and p_cause in ('montee', 'annuel') then
    select x.vnu, x.jours_restants, x.jours_du_cycle into v_vnu, v_jr, v_jn
      from facturation.valeur_non_utilisee(c.id, p_le) x;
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
     where x.licence_id = p_licence and x.achetee_le <= p_le
       and not exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = x.id)
       and not exists (select 1 from facturation.paiements_en_ligne pr where pr.recharge_id = x.id)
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
    'lignes', v_lignes);
end $$;
revoke all on function facturation.devis_de_periode(uuid, text, date, jsonb) from public, anon, authenticated;
comment on function facturation.devis_de_periode(uuid, text, date, jsonb) is
  'Chiffre une période sans rien écrire : prix du cycle, valeur non utilisée, TVA et timbre du jour de début, lignes. Pur (STABLE).';

commit;
