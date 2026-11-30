-- Une notification de paiement que nous ne savons pas rattacher se trace et se lit dans la tour (lot S1a, audit
-- des silences S02 ; règle R8 : aucun silence, chaque état bloqué a sa porte).
--
-- Vérification du constat S02 (audit, partie « notification muette »). Le reste de S02 est déjà traité par le lot S1 :
-- la réconciliation périodique (`fabrique.paiements_a_reconcilier`, famille `lien_non_constate`) et la porte
-- `plateforme.paiement_constater`. Il restait : une notification signée pour un paiement inconnu sous cette référence
-- (ex. `creerLien` réussi puis l'inscription du lien en échec) recevait `200` sans aucune trace durable : l'argent, s'il
-- était venu, n'avait aucune ligne.
--
-- Ce que pose cette migration :
--   1. `facturation.notifications_inconnues` (ajout seul) : chaque notification signée dont le paiement n'est pas
--      constatable, une ligne par (prestataire, paiement, référence), jamais le corps ;
--   2. `public.paiement_notification_inconnue_dire` : l'API l'appelle quand elle ne sait pas rattacher ; un paiement
--      déjà constaté sous cette référence n'est PAS une anomalie et ne se trace pas ;
--   3. la tour liste ce qui n'est ni constaté ni classé (famille `notification_inconnue`) ; sa porte
--      `plateforme.notification_inconnue_classer` clôt par un acte signé et motivé : `constatee` (l'argent a été
--      constaté par `paiement_constater`) ou `sans_argent` (vérifié chez le prestataire : rien n'a été débité).
-- Fonction partagée touchée : `plateforme.a_traiter_suite` (une union de plus).

begin;

create table facturation.notifications_inconnues (
  id          uuid primary key default gen_random_uuid(),
  prestataire text not null check (btrim(prestataire) <> ''),
  paiement_id uuid not null,
  reference   text not null check (btrim(reference) <> ''),
  recue_le    timestamptz not null default now(),
  unique (prestataire, paiement_id, reference)
);
alter table facturation.notifications_inconnues enable row level security;
revoke all on facturation.notifications_inconnues from public, anon, authenticated;
create trigger notifications_inconnues_ne_se_reecrivent_pas
  before update or delete on facturation.notifications_inconnues
  for each row execute function app.deny_mutation();
comment on table facturation.notifications_inconnues is
  'Une notification signée d''un prestataire dont le paiement n''est pas constatable : tracée, jamais le corps (S02).';

create table facturation.notifications_inconnues_classees (
  notification_id uuid primary key references facturation.notifications_inconnues (id),
  decision        text not null check (decision in ('constatee', 'sans_argent')),
  motif           text not null check (btrim(motif) <> ''),
  decide_par      uuid not null,
  decide_le       timestamptz not null default now()
);
alter table facturation.notifications_inconnues_classees enable row level security;
revoke all on facturation.notifications_inconnues_classees from public, anon, authenticated;
create trigger notifications_inconnues_classees_ne_se_reecrivent_pas
  before update or delete on facturation.notifications_inconnues_classees
  for each row execute function app.deny_mutation();

create function public.paiement_notification_inconnue_dire(p_prestataire text, p_paiement uuid, p_reference text)
 returns text
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if exists (select 1 from facturation.paiement_evenements e
              where e.paiement_id = p_paiement and e.etat = 'paye'
                and e.prestataire = p_prestataire and e.reference = p_reference) then
    return 'deja_constate';
  end if;
  insert into facturation.notifications_inconnues (prestataire, paiement_id, reference)
  values (p_prestataire, p_paiement, p_reference)
  on conflict (prestataire, paiement_id, reference) do nothing;
  return 'inconnue';
end
$function$;
revoke all on function public.paiement_notification_inconnue_dire(text, uuid, text) from public, anon, authenticated;
grant execute on function public.paiement_notification_inconnue_dire(text, uuid, text) to malica_api;

create function plateforme.notification_inconnue_classer(p_notification uuid, p_decision text, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  n       facturation.notifications_inconnues;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_decision is null or p_decision not in ('constatee', 'sans_argent') then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into n from facturation.notifications_inconnues x where x.id = p_notification;
  if n.id is null
     or exists (select 1 from facturation.notifications_inconnues_classees c where c.notification_id = n.id) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  insert into facturation.notifications_inconnues_classees (notification_id, decision, motif, decide_par)
  values (n.id, p_decision, v_motif, auth.uid());
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (plateforme.organisation_de_la_plateforme(), auth.uid(), 'paiement.notification_inconnue_classee',
          'facturation', 'notifications_inconnues', n.id,
          jsonb_build_object('decision', p_decision, 'motif', v_motif, 'prestataire', n.prestataire,
                             'paiement', n.paiement_id));
  return jsonb_build_object('notification', n.id, 'decision', p_decision);
end
$function$;
revoke all on function plateforme.notification_inconnue_classer(uuid, text, text) from public, anon;
grant execute on function plateforme.notification_inconnue_classer(uuid, text, text) to authenticated;

create function plateforme.a_traiter_de_la_notification_inconnue()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'notification_inconnue'::text, n.id,
         case when p.id is not null then facturation.locataire_d_audit(p.cree_par, p.licence_id) end,
         null::numeric, null::text, n.recue_le, 'refus.paiement.notification_inconnue'::text,
         'plateforme.notification_inconnue_classer'::text
    from facturation.notifications_inconnues n
    left join facturation.paiements_en_ligne p on p.id = n.paiement_id
   where not exists (select 1 from facturation.notifications_inconnues_classees c where c.notification_id = n.id)
     -- Un paiement constaté depuis (réconciliation, porte `paiement_constater`) n'est plus à traiter.
     and not exists (select 1 from facturation.paiement_evenements e
                      where e.paiement_id = n.paiement_id and e.etat = 'paye')
$function$;
revoke all on function plateforme.a_traiter_de_la_notification_inconnue() from public, anon, authenticated;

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
  union all
  select * from plateforme.a_traiter_du_perimetre_coupe()
  union all
  select * from plateforme.a_traiter_du_courriel_transactionnel()
  union all
  select * from plateforme.a_traiter_de_la_notification_inconnue()
$function$;

commit;
