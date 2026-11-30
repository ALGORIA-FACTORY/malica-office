-- Une échéance de cabinet plus ancienne que la fenêtre de rattrapage ne disparaît plus en silence (lot
-- S1a, audit des silences S11 ; règle R8 : aucun silence, chaque état bloqué a sa porte).
--
-- Cause. Le passage du jour d'un cabinet ne regarde que les `rattrapage_mois` derniers mois : un robot
-- coupé ou en panne plus longtemps laissait les mois plus anciens sans relevé, sans audit, sans ligne de la
-- tour. Côté PME, le modèle « payer d'avance » ne saute aucune échéance (la demande due est celle de la
-- période en cours ; un dossier fermé se rouvre par son paiement) : l'épreuve du lot le prouve, rien n'est
-- changé de ce côté.
--
-- Ce que pose cette migration :
--   1. `facturation.echeances_hors_fenetre` (ajout seul) : chaque mois sauté, vu une fois, avec le jour du
--      passage qui l'a vu ; l'audit `facturation.echeance_hors_fenetre` l'écrit ;
--   2. la tour liste ce qui n'a ni relevé, ni facture, ni abandon signé (famille `echeance_hors_fenetre`) ;
--   3. `plateforme.echeance_demander` établit le relevé du mois ; `plateforme.echeance_passer_en_pertes`
--      l'abandonne par un acte signé, motivé, en ajout seul (`facturation.echeances_abandonnees`).
-- Paramètre à confirmer par le CEO : `rattrapage_mois` (réglage du périmètre cabinets, en base, posé par
-- `plateforme.facturation_auto_regler`) : à 1 la tour verra chaque mois de retard au-delà du premier ; le
-- passer en pertes est une décision à prendre avec l'expert-comptable (texte / pratique / risque).
--
-- Fonctions partagées touchées, au plus petit changement : `fabrique.facturation_des_cabinets` (une ligne :
-- l'appel de `facturation.echeances_hors_fenetre_dire`) ; `plateforme.a_traiter_suite` (une union de plus).

begin;

create table facturation.echeances_hors_fenetre (
  cabinet_id      uuid not null references identity.organizations (id),
  periode         date not null check (extract(day from periode) = 1),
  vue_au_passage  date not null,
  vue_le          timestamptz not null default now(),
  primary key (cabinet_id, periode)
);
alter table facturation.echeances_hors_fenetre enable row level security;
revoke all on facturation.echeances_hors_fenetre from public, anon, authenticated;
create trigger echeances_hors_fenetre_ne_se_reecrivent_pas
  before update or delete on facturation.echeances_hors_fenetre
  for each row execute function app.deny_mutation();
comment on table facturation.echeances_hors_fenetre is
  'Un mois de cabinet plus ancien que la fenêtre de rattrapage, sans relevé : vu par le passage, jamais sauté en silence (S11).';

create table facturation.echeances_abandonnees (
  id         uuid primary key default gen_random_uuid(),
  cabinet_id uuid not null references identity.organizations (id),
  periode    date not null check (extract(day from periode) = 1),
  motif      text not null check (btrim(motif) <> ''),
  decide_par uuid not null,
  decide_le  timestamptz not null default now(),
  unique (cabinet_id, periode)
);
alter table facturation.echeances_abandonnees enable row level security;
revoke all on facturation.echeances_abandonnees from public, anon, authenticated;
create trigger echeances_abandonnees_ne_se_reecrivent_pas
  before update or delete on facturation.echeances_abandonnees
  for each row execute function app.deny_mutation();
comment on table facturation.echeances_abandonnees is
  'Une échéance de cabinet passée en pertes par un acte signé et motivé de la tour : ajout seul (S11).';

create function facturation.echeances_hors_fenetre_dire(p_jour date, p_rattrapage integer, p_acteur uuid)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_premier date := (date_trunc('month', p_jour) - make_interval(months => p_rattrapage))::date;
  r         record;
  v_n       integer := 0;
begin
  for r in
    with nouveaux as (
      insert into facturation.echeances_hors_fenetre (cabinet_id, periode, vue_au_passage)
      select c.cabinet, m.periode::date, p_jour
        from (select pv.payeur_tenant_id as cabinet,
                     date_trunc('month', min(pv.du))::date as premier
                from facturation.payeurs_v pv
               where pv.payeur_type = 'cabinet'
               group by pv.payeur_tenant_id) c
        cross join lateral generate_series(c.premier::timestamp,
                                           (v_premier - interval '1 month'), interval '1 month') m(periode)
       where exists (select 1 from facturation.payeurs_v pv
                      where pv.payeur_type = 'cabinet' and pv.payeur_tenant_id = c.cabinet
                        and pv.du < (m.periode + interval '1 month')::date
                        and (pv.au_exclu is null or pv.au_exclu > m.periode::date))
         and not exists (select 1 from facturation.releves_cabinet x
                          where x.cabinet_id = c.cabinet and x.periode = m.periode::date)
         and not exists (select 1 from facturation.factures x
                          where x.payeur_tenant_id = c.cabinet and x.periode = m.periode::date
                            and x.licence_id is null and x.avoir_de is null)
         and exists (select 1 from facturation.lignes_a_facturer_cabinet(c.cabinet, m.periode::date) a
                      where a.montant_ht > 0)
      on conflict do nothing
      returning cabinet_id, periode
    )
    select * from nouveaux
  loop
    v_n := v_n + 1;
    continue when p_acteur is null;   -- la ligne de la tour reste la trace : elle ne dépend pas de l'audit
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (r.cabinet_id, p_acteur, 'facturation.echeance_hors_fenetre', 'facturation',
            'echeances_hors_fenetre', r.cabinet_id,
            jsonb_build_object('periode', r.periode, 'passage', p_jour, 'rattrapage_mois', p_rattrapage));
  end loop;
  return v_n;
end
$function$;
revoke all on function facturation.echeances_hors_fenetre_dire(date, integer, uuid)
  from public, anon, authenticated;

CREATE OR REPLACE FUNCTION fabrique.facturation_des_cabinets(p_jour date)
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
  v_rejouees integer := 0;
  v_releves  jsonb := '[]'::jsonb;
  v_erreurs  jsonb := '[]'::jsonb;
begin
  if not coalesce(v_reglage.actif, false) then
    return jsonb_build_object('etat', 'coupee');
  end if;
  -- Un mois plus ancien que la fenêtre de rattrapage ne se saute pas en silence : il se dit chaque
  -- jour, une fois par mois (audit des silences S11).
  perform facturation.echeances_hors_fenetre_dire(p_jour, v_reglage.rattrapage_mois, v_reglage.decide_par);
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

create function plateforme.echeance_demander(p_cabinet uuid, p_periode date, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_res   jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.echeance:' || p_cabinet::text || p_periode::text, 0));
  if not exists (select 1 from facturation.echeances_hors_fenetre e
                  where e.cabinet_id = p_cabinet and e.periode = p_periode)
     or exists (select 1 from facturation.echeances_abandonnees x
                 where x.cabinet_id = p_cabinet and x.periode = p_periode)
     or exists (select 1 from facturation.releves_cabinet x
                 where x.cabinet_id = p_cabinet and x.periode = p_periode) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  v_res := facturation.releve_etablir(p_cabinet, p_periode, auth.uid());
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'facturation.echeance_demandee', 'facturation',
          'echeances_hors_fenetre', p_cabinet,
          jsonb_build_object('periode', p_periode, 'motif', v_motif, 'releve', v_res ->> 'releve_id'));
  return v_res;
end
$function$;
revoke all on function plateforme.echeance_demander(uuid, date, text) from public, anon;
grant execute on function plateforme.echeance_demander(uuid, date, text) to authenticated;

create function plateforme.echeance_passer_en_pertes(p_cabinet uuid, p_periode date, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.echeance:' || p_cabinet::text || p_periode::text, 0));
  if not exists (select 1 from facturation.echeances_hors_fenetre e
                  where e.cabinet_id = p_cabinet and e.periode = p_periode)
     or exists (select 1 from facturation.echeances_abandonnees x
                 where x.cabinet_id = p_cabinet and x.periode = p_periode)
     or exists (select 1 from facturation.releves_cabinet x
                 where x.cabinet_id = p_cabinet and x.periode = p_periode) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  insert into facturation.echeances_abandonnees (cabinet_id, periode, motif, decide_par)
  values (p_cabinet, p_periode, v_motif, auth.uid());
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'facturation.echeance_passee_en_pertes', 'facturation',
          'echeances_abandonnees', p_cabinet,
          jsonb_build_object('periode', p_periode, 'motif', v_motif));
  return jsonb_build_object('cabinet', p_cabinet, 'periode', p_periode, 'abandonnee', true);
end
$function$;
revoke all on function plateforme.echeance_passer_en_pertes(uuid, date, text) from public, anon;
grant execute on function plateforme.echeance_passer_en_pertes(uuid, date, text) to authenticated;

create function plateforme.a_traiter_de_l_echeance_hors_fenetre()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'echeance_hors_fenetre'::text, e.cabinet_id, e.cabinet_id, null::numeric, null::text,
         -- Le mois, à minuit UTC : l'écran lit le jour (AAAA-MM-JJ) que la porte attend.
         (e.periode::timestamp at time zone 'UTC'), 'refus.facturation.echeance_hors_fenetre'::text,
         'plateforme.echeance_demander'::text
    from facturation.echeances_hors_fenetre e
   where not exists (select 1 from facturation.releves_cabinet x
                      where x.cabinet_id = e.cabinet_id and x.periode = e.periode)
     and not exists (select 1 from facturation.factures x
                      where x.payeur_tenant_id = e.cabinet_id and x.periode = e.periode
                        and x.licence_id is null and x.avoir_de is null)
     and not exists (select 1 from facturation.echeances_abandonnees x
                      where x.cabinet_id = e.cabinet_id and x.periode = e.periode)
$function$;
revoke all on function plateforme.a_traiter_de_l_echeance_hors_fenetre() from public, anon, authenticated;

create or replace function plateforme.a_traiter_suite()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select * from plateforme.a_traiter_du_dossier_ferme()
  union all
  select * from plateforme.a_traiter_du_releve_partiel()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_societe()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_titulaire()
  union all
  select * from plateforme.a_traiter_de_l_echeance_hors_fenetre()
$function$;

commit;
