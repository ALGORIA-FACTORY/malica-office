-- Un avoir dit ce que devient l'abonnement, à qui est l'erreur, et qui paie son timbre.
--
-- Quand l'avoir porte sur une période qui court encore, la personne de la tour choisit la suite dans le
-- même geste : l'abonnement continue, ou il s'arrête un jour donné, et l'avoir ne rend alors que les jours
-- qui ne seront pas servis. Elle dit aussi si l'erreur est la nôtre : le timbre de la facture annulée
-- revient alors au client. Le timbre de l'avoir est à la charge de l'émetteur, au tarif du jour.
-- Le client est prévenu une fois, avec les montants et ce qui lui revient.

begin;

-- ----------------------------------------------------------------------------------- 1. Les tables

alter table plateforme.reglages_avoirs
  drop constraint reglages_avoirs_timbre_check,
  add constraint reglages_avoirs_timbre_check
    check (timbre in ('aucun', 'identique', 'reverse', 'a_charge_emetteur'));

-- Une ligne de plus, datée : les autres valeurs restent celles du dernier réglage.
insert into plateforme.reglages_avoirs
  (serie, chiffres, intitule, mention, timbre, imputation_tva, raison_min, double_validation, valide_des, motif)
select r.serie, r.chiffres, r.intitule, r.mention, 'a_charge_emetteur', r.imputation_tva, r.raison_min,
       r.double_validation, greatest(r.valide_des, date '2026-12-29'),
       'Décision du dirigeant du 29 décembre 2026 : un timbre par avoir, déclaré et payé par l''émetteur, sans toucher la somme rendue au client.'
  from plateforme.reglages_avoirs r
 order by r.valide_des desc, r.rang desc
 limit 1;

alter table facturation.avoirs_manuels
  add column timbre_declare app.money_t not null default 0 check (timbre_declare::numeric >= 0),
  add column erreur_de_la_plateforme boolean;
comment on column facturation.avoirs_manuels.timbre_declare is
  'Le droit de timbre de l''avoir, à la charge de l''émetteur : à déclarer le mois de l''avoir. Zéro pour les avoirs émis avant le réglage.';
comment on column facturation.avoirs_manuels.erreur_de_la_plateforme is
  'L''erreur corrigée est la nôtre : le timbre de la facture annulée revient au client. Vide pour les avoirs d''avant ce choix.';

alter table facturation.avoirs_demandes
  add column erreur_de_la_plateforme boolean,
  add column suite text check (suite in ('arret', 'geste')),
  add column arret_le date,
  add constraint avoirs_demandes_arret_date check ((suite is not distinct from 'arret') = (arret_le is not null));

create table facturation.avoirs_suites (
  avoir_id uuid primary key references facturation.factures(id),
  suite    text not null check (suite in ('arret', 'geste')),
  arret_le date,
  dite_par uuid not null,
  dite_le  timestamptz not null default now(),
  check ((suite = 'arret') = (arret_le is not null))
);
alter table facturation.avoirs_suites enable row level security;
revoke all on facturation.avoirs_suites from public, anon, authenticated;
create trigger avoirs_suites_ne_se_reecrivent_pas
  before update or delete on facturation.avoirs_suites
  for each row execute function app.deny_mutation();
comment on table facturation.avoirs_suites is
  'Ce que devient l''abonnement après un avoir sur une période en cours : il continue (geste) ou s''arrête (arret).';

create table facturation.periodes_arretees (
  periode_id uuid primary key references facturation.periodes_payees(id),
  le         date not null,
  avoir_id   uuid not null references facturation.factures(id),
  cree_le    timestamptz not null default now()
);
alter table facturation.periodes_arretees enable row level security;
revoke all on facturation.periodes_arretees from public, anon, authenticated;
grant select on facturation.periodes_arretees to authenticated;
-- Se lit avec la période : qui lit l'une lit l'autre.
create policy periodes_arretees_lire on facturation.periodes_arretees for select to authenticated
  using (exists (select 1 from facturation.periodes_payees p where p.id = periode_id));
create trigger periodes_arretees_ajout_seul
  before update or delete on facturation.periodes_arretees
  for each row execute function app.deny_mutation();
comment on table facturation.periodes_arretees is
  'Une période payée arrêtée avant son terme par un avoir : elle ne couvre plus le jour dit ni les suivants.';

-- ------------------------------------------------------------- 2. La fin d'une période, d'une année

create or replace view facturation.periodes_effectives_v with (security_invoker = true) as
select p.id, p.licence_id, p.cause, p.du, p.au_exclu, p.ancre, p.offre_code, p.places, p.societes,
       p.prix_cycle_ht, p.part_cabinet_ht, p.remplace_id, p.deduction_ht, p.jours_restants,
       p.jours_du_cycle, p.annuelle, p.devise, p.facture_id, p.paiement_id, p.cree_le,
       least(coalesce(s.du, p.au_exclu), a.le) as fin_effective
  from facturation.periodes_payees p
  left join facturation.periodes_payees s on s.remplace_id = p.id
  left join facturation.periodes_arretees a on a.periode_id = p.id;

-- L'engagement à l'année finit avec la période qui le porte : à son terme, au jour où une autre la
-- remplace, ou la veille de son arrêt.
create view facturation.engagements_en_vigueur_v with (security_invoker = true) as
select e.id, e.licence_id, e.offre_code, e.du,
       least(e.au, (select p.fin_effective - 1
                      from facturation.facture_annuels fa
                      join facturation.periodes_effectives_v p on p.facture_id = fa.facture_id
                     where fa.engagement_id = e.id)) as au,
       e.prix_mensuel_ht, e.mois_offerts, e.montant_ht, e.souscrit_par, e.souscrit_le
  from facturation.engagements_annuels e;
revoke all on facturation.engagements_en_vigueur_v from public, anon, authenticated;
grant select on facturation.engagements_en_vigueur_v to authenticated;
-- Qui lit son engagement lit aussi la facture qui l'a payé.
create policy facture_annuels_avec_son_engagement on facturation.facture_annuels for select to authenticated
  using (exists (select 1 from facturation.engagements_annuels e where e.id = engagement_id));

create or replace function pg_temp.corriger(p_fonction regprocedure, p_avant text, p_apres text)
 returns void
 language plpgsql
as $f$
declare
  v_def text := pg_get_functiondef(p_fonction);
begin
  if position(p_avant in v_def) = 0 then
    raise exception '% n''a pas la forme attendue : %', p_fonction, p_avant;
  end if;
  execute replace(v_def, p_avant, p_apres);
end $f$;
-- La résiliation et la descente lisaient le terme prévu d'une année déjà arrêtée.
select pg_temp.corriger('facturation.resiliation_poser(uuid,uuid)',
  'from facturation.engagements_annuels e', 'from facturation.engagements_en_vigueur_v e');
select pg_temp.corriger('public.forfait_changer(text,uuid,date)',
  'from facturation.engagements_annuels e', 'from facturation.engagements_en_vigueur_v e');

-- Une période arrêtée le jour même où elle commençait n'a rien servi : si le client revient ce jour-là, sa
-- nouvelle facture commence le même jour sans être un doublon.
alter table facturation.factures
  add column rang_du_debut smallint not null default 0 check (rang_du_debut >= 0);
comment on column facturation.factures.rang_du_debut is
  'Combien de périodes commencées ce même jour ont été arrêtées avant d''avoir servi : zéro d''ordinaire.';
drop index facturation.factures_une_par_payeur_nature_et_debut;
create unique index factures_une_par_payeur_nature_et_debut
  on facturation.factures (licence_id, payeur_type, coalesce(payeur_tenant_id, payeur_personne), nature,
                           couvre_du, rang_du_debut)
  where avoir_de is null and nature not in ('montee', 'recharge');
select pg_temp.corriger('facturation.periode_ouvrir(uuid,jsonb,uuid,date,uuid)',
  '     inclut_la_base)
  values', '     inclut_la_base, rang_du_debut)
  values');
select pg_temp.corriger('facturation.periode_ouvrir(uuid,jsonb,uuid,date,uuid)',
  '     (p_devis ->> ''part_cabinet_ht'')::numeric = 0)', '     (p_devis ->> ''part_cabinet_ht'')::numeric = 0,
     (select count(*) from facturation.periodes_payees x
        join facturation.periodes_arretees a on a.periode_id = x.id and a.le = x.du
       where x.licence_id = p_licence and x.du = v_du))');

-- --------------------------------------------------------------------- 3. Ce qui reste à créditer

CREATE OR REPLACE FUNCTION facturation.valeur_non_utilisee(p_periode uuid, p_jour date)
 RETURNS TABLE(vnu numeric, jours_restants integer, jours_du_cycle integer, prix_cycle_ht numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e         facturation.periodes_effectives_v;
  v_u       numeric;
  v_n       integer;
  v_r       integer;
  v_credite numeric;
  v_fin     date;
begin
  select x.* into e from facturation.periodes_effectives_v x where x.id = p_periode;
  if e.id is null then
    raise exception 'refus.periode.introuvable' using errcode = 'no_data_found';
  end if;
  -- Une période arrêtée n'a de valeur que jusqu'au jour de l'arrêt : la suite a déjà été rendue.
  v_fin := coalesce((select a.le from facturation.periodes_arretees a where a.periode_id = e.id), e.au_exclu);
  if p_jour < e.du or p_jour >= v_fin then
    raise exception 'refus.periode.jour_hors_periode' using errcode = 'check_violation';
  end if;
  -- Ce qu'un avoir a déjà rendu ne vaut plus rien : seul le reste du prix se répartit sur les jours.
  select coalesce(sum(-a.montant_ht::numeric), 0) into v_credite
    from facturation.factures a where a.avoir_de = e.facture_id;
  -- Tout est rendu : rien à déduire, et aucune ligne qui le dirait à zéro.
  if v_credite >= e.prix_cycle_ht::numeric then
    return;
  end if;
  v_u := power(10::numeric, facturation.exposant_de_la_devise(e.devise));
  v_n := v_fin - e.du;
  v_r := v_fin - p_jour;
  vnu := floor((2 * ((e.prix_cycle_ht::numeric - v_credite) * v_u) * v_r + v_n) / (2 * v_n)) / v_u;
  jours_restants := v_r;
  jours_du_cycle := v_n;
  prix_cycle_ht := e.prix_cycle_ht::numeric;
  return next;
end $function$;

create function facturation.deduction_consommee(p_periode uuid)
 returns numeric
 language plpgsql
 stable
 set search_path to ''
as $function$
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
revoke all on function facturation.deduction_consommee(uuid) from public, anon;
grant execute on function facturation.deduction_consommee(uuid) to authenticated;

CREATE OR REPLACE FUNCTION facturation.credit_restant(p_facture uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select greatest(0, f.montant_ht::numeric
           - coalesce((select sum(-a.montant_ht::numeric)
                         from facturation.factures a where a.avoir_de = f.id), 0)
           - coalesce((select sum(facturation.deduction_consommee(s.id))
                         from facturation.periodes_payees p
                         join facturation.periodes_payees s on s.remplace_id = p.id
                        where p.facture_id = f.id), 0))
    from facturation.factures f
   where f.id = p_facture and f.avoir_de is null
$function$;

create function plateforme.credit_a_l_arret(p_facture uuid, p_le date)
 returns numeric
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_jour date := facturation.jour_de_la_plateforme();
  e      facturation.periodes_effectives_v;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  select x.* into e from facturation.periodes_effectives_v x
   where x.facture_id = p_facture and x.fin_effective > v_jour;
  if e.id is null then
    raise exception 'refus.avoir.periode_terminee' using errcode = 'check_violation';
  end if;
  -- Un jour passé a été servi : l'arrêt part d'aujourd'hui, jamais d'avant.
  if p_le is null or p_le < greatest(e.du, v_jour) or p_le >= e.fin_effective then
    raise exception '%', app.refus_avec_valeurs('refus.avoir.arret_hors_periode',
                           'du', to_char(greatest(e.du, v_jour), 'DD/MM/YYYY'),
                           'au', to_char(e.fin_effective - 1, 'DD/MM/YYYY'))
      using errcode = 'check_violation';
  end if;
  return least(facturation.credit_restant(p_facture),
               coalesce((select v.vnu from facturation.valeur_non_utilisee(e.id, p_le) v), 0));
end $function$;
revoke all on function plateforme.credit_a_l_arret(uuid, date) from public, anon;
grant execute on function plateforme.credit_a_l_arret(uuid, date) to authenticated;
comment on function plateforme.credit_a_l_arret(uuid, date) is
  'Le hors-taxe des jours non servis si la période de cette facture s''arrête ce jour-là, dans ce qui reste à créditer.';

-- ----------------------------------------------------------------------- 4. L'arrêt, et l'avis

create function facturation.periode_arreter(p_avoir uuid, p_par uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_jour date := facturation.jour_de_la_plateforme();
  v_le   date;
  e      facturation.periodes_effectives_v;
  v_id   uuid;
begin
  select s.arret_le into v_le from facturation.avoirs_suites s where s.avoir_id = p_avoir and s.suite = 'arret';
  select x.* into e
    from facturation.factures a
    join facturation.periodes_effectives_v x on x.facture_id = a.avoir_de
   where a.id = p_avoir;
  insert into facturation.periodes_arretees (periode_id, le, avoir_id) values (e.id, v_le, p_avoir);

  if exists (select 1 from facturation.licences l where l.id = e.licence_id and l.statut = 'resiliee') then
    return;
  end if;
  -- L'arrêt remplace une résiliation programmée au terme : une seule date de fin.
  update facturation.resiliations set statut = 'annulee', traitee_le = now()
   where licence_id = e.licence_id and statut = 'programmee';
  insert into facturation.resiliations (licence_id, effet_le, demandee_par)
  values (e.licence_id, v_le, p_par)
  returning id into v_id;
  insert into facturation.demandes_retirees (demande_id, motif)
  select o.demande_id, 'resiliation' from facturation.demande_ouverte(e.licence_id) o where o.due_depuis is null
  on conflict (demande_id) do nothing;
  insert into facturation.service_de_licence (licence_id, le, servie, cause)
  values (e.licence_id, v_le, false, 'resiliation');
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(facturation.societe_facturee(e.licence_id), plateforme.organisation_de_la_plateforme()),
          p_par, 'abonnement.resiliation', 'facturation', 'resiliations', v_id,
          jsonb_build_object('effet_le', v_le, 'immediate', v_le <= v_jour, 'avoir', p_avoir));
  if v_le <= v_jour then
    perform facturation.resiliation_appliquer(e.licence_id, v_le);
    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = v_id;
    perform facturation.resiliation_dire(v_id, 'abonnement.resilie');
  end if;
end $function$;
revoke all on function facturation.periode_arreter(uuid, uuid) from public, anon, authenticated;

create function facturation.avoir_dire(p_avoir uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  a         record;
  v_code    text;
  v_cle     text := 'avoir:' || p_avoir::text;
  v_donnees jsonb;
  v_suite   text;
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
  v_code := case when a.payeur_type = 'cabinet' then 'facture.avoir.cabinet' else 'facture.avoir.pme' end;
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
revoke all on function facturation.avoir_dire(uuid) from public, anon, authenticated;

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('avoir.abonnement.geste', 'fr', 'Votre abonnement continue.', '2026-12-01'),
  ('avoir.abonnement.geste', 'en', 'Your subscription continues.', '2026-12-01'),
  ('avoir.abonnement.geste', 'ar', 'اشتراككم مستمر.', '2026-12-01'),
  ('avoir.abonnement.arret', 'fr', 'Votre abonnement s''arrête le {{arret}}.', '2026-12-01'),
  ('avoir.abonnement.arret', 'en', 'Your subscription stops on {{arret}}.', '2026-12-01'),
  ('avoir.abonnement.arret', 'ar', 'ينتهي اشتراككم في {{arret}}.', '2026-12-01');

insert into notif.codes_transactionnels (code, categorie) values
  ('facture.avoir.pme', 'facture_paiement'),
  ('facture.avoir.cabinet', 'facture_paiement');
insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('facture.avoir.pme', 'email', 'facture.avoir.pme', '2026-12-01'),
  ('facture.avoir.cabinet', 'email', 'facture.avoir.cabinet', '2026-12-01');
insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton) values
  ('facture.avoir.pme', 'app', 'fr', null, 'Avoir {{numero}} sur la facture {{origine}}', 'Avoir de {{ttc}} {{devise}} TTC. Motif : {{raison}}. À vous rendre : {{rendu}} {{devise}}.{{suite}}', 'Voir mes factures', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.avoir.pme', 'email', 'fr', 'Malica Office — avoir {{numero}} sur votre facture {{origine}}', 'Un avoir corrige votre facture {{origine}}', 'L''avoir {{numero}} du {{le_longue}} corrige votre facture {{origine}} du {{origine_le_longue}}. Motif : {{raison}}. Montant : {{ht}} {{devise}} HT, TVA {{tva}} {{devise}}, total {{ttc}} {{devise}} TTC. À vous rendre : {{rendu}} {{devise}}, déduits de votre prochaine échéance. Si votre abonnement s''arrête, ou si vous le demandez, nous vous les remboursons. Si vous avez déduit cette TVA, votre comptabilité la corrige.{{suite}} L''avoir se télécharge en PDF dans vos réglages, rubrique Abonnement.', 'Voir mes factures', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.avoir.pme', 'app', 'en', null, 'Credit note {{numero}} on invoice {{origine}}', 'Credit note of {{ttc}} {{devise}} incl. VAT. Reason: {{raison}}. To be returned to you: {{rendu}} {{devise}}.{{suite}}', 'View my invoices', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.avoir.pme', 'email', 'en', 'Malica Office — credit note {{numero}} on your invoice {{origine}}', 'A credit note corrects your invoice {{origine}}', 'Credit note {{numero}} of {{le_longue}} corrects your invoice {{origine}} of {{origine_le_longue}}. Reason: {{raison}}. Amount: {{ht}} {{devise}} excl. VAT, VAT {{tva}} {{devise}}, total {{ttc}} {{devise}} incl. VAT. To be returned to you: {{rendu}} {{devise}}, taken off your next payment. If your subscription stops, or if you ask for it, we refund it to you. If you deducted this VAT, your accountant corrects it.{{suite}} The credit note can be downloaded as a PDF from your settings, under Subscription.', 'View my invoices', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.avoir.pme', 'app', 'ar', null, 'إشعار دائن {{numero}} على الفاتورة {{origine}}', 'إشعار دائن بمبلغ {{ttc}} {{devise}} باعتبار كل الأداءات. السبب: {{raison}}. المبلغ العائد إليكم: {{rendu}} {{devise}}.{{suite}}', 'عرض فواتيري', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.avoir.pme', 'email', 'ar', 'Malica Office — إشعار دائن {{numero}} على فاتورتكم {{origine}}', 'إشعار دائن يصحّح فاتورتكم {{origine}}', 'الإشعار الدائن {{numero}} بتاريخ {{le_longue}} يصحّح فاتورتكم {{origine}} بتاريخ {{origine_le_longue}}. السبب: {{raison}}. المبلغ: {{ht}} {{devise}} دون الأداء، الأداء على القيمة المضافة {{tva}} {{devise}}، المجموع {{ttc}} {{devise}} باعتبار كل الأداءات. المبلغ العائد إليكم: {{rendu}} {{devise}}، يُطرح من دفعتكم القادمة. إذا انتهى اشتراككم، أو إذا طلبتم ذلك، نعيده إليكم. إذا سبق لكم طرح هذا الأداء، فمحاسبتكم تصحّحه.{{suite}} يُنزَّل الإشعار الدائن بصيغة PDF من إعداداتكم، قسم الاشتراك.', 'عرض فواتيري', '/pme/reglages?page=abonnement', '2026-12-01', 'neutre'),
  ('facture.avoir.cabinet', 'app', 'fr', null, 'Avoir {{numero}} sur la facture {{origine}}', 'Avoir de {{ttc}} {{devise}} TTC. Motif : {{raison}}. À vous rendre : {{rendu}} {{devise}}.', null, null, '2026-12-01', 'neutre'),
  ('facture.avoir.cabinet', 'email', 'fr', 'Malica Office — avoir {{numero}} sur votre facture {{origine}}', 'Un avoir corrige votre facture {{origine}}', 'L''avoir {{numero}} du {{le_longue}} corrige votre facture {{origine}} du {{origine_le_longue}}. Motif : {{raison}}. Montant : {{ht}} {{devise}} HT, TVA {{tva}} {{devise}}, total {{ttc}} {{devise}} TTC. À vous rendre : {{rendu}} {{devise}}. Si vous avez déduit cette TVA, corrigez-la dans votre déclaration.', 'Voir l''avoir', '/cabinet/abonnements', '2026-12-01', 'neutre'),
  ('facture.avoir.cabinet', 'app', 'en', null, 'Credit note {{numero}} on invoice {{origine}}', 'Credit note of {{ttc}} {{devise}} incl. VAT. Reason: {{raison}}. To be returned to you: {{rendu}} {{devise}}.', null, null, '2026-12-01', 'neutre'),
  ('facture.avoir.cabinet', 'email', 'en', 'Malica Office — credit note {{numero}} on your invoice {{origine}}', 'A credit note corrects your invoice {{origine}}', 'Credit note {{numero}} of {{le_longue}} corrects your invoice {{origine}} of {{origine_le_longue}}. Reason: {{raison}}. Amount: {{ht}} {{devise}} excl. VAT, VAT {{tva}} {{devise}}, total {{ttc}} {{devise}} incl. VAT. To be returned to you: {{rendu}} {{devise}}. If you deducted this VAT, correct it in your return.', 'View the credit note', '/cabinet/abonnements', '2026-12-01', 'neutre'),
  ('facture.avoir.cabinet', 'app', 'ar', null, 'إشعار دائن {{numero}} على الفاتورة {{origine}}', 'إشعار دائن بمبلغ {{ttc}} {{devise}} باعتبار كل الأداءات. السبب: {{raison}}. المبلغ العائد إليكم: {{rendu}} {{devise}}.', null, null, '2026-12-01', 'neutre'),
  ('facture.avoir.cabinet', 'email', 'ar', 'Malica Office — إشعار دائن {{numero}} على فاتورتكم {{origine}}', 'إشعار دائن يصحّح فاتورتكم {{origine}}', 'الإشعار الدائن {{numero}} بتاريخ {{le_longue}} يصحّح فاتورتكم {{origine}} بتاريخ {{origine_le_longue}}. السبب: {{raison}}. المبلغ: {{ht}} {{devise}} دون الأداء، الأداء على القيمة المضافة {{tva}} {{devise}}، المجموع {{ttc}} {{devise}} باعتبار كل الأداءات. المبلغ العائد إليكم: {{rendu}} {{devise}}. إذا سبق لكم طرح هذا الأداء، فصحّحوه في تصريحكم.', 'عرض الإشعار الدائن', '/cabinet/abonnements', '2026-12-01', 'neutre');

-- ----------------------------------------------------------------------- 5. Les portes de l'avoir

drop function plateforme.avoir_emettre(uuid, text, numeric);
drop function facturation.avoir_creer(uuid, text, numeric, uuid, uuid, uuid);
drop function facturation.avoir_chiffrer(uuid, text, numeric, uuid);

create function facturation.avoir_chiffrer(p_facture uuid, p_raison text, p_montant_ht numeric, p_demande uuid, p_erreur boolean, p_suite text, p_arret_le date)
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
  v_timbre_pris boolean;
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
  if v_en_cours and coalesce(p_suite not in ('arret', 'geste'), true) then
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
  v_timbre_pris := exists (select 1 from facturation.factures a
                            where a.avoir_de = f.id and a.timbre::numeric <> 0);
  if not v_timbre_pris then
    v_timbre := case r.timbre
                  when 'identique' then f.timbre::numeric
                  when 'reverse' then case when v_apres = f.montant_ht::numeric
                                           then -f.timbre::numeric else 0 end
                  else 0 end;
  end if;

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
    -- La facture entièrement annulée par notre faute ne laisse pas son timbre au client, une fois.
    'timbre_rendu', case when v_apres = f.montant_ht::numeric and v_timbre = 0 and not v_timbre_pris
                              and (p_erreur or exists (select 1 from facturation.avoirs_manuels m
                                                        where m.origine_id = f.id and m.erreur_de_la_plateforme))
                         then f.timbre::numeric else 0 end,
    'erreur', p_erreur, 'suite', case when v_en_cours then p_suite end,
    'arret_le', case when v_en_cours and p_suite = 'arret' then p_arret_le end,
    'total', (v_credite = 0 and v_ht = f.montant_ht::numeric),
    'tenant', v_tenant, 'jour', v_jour, 'serie', r.serie, 'chiffres', r.chiffres,
    'intitule', r.intitule, 'mention', r.mention, 'double_validation', r.double_validation,
    'mois_tva', case r.imputation_tva
                  when 'mois_de_la_facture' then date_trunc('month', f.emise_le::timestamptz)::date
                  else date_trunc('month', v_jour::timestamptz)::date end);
end
$function$;

revoke all on function facturation.avoir_chiffrer(uuid, text, numeric, uuid, boolean, text, date) from public, anon, authenticated;

create function facturation.avoir_creer(p_facture uuid, p_raison text, p_montant_ht numeric, p_emis_par uuid, p_valide_par uuid, p_demande uuid, p_erreur boolean, p_suite text, p_arret_le date)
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

  perform facturation.avoir_dire(v_id);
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
                           join facturation.periodes_payees q on q.id = p.remplace_id
                           join facturation.factures a on a.id = q.facture_id
                           cross join lateral (select least(p.deduction_ht::numeric - facturation.deduction_consommee(p.id),
                                                            facturation.credit_restant(a.id)) as reste) k
                          where p.facture_id = f.id and c ->> 'suite' = 'arret' and k.reste > 0),
    'en_attente', false);
end
$function$;

revoke all on function facturation.avoir_creer(uuid, text, numeric, uuid, uuid, uuid, boolean, text, date) from public, anon, authenticated;

create function plateforme.avoir_emettre(p_facture uuid, p_raison text, p_montant_ht numeric DEFAULT NULL::numeric, p_erreur boolean DEFAULT NULL::boolean, p_suite text DEFAULT NULL::text, p_arret_le date DEFAULT NULL::date)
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
  c := facturation.avoir_chiffrer(p_facture, p_raison, p_montant_ht, null, p_erreur, p_suite, p_arret_le);
  if not (c ->> 'double_validation')::boolean then
    return facturation.avoir_creer(p_facture, p_raison, p_montant_ht, auth.uid(), null, null,
                                   p_erreur, p_suite, p_arret_le);
  end if;
  -- Double validation ouverte : la demande attend une seconde personne de la tour.
  insert into facturation.avoirs_demandes (origine_id, raison, motif_cle, montant_ht, demandee_par,
                                          erreur_de_la_plateforme, suite, arret_le)
  values (p_facture, c ->> 'raison', c ->> 'motif_cle', (c ->> 'montant_ht')::numeric, auth.uid(),
          p_erreur, c ->> 'suite', (c ->> 'arret_le')::date)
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

revoke all on function plateforme.avoir_emettre(uuid, text, numeric, boolean, text, date) from public, anon;
grant execute on function plateforme.avoir_emettre(uuid, text, numeric, boolean, text, date) to authenticated;
comment on function plateforme.avoir_emettre(uuid, text, numeric, boolean, text, date) is
  'La tour émet un avoir : la raison, si l''erreur est la nôtre, et, quand la période court encore, si l''abonnement continue ou le jour où il s''arrête.';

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
  r := facturation.avoir_creer(d.origine_id, d.raison, d.montant_ht, d.demandee_par, auth.uid(),
                               d.id, d.erreur_de_la_plateforme, d.suite, d.arret_le);
  insert into facturation.avoirs_demandes_validees (demande_id, avoir_id, valide_par)
  values (d.id, (r ->> 'avoir_id')::uuid, auth.uid());
  return r;
end
$function$;


-- ------------------------------------------- 6. Les avoirs d'avant ce choix attendent une réponse

create function plateforme.a_traiter_de_la_periode_creditee()
 returns table(famille text, objet_id uuid, societe uuid, montant numeric, devise text, depuis timestamp with time zone, cle_du_refus text, porte text)
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- Une période qui court alors que sa facture est entièrement créditée : continue-t-elle, ou s'arrête-t-elle ?
  select 'periode_creditee'::text, a.id, facturation.societe_facturee(e.licence_id), -a.montant_ttc::numeric,
         a.devise, a.created_at, 'refus.avoir.suite_non_choisie'::text, 'plateforme.avoir_suite_dire'::text
    from facturation.periodes_effectives_v e
    cross join lateral (select x.* from facturation.factures x
                         where x.avoir_de = e.facture_id order by x.created_at desc, x.numero desc limit 1) a
   where e.fin_effective > (select facturation.jour_de_la_plateforme_ou_null())
     and not facturation.facture_vivante(e.facture_id)
     and not exists (select 1 from facturation.avoirs_suites s where s.avoir_id = a.id)
$function$;
revoke all on function plateforme.a_traiter_de_la_periode_creditee() from public, anon, authenticated;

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
$function$;

create function plateforme.avoir_suite_dire(p_avoir uuid, p_suite text, p_arret_le date, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_licence uuid;
  v_origine uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if coalesce(p_suite not in ('arret', 'geste'), true) then
    raise exception 'refus.avoir.suite_non_choisie' using errcode = 'check_violation';
  end if;
  select x.licence_id, x.avoir_de into v_licence, v_origine
    from facturation.factures x where x.id = p_avoir and x.avoir_de is not null;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || v_licence::text, 0));
  if not exists (select 1 from plateforme.a_traiter_de_la_periode_creditee() x where x.objet_id = p_avoir) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  if p_suite = 'arret' then
    -- Le jour se juge comme à l'émission ; tout est déjà crédité, il ne reste rien à rendre.
    perform plateforme.credit_a_l_arret(v_origine, p_arret_le);
  end if;
  insert into facturation.avoirs_suites (avoir_id, suite, arret_le, dite_par)
  values (p_avoir, p_suite, case when p_suite = 'arret' then p_arret_le end, auth.uid());
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(facturation.societe_facturee(v_licence), plateforme.organisation_de_la_plateforme()),
          auth.uid(), 'avoir.suite_dite', 'facturation', 'avoirs_suites', p_avoir,
          jsonb_build_object('suite', p_suite, 'arret_le', p_arret_le, 'motif', v_motif));
  perform facturation.avoir_dire(p_avoir);
  if p_suite = 'arret' then
    perform facturation.periode_arreter(p_avoir, auth.uid());
  end if;
  return jsonb_build_object('avoir_id', p_avoir, 'suite', p_suite, 'arret_le', p_arret_le);
end $function$;
revoke all on function plateforme.avoir_suite_dire(uuid, text, date, text) from public, anon;
grant execute on function plateforme.avoir_suite_dire(uuid, text, date, text) to authenticated;
comment on function plateforme.avoir_suite_dire(uuid, text, date, text) is
  'La tour dit si l''abonnement continue ou s''arrête, pour un avoir émis sans ce choix sur une période en cours.';

-- ----------------------------------------------------------------- 7. L'année payée, et l'en-tête

CREATE OR REPLACE FUNCTION public.mon_annuel(p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence  uuid;
  v_regle    jsonb := public.abonnement_reglage();
  v_offerts  smallint := (v_regle ->> 'annuel_mois_offerts')::smallint;
  v_courant  record;
  v_en_cours record;
  v_devis    jsonb;
  v_prix     numeric;
  v_ferme    text;
begin
  -- T8 : la licence du titulaire, sans hasard ; titulaire de plusieurs, il dit laquelle (21000).
  v_licence := facturation.ma_licence(p_tenant);
  if v_licence is null then
    return null;   -- seul le propriétaire principal voit l'année : c'est lui qui paie.
  end if;

  -- L'engagement en cours, ou celui qui commencera à la prochaine échéance. Une année arrêtée ne court plus.
  -- Ce qui a été payé se lit sur la facture de l'année, jamais sur un prix refait.
  select e.*, f.montant_ht::numeric as facture_ht, f.montant_ttc::numeric as facture_ttc
    into v_en_cours
    from facturation.engagements_en_vigueur_v e
    left join facturation.facture_annuels fa on fa.engagement_id = e.id
    left join facturation.factures f on f.id = fa.facture_id
   where e.licence_id = v_licence and e.au >= facturation.jour_de_la_plateforme_ou_null()
   order by e.du desc limit 1;
  if v_en_cours.id is not null then
    return jsonb_build_object(
      'en_cours', jsonb_build_object(
        'du', v_en_cours.du, 'au', v_en_cours.au,
        'offre', (facturation.annuel_de(v_licence, greatest(facturation.jour_de_la_plateforme_ou_null(), v_en_cours.du))).offre_code,
        'montant_ht', coalesce(v_en_cours.facture_ht, v_en_cours.montant_ht::numeric), 'mois_offerts', v_en_cours.mois_offerts,
        'ttc', coalesce(
          v_en_cours.facture_ttc,
          (select p.montant_ttc::numeric from facturation.paiements_en_ligne p
            where p.engagement_id = v_en_cours.id),
          (public.prix_ttc(v_en_cours.montant_ht, v_en_cours.souscrit_le::date) ->> 'ttc')::numeric)));
  end if;

  select h.offre_code, h.offre_depuis into v_courant
    from facturation.forfait_courant_v h where h.licence_id = v_licence;
  select o.prix_mensuel_ht into v_prix from ref.offre_a(v_courant.offre_code, v_courant.offre_depuis) o;

  v_ferme := case
    when not coalesce((v_regle ->> 'annuel_ouvert')::boolean, false) then 'annuel_ferme'
    when v_prix is null or v_prix <= 0 then 'offre_sans_prix'
    when exists (select 1 from facturation.payeurs_v pv
                  where pv.licence_id = v_licence and pv.payeur_type = 'cabinet'
                    and (pv.au_exclu is null or pv.au_exclu > facturation.jour_de_la_plateforme_ou_null())) then 'paye_par_un_cabinet'
    when exists (select 1 from facturation.licences l
                  where l.id = v_licence and l.statut <> 'active') then 'licence_inactive'
    when not plateforme.facturation_auto_ouverte('pme')
         or not exists (select 1 from facturation.emetteurs em where em.valide_des <= facturation.jour_de_la_plateforme_ou_null())
      then 'paiement_indisponible'
    else null end;

  -- La comptabilité paie : aucune proposition, donc aucun prix.
  if v_ferme = 'paye_par_un_cabinet' then
    return jsonb_build_object('en_cours', null, 'ferme', v_ferme, 'proposition', null);
  end if;

  -- La proposition est le devis de la période annuelle : elle repart aujourd'hui (règle simple du
  -- 28 novembre 2026, D5), moins la valeur non utilisée de la période en cours (R2). Un devis qui ne
  -- se chiffre pas ne propose rien, jamais zéro (R9).
  if v_prix is not null and v_ferme is null then
    v_devis := facturation.devis_de_periode(v_licence, 'annuel',
                 facturation.jour_de_la_plateforme_ou_null(),
                 jsonb_build_object('annuel', true, 'offre', v_courant.offre_code));
  end if;
  return jsonb_build_object(
    'en_cours', null,
    'ferme', v_ferme,
    'proposition', case when v_devis is null or v_devis ? 'rien' then null else jsonb_build_object(
      'offre', v_courant.offre_code,
      'du', v_devis -> 'periode' ->> 'du',
      'au', (v_devis -> 'periode' ->> 'au_exclu')::date - 1,
      'prix_mensuel_ht', v_prix,
      'mois_offerts', v_offerts,
      'montant_ht', v_devis -> 'ht',
      'deduction_ht', coalesce(v_devis -> 'deduction' -> 'vnu', to_jsonb(0)),
      'ttc', v_devis -> 'ttc') end);
end
$function$;

CREATE OR REPLACE FUNCTION facturation.entete_de_facture(p_facture uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f          record;
  e          record;
  r          plateforme.reglages_factures;
  v_exposant smallint;
  v_lettres  jsonb;
  v_avoir    jsonb;
begin
  -- Qui lit la facture lit son en-tête ; les autres ne savent pas qu'elle existe.
  select x.id, x.emise_le, x.devise into f
    from facturation.factures x
   where x.id = p_facture
     and ((select app.is_platform())
          or x.payeur_personne = (select auth.uid())
          or x.licence_id in (select l.id from facturation.licences l
                               where l.titulaire = (select auth.uid()))
          or x.payeur_tenant_id in (select app.member_orgs()));
  if f.id is null then
    raise exception 'refus.introuvable.facture' using errcode = 'no_data_found';
  end if;

  -- L'émetteur est celui du jour de l'émission : c'est lui qui a émis.
  select o.name, o.legal_id, o.adresse into e
    from facturation.emetteurs em
    join identity.organizations o on o.id = em.organisation_id
   where em.valide_des <= f.emise_le
   order by em.valide_des desc limit 1;

  -- Ce qu'on imprime de lui, et où le payer : le réglage en vigueur aujourd'hui.
  select x.* into r
    from plateforme.reglages_factures x
   where x.valide_des <= (select plateforme.jour_de_la_plateforme())
   order by x.valide_des desc, x.rang desc limit 1;

  select d.exposant into v_exposant from ref.devises d where d.code = f.devise;

  select jsonb_object_agg(u.langue, u.noms) into v_lettres
    from (select de.langue,
                 jsonb_object_agg(de.unite, jsonb_build_object(
                   'singulier', de.singulier, 'pluriel', de.pluriel,
                   'duel', de.duel, 'accusatif', de.accusatif)) as noms
            from (select distinct on (x.langue, x.unite) x.*
                    from ref.devises_ecrites x
                   where x.devise = f.devise
                     and x.valid_from <= f.emise_le
                     and (x.valid_to is null or x.valid_to >= f.emise_le)
                   order by x.langue, x.unite, x.valid_from desc) de
           group by de.langue) u;

  -- Un avoir dit la facture qu'il corrige, pourquoi, et le timbre que l'émetteur paie pour lui.
  select jsonb_build_object(
           'origine_numero', o.numero, 'origine_le', o.emise_le, 'raison', m.raison,
           'intitule', m.intitule, 'mention', m.mention, 'timbre_declare', m.timbre_declare::text)
    into v_avoir
    from facturation.avoirs_manuels m
    join facturation.factures o on o.id = m.origine_id
   where m.avoir_id = f.id;

  return jsonb_build_object(
    'avoir', v_avoir,
    'emetteur', case when e.name is null then null else jsonb_build_object(
      'nom', e.name,
      'matricule', e.legal_id,
      'adresse', coalesce(nullif(btrim(r.adresse), ''), e.adresse),
      'rne', r.rne,
      'site_web', r.site_web) end,
    'conditions_paiement', r.conditions_paiement,
    'banque', plateforme.banque_en_vigueur(),
    'exposant', v_exposant,
    'lettres', v_lettres);
end
$function$;

commit;
