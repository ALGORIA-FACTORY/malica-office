-- Un avoir important attend une seconde personne.
--
-- La demande d'avoir et sa validation par un autre opérateur existaient en base, sans écran : le réglage
-- était refusé. La tour choisit maintenant à partir de quel montant hors taxe un avoir attend un autre
-- opérateur (vide : jamais), lit les demandes dans « À traiter », et chacune se valide ou se refuse avec un
-- motif. Le montant se compte sur tout ce qui est crédité de la facture : deux petits avoirs ne le
-- contournent pas. Le réglage demande deux opérateurs, sans quoi personne ne pourrait valider.
--
-- REJEU (R11) : aucune horloge.

begin;

-- ----------------------------------------------------------------------------------- 1. Le réglage

alter table plateforme.reglages_avoirs
  drop constraint reglages_avoirs_double_validation_sans_ecran,
  drop column double_validation,
  add column seconde_personne_des numeric(38, 3)
    constraint reglages_avoirs_seconde_personne_positive check (seconde_personne_des >= 0);
comment on column plateforme.reglages_avoirs.seconde_personne_des is
  'À partir de ce montant hors taxe crédité sur une facture, un avoir attend un second opérateur. Vide : jamais.';

-- ----------------------------------------------------------------------------------- 2. Les demandes

alter table facturation.avoirs_demandes_validees add column motif text check (length(btrim(motif)) > 0);

create table facturation.avoirs_demandes_refusees (
  demande_id uuid primary key references facturation.avoirs_demandes(id),
  motif      text not null check (length(btrim(motif)) > 0),
  refuse_par uuid not null,
  refuse_le  timestamptz not null default now()
);
comment on table facturation.avoirs_demandes_refusees is
  'Une demande d''avoir refusée par un second opérateur, ou retirée par celui qui l''a faite : ajout seul.';
alter table facturation.avoirs_demandes_refusees enable row level security;
create policy avoirs_demandes_refusees_lire on facturation.avoirs_demandes_refusees
  for select to authenticated using ((select app.is_platform()));
create trigger avoirs_demandes_refusees_ne_se_reecrivent_pas
  before update or delete on facturation.avoirs_demandes_refusees
  for each row execute function app.deny_mutation();
grant select on facturation.avoirs_demandes_refusees to authenticated;

-- Une demande refusée se refait, pour la même raison : l'unicité se juge sur les demandes ouvertes.
alter table facturation.avoirs_demandes drop constraint avoirs_demandes_origine_id_motif_cle_key;
create index avoirs_demandes_origine_idx on facturation.avoirs_demandes (origine_id, motif_cle);

create view facturation.avoirs_demandes_ouvertes_v with (security_invoker = true) as
  select d.* from facturation.avoirs_demandes d
   where not exists (select 1 from facturation.avoirs_demandes_validees v where v.demande_id = d.id)
     and not exists (select 1 from facturation.avoirs_demandes_refusees n where n.demande_id = d.id);
revoke all on facturation.avoirs_demandes_ouvertes_v from public, anon, authenticated;

-- ----------------------------------------------------------------------------------- 3. Demander, valider, refuser

CREATE OR REPLACE FUNCTION facturation.avoir_chiffrer(p_facture uuid, p_raison text, p_montant_ht numeric, p_demande uuid, p_erreur boolean, p_suite text, p_arret_le date)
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
  v_rendu    numeric := 0;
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
                                    where v.demande_id = d.id)
                   and not exists (select 1 from facturation.avoirs_demandes_refusees n
                                    where n.demande_id = d.id)) then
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
  -- Une facture neuve ne remplace que toute la première.
  if p_suite = 'remplacee' and v_ht <> f.montant_ht::numeric then
    raise exception 'refus.remplacement.deja_credite' using errcode = 'check_violation';
  end if;
  -- Une correction demandée sur cette facture va jusqu'au bout, ou la tour la retire d'abord.
  if p_suite is distinct from 'remplacee'
     and exists (select 1 from facturation.demande_ouverte(f.licence_id) o
                  where o.devis -> 'remplacement' ->> 'facture' = f.id::text) then
    raise exception 'refus.avoir.correction_en_attente' using errcode = 'check_violation';
  end if;
  if v_en_cours and coalesce(p_suite not in ('arret', 'geste', 'remplacee'), true) then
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
  select x.timbre, x.rendu into v_timbre, v_rendu
    from facturation.timbres_de_l_avoir(f.id, r.timbre, v_apres = f.montant_ht::numeric, p_erreur) x;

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
    'timbre_rendu', v_rendu,
    'erreur', p_erreur, 'suite', case when v_en_cours or p_suite = 'remplacee' then p_suite end,
    'arret_le', case when v_en_cours and p_suite = 'arret' then p_arret_le end,
    'total', (v_credite = 0 and v_ht = f.montant_ht::numeric),
    'tenant', v_tenant, 'jour', v_jour, 'serie', r.serie, 'chiffres', r.chiffres,
    'intitule', r.intitule, 'mention', r.mention, 'double_validation', coalesce(v_apres >= r.seconde_personne_des, false),
    'mois_tva', case r.imputation_tva
                  when 'mois_de_la_facture' then date_trunc('month', f.emise_le::timestamptz)::date
                  else date_trunc('month', v_jour::timestamptz)::date end);
end
$function$;

CREATE OR REPLACE FUNCTION plateforme.avoir_emettre(p_facture uuid, p_raison text, p_montant_ht numeric DEFAULT NULL::numeric, p_erreur boolean DEFAULT NULL::boolean, p_suite text DEFAULT NULL::text, p_arret_le date DEFAULT NULL::date, p_correction jsonb DEFAULT NULL::jsonb)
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
  -- Deux avoirs de la même facture se décident l'un après l'autre : le second compte ce que le premier a
  -- crédité, et deux petits avoirs simultanés ne passent pas sous le montant.
  perform pg_advisory_xact_lock(hashtextextended('avoir-decide:' || p_facture::text, 0));
  if p_suite = 'remplacee' then
    if p_montant_ht is not null then
      raise exception 'refus.avoir.montant_invalide' using errcode = 'check_violation';
    end if;
    -- Ce qui empêche la facture neuve se dit avant ce qui empêcherait l'avoir.
    perform facturation.remplacement_chiffrer(p_facture, p_erreur, p_correction);
  end if;
  c := facturation.avoir_chiffrer(p_facture, p_raison, p_montant_ht, null, p_erreur, p_suite, p_arret_le);
  if not (c ->> 'double_validation')::boolean then
    if p_suite = 'remplacee' then
      return facturation.facture_remplacer(p_facture, p_raison, auth.uid(), null, null, p_erreur, p_correction);
    end if;
    return facturation.avoir_creer(p_facture, p_raison, p_montant_ht, auth.uid(), null, null,
                                   p_erreur, p_suite, p_arret_le);
  end if;
  -- La demande attend une seconde personne de la tour.
  insert into facturation.avoirs_demandes (origine_id, raison, motif_cle, montant_ht, demandee_par,
                                          erreur_de_la_plateforme, suite, arret_le, correction)
  values (p_facture, c ->> 'raison', c ->> 'motif_cle', (c ->> 'montant_ht')::numeric, auth.uid(),
          p_erreur, c ->> 'suite', (c ->> 'arret_le')::date, p_correction)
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

drop function plateforme.avoir_valider(uuid);
CREATE OR REPLACE FUNCTION plateforme.avoir_valider(p_demande uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d       facturation.avoirs_demandes;
  r       jsonb;
  v_motif text := nullif(btrim(coalesce(p_motif, '')), '');
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif is null then
    raise exception 'refus.motif.a_dire' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('avoir-demande:' || p_demande::text, 0));
  select x.* into d from facturation.avoirs_demandes x where x.id = p_demande;
  if d.id is null then
    raise exception 'refus.avoir.demande_introuvable' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from facturation.avoirs_demandes_validees v where v.demande_id = d.id) then
    raise exception 'refus.avoir.demande_deja_validee' using errcode = 'check_violation';
  end if;
  if exists (select 1 from facturation.avoirs_demandes_refusees n where n.demande_id = d.id) then
    raise exception 'refus.avoir.demande_deja_refusee' using errcode = 'check_violation';
  end if;
  if d.demandee_par = auth.uid() then
    raise exception 'refus.avoir.validation_par_un_autre' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('avoir-decide:' || d.origine_id::text, 0));
  -- Rechiffrée à la validation : si la facture a changé d'état depuis (un autre avoir), la
  -- demande échoue, nommément. Son propre motif ne la bloque pas.
  if d.suite = 'remplacee' then
    r := facturation.facture_remplacer(d.origine_id, d.raison, d.demandee_par, auth.uid(), d.id,
                                       d.erreur_de_la_plateforme, d.correction);
  else
    r := facturation.avoir_creer(d.origine_id, d.raison, d.montant_ht, d.demandee_par, auth.uid(),
                                 d.id, d.erreur_de_la_plateforme, d.suite, d.arret_le);
  end if;
  insert into facturation.avoirs_demandes_validees (demande_id, avoir_id, valide_par, motif)
  values (d.id, (r ->> 'avoir_id')::uuid, auth.uid(), v_motif);
  return r;
end
$function$;
revoke all on function plateforme.avoir_valider(uuid, text) from public, anon;
grant execute on function plateforme.avoir_valider(uuid, text) to authenticated;
comment on function plateforme.avoir_valider(uuid, text) is
  'Un second opérateur valide la demande d''avoir d''un autre : l''avoir est émis.';

create function plateforme.avoir_refuser(p_demande uuid, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  d       facturation.avoirs_demandes;
  v_motif text := nullif(btrim(coalesce(p_motif, '')), '');
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif is null then
    raise exception 'refus.motif.a_dire' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('avoir-demande:' || p_demande::text, 0));
  select x.* into d from facturation.avoirs_demandes x where x.id = p_demande;
  if d.id is null then
    raise exception 'refus.avoir.demande_introuvable' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from facturation.avoirs_demandes_validees v where v.demande_id = d.id) then
    raise exception 'refus.avoir.demande_deja_validee' using errcode = 'check_violation';
  end if;
  if exists (select 1 from facturation.avoirs_demandes_refusees n where n.demande_id = d.id) then
    raise exception 'refus.avoir.demande_deja_refusee' using errcode = 'check_violation';
  end if;
  insert into facturation.avoirs_demandes_refusees (demande_id, motif, refuse_par)
  values (d.id, v_motif, auth.uid());
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  select coalesce(f.payeur_tenant_id, facturation.societe_facturee(f.licence_id)), auth.uid(),
         'avoir.demande_refusee', 'facturation', 'avoirs_demandes', d.id,
         jsonb_build_object('origine', d.origine_id, 'motif', v_motif,
                            'retiree_par_son_auteur', d.demandee_par = auth.uid())
    from facturation.factures f where f.id = d.origine_id;
  return jsonb_build_object('demande_id', d.id);
end $function$;
revoke all on function plateforme.avoir_refuser(uuid, text) from public, anon;
grant execute on function plateforme.avoir_refuser(uuid, text) to authenticated;
comment on function plateforme.avoir_refuser(uuid, text) is
  'Un opérateur refuse une demande d''avoir, ou retire la sienne : rien n''est émis.';

-- ----------------------------------------------------------------------------------- 4. Lire

create function plateforme.avoirs_a_valider_lire()
returns table (demande_id uuid, facture text, societe text, raison text, suite text, arret_le date,
               demandee_par text, demandee_par_moi boolean)
language plpgsql
stable security definer
set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
    select d.id, f.numero, f.destinataire_nom, d.raison, d.suite, d.arret_le,
           coalesce(nullif(btrim(pr.display_name), ''), u.email)::text, d.demandee_par = auth.uid()
      from facturation.avoirs_demandes_ouvertes_v d
      join facturation.factures f on f.id = d.origine_id
      left join auth.users u on u.id = d.demandee_par
      left join identity.profiles pr on pr.user_id = d.demandee_par
     order by d.demandee_le, d.id;
end $function$;
revoke all on function plateforme.avoirs_a_valider_lire() from public, anon;
grant execute on function plateforme.avoirs_a_valider_lire() to authenticated;
comment on function plateforme.avoirs_a_valider_lire() is
  'Les demandes d''avoir ouvertes, avec ce qu''un second opérateur doit savoir pour trancher.';

create function plateforme.a_traiter_de_l_avoir_a_valider()
returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
               depuis timestamptz, cle_du_refus text, porte text)
language sql
stable security definer
set search_path to ''
as $function$
  select 'avoir_a_valider'::text, d.id, coalesce(f.payeur_tenant_id, facturation.societe_facturee(f.licence_id)),
         d.montant_ht::numeric, f.devise, d.demandee_le, null::text, 'plateforme.avoir_valider'::text
    from facturation.avoirs_demandes_ouvertes_v d
    join facturation.factures f on f.id = d.origine_id
$function$;
revoke all on function plateforme.a_traiter_de_l_avoir_a_valider() from public, anon, authenticated;
comment on function plateforme.a_traiter_de_l_avoir_a_valider() is
  'Les avoirs qui attendent un second opérateur, pour la liste « À traiter ».';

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
  union all
  select * from plateforme.a_traiter_de_la_facture_a_corriger()
  union all
  select * from plateforme.a_traiter_des_verifications()
  union all
  select * from plateforme.a_traiter_de_l_avoir_a_valider()
$function$;

-- ----------------------------------------------------------------------------------- 5. Régler

create function plateforme.seconde_personne_lire()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'des', (select r.seconde_personne_des::text from plateforme.reglages_avoirs r
             where r.valide_des <= facturation.jour_de_la_plateforme()
             order by r.valide_des desc, r.rang desc limit 1),
    'operateurs', (select count(*) from app.platform_operators));
end $function$;
revoke all on function plateforme.seconde_personne_lire() from public, anon;
grant execute on function plateforme.seconde_personne_lire() to authenticated;
comment on function plateforme.seconde_personne_lire() is
  'Le montant hors taxe à partir duquel un avoir attend un second opérateur, et combien ils sont.';

create function plateforme.seconde_personne_regler(p_des numeric, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_jour  date;
  v_motif text := nullif(btrim(coalesce(p_motif, '')), '');
  v_id    uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif is null then
    raise exception 'refus.motif.a_dire' using errcode = 'check_violation';
  end if;
  if p_des < 0 then
    raise exception 'refus.avoir.montant_invalide' using errcode = 'check_violation';
  end if;
  if p_des is not null and (select count(*) from app.platform_operators) < 2 then
    raise exception 'refus.avoir.un_seul_operateur' using errcode = 'check_violation';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  -- Une ligne de plus, datée : les autres valeurs restent celles du réglage en vigueur.
  insert into plateforme.reglages_avoirs
    (serie, chiffres, intitule, mention, timbre, imputation_tva, raison_min, seconde_personne_des,
     valide_des, motif, decide_par)
  select r.serie, r.chiffres, r.intitule, r.mention, r.timbre, r.imputation_tva, r.raison_min, p_des,
         v_jour, v_motif, auth.uid()
    from plateforme.reglages_avoirs r
   where r.valide_des <= v_jour order by r.valide_des desc, r.rang desc limit 1
  returning id into v_id;
  if v_id is null then
    raise exception 'refus.facturation.serie_absente' using errcode = 'no_data_found';
  end if;
  return plateforme.seconde_personne_lire();
end $function$;
revoke all on function plateforme.seconde_personne_regler(numeric, text) from public, anon;
grant execute on function plateforme.seconde_personne_regler(numeric, text) to authenticated;
comment on function plateforme.seconde_personne_regler(numeric, text) is
  'La tour choisit à partir de quel montant un avoir attend un second opérateur ; vide : jamais.';

commit;
