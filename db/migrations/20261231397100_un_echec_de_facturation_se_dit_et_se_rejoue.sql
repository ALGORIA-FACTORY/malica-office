-- Un échec de facturation se dit, se lit dans la tour et se rejoue ; aucun jour ne se devine (lot S1,
-- audit des silences S05, S06, S23 ; règle R8 : aucun silence, aucun repli).
--
-- Cause. (1) `facturer_sur_le_champ` attrapait toute exception, écrivait un « warning » de journal
-- serveur et rendait `null` : « rien à payer » pour une demande qui n'avait pas pu se poser. (2) Le
-- passage du jour comptait les erreurs puis déclarait le jour « passé » : la licence réparée attendait
-- le lendemain, et l'erreur n'existait que dans le dernier passage. (3) Deux lectures du jour de la
-- plateforme se repliaient en silence, l'une sur UTC, l'autre sur la date de la session.
--
-- Ce que pose cette migration :
--   1. `facturation.blocages` (+ `blocages_leves`) : un état bloqué qui n'a pas de paiement derrière lui
--      (demande non posée, licence en erreur au passage), en ajout seul, levé par un acte nommé ou par le
--      robot quand la licence passe ; l'audit dit chaque blocage ;
--   2. `facturer_sur_le_champ` lève ; le déclencheur d'un changement l'enveloppe et écrit le blocage ;
--   3. le passage du jour inscrit chaque licence en erreur, la rejoue le jour même, la lève quand elle
--      passe, et ne compte plus un refus d'unicité comme « déjà fait » sans que le jour soit couvert ;
--   4. les portes de la tour : `demande_reposer` et `facturation_rejouer` ;
--   5. `facturation.jour_de_la_plateforme` lève `refus.referentiel.manquant` sans émetteur (plus de repli UTC).

begin;

-- ---------------------------------------------------------------- 1. les blocages
create table facturation.blocages (
  id          uuid primary key default gen_random_uuid(),
  famille     text not null check (famille in ('demande_non_posee', 'passage_en_erreur')),
  -- La licence, ou la comptabilité pour un relevé qui n'a pas pu s'établir.
  objet       uuid not null,
  societe     uuid references identity.organizations (id),
  cle         text not null check (btrim(cle) <> '' and position('?' in cle) = 0),
  detail      jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  constate_le timestamptz not null default now()
);
create index blocages_objet_idx on facturation.blocages (famille, objet);
alter table facturation.blocages enable row level security;
revoke all on facturation.blocages from public, anon, authenticated;
create trigger blocages_ne_se_reecrivent_pas
  before update or delete on facturation.blocages
  for each row execute function app.deny_mutation();
comment on table facturation.blocages is
  'Un état bloqué de la facturation sans paiement derrière lui (demande non posée, licence en erreur au passage). Ajout seul ; ouvert = sans ligne dans blocages_leves.';

create table facturation.blocages_leves (
  blocage_id uuid primary key references facturation.blocages (id),
  -- « rejoue » : l'effet s'est produit en rejouant ; « decide » : une décision nommée de la tour.
  issue      text not null check (issue in ('rejoue', 'decide')),
  motif      text not null check (btrim(motif) <> ''),
  -- Nul : le robot, qui a rejoué avec succès. Une personne : la tour, par une porte.
  leve_par   uuid,
  leve_le    timestamptz not null default now()
);
alter table facturation.blocages_leves enable row level security;
revoke all on facturation.blocages_leves from public, anon, authenticated;
create trigger blocages_leves_ne_se_reecrivent_pas
  before update or delete on facturation.blocages_leves
  for each row execute function app.deny_mutation();

create view facturation.blocages_ouverts_v with (security_invoker = true) as
  select b.id as blocage_id, b.famille, b.objet, b.societe, b.cle, b.detail, b.constate_le as depuis
    from facturation.blocages b
   where not exists (select 1 from facturation.blocages_leves l where l.blocage_id = b.id);
revoke all on facturation.blocages_ouverts_v from public, anon, authenticated;

-- Inscrire : idempotent pour la même cause, et une cause qui change ferme l'ancienne ligne.
create function facturation.blocage_inscrire(
  p_famille text, p_objet uuid, p_societe uuid, p_cle text, p_detail jsonb default '{}'::jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_cle    text := split_part(btrim(coalesce(p_cle, '')), '?', 1);
  v_tenant uuid := coalesce(p_societe, plateforme.organisation_de_la_plateforme());
  v_periode text := p_detail ->> 'periode';
  -- Le robot n'a pas d'identité : l'acte est celui de la décision qui a ouvert la facturation.
  v_acteur uuid := (select r.decide_par from plateforme.facturation_auto_en_vigueur('pme') r);
begin
  if v_cle = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('blocage:' || p_famille || ':' || p_objet, 0));
  -- La cause a changé : l'ancienne ligne ne dit plus vrai.
  insert into facturation.blocages_leves (blocage_id, issue, motif, leve_par)
  select b.blocage_id, 'rejoue', 'La cause a changé', null
    from facturation.blocages_ouverts_v b
   where b.famille = p_famille and b.objet = p_objet and b.cle <> v_cle
     and b.detail ->> 'periode' is not distinct from v_periode;
  if exists (select 1 from facturation.blocages_ouverts_v b
              where b.famille = p_famille and b.objet = p_objet and b.cle = v_cle
                and b.detail ->> 'periode' is not distinct from v_periode) then
    return;
  end if;
  insert into facturation.blocages (famille, objet, societe, cle, detail)
  values (p_famille, p_objet, p_societe, v_cle, coalesce(p_detail, '{}'::jsonb));
  if v_tenant is not null and coalesce(auth.uid(), v_acteur) is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, coalesce(auth.uid(), v_acteur), 'facturation.' || p_famille, 'facturation', 'blocages', p_objet,
            jsonb_build_object('cle', v_cle) || coalesce(p_detail, '{}'::jsonb));
  end if;
end
$function$;
revoke all on function facturation.blocage_inscrire(text, uuid, uuid, text, jsonb)
  from public, anon, authenticated;

-- Lever : les lignes ouvertes de cet objet (et de ce mois, pour une comptabilité).
create function facturation.blocage_lever(
  p_famille text, p_objet uuid, p_issue text, p_motif text, p_par uuid,
  p_periode text default null)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_n integer;
begin
  with ouvertes as (
    select b.blocage_id from facturation.blocages_ouverts_v b
     where b.famille = p_famille and b.objet = p_objet
       and (p_periode is null or b.detail ->> 'periode' = p_periode)
  ), ferme as (
    insert into facturation.blocages_leves (blocage_id, issue, motif, leve_par)
    select o.blocage_id, p_issue, btrim(p_motif), p_par from ouvertes o returning 1
  )
  select count(*) into v_n from ferme;
  return v_n;
end
$function$;
revoke all on function facturation.blocage_lever(text, uuid, text, text, uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. aucun jour ne se devine
create or replace function facturation.jour_de_la_plateforme()
 returns date
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  -- Sans émetteur il n'y a ni fuseau ni jour : `fuseau_de_la_plateforme` lève `refus.referentiel.manquant`.
  return (now() at time zone plateforme.fuseau_de_la_plateforme())::date;
end
$function$;

-- `plateforme.jour_de_la_plateforme()` garde sa lecture tolérante, pour une seule raison : quatre portes
-- publiques (forfait_demander, annuel_souscrire, mon_annuel, recharge_acheter) la lisent AVANT de refuser
-- `refus.forfait.paiement_indisponible` quand aucun émetteur n'existe. La changer ici obligerait à
-- redéfinir ces portes, que d'autres lots tiennent. Tout ce qui facture lit `facturation.` : il lève.

-- ---------------------------------------------------------------- 3. facturer sur le champ
create or replace function facturation.facturer_sur_le_champ(p_licence uuid, p_jour date)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_reglage plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('pme');
  v_jour    date;
  v_res     jsonb;
begin
  if p_licence is null or not coalesce(v_reglage.actif, false) then
    return null;
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  -- Une date d'effet à venir ne rend rien dû aujourd'hui : le passage du jour le posera.
  if p_jour is not null and p_jour > v_jour then
    return null;
  end if;
  -- D7 : un changement ne facture pas ; ce qu'il rend dû devient une demande à payer. Aucun
  -- attrapage ici : l'échec se lève, nommé, à qui a fait le geste.
  v_res := facturation.du_a_payer(p_licence, v_jour, v_reglage.decide_par);
  perform facturation.blocage_lever('demande_non_posee', p_licence, 'rejoue',
                                    'Posée par un changement ultérieur', null);
  return v_res;
end
$function$;

-- Le déclencheur d'un changement ne doit pas faire échouer le changement parce que la facturation est
-- en panne : il l'enveloppe, et l'échec devient un blocage nommé, audité, lu par la tour.
create or replace function facturation.un_changement_se_facture_sur_le_champ()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_licence uuid;
  v_jour    date;
begin
  if tg_table_name = 'forfait_historique' then
    v_licence := new.licence_id;
    v_jour := new.effet_du;
  elsif tg_table_name in ('licence_organisations', 'acces') then
    v_licence := new.licence_id;
  else
    select lo.licence_id into v_licence
      from facturation.licence_organisations lo where lo.tenant_id = new.tenant_id;
  end if;
  begin
    perform facturation.facturer_sur_le_champ(v_licence, v_jour);
  exception when others then
    perform facturation.blocage_inscrire(
      'demande_non_posee', v_licence, facturation.societe_facturee(v_licence),
      facturation.cle_du_refus(sqlerrm),
      jsonb_build_object('table', tg_table_name, 'etat', sqlstate));
  end;
  return null;
end
$function$;

-- ---------------------------------------------------------------- 4. le passage du jour
create or replace function fabrique.facturation_des_pme(p_jour date)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_reglage  plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('pme');
  v_depuis   date;
  r          record;
  v_res      jsonb;
  v_cle      text;
  v_emises   integer := 0;
  v_deja     integer := 0;
  v_rien     integer := 0;
  v_demandes integer := 0;
  v_rejouees integer := 0;
  v_factures jsonb := '[]'::jsonb;
  v_erreurs  jsonb := '[]'::jsonb;
begin
  if not coalesce(v_reglage.actif, false) then
    return jsonb_build_object('etat', 'coupee');
  end if;
  if exists (select 1 from fabrique.facturations_du_jour x
              where x.jour = p_jour and x.decision_id = v_reglage.id) then
    -- Le jour est passé, mais une licence qu'il a laissée en erreur ne l'est pas : elle se rejoue
    -- (la cause peut avoir été réparée depuis), et se lève toute seule quand elle passe.
    for r in
      select b.objet as licence_id, b.societe
        from facturation.blocages_ouverts_v b
       where b.famille = 'passage_en_erreur' and b.detail ->> 'perimetre' = 'pme'
       order by b.depuis, b.blocage_id
    loop
      begin
        perform facturation.du_a_payer(r.licence_id, p_jour, v_reglage.decide_par);
        perform facturation.blocage_lever('passage_en_erreur', r.licence_id, 'rejoue',
                                          'Rejoué par le passage du jour', null);
        v_rejouees := v_rejouees + 1;
      exception when others then
        v_cle := facturation.cle_du_refus(sqlerrm);
        perform facturation.blocage_inscrire('passage_en_erreur', r.licence_id, r.societe, v_cle,
                                             jsonb_build_object('perimetre', 'pme', 'jour', p_jour));
        v_erreurs := v_erreurs || jsonb_build_object(
          'licence', r.licence_id, 'periode', p_jour, 'cle', v_cle, 'etat', sqlstate);
      end;
    end loop;
    return jsonb_build_object('etat', 'deja_passee', 'decision', v_reglage.id,
                              'rejouees', v_rejouees, 'erreurs', jsonb_array_length(v_erreurs),
                              'detail_erreurs', v_erreurs);
  end if;

  v_depuis := (p_jour - make_interval(months => v_reglage.rattrapage_mois))::date;
  for r in
    select distinct pv.licence_id
      from facturation.payeurs_v pv
      join facturation.licences l on l.id = pv.licence_id and l.statut <> 'resiliee'
     where pv.payeur_type = 'titulaire'
       and pv.du <= p_jour
       and (pv.au_exclu is null or pv.au_exclu > v_depuis)
     order by 1
  loop
    begin
      -- D7 (25 novembre 2026) : le passage n'émet plus de facture au titulaire. Ce qui est dû
      -- devient une demande à payer ; la facture naît au paiement.
      v_res := facturation.du_a_payer(r.licence_id, p_jour, v_reglage.decide_par);
      if v_res is null then
        v_rien := v_rien + 1;
      elsif coalesce((v_res ->> 'deja')::boolean, false) then
        v_deja := v_deja + 1;
      elsif coalesce((v_res ->> 'par_acompte')::boolean, false) then
        v_emises := v_emises + 1;   -- réglée par un solde créditeur : la facture est née.
      else
        v_demandes := v_demandes + 1;
        v_factures := v_factures || jsonb_build_object(
          'licence', r.licence_id, 'paiement', v_res -> 'paiement' -> 'paiement_id');
      end if;
      perform facturation.blocage_lever('passage_en_erreur', r.licence_id, 'rejoue',
                                        'La licence passe', null);
      perform facturation.blocage_lever('demande_non_posee', r.licence_id, 'rejoue',
                                        'Posée par le passage du jour', null);
    exception
      when unique_violation or exclusion_violation then
        -- « Déjà fait » seulement si une demande ou une période couvre réellement le jour ; sinon un
        -- conflit d'unicité inattendu se nomme et se compte comme une erreur.
        if exists (select 1 from facturation.demande_due_ouverte(r.licence_id))
           or facturation.periode_effective(r.licence_id, p_jour) is not null then
          v_deja := v_deja + 1;
        else
          v_cle := 'refus.facturation.conflit_inattendu';
          perform facturation.blocage_inscrire(
            'passage_en_erreur', r.licence_id, facturation.societe_facturee(r.licence_id), v_cle,
            jsonb_build_object('perimetre', 'pme', 'jour', p_jour));
          v_erreurs := v_erreurs || jsonb_build_object(
            'licence', r.licence_id, 'periode', p_jour, 'cle', v_cle, 'etat', sqlstate);
        end if;
      when others then
        v_cle := facturation.cle_du_refus(sqlerrm);
        perform facturation.blocage_inscrire(
          'passage_en_erreur', r.licence_id, facturation.societe_facturee(r.licence_id), v_cle,
          jsonb_build_object('perimetre', 'pme', 'jour', p_jour));
        v_erreurs := v_erreurs || jsonb_build_object(
          'licence', r.licence_id, 'periode', p_jour, 'cle', v_cle, 'etat', sqlstate);
    end;
  end loop;

  insert into fabrique.facturations_du_jour
    (perimetre, jour, decision_id, emises, deja_emises, rien_a_facturer, erreurs, demandes, detail)
  values ('pme', p_jour, v_reglage.id, v_emises, v_deja, v_rien, jsonb_array_length(v_erreurs),
          v_demandes,
          jsonb_build_object('demandes', v_factures, 'erreurs', v_erreurs, 'depuis', v_depuis));

  return jsonb_build_object(
    'etat', 'passee', 'decision', v_reglage.id,
    'emises', v_emises, 'deja_emises', v_deja, 'rien_a_facturer', v_rien,
    'demandes', v_demandes, 'a_payer', v_factures,
    'erreurs', jsonb_array_length(v_erreurs), 'detail_erreurs', v_erreurs);
end
$function$;

create or replace function fabrique.facturation_des_cabinets(p_jour date)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
  v_rejouees integer := 0;
  v_releves  jsonb := '[]'::jsonb;
  v_erreurs  jsonb := '[]'::jsonb;
begin
  if not coalesce(v_reglage.actif, false) then
    return jsonb_build_object('etat', 'coupee');
  end if;
  if exists (select 1 from fabrique.facturations_du_jour x
              where x.jour = p_jour and x.decision_id = v_reglage.id) then
    -- Le jour est passé ; un relevé qu'il n'a pas pu établir se rejoue, et se lève quand il naît.
    for r in
      select b.objet as cabinet, (b.detail ->> 'periode')::date as periode
        from facturation.blocages_ouverts_v b
       where b.famille = 'passage_en_erreur' and b.detail ->> 'perimetre' = 'cabinets'
       order by b.depuis, b.blocage_id
    loop
      begin
        perform facturation.releve_etablir(r.cabinet, r.periode, v_reglage.decide_par);
        perform facturation.blocage_lever('passage_en_erreur', r.cabinet, 'rejoue',
                                          'Rejoué par le passage du jour', null, r.periode::text);
        v_rejouees := v_rejouees + 1;
      exception when others then
        v_cle := facturation.cle_du_refus(sqlerrm);
        if v_cle = 'refus.facturation.rien_a_facturer' or sqlstate = '23505' then
          perform facturation.blocage_lever('passage_en_erreur', r.cabinet, 'rejoue',
                                            'Plus rien à établir', null, r.periode::text);
        else
          perform facturation.blocage_inscrire('passage_en_erreur', r.cabinet, r.cabinet, v_cle,
            jsonb_build_object('perimetre', 'cabinets', 'periode', r.periode, 'jour', p_jour));
          v_erreurs := v_erreurs || jsonb_build_object(
            'cabinet', r.cabinet, 'periode', r.periode, 'cle', v_cle, 'etat', sqlstate);
        end if;
      end;
    end loop;
    return jsonb_build_object('etat', 'deja_passee', 'decision', v_reglage.id,
                              'rejouees', v_rejouees, 'erreurs', jsonb_array_length(v_erreurs),
                              'detail_erreurs', v_erreurs);
  end if;

  v_dernier := (date_trunc('month', p_jour) - interval '1 month')::date;
  v_premier := (date_trunc('month', p_jour) - make_interval(months => v_reglage.rattrapage_mois))::date;

  for r in
    select distinct pv.payeur_tenant_id as cabinet, m.periode::date as periode
      from generate_series(v_premier::timestamp, v_dernier::timestamp, interval '1 month') m(periode)
      join facturation.payeurs_v pv
        on pv.payeur_type = 'cabinet'
       and pv.du < (m.periode + interval '1 month')::date
       and (pv.au_exclu is null or pv.au_exclu > m.periode::date)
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
      perform facturation.blocage_lever('passage_en_erreur', r.cabinet, 'rejoue',
                                        'Le relevé est établi', null, r.periode::text);
    exception
      when unique_violation then
        -- Un relevé né entre-temps : « déjà fait » seulement s'il existe réellement.
        if exists (select 1 from facturation.releves_cabinet x
                    where x.cabinet_id = r.cabinet and x.periode = r.periode) then
          v_deja := v_deja + 1;
        else
          v_cle := 'refus.facturation.conflit_inattendu';
          perform facturation.blocage_inscrire('passage_en_erreur', r.cabinet, r.cabinet, v_cle,
            jsonb_build_object('perimetre', 'cabinets', 'periode', r.periode, 'jour', p_jour));
          v_erreurs := v_erreurs || jsonb_build_object(
            'cabinet', r.cabinet, 'periode', r.periode, 'cle', v_cle, 'etat', sqlstate);
        end if;
      when others then
        v_cle := facturation.cle_du_refus(sqlerrm);
        if v_cle = 'refus.facturation.rien_a_facturer' then
          v_rien := v_rien + 1;
        else
          perform facturation.blocage_inscrire('passage_en_erreur', r.cabinet, r.cabinet, v_cle,
            jsonb_build_object('perimetre', 'cabinets', 'periode', r.periode, 'jour', p_jour));
          v_erreurs := v_erreurs || jsonb_build_object(
            'cabinet', r.cabinet, 'periode', r.periode, 'cle', v_cle, 'etat', sqlstate);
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

-- ---------------------------------------------------------------- 5. les portes
-- Reposer la demande d'une licence dont la demande n'a pas pu se poser (un changement qui a échoué, ou
-- le rechiffrage d'une demande remplacée dont l'argent attend).
create function plateforme.demande_reposer(p_licence uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_res   jsonb;
  l       record;
  v_n     integer;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  if not exists (select 1 from facturation.blocages_ouverts_v b
                  where b.famille = 'demande_non_posee' and b.objet = p_licence)
     and not exists (select 1 from facturation.paiements_a_regulariser_ouverts_v v
                       join facturation.paiements_en_ligne p on p.id = v.paiement_id
                      where v.effet = 'demande_a_poser' and p.licence_id = p_licence) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  if not plateforme.facturation_auto_ouverte('pme') then
    raise exception 'refus.facturation_auto.coupee' using errcode = 'check_violation';
  end if;
  v_res := facturation.du_a_payer(p_licence, facturation.jour_de_la_plateforme(), auth.uid());
  v_n := facturation.blocage_lever('demande_non_posee', p_licence, 'rejoue', v_motif, auth.uid());
  for l in
    select distinct v.paiement_id from facturation.paiements_a_regulariser_ouverts_v v
      join facturation.paiements_en_ligne p on p.id = v.paiement_id
     where v.effet = 'demande_a_poser' and p.licence_id = p_licence
  loop
    perform facturation.a_regulariser_clore(l.paiement_id, 'demande_a_poser', 'repris', v_motif);
  end loop;
  return jsonb_build_object('licence', p_licence, 'demande', v_res);
end
$function$;
revoke all on function plateforme.demande_reposer(uuid, text) from public, anon;
grant execute on function plateforme.demande_reposer(uuid, text) to authenticated;

-- Rejouer une licence (ou une comptabilité) que le passage du jour a laissée en erreur.
create function plateforme.facturation_rejouer(p_perimetre text, p_objet uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_reglage plateforme.reglages_facturation_auto;
  v_jour    date;
  v_n       integer := 0;
  r         record;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_perimetre not in ('pme', 'cabinets') then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from facturation.blocages_ouverts_v b
                  where b.famille = 'passage_en_erreur' and b.objet = p_objet
                    and b.detail ->> 'perimetre' = p_perimetre) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  if not plateforme.facturation_auto_ouverte(p_perimetre) then
    raise exception 'refus.facturation_auto.coupee' using errcode = 'check_violation';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  if p_perimetre = 'pme' then
    perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_objet::text, 0));
    perform facturation.du_a_payer(p_objet, v_jour, auth.uid());
    v_n := facturation.blocage_lever('passage_en_erreur', p_objet, 'rejoue', v_motif, auth.uid());
  else
    v_reglage := plateforme.facturation_auto_en_vigueur('cabinets');
    for r in
      select (b.detail ->> 'periode')::date as periode from facturation.blocages_ouverts_v b
       where b.famille = 'passage_en_erreur' and b.objet = p_objet
         and b.detail ->> 'perimetre' = 'cabinets'
       order by 1
    loop
      perform facturation.releve_etablir(p_objet, r.periode, auth.uid());
      v_n := v_n + facturation.blocage_lever('passage_en_erreur', p_objet, 'rejoue', v_motif,
                                             auth.uid(), r.periode::text);
    end loop;
  end if;
  return jsonb_build_object('perimetre', p_perimetre, 'objet', p_objet, 'jour', v_jour, 'leves', v_n);
end
$function$;
revoke all on function plateforme.facturation_rejouer(text, uuid, text) from public, anon;
grant execute on function plateforme.facturation_rejouer(text, uuid, text) to authenticated;

commit;
