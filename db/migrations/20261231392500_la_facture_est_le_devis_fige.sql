-- Une demande payée émet EXACTEMENT ce qu'elle a chiffré : la facture est son devis figé
-- (recette de facturation du 28 novembre 2026, T07 et T09).
--
-- Cause. La demande à payer porte un montant chiffré le jour où elle naît ; au paiement, les
-- factures étaient pourtant ré-émises au dû DU MOMENT (`facturation_du_titulaire`). Deux écarts,
-- mesurés sur base neuve :
--  - T07 : le cabinet quitte entre la demande et le paiement. Le paiement de 20,834 émettait un
--    complément de 35,906 TTC ; il restait 15,072 dû sur la facture, et le paiement suivant,
--    de 16,074, devenait un solde créditeur : une facture non réglée ET un solde sur la même
--    licence (la TVA d'une facture non encaissée que le CEO a voulu interdire).
--  - T09 : le prorata d'une montée baisse d'un jour à l'autre (20,834 le jour J, 19,841 le
--    lendemain) : un paiement le lendemain du devis encaissait 0,993 de plus que la facture.
--
-- Correctif. La demande FIGE son devis : `facture_jouee` note, pour chaque facture qu'elle
-- joue, les arguments qui la rejouent (`malica.devis_capture`), et `montee_demandee_ouvrir` les
-- garde dans `montees_demandees.devis` quand elles redonnent le montant de la demande au
-- millime. Au paiement, `une_montee_payee_s_ouvre` rejoue ces factures avec ces arguments, puis
-- vérifie que ce qui est émis est le devis (même nombre, mêmes HT, TVA, timbre et TTC) et qu'il
-- ne fait payer aucun jour plus que son prix. Si l'une des deux vérifications échoue, le devis
-- est périmé : rien ne s'émet ni ne s'ouvre, l'argent reste un solde créditeur (la tour le
-- voit) et ce qui est dû se rechiffre avec lui (`du_a_payer`). Un devis honoré qui laisse une
-- part due (le cabinet est parti) la redemande aussitôt.
--
-- Une demande sans devis (le chemin de l'année, la facturation d'avance fermée, ou un montant
-- que le jeu ne retrouve pas) garde le chemin d'avant. Le paiement d'une licence se joue sous
-- un verrou par licence : deux paiements simultanés ne lisent plus un état à moitié écrit (N6,
-- INCERTAIN en concurrence réelle, non rejoué ici).

begin;

alter table facturation.montees_demandees add column devis jsonb;
comment on column facturation.montees_demandees.devis is
  'Le devis figé : les factures que le paiement émettra, avec les arguments qui les rejouent. Null : le dû du moment du paiement.';

CREATE OR REPLACE FUNCTION facturation.emission_du_titulaire(p_licence uuid, p_nature text, p_du date, p_au date, p_periode_du date, p_ancre date, p_tarif_mensuel numeric, p_inclut_la_base boolean, p_offre text, p_reference text, p_jour date, p_acteur uuid, p_jours_echeance integer DEFAULT 15)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c          record;
  f          record;
  v_jours    integer := p_au - p_du;
  v_jdp      integer := p_au - p_periode_du;
  v_nom      text;
  v_part     numeric := p_tarif_mensuel;
  v_abo      numeric := round(p_tarif_mensuel * (p_au - p_du) / (p_au - p_periode_du), 3);
  v_par_an   numeric := 0;
  v_annuel   facturation.engagements_annuels;
  v_debut    facturation.engagements_annuels;
  v_recharge record;
  v_montee   record;
  v_paiement record;
  v_impute   numeric;
  v_ht       numeric;
  v_tva      numeric;
  v_numero   text;
  v_id       uuid;
  v_enc      uuid;
  v_ordinal  smallint := 0;
  v_dates    text := 'du ' || to_char(p_du, 'DD/MM/YYYY') || ' au '
                     || to_char(p_au - 1, 'DD/MM/YYYY')
                     || case when p_au - p_du <> p_au - p_periode_du
                             then ' (' || (p_au - p_du) || '/' || (p_au - p_periode_du) || ' jours)'
                             else '' end;
begin
  -- D7 (25 novembre 2026) : aucune facture du titulaire avant l'encaissement. Elle ne naît
  -- que dans le geste qui encaisse (`une_montee_payee_s_ouvre`) ou qui la chiffre
  -- (`facture_jouee`, défait) ; ailleurs, ce qui est dû devient une demande à payer.
  if coalesce(current_setting('malica.paye_d_abord_le', true), '') = '' then
    return jsonb_build_object('au_paiement', true);
  end if;
  select * into c from facturation.consommation_v where licence_id = p_licence;
  if c.licence_id is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;

  if exists (select 1 from facturation.factures x
              where x.licence_id = p_licence and x.payeur_type = 'titulaire'
                and x.nature = p_nature
                and x.couvre_du = p_du and x.avoir_de is null)
     or (p_nature = 'base' and exists (
           select 1 from facturation.factures x
            where x.licence_id = p_licence and x.payeur_type = 'titulaire'
              and x.nature = 'base'
              and x.avoir_de is null and x.statut <> 'annulee'
              and daterange(x.couvre_du, x.couvre_au, '[)') && daterange(p_du, p_au, '[)'))) then
    return jsonb_build_object('deja', true);
  end if;
  -- Une licence sans société n'est pas encore servie : rien à facturer.
  if coalesce(c.organisations, 0) < 1 then
    return jsonb_build_object('rien', true);
  end if;

  select p.display_name into v_nom from identity.profiles p where p.user_id = c.titulaire;
  if v_nom is null or length(btrim(v_nom)) = 0 then
    raise exception '%', app.refus_avec_valeurs('refus.facturation.destinataire_sans_nom',
                                                'destinataire', (c.titulaire)::text)
      using errcode = 'no_data_found';
  end if;

  select * into f from facturation.fiscalite_en_vigueur(p_jour);
  if f.timbre is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
  end if;

  if p_nature = 'base' then
    -- L'ANNÉE (20261022190000) : l'offre des jours couverts est payée par
    -- l'engagement ; il ne reste que les places et sociétés en plus.
    v_annuel := facturation.annuel_de(p_licence, p_du);
    if v_annuel.id is not null then
      v_part := greatest(0, p_tarif_mensuel - v_annuel.prix_mensuel_ht);
    end if;
    -- Jour par jour : une montée pendant l'année change le prix couvert (7.5).
    select coalesce(round(sum((facturation.annuel_de(p_licence, j::date)).prix_mensuel_ht) / v_jdp, 3), 0)
      into v_par_an
      from generate_series(p_du, p_au - 1, interval '1 day') j;
    v_abo := greatest(0, v_abo - v_par_an);
    select e.* into v_debut from facturation.engagements_annuels e
     where e.licence_id = p_licence and e.du < p_au
       and not exists (select 1 from facturation.facture_annuels fa where fa.engagement_id = e.id)
     order by e.souscrit_le limit 1;
    select (v_abo + coalesce(v_debut.montant_ht, 0) + coalesce(sum(x.prix_ht), 0)) into v_ht
      from facturation.recharges x
     where x.licence_id = p_licence and x.achetee_le <= p_jour
       and not exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = x.id)
       -- Payer d'avance (25 novembre 2026) : une recharge qui a son paiement se facture à ce
       -- paiement, jamais sur une base ; seules celles d'avant (sans paiement) y restent.
       and not exists (select 1 from facturation.paiements_en_ligne pr where pr.recharge_id = x.id);
    v_ht := v_ht + facturation.annuel_montees_a_facturer(p_licence, p_jour + 1);
  else
    v_ht := v_abo;
  end if;

  -- Rien à payer (l'année couvre tout, ou un écart qui s'arrondit à zéro) :
  -- aucune facture, qui ne porterait qu'un timbre.
  if v_ht <= 0 then
    return jsonb_build_object('couvert', case when v_annuel.id is not null then 'annuel' end);
  end if;

  v_tva    := round(v_ht * f.taux, 3);
  v_numero := facturation.numero_de_facture(p_jour);

  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
     sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise,
     payeur_type, payeur_tenant_id, payeur_personne, destinataire_nom, destinataire_legal_id,
     reference_abonne, nature, couvre_du, couvre_au, ancre, part_mensuelle_ht, inclut_la_base)
  values
    (p_licence, v_numero, date_trunc('month', p_du)::date, p_jour, p_jour + p_jours_echeance,
     p_offre, c.organisations, greatest(0, c.sieges_occupes - c.sieges_inclus), v_ht, f.taux,
     v_tva, f.timbre, v_ht + v_tva + f.timbre, f.devise,
     'titulaire', null, c.titulaire, v_nom, null,
     p_reference, p_nature, p_du, p_au, p_ancre, v_part, p_inclut_la_base)
  returning id into v_id;

  -- Le devis se fige : quand `facture_jouee` chiffre, chaque facture émise se note avec les
  -- arguments qui la rejouent à l'identique (20261231392500). Hors chiffrage, rien ne se note.
  if coalesce(current_setting('malica.devis_capture', true), '') <> '' then
    perform set_config(
      'malica.devis_capture',
      (current_setting('malica.devis_capture')::jsonb
        || jsonb_build_array(jsonb_build_object(
             'nature', p_nature, 'du', p_du, 'au', p_au, 'periode_du', p_periode_du,
             'ancre', p_ancre, 'tarif', p_tarif_mensuel, 'inclut_la_base', p_inclut_la_base,
             'offre', p_offre, 'reference', p_reference)))::text,
      true);
  end if;

  if p_nature = 'complement' then
    v_ordinal := 1;
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
    values (v_id, 1,
            'Complément d''abonnement ' || coalesce((ref.offre_a(p_offre, p_du)).libelle, p_offre)
              || ' (offre, places ou sociétés en plus) — ' || v_dates,
            1, v_abo, v_abo);
  elsif v_annuel.id is null and v_par_an = 0 then
    v_ordinal := 1;
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
    values (v_id, 1, 'Abonnement ' || coalesce((ref.offre_a(p_offre, p_du)).libelle, p_offre) || ' — ' || v_dates, 1, v_abo, v_abo);
  elsif v_abo > 0 then
    v_ordinal := 1;
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
    values (v_id, 1,
            case when v_annuel.id is not null
                 then 'Places et sociétés en plus — ' || v_dates
                      || ' (l''offre est couverte par l''abonnement annuel)'
                 else 'Abonnement ' || coalesce((ref.offre_a(p_offre, p_du)).libelle, p_offre) || ' — ' || v_dates
                      || ' (hors jours couverts par l''abonnement annuel)' end,
            1, v_abo, v_abo);
  end if;

  if p_nature = 'base' then
    if v_debut.id is not null then
      v_ordinal := v_ordinal + 1;
      insert into facturation.facture_lignes
        (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
      values (v_id, v_ordinal,
              'Abonnement annuel ' || coalesce((ref.offre_a(v_debut.offre_code, v_debut.du)).libelle, v_debut.offre_code) || ' — du '
                || to_char(v_debut.du, 'DD/MM/YYYY') || ' au ' || to_char(v_debut.au, 'DD/MM/YYYY')
                || ' (12 mois, ' || v_debut.mois_offerts || ' offerts)',
              1, v_debut.montant_ht, v_debut.montant_ht);
      insert into facturation.facture_annuels (facture_id, engagement_id) values (v_id, v_debut.id);
    end if;

    for v_montee in
      select m.id, m.libelle, m.montant_ht
        from facturation.engagement_montees m
       where m.licence_id = p_licence and m.le <= p_jour
         and not exists (select 1 from facturation.facture_engagement_montees fm
                          where fm.montee_id = m.id)
       order by m.le, m.created_at
    loop
      v_ordinal := v_ordinal + 1;
      insert into facturation.facture_lignes
        (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
      values (v_id, v_ordinal, v_montee.libelle, 1, v_montee.montant_ht, v_montee.montant_ht);
      insert into facturation.facture_engagement_montees (facture_id, montee_id)
      values (v_id, v_montee.id);
    end loop;

    for v_recharge in
      select x.id, x.lectures, x.prix_ht, x.achetee_le, x.origine
        from facturation.recharges x
       where x.licence_id = p_licence and x.achetee_le <= p_jour
         and not exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = x.id)
         and not exists (select 1 from facturation.paiements_en_ligne pr where pr.recharge_id = x.id)
       order by x.achetee_le, x.id
    loop
      v_ordinal := v_ordinal + 1;
      insert into facturation.facture_lignes
        (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
      values (v_id, v_ordinal,
              facturation.libelle_de_recharge(v_recharge.lectures, v_recharge.origine,
                                              v_recharge.achetee_le),
              1, v_recharge.prix_ht, v_recharge.prix_ht);
      insert into facturation.facture_recharges (facture_id, recharge_id) values (v_id, v_recharge.id);
    end loop;

    -- Les acomptes payés en ligne (montée d'avant, recharge, année) s'imputent
    -- ici ; le paiement d'une facture s'est inscrit sur ELLE, à la confirmation.
    -- Un paiement se répartit (25 novembre 2026) : la facture prend ce qui lui reste dû, le
    -- reste du paiement va à la facture suivante du même geste (`une_montee_payee_s_ouvre`).
    for v_paiement in
      select p.id, p.montant_ttc - coalesce(deja.montant, 0) as reste, e.reference, e.prestataire,
             e.le::date as le, facturation.moyen_encaissement_du_paiement(p.id) as moyen
        from facturation.paiements_en_ligne p
        join facturation.paiement_evenements e on e.paiement_id = p.id and e.etat = 'paye'
        join facturation.prestataires_paiement pp on pp.code = e.prestataire
                                                 and pp.fait_entrer_argent
        left join lateral (select sum(en.montant) as montant
                             from facturation.paiement_imputations i
                             join facturation.encaissements en on en.id = i.encaissement_id
                            where i.paiement_id = p.id) impute on true
        left join lateral (select coalesce(impute.montant, 0)
                                  + facturation.rembourse_sur(p.id, null) as montant) deja on true
       where p.licence_id = p_licence
         and p.objet <> 'facture'
         and p.montant_ttc > coalesce(deja.montant, 0)
       order by e.le, p.id
    loop
      v_impute := least(v_paiement.reste,
                        (select e.reste_du from facturation.encours_v e where e.facture_id = v_id));
      exit when v_impute <= 0;
      insert into facturation.encaissements
        (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
      values (v_id, v_impute, v_paiement.moyen,
              v_paiement.prestataire || ' ' || coalesce(v_paiement.reference, v_paiement.id::text),
              v_paiement.le, coalesce(auth.uid(), p_acteur))
      returning id into v_enc;
      insert into facturation.paiement_imputations (paiement_id, encaissement_id)
      values (v_paiement.id, v_enc);
    end loop;

    -- Puis l'argent reçu en double (un second lien payé, 8.3) : un solde créditeur, appliqué.
    for v_paiement in
      select x.id, x.montant - coalesce(deja.montant, 0) as reste, x.reference, x.prestataire,
             x.constate_le::date as le, facturation.moyen_encaissement_du_paiement(x.paiement_id) as moyen
        from facturation.paiements_en_double x
        left join lateral (select sum(en.montant) as montant
                             from facturation.double_imputations i
                             join facturation.encaissements en on en.id = i.encaissement_id
                            where i.double_id = x.id) impute on true
        left join lateral (select coalesce(impute.montant, 0)
                                  + facturation.rembourse_sur(null, x.id) as montant) deja on true
       where x.licence_id = p_licence
         and x.montant > coalesce(deja.montant, 0)
       order by x.constate_le, x.id
    loop
      v_impute := least(v_paiement.reste,
                        (select e.reste_du from facturation.encours_v e where e.facture_id = v_id));
      exit when v_impute <= 0;
      insert into facturation.encaissements
        (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
      values (v_id, v_impute, v_paiement.moyen, v_paiement.prestataire || ' ' || v_paiement.reference,
              v_paiement.le, coalesce(auth.uid(), p_acteur))
      returning id into v_enc;
      insert into facturation.double_imputations (double_id, encaissement_id)
      values (v_paiement.id, v_enc);
    end loop;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  select lo.tenant_id, p_acteur, 'facture.emise', 'facturation', 'factures', v_id,
         jsonb_build_object('numero', v_numero, 'nature', p_nature, 'du', p_du, 'au', p_au,
                            'ttc', v_ht + v_tva + f.timbre, 'par', 'facturation_automatique')
    from (select facturation.societe_facturee(p_licence) as tenant_id) lo;
  perform facturation.avertir_de_la_facture(v_id);

  return jsonb_build_object('facture_id', v_id, 'numero', v_numero, 'nature', p_nature,
                            'du', p_du, 'au', p_au, 'ht', v_ht, 'ttc', v_ht + v_tva + f.timbre);
end
$function$;

CREATE OR REPLACE FUNCTION facturation.facture_jouee(p_licence uuid, p_offre text, p_tenant uuid, p_jour date, p_clore_essai boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('pme');
  v_det     text;
  v_avant   uuid[];
  r         jsonb;
begin
  -- Les factures qui existaient avant le jeu : seule compte celle que le jeu émet.
  select coalesce(array_agg(x.id), '{}') into v_avant
    from facturation.factures x where x.licence_id = p_licence;
  begin
    -- En essai, le jeu clôt d'abord l'essai ce jour-là : la facture jouée est la première
    -- base, de ce jour à la même date le mois suivant.
    if p_clore_essai then
      perform facturation.essai_clore(p_licence, p_jour, 'paiement');
    end if;
    -- Le jeu chiffre ce que le paiement émettra : il se place dans le geste qui encaisse.
    perform set_config('malica.paye_d_abord_le', p_jour::text, true);
    -- Les factures que le jeu émet se notent, pour que la demande fige son devis.
    perform set_config('malica.devis_capture', '[]', true);
    if p_offre is distinct from (select c.offre_code from facturation.forfait_courant_v c
                                  where c.licence_id = p_licence) then
      perform public.forfait_changer(p_offre, p_tenant, p_jour);
    end if;
    perform facturation.facturation_du_titulaire(p_licence, p_jour, v_reglage.rattrapage_mois,
                                                 v_reglage.decide_par);
    -- TOUT ce que le jeu émet est dû ensemble (une échéance en retard et le jour) : la
    -- somme, du premier jour couvert au dernier. Le paiement émettra les mêmes factures.
    select case when count(*) > 0 then jsonb_build_object(
             'ht', sum(x.montant_ht), 'tva', sum(x.montant_tva), 'timbre', sum(x.timbre),
             'ttc', sum(x.montant_ttc), 'devise', min(x.devise),
             'du', greatest(min(x.couvre_du), p_jour), 'au', max(x.couvre_au) - 1,
             'debut', min(x.couvre_du),   -- la période couverte, telle que la facture la dira
             'jours', max(x.couvre_au) - greatest(min(x.couvre_du), p_jour),
             'jours_periode', max(x.couvre_au) - min(x.couvre_du),
             'factures', count(*)) end
      into r
      from facturation.factures x
     where x.licence_id = p_licence and x.payeur_type = 'titulaire'
       and x.ancre is not null and x.avoir_de is null and x.statut <> 'annulee'
       and not (x.id = any (v_avant));   -- émises par CE jeu, pas avant lui
    if r is not null then
      r := r || jsonb_build_object('lignes', current_setting('malica.devis_capture')::jsonb);
    end if;
    if r is null then
      r := jsonb_build_object('rien', true,
                              'au', (facturation.periode_payee_d_avance(p_licence, p_jour)).fin - 1);
    end if;
    raise exception using errcode = 'MLM03', detail = r::text;
  exception when sqlstate 'MLM03' then
    get stacked diagnostics v_det = pg_exception_detail;
  end;
  return v_det::jsonb;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.montee_demandee_ouvrir(p_licence uuid, p_tenant uuid, p_offre text, p_ht numeric, p_tva numeric, p_timbre numeric, p_ttc numeric, p_devise text, p_libelle text, p_par uuid, p_due_depuis date, p_le date, p_credit numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
-- La demande payée d'abord, et son paiement à régler : un seul chemin pour la montée, le
-- passage de l'essai à l'abonnement, et ce qui est dû (`du_a_payer`, D7, 25 novembre 2026).
declare
  v_le     date;
  f        record;
  v_dem    uuid;
  v_id     uuid;
  v_r      jsonb;
  v_devis  jsonb;
begin
  -- Le jour du devis : celui que le passage chiffre, sinon celui de la plateforme.
  v_le := coalesce(p_le, (now() at time zone plateforme.fuseau_de_la_plateforme())::date);

  -- La même demande, encore à payer : on la rend telle quelle.
  select p.id into v_id
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where d.licence_id = p_licence and d.offre_code = p_offre and d.le = v_le
     and p.montant_ttc = p_ttc - p_credit
     and d.due_depuis is not distinct from p_due_depuis
     and v.etat in ('a_payer', 'lien_cree', 'non_abouti', 'refuse')
   order by d.cree_le desc limit 1;
  if v_id is not null then
    return jsonb_build_object('change', false, 'deja', true, 'paiement',
      (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id));
  end if;

  select * into f from facturation.fiscalite_en_vigueur(v_le);

  -- Le devis se FIGE avec la demande (recette du 28 novembre 2026, T07 et T09) : les factures
  -- que le paiement émettra sont celles que `facture_jouee` vient de chiffrer, notées avec
  -- leurs arguments. Le paiement les rejoue à l'identique, quel que soit le jour où il tombe et
  -- ce qui a changé entre-temps. Sans devis (le chemin de l'année, la facturation d'avance
  -- fermée, ou un montant que le jeu ne retrouve pas au millime), la demande garde le chemin
  -- d'avant : les factures se chiffrent au dû du moment du paiement.
  if plateforme.facturation_auto_ouverte('pme')
     and (p_due_depuis is not null
          or not exists (select 1 from facturation.engagements_annuels e
                          where e.licence_id = p_licence and e.au >= current_date)) then
    v_r := facturation.facture_jouee(p_licence, p_offre, p_tenant, v_le, p_due_depuis is null);
    if v_r ? 'lignes'
       and (v_r ->> 'ht')::numeric = p_ht and (v_r ->> 'ttc')::numeric = p_ttc then
      v_devis := v_r -> 'lignes';
    end if;
  end if;

  insert into facturation.montees_demandees
    (licence_id, par_societe, offre_code, le, demande_par, due_depuis, devis)
  values (p_licence, p_tenant, p_offre, v_le, p_par, p_due_depuis, v_devis)
  returning id into v_dem;

  insert into facturation.paiements_en_ligne
    (licence_id, objet, montee_demandee_id, libelle, montant_ht, taux_tva, montant_tva, timbre,
     credit_deduit, montant_ttc, devise, cree_par)
  values
    (p_licence, 'montee_demandee', v_dem, p_libelle, p_ht, f.taux, p_tva, p_timbre, p_credit,
     p_ttc - p_credit, coalesce(p_devise, f.devise), p_par)
  returning id into v_id;

  return jsonb_build_object('change', false, 'paiement',
    (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id));
end
$function$;

CREATE OR REPLACE FUNCTION facturation.une_montee_payee_s_ouvre()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d         facturation.montees_demandees;
  p         facturation.paiements_en_ligne;
  v_rendu   text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_ouvert  uuid;
  v_facture uuid;
  v_enc     uuid;
  v_jour    date;
  v_restant numeric;
  v_part    numeric;
  v_f       record;
  v_avant   uuid[];
  v_reglage plateforme.reglages_facturation_auto;
  l         record;
  v_fige    boolean;
  v_perimee boolean := false;
  v_n       integer;
  v_ht      numeric;
  v_tva     numeric;
  v_timbre  numeric;
  v_ttc     numeric;
  v_du      date;
  v_au      date;
  v_trop    boolean;
begin
  if new.etat <> 'paye' then
    return new;
  end if;
  -- Un « payé » du simulateur ne fait entrer aucun argent : il n'ouvre rien, comme il
  -- ne règle aucune facture (audit du 23 novembre 2026, B3).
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
  if exists (select 1 from facturation.montees_ouvertes o where o.montee_id = d.id) then
    return new;
  end if;

  -- Un ancien lien d'une demande DUE remplacée depuis (rechiffrée), payé quand même : l'argent
  -- n'émet rien à un montant périmé. Il devient un solde créditeur, et ce qui est dû se
  -- rechiffre avec lui (réglé par lui s'il couvre tout, sinon le reste seulement).
  if d.due_depuis is not null
     and exists (select 1 from facturation.montees_demandees s
                  where s.licence_id = d.licence_id and s.cree_le > d.cree_le) then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (d.par_societe, d.demande_par, 'paiement.trop_percu', 'facturation',
            'paiements_en_ligne', p.id,
            jsonb_build_object('motif', 'demande_remplacee', 'reference', new.reference,
                               'trop_percu', p.montant_ttc));
    perform facturation.du_a_payer(
      d.licence_id, greatest((now() at time zone plateforme.fuseau_de_la_plateforme())::date, d.le),
      d.demande_par);
    return new;
  end if;

  perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
  -- Un seul paiement à la fois par licence : la vérification qui suit (ce que les factures
  -- couvrent déjà) lit l'état que le paiement précédent a laissé, jamais un état en cours.
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
  -- Une demande au devis figé émet ce devis, et lui seul (T07, T09).
  v_fige := d.devis is not null
            and plateforme.facturation_auto_ouverte('pme')
            and exists (select 1 from facturation.prestataires_paiement pp
                         where pp.code = new.prestataire and pp.fait_entrer_argent)
            and not exists (select 1 from facturation.paiement_imputations i
                             where i.paiement_id = p.id);
  begin
    if v_fige then
      v_jour := greatest((now() at time zone plateforme.fuseau_de_la_plateforme())::date, d.le);
      v_reglage := plateforme.facturation_auto_en_vigueur('pme');
      select coalesce(array_agg(x.id), '{}') into v_avant
        from facturation.factures x where x.licence_id = d.licence_id;
      begin
        perform facturation.essai_clore(d.licence_id, d.le, 'paiement');
        if d.due_depuis is null
           and d.offre_code is distinct from (select c.offre_code from facturation.forfait_courant_v c
                                               where c.licence_id = d.licence_id) then
          perform public.forfait_changer(d.offre_code, d.par_societe, d.le);
        end if;
        perform set_config('malica.paye_d_abord_le', v_jour::text, true);
        perform set_config('malica.reference_du_paiement',
                           new.prestataire || ' ' || coalesce(new.reference, p.id::text), true);
        -- Les factures du devis, rejouées avec les arguments qu'il a notés : le prix, les jours
        -- et la part sont CEUX du devis, pas ceux du jour du paiement.
        for l in select e.v from jsonb_array_elements(d.devis) with ordinality e(v, n) order by e.n
        loop
          perform facturation.emission_du_titulaire(
                    d.licence_id, l.v ->> 'nature', (l.v ->> 'du')::date, (l.v ->> 'au')::date,
                    (l.v ->> 'periode_du')::date, (l.v ->> 'ancre')::date,
                    (l.v ->> 'tarif')::numeric, (l.v ->> 'inclut_la_base')::boolean,
                    l.v ->> 'offre', l.v ->> 'reference', v_jour, v_reglage.decide_par);
        end loop;
        perform set_config('malica.paye_d_abord_le', '', true);
        perform set_config('malica.reference_du_paiement', '', true);
        -- Ce qui est émis EST le devis, au millime : même nombre de factures, mêmes montants.
        select count(*), coalesce(sum(x.montant_ht), 0), coalesce(sum(x.montant_tva), 0),
               coalesce(sum(x.timbre), 0), coalesce(sum(x.montant_ttc), 0),
               min(x.couvre_du), max(x.couvre_au) - 1
          into v_n, v_ht, v_tva, v_timbre, v_ttc, v_du, v_au
          from facturation.factures x
         where x.licence_id = d.licence_id and x.payeur_type = 'titulaire'
           and x.avoir_de is null and x.statut <> 'annulee' and not (x.id = any (v_avant));
        if v_n <> jsonb_array_length(d.devis) or v_ht <> p.montant_ht or v_tva <> p.montant_tva
           or v_timbre <> p.timbre or v_ttc <> p.montant_ttc + p.credit_deduit then
          raise exception using errcode = 'MLM04';
        end if;
        -- Et il ne fait payer aucun jour plus que son prix : le dû a pu baisser depuis le devis
        -- (un cabinet qui a pris la place, une place qui est partie). Alors le devis est périmé.
        select exists (
                 select 1 from generate_series(v_du, v_au, interval '1 day') j
                  where facturation.tarif_couvert_le(d.licence_id, j::date)
                        > coalesce((select x.part_ht
                                      from facturation.part_du_titulaire_le(d.licence_id, j::date) x), 0))
          into v_trop;
        if v_trop then
          raise exception using errcode = 'MLM04';
        end if;
        select c.id into v_ouvert from facturation.forfait_courant_v c where c.licence_id = d.licence_id;
        insert into facturation.montees_ouvertes (montee_id, forfait_id) values (d.id, v_ouvert);
      exception when sqlstate 'MLM04' then
        v_perimee := true;
      end;
      if v_perimee then
        -- Le devis est périmé : rien ne s'émet, rien ne s'ouvre. L'argent est là, il devient un
        -- solde créditeur (la tour le voit), et ce qui est dû se rechiffre avec lui : il règle
        -- la facture neuve s'il couvre tout, sinon on ne demande que le reste.
        insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, 'demande_perimee');
        insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
        values (d.par_societe, d.demande_par, 'paiement.trop_percu', 'facturation',
                'paiements_en_ligne', p.id,
                jsonb_build_object('motif', 'demande_perimee', 'reference', new.reference,
                                   'trop_percu', p.montant_ttc));
        perform facturation.du_a_payer(d.licence_id, v_jour, d.demande_par);
        perform set_config('request.jwt.claim.sub', v_rendu, true);
        return new;
      end if;
    else
    -- Le paiement qui met fin à un essai l'arrête au jour de la demande (25 novembre 2026).
    perform facturation.essai_clore(d.licence_id, d.le, 'paiement');
    -- Une demande de changement ouvre son offre ; une demande DUE (renouvellement, complément,
    -- D7) règle ce qui est dû sans rien changer : une descente faite entre-temps reste faite.
    if d.due_depuis is null
       and d.offre_code is distinct from (select c.offre_code from facturation.forfait_courant_v c
                                           where c.licence_id = d.licence_id) then
      perform public.forfait_changer(d.offre_code, d.par_societe, d.le);
    end if;
    select c.id into v_ouvert from facturation.forfait_courant_v c where c.licence_id = d.licence_id;
    insert into facturation.montees_ouvertes (montee_id, forfait_id) values (d.id, v_ouvert);
    end if;

    -- Un devis figé a déjà émis ses factures plus haut, et l'émission d'une base a pris sa part
    -- du paiement : la répartition qui suit doit tout de même régler les factures suivantes
    -- (le « pas encore imputé » du chemin d'avant est, pour lui, déjà établi par `v_fige`).
    if plateforme.facturation_auto_ouverte('pme')
       and exists (select 1 from facturation.prestataires_paiement pp
                    where pp.code = new.prestataire and pp.fait_entrer_argent)
       and (v_fige
            or not exists (select 1 from facturation.paiement_imputations i where i.paiement_id = p.id)) then
      -- La facture se tire par la fonction même que le devis a jouée : celle qui couvre le
      -- jour porte le paiement. Une erreur d'émission remonte au bloc ci-dessous (le refus
      -- s'écrit, la tour le voit) au lieu d'être avalée en avertissement.
      -- Le jour de la demande au plus tôt : ce qu'elle a chiffré ce jour-là naît au paiement.
      if not v_fige then
        v_jour := greatest((now() at time zone plateforme.fuseau_de_la_plateforme())::date, d.le);
        v_reglage := plateforme.facturation_auto_en_vigueur('pme');
        select coalesce(array_agg(x.id), '{}') into v_avant
          from facturation.factures x where x.licence_id = d.licence_id;
        -- La facture qui naît de ce paiement naît réglée : son avis le dit (20261231270000).
        perform set_config('malica.paye_d_abord_le', v_jour::text, true);
        -- L'avis de la facture est son reçu : il dit la référence du paiement qui la fait naître.
        perform set_config('malica.reference_du_paiement',
                           new.prestataire || ' ' || coalesce(new.reference, p.id::text), true);
        perform facturation.facturation_du_titulaire(d.licence_id, v_jour, v_reglage.rattrapage_mois,
                                                     v_reglage.decide_par);
        perform set_config('malica.paye_d_abord_le', '', true);
        perform set_config('malica.reference_du_paiement', '', true);
      end if;
      -- CE paiement se répartit sur les factures qu'il vient d'émettre, dans l'ordre des jours
      -- (une échéance en retard, puis le jour) ; l'émission d'une base en a peut-être déjà
      -- pris sa part. Les factures suivent la licence, pas la personne (R-01).
      v_restant := p.montant_ttc - coalesce((select sum(en.montant)
                                               from facturation.paiement_imputations i
                                               join facturation.encaissements en on en.id = i.encaissement_id
                                              where i.paiement_id = p.id), 0);
      for v_f in
        select f.id, e.reste_du
          from facturation.factures f
          join facturation.encours_v e on e.facture_id = f.id
         where f.licence_id = d.licence_id and f.payeur_type = 'titulaire'
           and f.avoir_de is null and f.statut <> 'annulee'
           and not (f.id = any (v_avant))
         order by f.couvre_du, f.nature
      loop
        v_facture := v_f.id;
        exit when v_restant <= 0;
        continue when v_f.reste_du <= 0;
        v_part := least(v_restant, v_f.reste_du);
        insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le)
        values (v_f.id, v_part, facturation.moyen_encaissement_du_paiement(p.id),
                new.prestataire || ' ' || coalesce(new.reference, p.id::text), new.le::date)
        returning id into v_enc;
        insert into facturation.paiement_imputations (paiement_id, encaissement_id)
        values (p.id, v_enc);
        v_restant := v_restant - v_part;
      end loop;
      -- Payé plus que ce qui est dû (le dû a changé entre la demande et le paiement) : la
      -- différence reste un solde créditeur, appliqué de lui-même à la facture suivante ; la
      -- tour la voit (soldes créditeurs, journal).
      if v_restant > 0 then
        insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
        values (d.par_societe, d.demande_par, 'paiement.trop_percu', 'facturation',
                'paiements_en_ligne', p.id,
                jsonb_build_object('facture_id', v_facture, 'encaisse', p.montant_ttc,
                                   'trop_percu', v_restant,
                                   'devise', p.devise, 'prestataire', new.prestataire,
                                   'reference', new.reference));
      end if;
    end if;
    -- Un devis figé émet ce qu'il a chiffré, et rien de plus : si le dû a monté depuis (le
    -- cabinet est parti), la part qui manque est une demande neuve, tout de suite, jamais une
    -- facture non réglée ni un service sans demande.
    if v_fige then
      perform facturation.du_a_payer(d.licence_id, v_jour, d.demande_par);
    end if;
  exception when others then
    -- Le paiement n'est jamais rejeté : le refus s'écrit, la tour rembourse.
    insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, sqlerrm);
  end;
  perform set_config('request.jwt.claim.sub', v_rendu, true);
  return new;
end
$function$;

commit;
