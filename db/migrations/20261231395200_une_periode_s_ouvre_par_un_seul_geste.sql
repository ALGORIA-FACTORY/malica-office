-- Une période s'ouvre par un seul geste (lot P1, jalon J2 de la règle simple de facturation).
--
-- Règle 1 : on paie d'avance ; un paiement = UNE facture = UNE période = UN timbre ; la facture naît
-- au paiement. Une seule fonction écrit : `facturation.periode_ouvrir`, appelée à l'ouverture, au
-- renouvellement, à la montée, à la réactivation et à la reprise. Elle remplace le mécanisme « base
-- pour toute la période + complément pour les jours restants » (`emission_du_titulaire`,
-- `facturation_du_titulaire`, `facture_jouee`, `montee_a_regler`, `tarif_couvert_le`, supprimés
-- plus bas dans la migration suivante).
--
-- Ce que pose cette migration :
--   1. `facturation.periode_due(licence, jour)` : ce que le robot doit demander ce jour-là (pure) ;
--   2. `facturation.periode_ouvrir(licence, devis, paiement, jour, acteur)` : le seul geste d'écriture ;
--   3. `facturation.demandes_a_retirer(licence, motif)` : une demande obsolète est retirée par un
--      marqueur nommé, jamais laissée ouvrir un lien (T08) ;
--   4. `facturation.montee_demandee_ouvrir` relue sur un devis de période ;
--   5. `facturation.du_a_payer`, le trigger `une_montee_payee_s_ouvre`.

begin;

-- ---------------------------------------------------------------- 1. ce qui est dû ce jour
-- Rend { cause, le, ancre } : la période que le titulaire doit payer, ou null. Pure.
create function facturation.periode_due(p_licence uuid, p_jour date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  l       facturation.licences;
  e       facturation.periodes_effectives_v;
  f       date;
  v_delai integer := (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer;
  v_du    date;
  v_react boolean;
  c       facturation.periodes_effectives_v;
  v_t     date;
  pv      record;
  o       record;
begin
  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null or l.statut = 'resiliee'
     or not facturation.licence_servie_le(p_licence, p_jour) then
    return null;
  end if;
  -- En essai, rien n'est dû : la conversion se paie par la demande du titulaire.
  if facturation.essai_ouvert(p_licence) then
    return null;
  end if;
  select x.* into e from facturation.periodes_effectives_v x
   where x.licence_id = p_licence order by x.fin_effective desc, x.du desc limit 1;

  -- Une transmission : le nouveau titulaire paie une période neuve dès le jour de la reprise, sans rien
  -- reporter de l'ancien (décision proposée C33). La période qui court change de payeur.
  select x.* into c from facturation.periode_effective(p_licence, p_jour) x;
  if c.id is not null
     and (select f.payeur_personne from facturation.factures f where f.id = c.facture_id)
         is distinct from l.titulaire then
    select (t.le at time zone plateforme.fuseau_de_la_plateforme())::date into v_t
      from facturation.transmissions t
     where t.licence_id = p_licence and t.a = l.titulaire
     order by t.le desc limit 1;
    if v_t is not null then
      v_t := greatest(v_t, c.du);
      return jsonb_build_object('cause', 'reprise_titulaire', 'le', v_t, 'ancre', v_t);
    end if;
  end if;

  -- Une place ou une société payante de plus relance la période comme une montée (une seule règle pour
  -- la capacité) : la même offre, au prix des places et sociétés d'aujourd'hui, la valeur non utilisée
  -- déduite. Jamais tant qu'une résiliation est programmée (la montée la contredirait, D12).
  if c.id is not null
     and not exists (select 1 from facturation.resiliations r
                      where r.licence_id = p_licence and r.statut = 'programmee') then
    select x.organisations, x.sieges_occupes into pv
      from facturation.places_v x where x.licence_id = p_licence;
    select * into o from ref.offre_a(c.offre_code, c.du);
    if pv.sieges_occupes is not null
       and (greatest(0, pv.sieges_occupes - o.sieges_inclus) > greatest(0, c.places - o.sieges_inclus)
            or greatest(0, pv.organisations - o.organisations_incluses)
               > greatest(0, c.societes - o.organisations_incluses)) then
      return jsonb_build_object('cause', 'montee', 'le', p_jour, 'ancre', p_jour,
                                'offre', c.offre_code);
    end if;
  end if;

  if e.id is null then
    v_du := facturation.debut_de_la_suite(p_licence, p_jour);
    if v_du is null then
      return null;
    end if;
    -- Payée après la fermeture du dossier (le robot était à l'arrêt) : une réactivation, ancre neuve.
    -- (Le retard se compte depuis le jour où la licence existe : une naissance antidatée, reprise de
    -- l'existant, n'est pas en retard le jour où on l'inscrit.)
    if p_jour > greatest(v_du, (l.created_at at time zone plateforme.fuseau_de_la_plateforme())::date)
                + v_delai then
      return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
    end if;
    return jsonb_build_object(
      'cause', case when exists (select 1 from facturation.essais s
                                  where s.licence_id = p_licence and s.converti_le is not null)
                    then 'conversion_essai' else 'naissance' end,
      'le', v_du, 'ancre', v_du);
  end if;

  f := e.fin_effective;
  -- Une réactivation (demandée après une fermeture) repart d'une ancre neuve, au jour où elle se paie.
  v_react := exists (select 1 from facturation.service_de_licence s
                      where s.licence_id = p_licence and s.cause = 'reactivation' and s.le >= f);
  while f <= p_jour loop
    if exists (select 1 from facturation.part_du_titulaire_le(p_licence, f)) then
      if v_react or p_jour > f + v_delai then
        return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
      end if;
      return jsonb_build_object('cause', 'renouvellement', 'le', f, 'ancre', e.ancre);
    end if;
    -- Un cycle que la comptabilité paie en entier : il passe sans facture, et la frontière avance.
    f := (facturation.echeance_de(e.ancre, f)).fin;
  end loop;
  return null;
end $$;
revoke all on function facturation.periode_due(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. les demandes obsolètes
create function facturation.demandes_a_retirer(p_licence uuid, p_motif text, p_sauf uuid default null,
                                               p_dues_seulement boolean default false)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_n integer;
begin
  with ouvertes as (
    select d.id
      from facturation.montees_demandees d
      join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
     where d.licence_id = p_licence and d.id is distinct from p_sauf
       -- Une montée demandée par le client n'est pas « due » : ce qui rend un dû caduc ne la retire pas.
       and (not p_dues_seulement or d.due_depuis is not null)
       and not exists (select 1 from facturation.montees_ouvertes o where o.montee_id = d.id)
       and not exists (select 1 from facturation.demandes_retirees r where r.demande_id = d.id)
       and not exists (select 1 from facturation.paiement_evenements e
                        where e.paiement_id = p.id and e.etat = 'paye')
  ), pose as (
    insert into facturation.demandes_retirees (demande_id, motif)
    select o.id, p_motif from ouvertes o returning 1
  )
  select count(*) into v_n from pose;
  return v_n;
end $$;
revoke all on function facturation.demandes_a_retirer(uuid, text, uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. le geste d'écriture
-- Ouvre la période d'un devis : sa facture (une), ses lignes, sa ligne de période, l'encaissement du
-- paiement qui la règle. Tout ou rien : si la facture n'est pas réglée en entier à la fin, le geste
-- échoue et l'appelant le dit (a_regulariser), il ne laisse jamais une demi-période.
create function facturation.periode_ouvrir(p_licence uuid, p_devis jsonb, p_paiement uuid,
                                           p_jour date, p_acteur uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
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
  if v_remplace is distinct from (select c.id from facturation.periode_effective(p_licence, v_du) c) then
    raise exception 'refus.periode.devis_obsolete' using errcode = 'check_violation';
  end if;

  select p.display_name into v_nom from identity.profiles p where p.user_id = l.titulaire;
  if v_nom is null or length(btrim(v_nom)) = 0 then
    raise exception '%', app.refus_avec_valeurs('refus.facturation.destinataire_sans_nom',
                                                'destinataire', (l.titulaire)::text)
      using errcode = 'no_data_found';
  end if;
  v_nature := case when v_remplace is not null then 'montee' else 'base' end;
  v_sieges := greatest(0, (p_devis ->> 'places')::integer
                          - (ref.offre_a(p_devis ->> 'offre', v_du)).sieges_inclus);
  v_numero := facturation.numero_de_facture(p_jour);

  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations, sieges_payants,
     montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, payeur_type, payeur_personne,
     destinataire_nom, reference_abonne, nature, couvre_du, couvre_au, ancre, part_mensuelle_ht,
     inclut_la_base)
  values
    (p_licence, v_numero, date_trunc('month', v_du)::date, p_jour, p_jour + 15,
     p_devis ->> 'offre', (p_devis ->> 'societes')::smallint, v_sieges,
     v_ht, (p_devis ->> 'taux')::numeric, v_tva, v_timbre, v_ht + v_tva + v_timbre,
     p_devis ->> 'devise', 'titulaire', l.titulaire, v_nom, p_devis ->> 'reference', v_nature,
     v_du, v_au, v_ancre, (p_devis ->> 'prix_cycle_ht')::numeric,
     -- Tant que la comptabilité paie une part de la base, la facture du titulaire ne la contient pas
     -- (le relevé de la comptabilité la porte, lot P4).
     (p_devis ->> 'part_cabinet_ht')::numeric = 0)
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

  -- L'année est un engagement : 12 mois, au prix et aux mois offerts du jour de souscription. Il
  -- naît avec sa période et se lie à sa facture (la même fenêtre : du, du + 12 mois).
  if coalesce((p_devis ->> 'annuel')::boolean, false) then
    insert into facturation.engagements_annuels
      (licence_id, offre_code, du, au, prix_mensuel_ht, mois_offerts, montant_ht, souscrit_par)
    values (p_licence, p_devis ->> 'offre', v_du, v_au - 1,
            (ref.offre_a(p_devis ->> 'offre', v_du)).prix_mensuel_ht,
            (p_devis ->> 'mois_offerts')::smallint, (p_devis ->> 'prix_cycle_ht')::numeric,
            coalesce(p_acteur, l.titulaire))
    returning id into v_engagement;
    insert into facturation.facture_annuels (facture_id, engagement_id)
    values (v_facture, v_engagement);
  end if;

  -- L'argent : le paiement de la demande d'abord, puis ce qui reste de dû se règle par les soldes
  -- créditeurs (un paiement reçu sans effet, un paiement en double). Jamais deux fois le même euro.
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
    from (select facturation.societe_facturee(p_licence) as tenant_id) lo;
  perform facturation.avertir_de_la_facture(v_facture);

  return jsonb_build_object('facture_id', v_facture, 'periode_id', v_periode, 'numero', v_numero,
                            'nature', v_nature, 'du', v_du, 'au_exclu', v_au,
                            'ttc', v_ht + v_tva + v_timbre);
end $$;
revoke all on function facturation.periode_ouvrir(uuid, jsonb, uuid, date, uuid) from public, anon, authenticated;
comment on function facturation.periode_ouvrir(uuid, jsonb, uuid, date, uuid) is
  'Le seul geste qui écrit une période payée : une facture, ses lignes, sa période, son encaissement. Ouverture, renouvellement, montée, réactivation, reprise.';

-- ---------------------------------------------------------------- 4. la demande, sur un devis de période
drop function facturation.montee_demandee_ouvrir(uuid, uuid, text, numeric, numeric, numeric,
                                                 numeric, text, text, uuid, date, date, numeric);
create function facturation.montee_demandee_ouvrir(p_licence uuid, p_tenant uuid, p_devis jsonb,
                                                   p_libelle text, p_par uuid, p_due_depuis date,
                                                   p_credit numeric)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_le   date := (p_devis ->> 'le')::date;
  v_ttc  numeric := (p_devis ->> 'ttc')::numeric;
  v_dem  uuid;
  v_id   uuid;
begin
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
end $$;
revoke all on function facturation.montee_demandee_ouvrir(uuid, uuid, jsonb, text, uuid, date, numeric)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- 5. ce qui est dû, demandé au titulaire
create or replace function facturation.du_a_payer(p_licence uuid, p_jour date, p_acteur uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l        facturation.licences;
  v_due    jsonb;
  v_devis  jsonb;
  v_tenant uuid;
  o        record;
  v_res    jsonb;
  v_pid    uuid;
  v_credit numeric;
  v_ttc    numeric;
begin
  if not plateforme.facturation_auto_ouverte('pme') then
    return null;
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence and x.statut <> 'resiliee';
  if l.id is null or l.titulaire is null then
    return null;
  end if;
  -- Une descente échue s'applique au jour même, avant le chiffrage (son refus se dit, T6).
  perform facturation.descentes_dues_appliquer(p_licence, p_jour);

  v_due := facturation.periode_due(p_licence, p_jour);
  if v_due is not null then
    v_devis := facturation.devis_de_periode(
      p_licence, v_due ->> 'cause', (v_due ->> 'le')::date,
      jsonb_strip_nulls(jsonb_build_object('ancre', v_due ->> 'ancre', 'offre', v_due ->> 'offre')));
  end if;
  if v_devis is null or v_devis ? 'rien' then
    -- Plus rien à payer : une demande restée ouverte est obsolète, elle se retire (T08).
    perform facturation.demandes_a_retirer(p_licence, 'plus_rien_a_payer', null, true);
    return null;
  end if;

  v_tenant := facturation.societe_facturee(p_licence);
  v_ttc := (v_devis ->> 'ttc')::numeric;
  -- Le solde créditeur (argent déjà reçu, pas encore imputé) ne se redemande jamais : il couvre tout,
  -- la période s'ouvre tout de suite, réglée par lui ; il en couvre une part, on ne demande que le reste.
  v_credit := facturation.solde_crediteur(p_licence);
  if v_credit >= v_ttc then
    perform facturation.demandes_a_retirer(p_licence, 'plus_rien_a_payer', null, true);
    v_res := facturation.periode_ouvrir(p_licence, v_devis, null, p_jour, p_acteur);
    return jsonb_build_object('par_acompte', true, 'periode', v_res);
  end if;

  select * into o from facturation.demande_due_ouverte(p_licence);
  if o.demande_id is not null and o.montant_ttc = v_ttc - v_credit
     and (select d.devis from facturation.montees_demandees d where d.id = o.demande_id) = v_devis then
    return jsonb_build_object('change', false, 'deja', true, 'paiement',
      (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = o.paiement_id));
  end if;

  v_res := facturation.montee_demandee_ouvrir(
    p_licence, v_tenant, v_devis,
    facturation.libelle_d_abonnement(v_devis ->> 'offre', (v_devis -> 'periode' ->> 'du')::date,
                                     (v_devis -> 'periode' ->> 'au_exclu')::date - 1),
    l.titulaire, coalesce(o.due_depuis, p_jour), v_credit);
  if coalesce((v_res ->> 'deja')::boolean, false) then
    return v_res;
  end if;
  v_pid := (v_res -> 'paiement' ->> 'paiement_id')::uuid;
  select * into o from facturation.demande_due_ouverte(p_licence);
  perform notif.emettre(v_tenant, 'abonnement.a_payer',
    jsonb_build_object('paiement_id', v_pid,
                       'ttc', facturation.montant_en_texte(v_ttc - v_credit, v_devis ->> 'devise'),
                       'devise', v_devis ->> 'devise',
                       'offre', coalesce((ref.offre_a(v_devis ->> 'offre', p_jour)).libelle,
                                         v_devis ->> 'offre'),
                       'echeance_longue', to_char(o.ferme_le - 1, 'DD/MM/YYYY')),
    l.titulaire, 'a_payer:' || v_pid::text, interval '400 days');
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, p_acteur, 'abonnement.a_payer', 'facturation', 'paiements_en_ligne', v_pid,
          jsonb_build_object('ttc', v_ttc, 'credit_deduit', v_credit, 'cause', v_devis ->> 'cause',
                             'du', v_devis -> 'periode' ->> 'du',
                             'au', (v_devis -> 'periode' ->> 'au_exclu')::date - 1,
                             'due_depuis', o.due_depuis));
  return v_res;
end $$;

-- ---------------------------------------------------------------- 6. le paiement qui ouvre
create or replace function facturation.une_montee_payee_s_ouvre()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  d         facturation.montees_demandees;
  p         facturation.paiements_en_ligne;
  v_rendu   text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_jour    date;
  v_ouvert  uuid;
  v_perimee boolean;
  v_cle     text;
begin
  if new.etat <> 'paye' then
    return new;
  end if;
  -- Un « payé » du simulateur ne fait entrer aucun argent : il n'ouvre rien (audit du 23 novembre 2026).
  if not exists (select 1 from facturation.prestataires_paiement pp
                  where pp.code = new.prestataire and pp.fait_entrer_argent) then
    return new;
  end if;
  select x.* into p from facturation.paiements_en_ligne x
   where x.id = new.paiement_id and x.objet = 'montee_demandee';
  if p.id is null then
    return new;
  end if;
  select m.* into d from facturation.montees_demandees m where m.id = p.montee_demandee_id;
  -- Déjà ouverte (le même paiement rejoué) : aucun effet de plus.
  if exists (select 1 from facturation.montees_ouvertes o where o.montee_id = d.id) then
    return new;
  end if;

  -- Une demande retirée ou remplacée depuis, payée quand même : l'argent n'ouvre rien à un montant
  -- périmé. Il devient un solde créditeur (la tour le voit), et ce qui est dû se rechiffre avec lui.
  v_perimee := exists (select 1 from facturation.montees_demandees s
                        where s.licence_id = d.licence_id and s.cree_le > d.cree_le)
               or exists (select 1 from facturation.demandes_retirees r where r.demande_id = d.id);
  v_jour := greatest((now() at time zone plateforme.fuseau_de_la_plateforme())::date, d.le);
  if v_perimee then
    insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, 'demande_remplacee');
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (d.par_societe, d.demande_par, 'paiement.trop_percu', 'facturation',
            'paiements_en_ligne', p.id,
            jsonb_build_object('motif', 'demande_remplacee', 'reference', new.reference,
                               'trop_percu', p.montant_ttc));
    perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
    perform facturation.du_a_payer(d.licence_id, v_jour, d.demande_par);
    perform set_config('request.jwt.claim.sub', v_rendu, true);
    return new;
  end if;

  perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
  begin
    -- Un seul paiement à la fois par licence : la période se vérifie sur l'état que le précédent a laissé.
    perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
    if d.devis is null or not (d.devis ? 'periode') then
      raise exception 'refus.periode.devis_inconnu' using errcode = 'check_violation';
    end if;
    -- Le paiement qui met fin à un essai l'arrête au jour de la demande.
    perform facturation.essai_clore(d.licence_id, d.le, 'paiement');
    -- Une montée ouvre son offre ; une demande DUE règle ce qui est dû sans rien changer : une
    -- descente faite entre-temps reste faite.
    if d.due_depuis is null
       and d.offre_code is distinct from (select c.offre_code from facturation.forfait_courant_v c
                                           where c.licence_id = d.licence_id) then
      perform public.forfait_changer(d.offre_code, d.par_societe, d.le);
    end if;
    perform set_config('malica.paye_d_abord_le', v_jour::text, true);
    perform set_config('malica.reference_du_paiement',
                       new.prestataire || ' ' || coalesce(new.reference, p.id::text), true);
    perform facturation.periode_ouvrir(d.licence_id, d.devis, p.id, v_jour, d.demande_par);
    perform set_config('malica.paye_d_abord_le', '', true);
    perform set_config('malica.reference_du_paiement', '', true);
    select c.id into v_ouvert from facturation.forfait_courant_v c where c.licence_id = d.licence_id;
    insert into facturation.montees_ouvertes (montee_id, forfait_id) values (d.id, v_ouvert);
  exception when others then
    -- Le paiement n'est jamais rejeté ni tu : le refus s'écrit, la ligne à régulariser le dit, la tour
    -- le voit. L'argent reste un solde créditeur jusqu'à la régularisation.
    v_cle := left(split_part(sqlerrm, '?', 1), 200);
    insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, sqlerrm);
    perform facturation.a_regulariser_inscrire(
      p.id, 'periode', coalesce(nullif(btrim(v_cle), ''), 'periode_non_ouverte'),
      jsonb_build_object('demande', d.id, 'etat', sqlstate));
  end;
  perform set_config('request.jwt.claim.sub', v_rendu, true);
  return new;
end $$;

commit;
