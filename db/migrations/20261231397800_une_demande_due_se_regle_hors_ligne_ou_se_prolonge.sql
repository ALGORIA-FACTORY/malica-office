-- Une demande due qui ferme le dossier se dit, et a deux portes de sortie hors paiement en ligne (lot
-- S1a, audit des silences S08 ; règle R8 : aucun silence, chaque état bloqué a sa porte).
--
-- Cause. Ce qui est dû et pas payé dans le délai de la tour ferme le dossier (D12). La fermeture ne
-- laissait aucune trace, et rien, côté tour, ne permettait d'enregistrer un règlement reçu hors du
-- paiement en ligne (prestataire en panne, virement) ni de prolonger le délai : le seul geste était de
-- rembourser. Les seuls inscripteurs de paiement étaient `paiement_inscrire` (en ligne) et
-- `virement_encaisser` (relevés de comptabilité seulement).
--
-- Ce que pose cette migration :
--   1. la fermeture se dit : `facturation.dossiers_fermes_dire()` écrit `abonnement.dossier_ferme`
--      (une fois par demande) ; le passage du jour l'appelle ;
--   2. la tour la liste : famille `dossier_ferme_impaye` de `plateforme.a_traiter()`, qui nomme sa porte ;
--   3. `plateforme.demande_regler_hors_ligne` inscrit un règlement reçu hors ligne, au montant exact,
--      par LE MÊME chemin que le paiement en ligne : un événement « payé » d'un prestataire hors ligne
--      (`prestataires_paiement.hors_ligne`, jamais choisi comme prestataire du paiement en ligne), donc
--      mêmes effets (la période s'ouvre, UNE facture naît réglée, encaissement par virement) ;
--   4. `plateforme.demande_prolonger` accorde un délai exceptionnel, écrit, daté, signé, en ajout seul ;
--      `facturation.demande_due_ouverte` le lit.
--
-- Fonctions partagées touchées, au plus petit changement :
--   - `facturation.demande_due_ouverte` : `ferme_le` = le plus tardif du délai de la tour et des
--     prolongations accordées ;
--   - `fabrique.facturation_des_pme` : une ligne, l'appel de `dossiers_fermes_dire()` ;
--   - `plateforme.reglage_paiement_coherent` : un prestataire hors ligne ne se choisit pas comme
--     prestataire du paiement en ligne ;
--   - `plateforme.a_traiter` : une union vers `plateforme.a_traiter_suite()`, qui porte les familles du
--     lot S1a (les familles des lots précédents sont inchangées).
-- Paramètres à confirmer par la tour : aucun plafond de prolongation n'est posé (chaque prolongation est
-- signée, motivée et lisible) ; à décider si la tour veut un nombre maximal de jours.

begin;

-- ---------------------------------------------------------------- 1. le prestataire hors ligne
alter table facturation.prestataires_paiement
  add column hors_ligne boolean not null default false;
alter table facturation.prestataires_paiement
  add constraint prestataire_hors_ligne_sans_page
  check (not hors_ligne or (fait_entrer_argent and not ouvre_le_paiement and adaptateur is null));
comment on column facturation.prestataires_paiement.hors_ligne is
  'Un règlement reçu hors du paiement en ligne (virement) : constaté par une porte de la tour, jamais choisi comme prestataire du paiement en ligne.';

insert into facturation.prestataires_paiement
  (code, adaptateur, ouvre_le_paiement, fait_entrer_argent, exige_url_api, langue, logo,
   moyen_encaissement_defaut, rang, debit_automatique, hors_ligne)
select 'virement', null, false, true, false, null, null, 'virement',
       (select max(rang) + 1 from facturation.prestataires_paiement), false, true;
insert into ref.labels (ns, key, locale, value) values
  ('prestataire_paiement', 'virement', 'fr', 'Virement reçu'),
  ('prestataire_paiement', 'virement', 'en', 'Bank transfer received'),
  ('prestataire_paiement', 'virement', 'ar', 'تحويل مصرفي مستلم');

create or replace function plateforme.reglage_paiement_coherent()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
declare
  p facturation.prestataires_paiement;
begin
  select * into p from facturation.prestataires_paiement where code = new.prestataire;
  -- Un règlement hors ligne se constate par une porte de la tour : il n'ouvre aucune page de paiement.
  if p.hors_ligne then
    raise exception 'refus.paiement.prestataire_hors_ligne' using errcode = 'check_violation';
  end if;
  if p.ouvre_le_paiement and (new.url_retour is null or new.url_retour !~ '^https://') then
    raise exception 'refus.paiement.adresse_de_retour' using errcode = 'check_violation';
  end if;
  if p.exige_url_api and (new.url_api is null or new.url_api !~ '^https://') then
    raise exception 'refus.paiement.adresse_https' using errcode = 'check_violation';
  end if;
  if p.exige_url_api and not exists (
       select 1 from facturation.hotes_par_prestataire h
        where h.prestataire = new.prestataire and h.usage = 'api'
          and h.hote = facturation.hote_de(new.url_api)) then
    raise exception 'refus.paiement.hote_non_autorise' using errcode = 'check_violation';
  end if;
  return new;
end
$function$;

-- ---------------------------------------------------------------- 2. les prolongations
create table facturation.delais_prolonges (
  id          uuid primary key default gen_random_uuid(),
  demande_id  uuid not null references facturation.montees_demandees (id),
  -- Le dernier jour où le dossier reste ouvert : il se ferme le lendemain.
  jusqu_au    date not null,
  motif       text not null check (btrim(motif) <> ''),
  accorde_par uuid not null,
  accorde_le  timestamptz not null default now()
);
create index delais_prolonges_demande_idx on facturation.delais_prolonges (demande_id, jusqu_au desc);
alter table facturation.delais_prolonges enable row level security;
revoke all on facturation.delais_prolonges from public, anon, authenticated;
create trigger delais_prolonges_ne_se_reecrivent_pas
  before update or delete on facturation.delais_prolonges
  for each row execute function app.deny_mutation();
comment on table facturation.delais_prolonges is
  'Un délai exceptionnel accordé par la tour à une demande due (S08) : ajout seul, motivé, signé.';

create or replace function facturation.demande_due_ouverte(p_licence uuid)
 returns table(demande_id uuid, due_depuis date, ferme_le date, paiement_id uuid, montant_ttc numeric, devise text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select d.id, d.due_depuis,
         -- Le délai de la tour, ou le terme d'une prolongation accordée si elle va plus loin.
         greatest(d.due_depuis + (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer,
                  (select max(x.jusqu_au) + 1 from facturation.delais_prolonges x
                    where x.demande_id = d.id)),
         p.id, p.montant_ttc, p.devise
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where d.licence_id = p_licence and d.due_depuis is not null
     and v.etat in ('a_payer', 'lien_cree', 'non_abouti', 'refuse')
     -- Une facture née après la demande (un solde qui a tout réglé, un ancien lien payé) a
     -- réglé ce qui était dû : la demande n'est plus due. Le passage suivant redemande le
     -- reste, s'il y en a.
     and not exists (select 1 from facturation.factures f
                      where f.licence_id = p_licence and f.payeur_type = 'titulaire'
                        and f.nature <> 'recharge' and f.avoir_de is null
                        and f.statut <> 'annulee' and f.created_at > d.cree_le)
   order by d.cree_le desc
   limit 1
$function$;

-- ---------------------------------------------------------------- 3. la fermeture se dit
create function facturation.dossiers_fermes_dire()
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r        record;
  v_tenant uuid;
  v_n      integer := 0;
begin
  for r in
    select l.id as licence_id, l.titulaire, d.demande_id, d.montant_ttc, d.devise, d.ferme_le
      from facturation.licences l
      cross join lateral facturation.demande_due_ouverte(l.id) d
     where l.statut <> 'resiliee' and d.ferme_le <= current_date
  loop
    continue when exists (select 1 from audit.event_log a
                           where a.object_id = r.demande_id and a.action = 'abonnement.dossier_ferme');
    v_tenant := coalesce(facturation.societe_facturee(r.licence_id),
                         plateforme.organisation_de_la_plateforme());
    -- Sans locataire, la ligne de la tour reste la trace : elle ne dépend pas de cet audit.
    continue when v_tenant is null;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, r.titulaire, 'abonnement.dossier_ferme', 'facturation', 'montees_demandees',
            r.demande_id,
            jsonb_build_object('licence', r.licence_id, 'ferme_le', r.ferme_le,
                               'ttc', r.montant_ttc, 'devise', r.devise));
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$function$;
revoke all on function facturation.dossiers_fermes_dire() from public, anon, authenticated;

-- ---------------------------------------------------------------- 3b. le passage du jour
CREATE OR REPLACE FUNCTION fabrique.facturation_des_pme(p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Un dossier fermé pour impayé se dit chaque jour, une fois par demande (audit des silences S08).
  perform facturation.dossiers_fermes_dire();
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

-- ---------------------------------------------------------------- 4. les portes
-- Inscrire un règlement reçu hors ligne : le même chemin que le paiement en ligne (un événement
-- « payé » du prestataire hors ligne), donc les mêmes effets, et jamais deux fois.
create function plateforme.demande_regler_hors_ligne(
  p_demande uuid, p_montant numeric, p_le date, p_reference text, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_ref     text := btrim(coalesce(p_reference, ''));
  v_presta  text;
  d         facturation.montees_demandees;
  p         facturation.paiements_en_ligne;
  v_etat    text;
  v_tenant  uuid;
  v_facture uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into d from facturation.montees_demandees x where x.id = p_demande;
  select x.* into p from facturation.paiements_en_ligne x where x.montee_demandee_id = p_demande;
  if d.id is null or p.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = 'no_data_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
  select v.etat into v_etat from facturation.paiements_en_ligne_v v where v.paiement_id = p.id;
  if v_etat in ('paye', 'remplace') then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  if p_montant is distinct from p.montant_ttc::numeric then
    raise exception '%', app.refus_avec_valeurs(
        'refus.virement.montant_inexact', 'attendu',
        facturation.montant_en_texte(p.montant_ttc, p.devise) || ' ' || p.devise)
      using errcode = 'check_violation';
  end if;
  if p_le is null or p_le > current_date or p_le < p.cree_le::date then
    raise exception 'refus.virement.date' using errcode = 'check_violation';
  end if;
  if v_ref = '' then
    raise exception 'refus.virement.reference' using errcode = 'check_violation';
  end if;
  select pp.code into v_presta from facturation.prestataires_paiement pp
   where pp.hors_ligne and pp.fait_entrer_argent order by pp.rang limit 1;
  if v_presta is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
  end if;
  -- Une référence ne se constate qu'une fois, pour un seul paiement.
  if exists (select 1 from facturation.paiement_evenements e
              where e.prestataire = v_presta and e.reference = v_ref) then
    raise exception 'refus.virement.reference_deja_utilisee' using errcode = 'check_violation';
  end if;

  insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, detail)
  values (p.id, 'lien_cree', v_presta, v_ref,
          jsonb_build_object('hors_ligne', true, 'constate_par', auth.uid()));
  -- Le règlement reçu : ses effets suivent (déclencheurs de l'événement), chacun nommé s'il échoue.
  insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, detail, le)
  values (p.id, 'paye', v_presta, v_ref,
          jsonb_build_object('hors_ligne', true, 'recu_le', p_le, 'constate_par', auth.uid()),
          (p_le::timestamp + time '12:00') at time zone plateforme.fuseau_de_la_plateforme());

  v_tenant := facturation.locataire_d_audit(p.payeur_tenant_id, p.licence_id);
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'paiement.constate_hors_ligne', 'facturation',
            'paiements_en_ligne', p.id,
            jsonb_build_object('demande', p_demande, 'reference', v_ref, 'recu_le', p_le,
                               'ttc', p.montant_ttc, 'motif', v_motif));
  end if;
  select i.encaissement_id into v_facture
    from facturation.paiement_imputations i where i.paiement_id = p.id limit 1;
  return jsonb_build_object(
    'paiement', p.id,
    'facture_id', (select en.facture_id from facturation.encaissements en where en.id = v_facture));
end
$function$;
revoke all on function plateforme.demande_regler_hors_ligne(uuid, numeric, date, text, text)
  from public, anon;
grant execute on function plateforme.demande_regler_hors_ligne(uuid, numeric, date, text, text)
  to authenticated;

-- Un délai exceptionnel : écrit, daté, signé ; il n'allonge que le délai en vigueur.
create function plateforme.demande_prolonger(p_demande uuid, p_jusqu_au date, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  d        facturation.montees_demandees;
  o        record;
  v_tenant uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_jusqu_au is null then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into d from facturation.montees_demandees x where x.id = p_demande;
  if d.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = 'no_data_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
  select * into o from facturation.demande_due_ouverte(d.licence_id) x where x.demande_id = p_demande;
  if o.demande_id is null then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  -- Un terme passé, ou qui n'allonge pas le délai en vigueur, n'accorde rien.
  if p_jusqu_au < current_date or p_jusqu_au + 1 <= o.ferme_le then
    raise exception 'refus.demande.prolongation_inutile' using errcode = 'check_violation';
  end if;
  insert into facturation.delais_prolonges (demande_id, jusqu_au, motif, accorde_par)
  values (p_demande, p_jusqu_au, v_motif, auth.uid());
  v_tenant := coalesce(facturation.societe_facturee(d.licence_id),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.delai_prolonge', 'facturation', 'montees_demandees',
            p_demande,
            jsonb_build_object('jusqu_au', p_jusqu_au, 'ferme_le_avant', o.ferme_le, 'motif', v_motif));
  end if;
  return jsonb_build_object('demande', p_demande, 'jusqu_au', p_jusqu_au);
end
$function$;
revoke all on function plateforme.demande_prolonger(uuid, date, text) from public, anon;
grant execute on function plateforme.demande_prolonger(uuid, date, text) to authenticated;

-- ---------------------------------------------------------------- 5. la tour
create function plateforme.a_traiter_du_dossier_ferme()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'dossier_ferme_impaye'::text, d.demande_id, facturation.societe_facturee(l.id),
         d.montant_ttc, d.devise, d.ferme_le::timestamptz,
         'refus.abonnement.dossier_ferme_impaye'::text, 'plateforme.demande_regler_hors_ligne'::text
    from facturation.licences l
    cross join lateral facturation.demande_due_ouverte(l.id) d
   where l.statut <> 'resiliee' and d.ferme_le <= current_date
$function$;
revoke all on function plateforme.a_traiter_du_dossier_ferme() from public, anon, authenticated;

-- Les familles du lot S1a : une union par famille, une famille par constat. Les familles des lots
-- précédents restent dans `plateforme.a_traiter`.
create function plateforme.a_traiter_suite()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select * from plateforme.a_traiter_du_dossier_ferme()
$function$;
revoke all on function plateforme.a_traiter_suite() from public, anon, authenticated;


-- La liste complète, reprise de 20261231397700 avec l'union des familles du lot S1a.
CREATE OR REPLACE FUNCTION plateforme.a_traiter()
 RETURNS TABLE(famille text, objet_id uuid, societe uuid, montant numeric, devise text, depuis timestamp with time zone, cle_du_refus text, porte text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_jour date;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  return query
  select x.famille, x.objet_id, x.societe, x.montant, x.devise, x.depuis, x.cle_du_refus, x.porte
    from (
      select 'paiement_a_regulariser'::text as famille, v.paiement_id as objet_id, v.societe,
             v.montant::numeric as montant, v.devise, v.depuis, v.cle as cle_du_refus, v.porte
        from facturation.paiements_a_regulariser_ouverts_v v
      union all
      select b.famille, b.objet, b.societe, null::numeric, null::text, b.depuis, b.cle,
             case b.famille when 'demande_non_posee' then 'plateforme.demande_reposer'
                            else 'plateforme.facturation_rejouer' end
        from facturation.blocages_ouverts_v b
      union all
      select 'lien_non_constate'::text, r.paiement_id,
             facturation.locataire_d_audit(r.payeur, p.licence_id), p.montant_ttc::numeric,
             p.devise, r.depuis, null::text, 'plateforme.paiement_constater'
        from fabrique.paiements_a_reconcilier() r
        join facturation.paiements_en_ligne p on p.id = r.paiement_id
      union all
      select 'releve_non_regle'::text, e.releve_id, e.cabinet_id, e.montant_ttc, e.devise,
             e.bloque_le::timestamptz, null::text, null::text
        from plateforme.releves_a_encaisser() e
       where e.bloque_le is not null and e.bloque_le <= v_jour
      union all
      select 'descente_refusee'::text, d.licence_id, facturation.societe_facturee(d.licence_id),
             null::numeric, null::text, d.traitee_le, d.motif_fin, null::text
        from facturation.descentes_programmees d
       where d.statut = 'refusee'
         and not exists (select 1 from facturation.descentes_programmees n
                          where n.licence_id = d.licence_id and n.demandee_le > d.demandee_le)
      union all
      select 'courriel_en_echec'::text, e.id, e.tenant_id, null::numeric, null::text, e.cree_le,
             e.donnees ->> 'cle', null::text
        from notif.envois e
       where e.motif_abandon = 'canal_en_echec'
         and not exists (select 1 from notif.envois n
                          where n.destinataire = e.destinataire and n.code = e.code
                            and n.sujet_cle = e.sujet_cle and n.canal = e.canal
                            and n.decision = 'a_remettre' and n.cree_le > e.cree_le)
      union all
      select 'licence_sans_tarif'::text, s.licence_id, facturation.societe_facturee(s.licence_id),
             null::numeric, null::text, s.offre_depuis::timestamptz, null::text, null::text
        from facturation.licences_sans_tarif() s
      union all
      -- La famille du lot P1b (20261231397600), reprise telle quelle : même clé, même porte.
      select 'solde_crediteur'::text, coalesce(s.licence_id, s.cabinet_id), s.societe_id, s.solde,
             s.devise, s.depuis, 'solde.en_attente'::text, 'plateforme.solde_rembourser'::text
        from facturation.soldes_a_rendre() s
      union all
      -- Les familles du lot S1a (20261231397800 et suivantes) : une porte, une clé, une ligne.
      select * from plateforme.a_traiter_suite()
    ) x
   order by x.depuis nulls last, x.famille, x.objet_id;
end
$function$;

commit;
