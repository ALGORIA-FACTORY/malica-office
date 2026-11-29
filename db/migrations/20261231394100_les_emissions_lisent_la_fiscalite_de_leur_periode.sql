-- Les émissions qui lisaient la fiscalité « d'aujourd'hui » lisent celle de leur période (lot P2).
--
--   * `facturation.releve_etablir` : un relevé du cabinet est taxé au taux du MOIS DE SERVICE qu'il
--     couvre (premier jour de `p_periode`), même établi en janvier pour décembre. Il relisait
--     `ref.tva_rates` et `ref.socle_params` EN LIGNE, au jour d'établissement, avec le code de
--     taux écrit en dur : un doublon de `fiscalite_en_vigueur`, désormais supprimé.
--   * `facturation.emission_de_la_licence` (l'émission du mois civil, porte `emettre`) : même
--     doublon, même correction ; la facture du mois est taxée au jour où le mois commence.
--
-- Les deux lisent désormais `facturation.date_fiscale` puis `facturation.fiscalite_en_vigueur`
-- (20261231394000) et arrondissent selon l'exposant de la devise (`ref.devises`). Rien d'autre ne
-- change dans ces deux fonctions : le reste du corps est celui de 20261231370000 et 20261231200000.
-- INTÉGRATION : si un autre lot redéfinit l'une de ces fonctions, prendre son corps et y reporter
-- le seul bloc « fiscalité » (trois lignes : `fiscalite_en_vigueur(date_fiscale(...))`).
--
-- Cette migration ne modifie AUCUNE facture existante.

CREATE OR REPLACE FUNCTION facturation.releve_etablir(p_cabinet uuid, p_periode date, p_acteur uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_fisc     record;
  v_taux     numeric(8,6);
  v_timbre   app.money_t;
  v_ht       app.money_t;
  v_tva      app.money_t;
  v_nb       integer;
  v_id       uuid;
  v_pid      uuid;
  v_par      uuid;
  l          record;
  v_ordinal  smallint := 0;
begin
  if extract(day from p_periode) <> 1 then
    raise exception 'refus.facturation.premier_du_mois' using errcode = 'check_violation';
  end if;
  if exists (select 1 from facturation.releves_cabinet r
              where r.cabinet_id = p_cabinet and r.periode = p_periode)
     or exists (select 1 from facturation.factures f
                 where f.payeur_tenant_id = p_cabinet and f.periode = p_periode
                   and f.licence_id is null and f.avoir_de is null) then
    raise exception '%', app.refus_avec_valeurs('refus.facturation.deja_emise', 'periode', (p_periode)::text)
      using errcode = 'unique_violation';
  end if;
  if not exists (select 1 from identity.organizations o where o.id = p_cabinet and o.kind = 'cabinet') then
    raise exception 'refus.introuvable.cabinet' using errcode = 'no_data_found';
  end if;

  -- La fiscalité d'un relevé est celle du MOIS DE SERVICE qu'il couvre (règle du CEO du
  -- 28 novembre 2026, cas hybride du cabinet : facturé après coup, taxé au mois de service),
  -- lue par l'unique point de lecture : `date_fiscale`, puis `fiscalite_en_vigueur`.
  select * into v_fisc from facturation.fiscalite_en_vigueur(
    facturation.date_fiscale('base', 'cabinet', p_periode, p_periode, current_date));
  v_taux   := v_fisc.taux;
  v_timbre := v_fisc.timbre;

  -- `v_nb` : les abonnements du relevé, pas les lignes de passage.
  select coalesce(sum(a.montant_ht), 0), count(distinct (a.licence_id, a.tenant_id)) into v_ht, v_nb
    from facturation.lignes_a_facturer_cabinet(p_cabinet, p_periode) a
   where a.montant_ht > 0;
  if v_nb = 0 then
    raise exception '%', app.refus_avec_valeurs('refus.facturation.rien_a_facturer', 'periode', (p_periode)::text) using errcode = 'no_data_found';
  end if;
  v_tva := round(v_ht * v_taux, facturation.exposant_de_la_devise(v_fisc.devise));

  insert into facturation.releves_cabinet
    (cabinet_id, periode, etabli_le, abonnements, montant_ht, taux_tva, montant_tva, timbre,
     montant_ttc, devise, etabli_par)
  values (p_cabinet, p_periode, current_date, v_nb, v_ht, v_taux, v_tva, v_timbre,
          v_ht + v_tva + v_timbre, v_fisc.devise, p_acteur)
  returning id into v_id;

  -- Une ligne par société ET par offre : un passage (Basic → Solo) se lit, avec ses dates.
  for l in
    select * from facturation.lignes_a_facturer_cabinet(p_cabinet, p_periode) a
     where a.montant_ht > 0 order by a.organisation, a.licence_id, a.du
  loop
    v_ordinal := v_ordinal + 1;
    insert into facturation.releve_lignes (releve_id, ordinal, libelle, montant_ht, licence_id, tenant_id)
    values (v_id, v_ordinal,
            case when l.offre_avant is not null
                 then 'Passage ' || coalesce((ref.offre_a(l.offre_avant, l.du)).libelle, l.offre_avant)
                      || ' → ' || coalesce((ref.offre_a(l.offre_code, l.du)).libelle, l.offre_code)
                 else 'Abonnement ' || coalesce((ref.offre_a(l.offre_code, l.du)).libelle, l.offre_code)
            end
              || ' — ' || l.organisation
              || coalesce(' (' || l.reference || ')', '')
              || ' — du ' || to_char(l.du, 'DD/MM/YYYY') || ' au ' || to_char(l.au_exclu - 1, 'DD/MM/YYYY')
              || case when l.jours <> l.jours_du_mois
                      then ' (' || l.jours || '/' || l.jours_du_mois || ' jours)' else '' end,
            l.montant_ht, l.licence_id, l.tenant_id);
  end loop;

  -- Son paiement est prêt : le lien Malica du courriel ouvre une session neuve au clic.
  v_par := coalesce(p_acteur, (select m.user_id from identity.memberships m
                                where m.tenant_id = p_cabinet and m.role = 'expert'
                                order by m.created_at limit 1));
  insert into facturation.paiements_en_ligne
    (payeur_tenant_id, objet, releve_id, libelle, montant_ht, taux_tva, montant_tva, timbre,
     montant_ttc, devise, cree_par)
  values (p_cabinet, 'releve', v_id, 'Relevé ' || to_char(p_periode, 'MM/YYYY'), v_ht, v_taux,
          v_tva, v_timbre, v_ht + v_tva + v_timbre, v_fisc.devise, v_par)
  returning id into v_pid;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, p_acteur, 'releve.etabli', 'facturation', 'releves_cabinet', v_id,
          jsonb_build_object('periode', p_periode, 'abonnements', v_nb,
                             'ttc', v_ht + v_tva + v_timbre));
  perform notif.emettre_aux_experts(p_cabinet, 'releve.cabinet', facturation.donnees_du_releve(v_id),
                                    'releve:' || v_id::text, interval '400 days');

  return jsonb_build_object('releve_id', v_id, 'paiement_id', v_pid, 'lignes', v_ordinal,
                            'abonnements', v_nb, 'ht', v_ht, 'ttc', v_ht + v_tva + v_timbre);
end
$function$;

CREATE OR REPLACE FUNCTION facturation.emission_de_la_licence(p_licence uuid, p_periode date, p_jours_echeance integer DEFAULT 15)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c          record;
  v_fisc     record;
  v_taux     numeric(8,6);
  v_timbre   app.money_t;
  v_sieges   smallint;
  l          record;
  v_tva      app.money_t;
  v_nom      text;
  v_legal    text;
  v_numero   text;
  v_id       uuid;
  v_faites   jsonb := '[]'::jsonb;
  v_premiere uuid;
  v_premier  text;
  v_ttc      app.money_t := 0;
  v_ht       app.money_t;
  v_recharge record;
  v_montee   record;
  v_ordinal  smallint;
  v_paiement record;
  v_enc      uuid;
  v_annuel   facturation.engagements_annuels;
  v_debut    facturation.engagements_annuels;
  v_mois     app.money_t;
  v_couvert  boolean := false;
  v_par_cabinet boolean := false;
begin
  if extract(day from p_periode) <> 1 then
    raise exception 'refus.facturation.premier_du_mois' using errcode = 'check_violation';
  end if;

  select * into c from facturation.consommation_v where licence_id = p_licence;
  if c.licence_id is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;

  -- La TVA et le timbre de la facture du mois sont ceux du jour où le mois commence : lus par
  -- l'unique point de lecture (`date_fiscale`, puis `fiscalite_en_vigueur`), jamais en dur.
  select * into v_fisc from facturation.fiscalite_en_vigueur(
    facturation.date_fiscale('base', 'titulaire', p_periode, p_periode, current_date));
  v_taux   := v_fisc.taux;
  v_timbre := v_fisc.timbre;

  v_sieges := greatest(0, c.sieges_occupes - c.sieges_inclus)::smallint;

  for l in
    select * from facturation.lignes_a_facturer(p_licence, p_periode)
     order by payeur_type
  loop
    -- La part d'un CABINET ne se facture plus licence par licence : elle
    -- entre dans la facture mensuelle unique du cabinet
    -- (`facturation.emettre_cabinet`, 20 octobre 2026), un seul timbre.
    if l.payeur_type = 'cabinet' then
      v_par_cabinet := true;
      continue;
    end if;
    if l.payeur_type = 'cabinet' then
      select o.name, o.legal_id into v_nom, v_legal
        from identity.organizations o where o.id = l.payeur_tenant_id;
    else
      select p.display_name, null::text into v_nom, v_legal
        from identity.profiles p where p.user_id = l.payeur_personne;
    end if;

    if v_nom is null or length(btrim(v_nom)) = 0 then
      raise exception
        '%', app.refus_avec_valeurs('refus.facturation.destinataire_sans_nom', 'destinataire', (coalesce(l.payeur_tenant_id, l.payeur_personne))::text)
        using errcode = 'no_data_found';
    end if;

    -- L'ANNÉE (20261022190000). La part de l'offre d'un mois couvert est
    -- payée par l'engagement : il ne reste au mois que les places et sociétés
    -- en plus. Le mois où l'année commence porte sa ligne, une fois.
    v_mois   := l.montant_ht;
    v_annuel := null;
    v_debut  := null;
    if l.payeur_type = 'titulaire' then
      v_annuel := facturation.annuel_de(p_licence, p_periode);
      if v_annuel.id is not null then
        -- Jour par jour : une montée pendant l'année change le prix couvert (7.5).
        v_mois := greatest(0, l.montant_ht
                              - (select round(sum((facturation.annuel_de(p_licence, j::date)).prix_mensuel_ht)
                                              / l.jours_du_mois, 3)
                                   from generate_series(p_periode, (p_periode + interval '1 month')::date - 1,
                                                        interval '1 day') j))::app.money_t;
      end if;
      select e.* into v_debut from facturation.engagements_annuels e
       where e.licence_id = p_licence and e.du = p_periode
         and not exists (select 1 from facturation.facture_annuels fa where fa.engagement_id = e.id)
       order by e.souscrit_le limit 1;
    end if;

    v_ht := v_mois;
    if l.payeur_type = 'titulaire' then
      select (v_mois + coalesce(v_debut.montant_ht, 0) + coalesce(sum(x.prix_ht), 0))::app.money_t into v_ht
        from facturation.recharges x
       where x.licence_id = p_licence
         and x.achetee_le < (p_periode + interval '1 month')::date
         and not exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = x.id);
      v_ht := (v_ht + facturation.annuel_montees_a_facturer(
                        p_licence, (p_periode + interval '1 month')::date))::app.money_t;
    end if;

    -- Un mois couvert par l'année, sans rien d'autre : aucune facture. Une
    -- facture à zéro ne porterait qu'un timbre, sans opération.
    if l.payeur_type = 'titulaire' and v_annuel.id is not null and v_ht = 0 then
      v_couvert := true;
      continue;
    end if;

    v_tva    := round(v_ht * v_taux, facturation.exposant_de_la_devise(v_fisc.devise));
    v_numero := facturation.numero_de_facture(current_date);

    insert into facturation.factures
      (licence_id, numero, periode, emise_le, echeance_le, offre_code,
       organisations, sieges_payants, montant_ht, taux_tva, montant_tva,
       timbre, montant_ttc, devise,
       payeur_type, payeur_tenant_id, payeur_personne,
       destinataire_nom, destinataire_legal_id, reference_abonne)
    values
      (p_licence, v_numero, p_periode, current_date,
       current_date + p_jours_echeance, l.offre_code,
       c.organisations, v_sieges, v_ht, v_taux, v_tva, v_timbre,
       v_ht + v_tva + v_timbre, v_fisc.devise,
       l.payeur_type, l.payeur_tenant_id, l.payeur_personne,
       v_nom, v_legal, l.acces_reference)
    returning id into v_id;

    v_ordinal := 0;
    if v_annuel.id is null then
      v_ordinal := 1;
      insert into facturation.facture_lignes
        (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
      values (v_id, 1,
              'Abonnement ' || l.offre_code || ' — '
              || to_char(p_periode, 'TMMonth YYYY')
              || ' (' || l.jours || '/' || l.jours_du_mois || ' jours)',
              1, l.montant_ht, l.montant_ht);
    elsif v_mois > 0 then
      v_ordinal := 1;
      insert into facturation.facture_lignes
        (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
      values (v_id, 1,
              'Places et sociétés en plus — ' || to_char(p_periode, 'TMMonth YYYY')
              || ' (l''offre est couverte par l''abonnement annuel)',
              1, v_mois, v_mois);
    end if;

    if v_debut.id is not null then
      v_ordinal := v_ordinal + 1;
      insert into facturation.facture_lignes
        (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
      values (v_id, v_ordinal,
              'Abonnement annuel ' || v_debut.offre_code || ' — du '
              || to_char(v_debut.du, 'DD/MM/YYYY') || ' au ' || to_char(v_debut.au, 'DD/MM/YYYY')
              || ' (12 mois, ' || v_debut.mois_offerts || ' offerts)',
              1, v_debut.montant_ht, v_debut.montant_ht);
      insert into facturation.facture_annuels (facture_id, engagement_id) values (v_id, v_debut.id);
    end if;

    if l.payeur_type = 'titulaire' then
      for v_montee in
        select m.id, m.libelle, m.montant_ht
          from facturation.engagement_montees m
         where m.licence_id = p_licence and m.le < (p_periode + interval '1 month')::date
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
         where x.licence_id = p_licence
           and x.achetee_le < (p_periode + interval '1 month')::date
           and not exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = x.id)
         order by x.achetee_le, x.id
      loop
        v_ordinal := v_ordinal + 1;
        insert into facturation.facture_lignes
          (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
        values (v_id, v_ordinal,
                'Recharge ' || v_recharge.lectures || ' lectures'
                  || case when v_recharge.origine = 'automatique' then ' (automatique)' else '' end
                  || ' — ' || to_char(v_recharge.achetee_le, 'DD/MM/YYYY'),
                1, v_recharge.prix_ht, v_recharge.prix_ht);
        insert into facturation.facture_recharges (facture_id, recharge_id) values (v_id, v_recharge.id);
      end loop;

      for v_paiement in
        select p.id, p.montant_ttc, e.reference, e.prestataire, e.le::date as le,
               facturation.moyen_encaissement_du_paiement(p.id) as moyen
          from facturation.paiements_en_ligne p
          join facturation.paiement_evenements e on e.paiement_id = p.id and e.etat = 'paye'
          -- Seul un prestataire qui fait entrer de l'argent s'impute (la table le dit).
          join facturation.prestataires_paiement pp on pp.code = e.prestataire
                                                   and pp.fait_entrer_argent
         where p.licence_id = p_licence
           -- Le paiement d'une facture s'est inscrit sur ELLE, à la confirmation.
           and p.objet <> 'facture'
           and not exists (select 1 from facturation.paiement_imputations i where i.paiement_id = p.id)
         order by e.le, p.id
      loop
        insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le)
        values (v_id, v_paiement.montant_ttc, v_paiement.moyen,
                v_paiement.prestataire || ' ' || coalesce(v_paiement.reference, v_paiement.id::text),
                v_paiement.le)
        returning id into v_enc;
        insert into facturation.paiement_imputations (paiement_id, encaissement_id)
        values (v_paiement.id, v_enc);
      end loop;
    end if;

    if l.payeur_type = 'titulaire' then
      perform facturation.avertir_de_la_facture(v_id);
    end if;

    if v_premiere is null then
      v_premiere := v_id;
      v_premier  := v_numero;
    end if;
    v_ttc    := v_ttc + v_ht + v_tva + v_timbre;
    v_faites := v_faites || jsonb_build_object(
                  'facture_id', v_id, 'numero', v_numero,
                  'payeur_type', l.payeur_type,
                  'payeur', coalesce(l.payeur_tenant_id, l.payeur_personne),
                  'destinataire', v_nom,
                  'offre_code', l.offre_code,
                  'jours', l.jours, 'jours_du_mois', l.jours_du_mois,
                  'ht', v_ht,
                  'ttc', v_ht + v_tva + v_timbre);
  end loop;

  if jsonb_array_length(v_faites) = 0 then
    if v_couvert then
      return jsonb_build_object('facture_id', null, 'numero', null, 'ttc', 0,
                                'factures', '[]'::jsonb, 'couvert_par', 'annuel');
    end if;
    if v_par_cabinet then
      return jsonb_build_object('facture_id', null, 'numero', null, 'ttc', 0,
                                'factures', '[]'::jsonb, 'couvert_par', 'cabinet');
    end if;
    raise exception
      '%', app.refus_avec_valeurs('refus.facturation.rien_a_facturer', 'periode', (p_periode)::text)
      using errcode = 'no_data_found';
  end if;

  return jsonb_build_object(
    'facture_id', v_premiere, 'numero', v_premier, 'ttc', v_ttc,
    'factures', v_faites);
end
$function$;
