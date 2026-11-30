-- Un virement d'un autre montant que le relevé se constate : l'argent reçu n'est jamais dans les limbes
-- (lot S1a, audit des silences S09 ; règle R8 : aucun silence, chaque état bloqué a sa porte).
--
-- Cause. `plateforme.virement_encaisser` refuse tout montant différent du relevé
-- (`refus.virement.montant_inexact`). Un cabinet qui vire un peu moins (frais bancaires) ou un peu plus
-- avait son argent en banque, son relevé « à encaisser », puis son abonnement bloqué à J+14 et suspendu
-- à J+30 : aucune écriture n'était possible.
--
-- Ce que pose cette migration : `plateforme.virement_constater` (le refus de l'ancienne porte reste
-- nommé, il n'est plus terminal). Chaque virement reçu est inscrit (`virements_de_releve`, ajout seul,
-- référence unique) ;
--   - la somme reçue est inférieure au dû : le relevé reste dû du reste, aucune facture ne naît (R1 : la
--     facture naît au paiement complet), la tour le liste (famille `releve_partiel`) ;
--   - elle atteint le dû : UNE facture naît, réglée, avec UN encaissement du dû ; l'excédent éventuel
--     est un solde créditeur du cabinet (`paiements_en_double`, remboursable par la tour) ;
--   - une facture née autrement (paiement en ligne, virement exact par l'ancienne porte) alors que des
--     virements partiels attendaient : ils passent en solde créditeur, jamais perdus (déclencheur).
-- Ce qui reste INCERTAIN (à confirmer par l'expert-comptable, texte / pratique / risque en cas de
-- contrôle) : un écart dû à une retenue à la source ou à des frais bancaires n'est pas passé en perte ;
-- le relevé reste dû du reste, la tour en décide.
--
-- Fonctions partagées touchées : `plateforme.a_traiter_suite` (une union de plus),
-- `plateforme.a_traiter` (la porte de la famille `releve_non_regle`, qui n'en avait pas) ;
-- `facturation.paiements_en_double.paiement_id` n'est plus obligatoire (un virement n'a pas de paiement
-- en ligne), à condition de nommer le relevé.

begin;

-- ---------------------------------------------------------------- 1. le solde d'un virement
alter table facturation.paiements_en_double alter column paiement_id drop not null;
alter table facturation.paiements_en_double
  add column releve_id uuid references facturation.releves_cabinet (id);
alter table facturation.paiements_en_double
  add constraint paiements_en_double_une_origine
  check (paiement_id is not null or releve_id is not null);
create index paiements_en_double_releve_idx on facturation.paiements_en_double (releve_id)
  where releve_id is not null;

-- ---------------------------------------------------------------- 2. les virements reçus
create table facturation.virements_de_releve (
  id           uuid primary key default gen_random_uuid(),
  releve_id    uuid not null references facturation.releves_cabinet (id),
  montant      app.money_t not null check (montant::numeric > 0),
  devise       text not null references ref.devises (code),
  recu_le      date not null,
  reference    text not null check (btrim(reference) <> ''),
  motif        text not null check (btrim(motif) <> ''),
  constate_par uuid not null,
  constate_le  timestamptz not null default now(),
  -- Une référence ne se constate qu'une fois.
  constraint virements_de_releve_reference_unique unique (reference)
);
create index virements_de_releve_releve_idx on facturation.virements_de_releve (releve_id);
alter table facturation.virements_de_releve enable row level security;
revoke all on facturation.virements_de_releve from public, anon, authenticated;
create trigger virements_de_releve_ne_se_reecrivent_pas
  before update or delete on facturation.virements_de_releve
  for each row execute function app.deny_mutation();
comment on table facturation.virements_de_releve is
  'Un virement reçu pour un relevé de comptabilité, au montant que la banque a crédité (S09) : ajout seul.';

-- Ce que chaque virement est devenu : une partie de la facture, ou un solde créditeur.
create table facturation.virements_regles (
  virement_id uuid primary key references facturation.virements_de_releve (id),
  issue       text not null check (issue in ('facture', 'solde')),
  facture_id  uuid references facturation.factures (id),
  double_id   uuid references facturation.paiements_en_double (id),
  regle_le    timestamptz not null default now(),
  check ((issue = 'facture') = (facture_id is not null)),
  check ((issue = 'solde') = (double_id is not null))
);
alter table facturation.virements_regles enable row level security;
revoke all on facturation.virements_regles from public, anon, authenticated;
create trigger virements_regles_ne_se_reecrivent_pas
  before update or delete on facturation.virements_regles
  for each row execute function app.deny_mutation();

create view facturation.virements_en_attente_v with (security_invoker = true) as
  select v.id as virement_id, v.releve_id, v.montant, v.devise, v.recu_le, v.reference,
         v.constate_le
    from facturation.virements_de_releve v
   where not exists (select 1 from facturation.virements_regles g where g.virement_id = v.id);
revoke all on facturation.virements_en_attente_v from public, anon, authenticated;

-- Le prestataire hors ligne et son moyen d'encaissement, lus en table (jamais un code en dur).
create function facturation.prestataire_hors_ligne()
 returns facturation.prestataires_paiement
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select pp.* from facturation.prestataires_paiement pp
   where pp.hors_ligne and pp.fait_entrer_argent order by pp.rang limit 1
$function$;
revoke all on function facturation.prestataire_hors_ligne() from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. un relevé réglé autrement
-- Une facture née du relevé alors que des virements attendent (ils ne l'ont pas fait naître) : leur
-- argent est un solde créditeur du cabinet, rendu ou imputé par la tour.
create function facturation.virements_en_attente_passent_en_solde()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v record;
  v_presta facturation.prestataires_paiement := facturation.prestataire_hors_ligne();
  v_double uuid;
  v_cabinet uuid;
begin
  -- Le geste qui règle lui-même ses virements (`virement_constater`) les impute après coup.
  if coalesce(current_setting('facturation.virements_en_cours', true), '') = new.releve_id::text then
    return new;
  end if;
  select r.cabinet_id into v_cabinet from facturation.releves_cabinet r where r.id = new.releve_id;
  for v in
    select * from facturation.virements_en_attente_v w where w.releve_id = new.releve_id
     order by w.constate_le
  loop
    insert into facturation.paiements_en_double
      (paiement_id, releve_id, payeur_tenant_id, prestataire, reference, montant, devise)
    values (null, new.releve_id, v_cabinet, v_presta.code, v.reference, v.montant, v.devise)
    returning id into v_double;
    insert into facturation.virements_regles (virement_id, issue, double_id)
    values (v.virement_id, 'solde', v_double);
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_cabinet, coalesce(auth.uid(), (select vr.constate_par from facturation.virements_de_releve vr
                                              where vr.id = v.virement_id)),
            'paiement.trop_percu', 'facturation', 'releves_cabinet', new.releve_id,
            jsonb_build_object('motif', 'virement_sur_releve_regle', 'reference', v.reference,
                               'trop_percu', v.montant));
  end loop;
  return new;
end
$function$;
revoke all on function facturation.virements_en_attente_passent_en_solde() from public, anon, authenticated;
create trigger un_releve_regle_ne_laisse_aucun_virement_sans_emploi
  after insert on facturation.releve_factures
  for each row execute function facturation.virements_en_attente_passent_en_solde();

-- ---------------------------------------------------------------- 4. la porte
create function plateforme.virement_constater(
  p_releve uuid, p_montant numeric, p_le date, p_reference text, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r         facturation.releves_cabinet;
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_ref     text := btrim(coalesce(p_reference, ''));
  v_presta  facturation.prestataires_paiement := facturation.prestataire_hors_ligne();
  v_exposant smallint;
  v_id      uuid;
  v_total   numeric;
  v_facture uuid;
  v_refs    text;
  v_excedent numeric := 0;
  v_double  uuid;
  v         record;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into r from facturation.releves_cabinet x where x.id = p_releve;
  if r.id is null then
    raise exception 'refus.introuvable.releve' using errcode = 'no_data_found';
  end if;
  -- Un paiement à la fois par relevé : en ligne et virement ne le facturent pas deux fois.
  perform pg_advisory_xact_lock(hashtextextended('releve:' || p_releve::text, 0));
  if exists (select 1 from facturation.releve_factures rf where rf.releve_id = p_releve) then
    raise exception 'refus.releve.deja_regle' using errcode = 'check_violation';
  end if;
  select d.exposant into v_exposant from ref.devises d where d.code = r.devise;
  if p_montant is null or p_montant <= 0 or p_montant <> round(p_montant, coalesce(v_exposant, 0)) then
    raise exception 'refus.virement.montant_illisible' using errcode = 'check_violation';
  end if;
  if p_le is null or p_le > current_date or p_le < r.periode then
    raise exception 'refus.virement.date' using errcode = 'check_violation';
  end if;
  if v_ref = '' then
    raise exception 'refus.virement.reference' using errcode = 'check_violation';
  end if;
  if v_presta.code is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from facturation.virements_de_releve x where x.reference = v_ref) then
    raise exception 'refus.virement.reference_deja_utilisee' using errcode = 'check_violation';
  end if;

  insert into facturation.virements_de_releve
    (releve_id, montant, devise, recu_le, reference, motif, constate_par)
  values (p_releve, p_montant, r.devise, p_le, v_ref, v_motif, auth.uid())
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (r.cabinet_id, auth.uid(), 'virement.constate', 'facturation', 'releves_cabinet', r.id,
          jsonb_build_object('montant', p_montant, 'le', p_le, 'reference', v_ref,
                             'motif', v_motif, 'du', r.montant_ttc));

  select sum(x.montant)::numeric into v_total
    from facturation.virements_de_releve x where x.releve_id = p_releve;
  if v_total < r.montant_ttc::numeric then
    -- Le relevé reste dû du reste : la tour le liste, le complément fera naître la facture.
    return jsonb_build_object('facture_id', null, 'recu', v_total,
                              'reste', r.montant_ttc::numeric - v_total);
  end if;

  -- Le dû est reçu : UNE facture naît, réglée ; ce qui dépasse est un solde créditeur du cabinet.
  select string_agg(x.reference, ' + ' order by x.constate_le, x.id) into v_refs
    from facturation.virements_de_releve x where x.releve_id = p_releve;
  perform set_config('facturation.virements_en_cours', p_releve::text, true);
  v_facture := facturation.facture_du_releve(
    p_releve, current_date, p_le, v_presta.moyen_encaissement_defaut, v_refs, null, auth.uid());
  perform set_config('facturation.virements_en_cours', '', true);
  if v_facture is null then
    raise exception 'refus.releve.deja_regle' using errcode = 'check_violation';
  end if;
  v_excedent := v_total - r.montant_ttc::numeric;
  if v_excedent > 0 then
    insert into facturation.paiements_en_double
      (paiement_id, releve_id, payeur_tenant_id, prestataire, reference, montant, devise)
    values (null, p_releve, r.cabinet_id, v_presta.code, v_ref || ' (excédent)', v_excedent, r.devise)
    returning id into v_double;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (r.cabinet_id, auth.uid(), 'paiement.trop_percu', 'facturation', 'releves_cabinet', r.id,
            jsonb_build_object('motif', 'virement_excedentaire', 'reference', v_ref,
                               'trop_percu', v_excedent));
  end if;
  for v in select w.virement_id from facturation.virements_en_attente_v w where w.releve_id = p_releve loop
    insert into facturation.virements_regles (virement_id, issue, facture_id)
    values (v.virement_id, 'facture', v_facture);
  end loop;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (r.cabinet_id, auth.uid(), 'virement.encaisse', 'facturation', 'releves_cabinet', r.id,
          jsonb_build_object('montant', v_total, 'le', p_le, 'reference', v_refs,
                             'facture_id', v_facture, 'excedent', v_excedent));
  return jsonb_build_object('facture_id', v_facture, 'recu', v_total, 'reste', 0,
                            'excedent', v_excedent);
end
$function$;
revoke all on function plateforme.virement_constater(uuid, numeric, date, text, text)
  from public, anon;
grant execute on function plateforme.virement_constater(uuid, numeric, date, text, text)
  to authenticated;

-- ---------------------------------------------------------------- 5. la tour
create function plateforme.a_traiter_du_releve_partiel()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'releve_partiel'::text, r.id, r.cabinet_id,
         r.montant_ttc::numeric - sum(v.montant)::numeric, r.devise, min(v.constate_le),
         'refus.releve.partiellement_regle'::text, 'plateforme.virement_constater'::text
    from facturation.releves_cabinet r
    join facturation.virements_de_releve v on v.releve_id = r.id
   where not exists (select 1 from facturation.releve_factures rf where rf.releve_id = r.id)
   group by r.id, r.cabinet_id, r.montant_ttc, r.devise
$function$;
revoke all on function plateforme.a_traiter_du_releve_partiel() from public, anon, authenticated;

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
$function$;

-- La liste complète : la porte de `releve_non_regle` est désormais `virement_constater`.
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
             e.bloque_le::timestamptz, null::text, 'plateforme.virement_constater'::text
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
