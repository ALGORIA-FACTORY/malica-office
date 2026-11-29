-- Un paiement reçu se constate d'abord ; ses effets suivent, et chaque effet qui échoue se dit et se
-- reprend (lot S1, audit des silences S01, S02, S03, S04, S20 ; règle R8 : aucun silence).
--
-- Cause. Le « payé » du prestataire est l'argent entré. Tout ce que la base en fait ensuite (ouvrir la
-- période, émettre la facture du relevé, de la recharge, encaisser une facture) tournait dans les
-- déclencheurs de l'événement : l'échec de l'un DÉFAISAIT le constat. Le client était débité, la base
-- n'en savait rien, et le prestataire relançait cinq fois puis se taisait. La seule exception, la
-- période d'une montée, était attrapée mais sans porte de reprise.
--
-- Ce que pose cette migration (l'ordre est celui de l'audit : constater d'abord, effets ensuite) :
--   1. chaque effet est une fonction `*_produire(événement)` ; le déclencheur l'appelle dans un
--      sous-bloc dont l'échec écrit `facturation.a_regulariser_inscrire` (clé nommée, audit, tour) et ne
--      défait jamais l'événement `paye` ; la porte de la tour appelle LA MÊME fonction ;
--   2. `plateforme.paiement_reprendre` produit l'effet une fois la cause réparée (une facture, un
--      encaissement, jamais deux), `paiement_rembourser` rend l'argent quand l'effet n'est plus
--      possible, `paiement_trancher_anomalie` décide d'un montant que le prestataire dit autre,
--      `paiement_constater` inscrit un argent encaissé chez le prestataire que rien n'a constaté ;
--   3. `paiement_inscrire` refuse le second paiement d'un relevé déjà réglé (R1), date ses audits au
--      locataire de repli (jamais « pas d'audit »), nomme un montant illisible ou une référence en
--      conflit ;
--   4. une ligne à régulariser dont l'argent est entièrement imputé ou rendu n'est plus à traiter.
--
-- Fonctions partagées touchées, au plus petit changement : `une_montee_payee_s_ouvre` (P1, son corps
-- passe dans `periode_payee_ouvrir` ; la branche « demande remplacée » est désormais dans le sous-bloc),
-- `un_releve_paye_se_facture` (P2), `une_facture_payee_s_encaisse`, `une_recharge_payee_se_facture`,
-- `avertir_du_paiement`, `paiement_inscrire` (B, reprise par S1). Aucune règle de montant ne change.

begin;

-- ---------------------------------------------------------------- 1. le vocabulaire
insert into facturation.effets_a_regulariser (code, porte) values
  ('demande_a_poser', 'plateforme.demande_reposer');

-- Une clé de refus sans son argument, ou une clé générique : jamais un texte d'exception brut dans une
-- table ni dans l'audit (un message de PostgreSQL peut porter une valeur de tiers).
create function facturation.cle_du_refus(p_message text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case when split_part(coalesce(p_message, ''), '?', 1) ~ '^refus\.[a-z0-9_]+(\.[a-z0-9_]+)+$'
              then split_part(p_message, '?', 1)
              else 'refus.regularisation.cause_inconnue' end
$function$;
grant execute on function facturation.cle_du_refus(text) to public;

-- Le locataire de l'audit d'un paiement : le payeur, sinon la société facturée, sinon la plateforme.
-- Jamais « pas d'audit » (audit des silences S20) ; null seulement si rien ne désigne personne.
create function facturation.locataire_d_audit(p_payeur uuid, p_licence uuid)
 returns uuid
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select coalesce(p_payeur, facturation.societe_facturee(p_licence),
                  plateforme.organisation_de_la_plateforme())
$function$;
revoke all on function facturation.locataire_d_audit(uuid, uuid) from public, anon, authenticated;

-- Ce qu'il reste d'un paiement : reçu, moins ce qui est imputé à une facture, moins ce qui est rendu.
create function facturation.paiement_reste(p_paiement uuid)
 returns numeric
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select p.montant_ttc::numeric
         - coalesce((select sum(en.montant)
                       from facturation.paiement_imputations i
                       join facturation.encaissements en on en.id = i.encaissement_id
                      where i.paiement_id = p.id), 0)
         - facturation.rembourse_sur(p.id, null)
    from facturation.paiements_en_ligne p
   where p.id = p_paiement
$function$;
revoke all on function facturation.paiement_reste(uuid) from public, anon, authenticated;

-- « Ouvert » : sans clôture, et, pour un effet qui produit une facture, tant que l'argent n'est pas
-- entièrement imputé ou rendu (un solde consommé par la période suivante règle le dossier de lui-même).
-- Une anomalie du prestataire ne se règle que par une décision nommée.
create or replace view facturation.paiements_a_regulariser_ouverts_v with (security_invoker = true) as
  select r.id as ligne_id,
         r.paiement_id,
         r.effet,
         e.porte,
         r.cle,
         r.detail,
         r.constate_le as depuis,
         coalesce(p.payeur_tenant_id, facturation.societe_facturee(p.licence_id)) as societe,
         p.montant_ttc as montant,
         p.devise
    from facturation.paiements_a_regulariser r
    join facturation.effets_a_regulariser e on e.code = r.effet
    join facturation.paiements_en_ligne p on p.id = r.paiement_id
   where not exists (select 1 from facturation.paiements_regularises c
                      where c.a_regulariser_id = r.id)
     and (r.effet = 'anomalie_prestataire' or facturation.paiement_reste(r.paiement_id) > 0);

-- La demande d'une montée est périmée quand une autre l'a suivie ou qu'elle a été retirée.
create function facturation.demande_perimee(p_demande uuid)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select exists (select 1 from facturation.montees_demandees d
                   join facturation.montees_demandees s on s.licence_id = d.licence_id
                                                       and s.cree_le > d.cree_le
                  where d.id = p_demande)
         or exists (select 1 from facturation.demandes_retirees r where r.demande_id = p_demande)
$function$;
revoke all on function facturation.demande_perimee(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. les effets, un à un
-- 2.1 La période d'une montée payée (corps de l'ancien déclencheur, sans son attrapage).
create function facturation.periode_payee_ouvrir(e facturation.paiement_evenements)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  d        facturation.montees_demandees;
  p        facturation.paiements_en_ligne;
  v_rendu  text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_jour   date;
  v_ouvert uuid;
begin
  select x.* into p from facturation.paiements_en_ligne x
   where x.id = e.paiement_id and x.objet = 'montee_demandee';
  if p.id is null then
    return;
  end if;
  select m.* into d from facturation.montees_demandees m where m.id = p.montee_demandee_id;
  v_jour := greatest((now() at time zone plateforme.fuseau_de_la_plateforme())::date, d.le);

  -- Une demande retirée ou remplacée depuis, payée quand même : l'argent n'ouvre rien à un montant
  -- périmé. Il devient un solde créditeur (la tour le voit), et ce qui est dû se rechiffre avec lui.
  if facturation.demande_perimee(d.id) then
    insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, 'demande_remplacee')
    on conflict (montee_id) do nothing;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (d.par_societe, d.demande_par, 'paiement.trop_percu', 'facturation',
            'paiements_en_ligne', p.id,
            jsonb_build_object('motif', 'demande_remplacee', 'reference', e.reference,
                               'trop_percu', p.montant_ttc));
    perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
    perform facturation.du_a_payer(d.licence_id, v_jour, d.demande_par);
    perform set_config('request.jwt.claim.sub', v_rendu, true);
    return;
  end if;

  perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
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
                     e.prestataire || ' ' || coalesce(e.reference, p.id::text), true);
  perform facturation.periode_ouvrir(d.licence_id, d.devis, p.id, v_jour, d.demande_par);
  perform set_config('malica.paye_d_abord_le', '', true);
  perform set_config('malica.reference_du_paiement', '', true);
  select c.id into v_ouvert from facturation.forfait_courant_v c where c.licence_id = d.licence_id;
  -- Reprise d'une ouverture refusée : la ligne du refus reste (ajout seul), la période dit le vrai.
  insert into facturation.montees_ouvertes (montee_id, forfait_id) values (d.id, v_ouvert)
  on conflict (montee_id) do nothing;
  perform set_config('request.jwt.claim.sub', v_rendu, true);
end
$function$;
revoke all on function facturation.periode_payee_ouvrir(facturation.paiement_evenements)
  from public, anon, authenticated;

create or replace function facturation.une_montee_payee_s_ouvre()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  d     facturation.montees_demandees;
  p     facturation.paiements_en_ligne;
  v_cle text;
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
  begin
    perform facturation.periode_payee_ouvrir(new);
  exception when others then
    -- Le constat de l'argent ne se défait jamais : l'échec se nomme, s'écrit à l'audit, se lit dans la
    -- tour, et `paiement_reprendre` (ou `demande_reposer` quand c'est le rechiffrage d'une demande
    -- remplacée qui échoue) le reprend. L'argent reste un solde créditeur d'ici là.
    v_cle := facturation.cle_du_refus(sqlerrm);
    insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, v_cle);
    perform facturation.a_regulariser_inscrire(
      p.id,
      case when facturation.demande_perimee(d.id) then 'demande_a_poser' else 'periode' end,
      v_cle, jsonb_build_object('demande', d.id, 'etat', sqlstate));
  end;
  return new;
end
$function$;

-- 2.2 La facture d'un relevé de cabinet payé (corps de l'ancien déclencheur de P2).
create function facturation.releve_paye_produire(e facturation.paiement_evenements)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  p     facturation.paiements_en_ligne;
  v_ref text;
begin
  if e.etat <> 'paye' then
    return;
  end if;
  select * into p from facturation.paiements_en_ligne where id = e.paiement_id;
  if p.objet <> 'releve'
     or not exists (select 1 from facturation.prestataires_paiement pp
                     where pp.code = e.prestataire and pp.fait_entrer_argent)
     or exists (select 1 from facturation.paiement_imputations i where i.paiement_id = p.id) then
    return;
  end if;
  v_ref := coalesce(e.reference, p.id::text);
  if facturation.facture_du_releve(
       p.releve_id,
       greatest((now() at time zone plateforme.fuseau_de_la_plateforme())::date, e.le::date),
       e.le::date, facturation.moyen_encaissement_du_paiement(p.id),
       e.prestataire || ' ' || v_ref, p.id, p.cree_par) is null then
    -- Le relevé était déjà réglé (un virement inscrit entre-temps) : l'argent est gardé, la
    -- tour le voit et le rembourse.
    insert into facturation.paiements_en_double
      (paiement_id, payeur_tenant_id, prestataire, reference, montant, devise)
    values (p.id, p.payeur_tenant_id, e.prestataire, v_ref, p.montant_ttc, p.devise)
    on conflict (prestataire, reference) do nothing;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (p.payeur_tenant_id, p.cree_par, 'paiement.trop_percu', 'facturation',
            'paiements_en_ligne', p.id,
            jsonb_build_object('motif', 'releve_deja_regle', 'reference', v_ref,
                               'trop_percu', p.montant_ttc));
  end if;
end
$function$;
revoke all on function facturation.releve_paye_produire(facturation.paiement_evenements)
  from public, anon, authenticated;

create or replace function facturation.un_releve_paye_se_facture()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if new.etat <> 'paye' then
    return new;
  end if;
  begin
    perform facturation.releve_paye_produire(new);
  exception when others then
    perform facturation.a_regulariser_inscrire(
      new.paiement_id, 'releve', facturation.cle_du_refus(sqlerrm),
      jsonb_build_object('etat', sqlstate));
  end;
  return new;
end
$function$;

-- 2.3 L'encaissement d'une facture payée en ligne.
create function facturation.facture_payee_produire(e facturation.paiement_evenements)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  p       facturation.paiements_en_ligne;
  v_enc   uuid;
  v_lic   uuid;
  v_reste numeric;
  v_tenant uuid;
begin
  if e.etat <> 'paye' then
    return;
  end if;
  select * into p from facturation.paiements_en_ligne where id = e.paiement_id;
  if p.objet <> 'facture'
     or not exists (select 1 from facturation.prestataires_paiement pp
                     where pp.code = e.prestataire and pp.fait_entrer_argent)
     or exists (select 1 from facturation.paiement_imputations i where i.paiement_id = p.id) then
    return;
  end if;

  select x.reste_du into v_reste from facturation.encours_v x where x.facture_id = p.facture_id;

  -- L'argent est entré : il s'inscrit pour ce qu'il est.
  insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le)
  values (p.facture_id, p.montant_ttc, facturation.moyen_encaissement_du_paiement(p.id),
          e.prestataire || ' ' || coalesce(e.reference, p.id::text), e.le::date)
  returning id into v_enc;
  insert into facturation.paiement_imputations (paiement_id, encaissement_id)
  values (p.id, v_enc);

  -- Plus que le reste dû (un encaissement saisi pendant que la page de carte était
  -- ouverte) : la différence est due au client, et la tour la voit au journal.
  if v_reste is not null and p.montant_ttc > v_reste then
    v_tenant := facturation.locataire_d_audit(p.payeur_tenant_id, p.licence_id);
    if v_tenant is not null then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (v_tenant, auth.uid(), 'paiement.trop_percu', 'facturation', 'paiements_en_ligne', p.id,
              jsonb_build_object('facture_id', p.facture_id, 'encaisse', p.montant_ttc,
                                 'reste_du_avant', greatest(v_reste, 0),
                                 'trop_percu', p.montant_ttc - greatest(v_reste, 0),
                                 'devise', p.devise, 'prestataire', e.prestataire,
                                 'reference', e.reference));
    end if;
  end if;

  -- Les licences que la facture couvre : la sienne, ou celles de ses lignes.
  for v_lic in
    select f.licence_id from facturation.factures f
     where f.id = p.facture_id and f.licence_id is not null
    union
    select fl.licence_id from facturation.facture_lignes fl
     where fl.facture_id = p.facture_id and fl.licence_id is not null
  loop
    if exists (select 1 from facturation.licences l
                where l.id = v_lic and l.statut = 'suspendue' and l.motif_suspension = 'impaye')
       and not facturation.licence_a_un_retard(v_lic) then
      update facturation.licences
         set statut = 'active', suspendue_le = null, motif_suspension = null, updated_at = now()
       where id = v_lic;
      insert into plateforme.interventions (licence_id, acte, motif, valeur_text)
      values (v_lic, 'reprise',
              'Reprise automatique : plus aucune facture en retard après le paiement en ligne',
              p.libelle);
    end if;
  end loop;
end
$function$;
revoke all on function facturation.facture_payee_produire(facturation.paiement_evenements)
  from public, anon, authenticated;

create or replace function facturation.une_facture_payee_s_encaisse()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if new.etat <> 'paye' then
    return new;
  end if;
  begin
    perform facturation.facture_payee_produire(new);
  exception when others then
    perform facturation.a_regulariser_inscrire(
      new.paiement_id, 'facture', facturation.cle_du_refus(sqlerrm),
      jsonb_build_object('etat', sqlstate));
  end;
  return new;
end
$function$;

-- 2.4 La facture d'une recharge payée.
create function facturation.recharge_payee_produire(e facturation.paiement_evenements)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if e.etat = 'paye'
     and exists (select 1 from facturation.paiements_en_ligne x
                  where x.id = e.paiement_id and x.objet = 'recharge')
     and exists (select 1 from facturation.prestataires_paiement pp
                  where pp.code = e.prestataire and pp.fait_entrer_argent) then
    perform facturation.facture_de_recharge(
      e.paiement_id,
      greatest((now() at time zone plateforme.fuseau_de_la_plateforme())::date, e.le::date),
      e.prestataire || ' ' || coalesce(e.reference, e.paiement_id::text));
  end if;
end
$function$;
revoke all on function facturation.recharge_payee_produire(facturation.paiement_evenements)
  from public, anon, authenticated;

create or replace function facturation.une_recharge_payee_se_facture()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  begin
    perform facturation.recharge_payee_produire(new);
  exception when others then
    perform facturation.a_regulariser_inscrire(
      new.paiement_id, 'recharge', facturation.cle_du_refus(sqlerrm),
      jsonb_build_object('etat', sqlstate));
  end;
  return new;
end
$function$;

-- 2.5 Le courriel du reçu : son échec ne défait jamais l'argent reçu, et se dit.
create or replace function facturation.avertir_du_paiement()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  p          facturation.paiements_en_ligne;
  v_tenant   uuid;
  v_exposant smallint;
begin
  if new.etat <> 'paye'
     or not exists (select 1 from facturation.prestataires_paiement pp
                     where pp.code = new.prestataire and pp.fait_entrer_argent) then
    return new;
  end if;
  select * into p from facturation.paiements_en_ligne where id = new.paiement_id;
  -- La PME dont le paiement a fait naître sa facture, réglée en entier : le courriel de la
  -- facture est son reçu. Un seul courriel par paiement.
  if (p.payeur_tenant_id is null and p.objet in ('montee_demandee', 'recharge')
      or p.objet = 'releve')
     and p.montant_ttc <= coalesce((select sum(en.montant)
                                      from facturation.paiement_imputations i
                                      join facturation.encaissements en on en.id = i.encaissement_id
                                     where i.paiement_id = p.id), 0) then
    return new;
  end if;
  v_tenant := facturation.locataire_d_audit(p.payeur_tenant_id, p.licence_id);
  begin
    select d.exposant into v_exposant from ref.devises d where d.code = p.devise;
    perform notif.emettre(
      v_tenant,
      -- La comptabilité qui paie la facture de ses clients : son bouton mène à SA facturation.
      case when p.payeur_tenant_id is not null then 'paiement.recu.cabinet' else 'paiement.recu' end,
      jsonb_build_object(
        'paiement_id', p.id,
        'objet',       p.libelle,
        'ttc',         to_char(p.montant_ttc, 'FM999G999G990'
                         || case when coalesce(v_exposant, 0) > 0
                                 then 'D' || repeat('0', v_exposant) else '' end),
        'devise',      p.devise,
        'reference',   coalesce(new.reference, p.id::text),
        'le',          to_char(new.le, 'DD/MM/YYYY')),
      p.cree_par,
      'paiement:' || p.id::text);
  exception when others then
    -- Le reçu n'a pas pu partir : l'argent reste constaté, et l'échec est écrit (jamais un silence).
    if v_tenant is not null then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (v_tenant, auth.uid(), 'notification.en_echec', 'facturation', 'paiements_en_ligne', p.id,
              jsonb_build_object('code', 'paiement.recu', 'cle', facturation.cle_du_refus(sqlerrm),
                                 'etat', sqlstate));
    end if;
  end;
  return new;
end
$function$;

-- ---------------------------------------------------------------- 3. paiement_inscrire
create or replace function public.paiement_inscrire(p_paiement uuid, p_etat text, p_prestataire text, p_reference text DEFAULT NULL::text, p_lien text DEFAULT NULL::text, p_detail jsonb DEFAULT '{}'::jsonb, p_moyen text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_payeur  uuid;
  v_presta  facturation.prestataires_paiement;
  v_attendu numeric;
  v_tenant  uuid;
  v_double  uuid;
  v_echelle numeric;
begin
  select p.licence_id, p.payeur_tenant_id into v_licence, v_payeur
    from facturation.paiements_en_ligne p where p.id = p_paiement;
  -- Le payeur, ou la tour quand elle constate un paiement par sa porte (`paiement_constater`) : jamais
  -- un opérateur par la porte générique.
  if not found or not (facturation.peut_payer(v_licence, v_payeur)
                       or (app.is_platform()
                           and coalesce(current_setting('malica.constat_par_la_tour', true), '') = 'oui')) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  select * into v_presta from facturation.prestataires_paiement where code = p_prestataire;
  if not found or not v_presta.ouvre_le_paiement then
    raise exception 'refus.paiement.prestataire_inconnu' using errcode = 'check_violation';
  end if;
  -- Un prestataire qui ne fait entrer aucun argent n'est admis que si l'API l'a
  -- déclaré pour la transaction, ce qu'elle ne fait que si la tour l'a ouvert.
  if not v_presta.fait_entrer_argent
     and coalesce(current_setting('malica.paiement_simulateur', true), '') <> 'oui' then
    raise exception 'refus.paiement.simulateur_ferme' using errcode = '42501';
  end if;
  -- Le lien se crée pour un moyen choisi, actif, que ce prestataire accepte, et
  -- vers sa propre page.
  if p_etat = 'lien_cree' then
    -- Une demande remplacée par une autre ne se paie plus : l'API le refuse déjà à la création
    -- du lien, la base le dit aussi (recette du 28 novembre 2026, T07). Un lien déjà ouvert
    -- garde sa page chez le prestataire ; l'argent qui en vient ne se refuse pas.
    if exists (select 1 from facturation.paiements_en_ligne_v v
                where v.paiement_id = p_paiement and v.etat = 'remplace') then
      raise exception 'refus.paiement.remplace' using errcode = 'check_violation';
    end if;
    -- Un relevé de cabinet réglé ne se paie pas une seconde fois : R1, un paiement = une facture. Le
    -- refus est nommé ; l'API en garde la trace (`paiement_second_refus`). L'argent d'un lien déjà
    -- ouvert avant le premier paiement, lui, se constate plus bas, jamais refusé.
    if exists (select 1 from facturation.paiements_en_ligne x
                where x.id = p_paiement and x.objet = 'releve')
       and exists (select 1 from facturation.paiement_evenements e
                    where e.paiement_id = p_paiement and e.etat = 'paye') then
      raise exception 'refus.paiement.deja_regle' using errcode = 'check_violation';
    end if;
    -- Pas de page de paiement sans les CGV acceptées pour CE paiement (CGV, art. 2 :
    -- « le client les accepte en cochant la case prévue avant de payer »).
    if not exists (select 1 from facturation.acceptations_cgv a where a.paiement_id = p_paiement) then
      raise exception 'refus.cgv.non_acceptees' using errcode = 'check_violation';
    end if;
    if not facturation.moyen_admis(p_moyen, p_prestataire) then
      raise exception 'refus.paiement.moyen_indisponible' using errcode = 'check_violation';
    end if;
    if p_reference is null or p_lien is null then
      raise exception 'refus.saisie.mal_formee' using errcode = '22023';
    end if;
    if v_presta.fait_entrer_argent and not exists (
         select 1 from facturation.hotes_par_prestataire h
          where h.prestataire = p_prestataire and h.usage = 'page'
            and h.hote = facturation.hote_de(p_lien)) then
      raise exception 'refus.paiement.hote_non_autorise' using errcode = 'check_violation';
    end if;
  end if;
  -- « Payé » ou « refusé » se constate sur une référence que CE prestataire a
  -- rendue pour CE paiement — quel que soit le prestataire en vigueur aujourd'hui :
  -- un changement de réglage ne rend pas orphelin un lien déjà payé. Un simulateur
  -- ouvert après coup ne solde donc pas un lien parti chez un prestataire réel.
  if p_etat in ('paye', 'refuse') and not exists (
       select 1 from facturation.paiement_evenements e
        where e.paiement_id = p_paiement and e.etat = 'lien_cree'
          and e.prestataire = p_prestataire
          and e.reference is not distinct from p_reference) then
    raise exception 'refus.paiement.prestataire_du_lien' using errcode = 'check_violation';
  end if;
  if p_etat = 'paye' and exists (select 1 from facturation.paiement_evenements e
                                  where e.paiement_id = p_paiement and e.etat = 'paye') then
    -- Déjà constaté : on ne le compte pas deux fois, on le rend. Mais un SECOND lien payé
    -- (une autre référence, de l'argent réel) a débité le client deux fois : il se trace en
    -- trop-perçu à rembourser, jamais en silence (revue du 25 novembre 2026, 8.3).
    if v_presta.fait_entrer_argent
       and not exists (select 1 from facturation.paiement_evenements e
                        where e.paiement_id = p_paiement and e.etat = 'paye'
                          and e.reference is not distinct from p_reference)
       and not exists (select 1 from audit.event_log a
                        where a.action = 'paiement.trop_percu' and a.object_id = p_paiement
                          and a.payload ->> 'reference' is not distinct from p_reference) then
      -- L'argent est là : il devient un solde créditeur du payeur (appliqué à sa facture
      -- suivante, ou remboursé), au montant que le prestataire dit avoir encaissé.
      if coalesce(p_detail ->> 'unites_encaissees', '') ~ '^[0-9]+$' then
        select power(10::numeric, d.exposant) into v_echelle
          from facturation.paiements_en_ligne p
          join ref.devises d on d.code = p.devise
         where p.id = p_paiement;
        insert into facturation.paiements_en_double
          (paiement_id, licence_id, payeur_tenant_id, prestataire, reference, montant, devise)
        select p.id, case when p.payeur_tenant_id is null then p.licence_id end,
               p.payeur_tenant_id, p_prestataire, p_reference,
               (p_detail ->> 'unites_encaissees')::numeric / v_echelle, p.devise
          from facturation.paiements_en_ligne p
         where p.id = p_paiement
        on conflict (prestataire, reference) do nothing
        returning id into v_double;
        -- La même référence revenue avec un autre montant n'est pas un rejeu : elle se dit.
        if v_double is null and exists (
             select 1 from facturation.paiements_en_double x
              where x.prestataire = p_prestataire and x.reference = p_reference
                and x.montant is distinct from (p_detail ->> 'unites_encaissees')::numeric / v_echelle) then
          perform facturation.a_regulariser_inscrire(
            p_paiement, 'anomalie_prestataire', 'refus.paiement.reference_en_conflit',
            jsonb_build_object('prestataire', p_prestataire, 'reference', p_reference,
                               'unites_encaissees', p_detail -> 'unites_encaissees'));
        end if;
      else
        -- L'argent est là mais le prestataire n'a pas dit combien : aucun solde ne se devine.
        perform facturation.a_regulariser_inscrire(
          p_paiement, 'anomalie_prestataire', 'refus.paiement.unites_illisibles',
          jsonb_build_object('prestataire', p_prestataire, 'reference', p_reference));
      end if;
      v_tenant := facturation.locataire_d_audit(v_payeur, v_licence);
      if v_tenant is not null then
        insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                     object_id, payload)
        values (v_tenant, auth.uid(), 'paiement.trop_percu', 'facturation',
                'paiements_en_ligne', p_paiement,
                jsonb_build_object('motif', 'double_paiement', 'prestataire', p_prestataire,
                                   'reference', p_reference,
                                   'unites_encaissees', p_detail ->> 'unites_encaissees'));
      end if;
    end if;
    return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = p_paiement);
  end if;
  -- Un argent réel se constate au montant du paiement, en unités de sa devise
  -- (le millime du dinar), tel que le prestataire dit l'avoir encaissé.
  if p_etat = 'paye' and v_presta.fait_entrer_argent then
    select p.montant_ttc * power(10::numeric, d.exposant) into v_attendu
      from facturation.paiements_en_ligne p
      join ref.devises d on d.code = p.devise
     where p.id = p_paiement;
    if coalesce(p_detail ->> 'unites_encaissees', '') !~ '^[0-9]+$'
       or (p_detail ->> 'unites_encaissees')::numeric <> v_attendu then
      raise exception 'refus.paiement.montant_different' using errcode = 'check_violation';
    end if;
  end if;

  insert into facturation.paiement_evenements
    (paiement_id, etat, prestataire, reference, lien, detail, moyen)
  values (p_paiement, p_etat, p_prestataire, p_reference, p_lien, coalesce(p_detail, '{}'::jsonb),
          case when p_etat = 'lien_cree' then p_moyen end);

  if p_etat = 'paye' then
    v_tenant := facturation.locataire_d_audit(v_payeur, v_licence);
    if v_tenant is not null then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (v_tenant, auth.uid(), 'paiement.recu', 'facturation', 'paiements_en_ligne', p_paiement,
              jsonb_build_object('prestataire', p_prestataire, 'reference', p_reference));
    end if;
  end if;

  return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = p_paiement);
end
$function$;

-- ---------------------------------------------------------------- 4. les portes de la tour
-- 4.1 Reprendre : produire l'effet que l'échec a laissé, une fois la cause réparée.
create function plateforme.paiement_reprendre(p_paiement uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  p        facturation.paiements_en_ligne;
  e        facturation.paiement_evenements;
  v_effets text[];
  v_effet  text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into p from facturation.paiements_en_ligne x where x.id = p_paiement;
  if p.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  -- Un seul geste à la fois par paiement : deux opérateurs ne produisent pas deux factures.
  perform pg_advisory_xact_lock(hashtextextended('reprise:' || p_paiement::text, 0));

  select array_agg(distinct v.effet order by v.effet) into v_effets
    from facturation.paiements_a_regulariser_ouverts_v v
   where v.paiement_id = p_paiement and v.effet in ('periode', 'releve', 'recharge', 'facture');
  if v_effets is null then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  -- Un effet ne se reprend que d'un argent réellement reçu : sinon il n'y a rien à produire.
  select ev.* into e
    from facturation.paiement_evenements ev
    join facturation.prestataires_paiement pp on pp.code = ev.prestataire and pp.fait_entrer_argent
   where ev.paiement_id = p_paiement and ev.etat = 'paye';
  if e.id is null then
    raise exception 'refus.reprise.pas_d_argent_recu' using errcode = 'check_violation';
  end if;

  foreach v_effet in array v_effets loop
    if v_effet = 'periode' then
      -- Le devis payé n'est plus celui de la licence : il ne rouvre rien. L'argent se rend.
      if facturation.demande_perimee(p.montee_demandee_id) then
        raise exception 'refus.periode.devis_obsolete' using errcode = 'check_violation';
      end if;
      perform facturation.periode_payee_ouvrir(e);
    elsif v_effet = 'releve' then
      perform facturation.releve_paye_produire(e);
    elsif v_effet = 'recharge' then
      perform facturation.recharge_payee_produire(e);
    else
      perform facturation.facture_payee_produire(e);
    end if;
    perform facturation.a_regulariser_clore(p_paiement, v_effet, 'repris', v_motif);
  end loop;
  return jsonb_build_object('paiement', p_paiement, 'effet', v_effets[1], 'effets', to_jsonb(v_effets));
end
$function$;
revoke all on function plateforme.paiement_reprendre(uuid, text) from public, anon;
grant execute on function plateforme.paiement_reprendre(uuid, text) to authenticated;

-- 4.2 Rembourser : l'effet n'est plus possible, l'argent reçu se rend, une seule fois.
create function plateforme.paiement_rembourser(p_paiement uuid, p_reference text, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_ref     text := btrim(coalesce(p_reference, ''));
  p         facturation.paiements_en_ligne;
  v_effets  text[];
  v_effet   text;
  v_reste   numeric;
  v_tenant  uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or v_ref = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into p from facturation.paiements_en_ligne x where x.id = p_paiement;
  if p.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('reprise:' || p_paiement::text, 0));

  select array_agg(distinct v.effet order by v.effet) into v_effets
    from facturation.paiements_a_regulariser_ouverts_v v
   where v.paiement_id = p_paiement and v.effet <> 'anomalie_prestataire';
  if v_effets is null then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from facturation.paiement_evenements ev
                   join facturation.prestataires_paiement pp on pp.code = ev.prestataire
                                                            and pp.fait_entrer_argent
                  where ev.paiement_id = p_paiement and ev.etat = 'paye') then
    raise exception 'refus.reprise.pas_d_argent_recu' using errcode = 'check_violation';
  end if;
  v_reste := facturation.paiement_reste(p_paiement);
  if v_reste <= 0 then
    raise exception 'refus.solde.aucun' using errcode = 'check_violation';
  end if;

  insert into facturation.remboursements (paiement_id, montant, devise, reference, motif, saisi_par)
  values (p_paiement, v_reste, p.devise, v_ref, v_motif, auth.uid());
  foreach v_effet in array v_effets loop
    perform facturation.a_regulariser_clore(p_paiement, v_effet, 'rembourse', v_motif);
  end loop;

  v_tenant := facturation.locataire_d_audit(p.payeur_tenant_id, p.licence_id);
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'solde.rembourse', 'facturation', 'remboursements', p_paiement,
            jsonb_build_object('montant', v_reste, 'devise', p.devise, 'reference', v_ref,
                               'motif', v_motif, 'paiement', p_paiement));
  end if;
  return jsonb_build_object('paiement', p_paiement, 'montant', v_reste, 'devise', p.devise);
end
$function$;
revoke all on function plateforme.paiement_rembourser(uuid, text, text) from public, anon;
grant execute on function plateforme.paiement_rembourser(uuid, text, text) to authenticated;

-- 4.3 Trancher l'anomalie : le prestataire dit un autre montant, ou un autre paiement.
-- `mettre_en_solde` : l'argent que le prestataire dit avoir encaissé devient un solde créditeur du
-- payeur (imputé à sa période suivante, ou rendu). `rembourser` : le solde naît et se rend aussitôt.
create function plateforme.paiement_trancher_anomalie(
  p_paiement uuid, p_decision text, p_motif text, p_reference text default null,
  p_unites bigint default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_ref     text := btrim(coalesce(p_reference, ''));
  p         facturation.paiements_en_ligne;
  l         record;
  v_unites  numeric;
  v_echelle numeric;
  v_montant numeric;
  v_presta  text;
  v_recu    text;
  v_double  uuid;
  v_tenant  uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or (p_decision = 'rembourser' and v_ref = '') then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if p_decision not in ('mettre_en_solde', 'rembourser') then
    raise exception 'refus.anomalie.decision_inconnue' using errcode = 'check_violation';
  end if;
  select x.* into p from facturation.paiements_en_ligne x where x.id = p_paiement;
  if p.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('reprise:' || p_paiement::text, 0));

  select v.* into l from facturation.paiements_a_regulariser_ouverts_v v
   where v.paiement_id = p_paiement and v.effet = 'anomalie_prestataire'
   order by v.depuis, v.ligne_id limit 1;
  if l.ligne_id is null then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  v_presta := l.detail ->> 'prestataire';
  v_recu := l.detail ->> 'reference';
  -- Le montant dit par le prestataire ; à défaut, celui que l'opérateur a lu chez lui et signe ici.
  v_unites := coalesce(p_unites::numeric,
                       case when coalesce(l.detail ->> 'unites_encaissees', '') ~ '^[0-9]+$'
                            then (l.detail ->> 'unites_encaissees')::numeric end);
  if v_unites is null or v_unites <= 0 then
    raise exception 'refus.paiement.unites_illisibles' using errcode = 'check_violation';
  end if;
  if coalesce(v_presta, '') = '' or coalesce(v_recu, '') = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select power(10::numeric, d.exposant) into v_echelle from ref.devises d where d.code = p.devise;
  v_montant := v_unites / v_echelle;

  insert into facturation.paiements_en_double
    (paiement_id, licence_id, payeur_tenant_id, prestataire, reference, montant, devise)
  values (p.id, case when p.payeur_tenant_id is null then p.licence_id end, p.payeur_tenant_id,
          v_presta, v_recu, v_montant, p.devise)
  on conflict (prestataire, reference) do nothing
  returning id into v_double;
  if v_double is null then
    raise exception 'refus.paiement.reference_deja_constatee' using errcode = 'check_violation';
  end if;
  if p_decision = 'rembourser' then
    insert into facturation.remboursements (double_id, montant, devise, reference, motif, saisi_par)
    values (v_double, v_montant, p.devise, v_ref, v_motif, auth.uid());
  end if;
  perform facturation.a_regulariser_clore(
    p_paiement, 'anomalie_prestataire',
    case when p_decision = 'rembourser' then 'rembourse' else 'repris' end, v_motif);

  v_tenant := facturation.locataire_d_audit(p.payeur_tenant_id, p.licence_id);
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'paiement.anomalie_tranchee', 'facturation', 'paiements_en_double',
            v_double,
            jsonb_build_object('paiement', p_paiement, 'decision', p_decision, 'montant', v_montant,
                               'devise', p.devise, 'motif', v_motif));
  end if;
  return jsonb_build_object('paiement', p_paiement, 'decision', p_decision, 'montant', v_montant,
                            'devise', p.devise);
end
$function$;
revoke all on function plateforme.paiement_trancher_anomalie(uuid, text, text, text, bigint)
  from public, anon;
grant execute on function plateforme.paiement_trancher_anomalie(uuid, text, text, text, bigint)
  to authenticated;

-- 4.4 Constater : l'argent est encaissé chez le prestataire, aucune notification ne l'a constaté.
-- Même chemin que le client et l'API (`paiement_inscrire`), signé de l'opérateur, motivé.
create function plateforme.paiement_constater(
  p_paiement uuid, p_reference text, p_unites bigint, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  v_ref    text := btrim(coalesce(p_reference, ''));
  p        facturation.paiements_en_ligne;
  v_presta text;
  v_tenant uuid;
  v_rendu  jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or v_ref = '' or p_unites is null then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into p from facturation.paiements_en_ligne x where x.id = p_paiement;
  if p.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  if exists (select 1 from facturation.paiement_evenements e
              where e.paiement_id = p_paiement and e.etat = 'paye') then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  select e.prestataire into v_presta
    from facturation.paiement_evenements e
   where e.paiement_id = p_paiement and e.etat = 'lien_cree' and e.reference = v_ref
   limit 1;
  if v_presta is null then
    raise exception 'refus.paiement.prestataire_du_lien' using errcode = 'check_violation';
  end if;
  perform set_config('malica.constat_par_la_tour', 'oui', true);
  v_rendu := public.paiement_inscrire(
    p_paiement, 'paye', v_presta, v_ref, null,
    jsonb_build_object('unites_encaissees', p_unites, 'constate_par', auth.uid()), null);
  perform set_config('malica.constat_par_la_tour', '', true);

  v_tenant := facturation.locataire_d_audit(p.payeur_tenant_id, p.licence_id);
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'paiement.constate_par_la_tour', 'facturation',
            'paiements_en_ligne', p_paiement,
            jsonb_build_object('prestataire', v_presta, 'reference', v_ref, 'motif', v_motif));
  end if;
  return v_rendu;
end
$function$;
revoke all on function plateforme.paiement_constater(uuid, text, bigint, text) from public, anon;
grant execute on function plateforme.paiement_constater(uuid, text, bigint, text) to authenticated;

-- ---------------------------------------------------------------- 5. ce que voit la base du client
-- Un second lien demandé pour un paiement déjà payé : l'API le refuse (rien n'est commandé chez le
-- prestataire) ET le trace ici, dans une transaction à part de celle qui a refusé (S02/R1 : reçu ou
-- refusé, jamais silencieux).
create function public.paiement_second_refus(p_paiement uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_licence uuid;
  v_payeur  uuid;
  v_objet   text;
  v_tenant  uuid;
begin
  select p.licence_id, p.payeur_tenant_id, p.objet into v_licence, v_payeur, v_objet
    from facturation.paiements_en_ligne p where p.id = p_paiement;
  if not found or not facturation.peut_payer(v_licence, v_payeur) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  if not exists (select 1 from facturation.paiement_evenements e
                  where e.paiement_id = p_paiement and e.etat = 'paye') then
    return;
  end if;
  v_tenant := facturation.locataire_d_audit(v_payeur, v_licence);
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'paiement.second_refuse', 'facturation', 'paiements_en_ligne',
            p_paiement, jsonb_build_object('objet', v_objet, 'cle', 'refus.paiement.deja_regle'));
  end if;
end
$function$;
revoke all on function public.paiement_second_refus(uuid) from public, anon;
grant execute on function public.paiement_second_refus(uuid) to authenticated;

-- L'anomalie que le prestataire signale (un autre montant, un autre paiement) devient une ligne à
-- trancher, pas seulement un audit : la tour la lit et la porte `paiement_trancher_anomalie` la règle.
create or replace function public.paiement_signaler_anomalie(
  p_paiement uuid, p_prestataire text, p_reference text, p_detail jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_licence uuid;
  v_payeur  uuid;
  v_tenant  uuid;
begin
  select p.licence_id, p.payeur_tenant_id into v_licence, v_payeur
    from facturation.paiements_en_ligne p where p.id = p_paiement;
  if not found or not facturation.peut_payer(v_licence, v_payeur) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  perform facturation.a_regulariser_inscrire(
    p_paiement, 'anomalie_prestataire', 'refus.paiement.montant_different',
    jsonb_build_object('prestataire', p_prestataire, 'reference', p_reference,
                       'unites_encaissees', coalesce(p_detail, '{}'::jsonb) -> 'unites_encaissees'));
  v_tenant := facturation.locataire_d_audit(v_payeur, v_licence);
  if v_tenant is not null
     and not exists (select 1 from audit.event_log a
                      where a.action = 'paiement.anomalie' and a.object_id = p_paiement
                        and a.payload ->> 'reference' is not distinct from p_reference) then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'paiement.anomalie', 'facturation', 'paiements_en_ligne', p_paiement,
            jsonb_build_object('prestataire', p_prestataire, 'reference', p_reference,
                               'detail', coalesce(p_detail, '{}'::jsonb)));
  end if;
end
$function$;

-- La réconciliation : les paiements dont un lien d'argent réel est ouvert depuis plus longtemps que sa
-- page ne vit (`lien_valide_minutes`) et qu'aucun « payé » ni « refusé » n'a conclu, sur la fenêtre
-- des délais que la tour a réglés. L'API réinterroge le prestataire pour chacun, sous l'identité de
-- celui qui a payé, par le chemin ordinaire (`verifierPaiement`) : rien d'autre ne les constate si la
-- notification du prestataire s'est perdue.
create function fabrique.paiements_a_reconcilier()
 returns table (paiement_id uuid, payeur uuid, depuis timestamptz)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  with r as (select public.abonnement_reglage() as j)
  select p.id, p.cree_par, min(e.le)
    from facturation.paiements_en_ligne p
    join facturation.paiement_evenements e on e.paiement_id = p.id and e.etat = 'lien_cree'
                                          and e.reference is not null
    join facturation.prestataires_paiement pp on pp.code = e.prestataire and pp.fait_entrer_argent
    cross join r
   where e.le < now() - make_interval(mins => (r.j ->> 'lien_valide_minutes')::integer)
     and e.le > now() - make_interval(days => greatest(
                  coalesce((r.j ->> 'renouvellement_delai_jours')::integer, 0),
                  coalesce((r.j ->> 'releve_suspension_jours')::integer, 0)))
     and not exists (select 1 from facturation.paiement_evenements f
                      where f.paiement_id = p.id and f.etat in ('paye', 'refuse')
                        and f.prestataire = e.prestataire and f.reference = e.reference)
     and not exists (select 1 from facturation.paiement_evenements f
                      where f.paiement_id = p.id and f.etat = 'paye')
   group by p.id, p.cree_par
   order by min(e.le), p.id
$function$;
revoke all on function fabrique.paiements_a_reconcilier() from public, anon, authenticated;
grant execute on function fabrique.paiements_a_reconcilier() to malica_api;

commit;
