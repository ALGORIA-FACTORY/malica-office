-- Un dossier fermé repart du jour où il est payé, et une demande retirée n'ouvre plus rien.
--
-- 1. Le jour du devis ne vaut que si le dossier est resté ouvert jusqu'au paiement. Fermé entre les deux,
--    ou tant que l'essai n'est pas converti, la période commence au jour du paiement : aucun jour fermé
--    n'est facturé, aucun jour d'essai n'est repris. Si le total a augmenté entre-temps, l'argent devient
--    un solde et une demande porte la différence ; s'il a baissé, le surplus reste en solde.
-- 2. La page de paiement s'ouvre au prix du jour (`paiement_a_jour`) : une demande plus vieille se
--    rechiffre avant le lien, jamais pendant qu'un lien vit.
-- 3. Résilier retire la demande d'offre encore ouverte ; un paiement retiré ne s'ouvre plus chez le
--    prestataire, et son argent, s'il arrive quand même, reste un solde créditeur.
-- 4. Les jours servis après l'échéance et jamais payés sont offerts : ils se disent avant le paiement et
--    s'écrivent au journal de la réactivation. Le calcul ne change pas.

begin;

alter table facturation.demandes_retirees drop constraint demandes_retirees_motif_check;
alter table facturation.demandes_retirees add constraint demandes_retirees_motif_check
  check (motif in ('plus_rien_a_payer', 'devis_perime', 'remplacee_par_une_periode',
                   'aucune_societe_vivante', 'retiree_par_la_tour', 'resiliation'));

-- ---------------------------------------------------------------- 1. les jours fermés, les jours offerts
create function facturation.dette_de(p_licence uuid, p_demande uuid default null)
 returns date
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- Depuis quand la licence doit : la demande dite, sinon celle qui est ouverte, sinon une demande remplacée.
  select coalesce((select d.due_depuis from facturation.montees_demandees d where d.id = p_demande),
                  (select o.due_depuis from facturation.demande_due_ouverte(p_licence) o),
                  facturation.dette_remplacee(p_licence))
$function$;
revoke all on function facturation.dette_de(uuid, uuid) from public, anon, authenticated;

create function facturation.dossier_ferme_entre(p_licence uuid, p_dette date, p_du date, p_au date)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- Fermé un jour au moins entre le devis et le paiement : essai fini, dette échue, ou service arrêté.
  select p_au > p_du and (
    exists (select 1 from facturation.essais e
             where e.licence_id = p_licence and e.converti_le is null and e.fin <= p_au)
    or coalesce(facturation.dette_ferme_le(p_licence, p_dette) <= p_au, false)
    or exists (select 1 from generate_series(p_du, p_au - 1, interval '1 day') j
                where not facturation.licence_servie_le(p_licence, j::date)))
$function$;
revoke all on function facturation.dossier_ferme_entre(uuid, date, date, date) from public, anon, authenticated;

create function facturation.jours_offerts_apres_l_echeance(p_licence uuid, p_dette date)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- Servis entre l'échéance et la fermeture, jamais payés. Vide : aucun.
  select jsonb_build_object('nombre', x.ferme_le - x.du, 'du', x.du, 'au', x.ferme_le - 1)
    from (select facturation.dette_ferme_le(p_licence, p_dette) as ferme_le,
                 least(p_dette, coalesce(
                   (select facturation.offert_a_la_suite(p_licence, max(e.fin_effective), p_dette)
                      from facturation.periodes_effectives_v e where e.licence_id = p_licence), p_dette)) as du
           where p_dette is not null) x
   where x.ferme_le > x.du
$function$;
revoke all on function facturation.jours_offerts_apres_l_echeance(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. le devis au jour du paiement
create function facturation.devis_au_jour_du_paiement(p_demande uuid, p_devis jsonb, p_jour date)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  d       facturation.montees_demandees;
  v_cause text;
  v_neuf  jsonb;
  v_ht    numeric;
  v_tva   numeric;
begin
  select m.* into d from facturation.montees_demandees m where m.id = p_demande;
  v_cause := d.devis ->> 'cause';
  if p_jour <= d.le
     or not (v_cause = 'conversion_essai' and facturation.essai_ouvert(d.licence_id)
             or facturation.dossier_ferme_entre(
                  d.licence_id, facturation.dette_de(d.licence_id, d.id), d.le, p_jour)) then
    return p_devis;
  end if;
  -- Ce qui était dû et n'a pas été payé à temps repart d'une ancre neuve ; le reste garde sa cause.
  if v_cause in ('renouvellement', 'naissance') or v_cause = 'conversion_essai' and d.due_depuis is not null then
    v_cause := 'reactivation';
  end if;
  v_neuf := facturation.devis_de_periode(d.licence_id, v_cause, p_jour, jsonb_strip_nulls(jsonb_build_object(
              'offre', d.devis ->> 'offre', 'ancre', p_jour, 'annuel', d.devis -> 'annuel',
              'capacite', d.devis -> 'capacite', 'places', d.devis -> 'places',
              'societes', d.devis -> 'societes')));
  if v_neuf ? 'rien' or p_devis = d.devis then
    return case when v_neuf ? 'rien' then p_devis else v_neuf end;
  end if;
  -- Un règlement groupé ajoute ses recharges au devis de la période : leurs lignes suivent.
  v_ht := (v_neuf ->> 'ht')::numeric + (p_devis ->> 'ht')::numeric - (d.devis ->> 'ht')::numeric;
  v_tva := round(v_ht * (v_neuf ->> 'taux')::numeric, facturation.exposant_de_la_devise(v_neuf ->> 'devise'));
  return v_neuf || jsonb_build_object(
    'lignes', (v_neuf -> 'lignes') || coalesce(
      (select jsonb_agg(l.ligne order by l.rang)
         from jsonb_array_elements(p_devis -> 'lignes') with ordinality l(ligne, rang)
        where l.rang > jsonb_array_length(d.devis -> 'lignes')), '[]'::jsonb),
    'recharges', p_devis -> 'recharges',
    'ht', v_ht, 'tva', v_tva, 'ttc', v_ht + v_tva + (v_neuf ->> 'timbre')::numeric);
end
$function$;
revoke all on function facturation.devis_au_jour_du_paiement(uuid, jsonb, date) from public, anon, authenticated;

create or replace function facturation.demande_ouvrir_sa_periode(p_demande uuid, p_paiement uuid, p_devis jsonb, p_reference text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  d        facturation.montees_demandees;
  v_rendu  text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_jour   date;
  v_ouvert uuid;
  v_devis  jsonb;
  v_le     date;
begin
  select m.* into d from facturation.montees_demandees m where m.id = p_demande;
  v_jour := greatest((select facturation.jour_de_la_plateforme()), d.le);
  perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
  -- Un seul paiement à la fois par licence : la période se vérifie sur l'état que le précédent a laissé.
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
  if p_devis is null or not (p_devis ? 'periode') then
    raise exception 'refus.periode.devis_inconnu' using errcode = 'check_violation';
  end if;
  v_devis := facturation.devis_au_jour_du_paiement(p_demande, p_devis, v_jour);
  v_le := (v_devis ->> 'le')::date;
  if v_devis <> p_devis and (v_devis ->> 'ttc')::numeric > (p_devis ->> 'ttc')::numeric then
    -- Un règlement groupé se refuse entier : ses recharges non plus ne s'ouvrent pas à un prix périmé.
    if p_devis <> d.devis then
      raise exception 'refus.paiement.montant_perime' using errcode = 'check_violation';
    end if;
    -- Payé moins que le prix d'aujourd'hui : rien ne s'ouvre à un montant périmé. L'argent reste un
    -- solde créditeur, et une demande porte la différence.
    insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, 'devis_perime')
    on conflict (montee_id) do nothing;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (d.par_societe, d.demande_par, 'paiement.trop_percu', 'facturation', 'paiements_en_ligne', p_paiement,
            jsonb_build_object('motif', 'devis_perime', 'reference', p_reference,
                               'demande', v_devis -> 'ttc', 'paye', p_devis -> 'ttc'));
    perform facturation.demande_poser(d.licence_id, v_devis, d.due_depuis, v_jour, d.demande_par);
    perform set_config('request.jwt.claim.sub', v_rendu, true);
    return;
  end if;
  -- Le paiement qui met fin à un essai l'arrête au premier jour payé.
  perform facturation.essai_clore(d.licence_id, v_le, 'paiement');
  -- Une montée ouvre son offre ; une demande DUE, ou celle d'une place en plus, règle sans rien
  -- changer : une descente faite entre-temps reste faite.
  if d.due_depuis is null and not (d.devis ? 'capacite')
     and d.offre_code is distinct from (select c.offre_code from facturation.forfait_courant_v c
                                         where c.licence_id = d.licence_id) then
    perform public.forfait_changer(d.offre_code, d.par_societe, v_le);
  end if;
  perform set_config('malica.paye_d_abord_le', v_jour::text, true);
  perform set_config('malica.reference_du_paiement', p_reference, true);
  perform facturation.periode_ouvrir(d.licence_id, v_devis, p_paiement, v_jour, d.demande_par);
  perform set_config('malica.paye_d_abord_le', '', true);
  perform set_config('malica.reference_du_paiement', '', true);
  select c.id into v_ouvert from facturation.forfait_courant_v c where c.licence_id = d.licence_id;
  -- Reprise d'une ouverture refusée : la ligne du refus reste (ajout seul), la période dit le vrai.
  insert into facturation.montees_ouvertes (montee_id, forfait_id) values (d.id, v_ouvert)
  on conflict (montee_id) do nothing;
  -- Une place qui attendait encore se propose aussitôt sur la période neuve. Un échec ici se nomme et
  -- se rejoue : il ne défait pas la période payée.
  begin
    perform facturation.facturer_sur_le_champ(d.licence_id, v_jour);
  exception when others then
    perform facturation.blocage_inscrire(
      'demande_non_posee', d.licence_id, facturation.societe_facturee(d.licence_id),
      facturation.cle_du_refus(sqlerrm), jsonb_build_object('table', 'periodes_payees', 'etat', sqlstate));
  end;
  perform set_config('request.jwt.claim.sub', v_rendu, true);
end
$function$;

-- ---------------------------------------------------------------- 3. la page de paiement, au prix du jour
create function facturation.demande_a_rechiffrer(p_demande uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  d       facturation.montees_demandees;
  v_jour  date := facturation.jour_de_la_plateforme();
  v_due   jsonb;
  v_devis jsonb;
begin
  -- Le devis d'aujourd'hui s'il n'est plus celui de la demande ; vide : la demande est à jour.
  select m.* into d from facturation.montees_demandees m where m.id = p_demande;
  if d.devis ? 'capacite' then
    v_due := facturation.capacite_a_proposer(d.licence_id, v_jour);
  elsif d.due_depuis is not null then
    v_due := facturation.periode_due(d.licence_id, v_jour);
  elsif d.devis ? 'cause' and v_jour > d.le then
    v_due := jsonb_build_object('cause', d.devis ->> 'cause', 'le', v_jour, 'ancre', v_jour,
                                'offre', d.devis ->> 'offre', 'annuel', d.devis -> 'annuel');
  end if;
  if v_due is null then
    return null;
  end if;
  v_devis := facturation.devis_de_periode(d.licence_id, v_due ->> 'cause', (v_due ->> 'le')::date,
                                          jsonb_strip_nulls(v_due - 'cause' - 'le'));
  return case when v_devis ? 'rien' or v_devis = d.devis then null else v_devis end;
end
$function$;
revoke all on function facturation.demande_a_rechiffrer(uuid) from public, anon, authenticated;

create function public.paiement_a_jour(p_paiement uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  p        facturation.paiements_en_ligne;
  o        record;
  m        record;
  v_jour   date;
  v_devis  jsonb;
  v_credit numeric := 0;
  v_etat   text;
begin
  perform public.paiement_verrouiller(p_paiement);
  select x.* into p from facturation.paiements_en_ligne x where x.id = p_paiement;
  if not facturation.peut_payer(p.licence_id, p.payeur_tenant_id) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  -- Une facture, une recharge, un relevé : leur montant ne dépend pas du jour.
  if p.objet not in ('montee_demandee', 'reglement') or p.payeur_tenant_id is not null
     or not plateforme.facturation_auto_ouverte('pme') then
    return p_paiement;
  end if;
  select v.etat into v_etat from facturation.paiements_en_ligne_v v where v.paiement_id = p.id;
  -- Payé, ou un lien qui vit encore : le montant ne bouge pas sous les yeux de qui paie.
  if v_etat in ('paye', 'lien_cree') then
    return p_paiement;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p.licence_id::text, 0));
  v_jour := facturation.jour_de_la_plateforme();
  select * into o from facturation.demande_ouverte(p.licence_id);
  if o.demande_id is not null and o.etat <> 'lien_cree' then
    v_devis := facturation.demande_a_rechiffrer(o.demande_id);
    if v_devis ? 'capacite' then
      perform facturation.capacite_proposer(p.licence_id, v_jour, auth.uid(), true);
    elsif v_devis is not null and o.due_depuis is not null then
      perform facturation.du_a_payer(p.licence_id, v_jour, auth.uid());
    elsif v_devis is not null then
      select d.par_societe, d.demande_par, x.libelle, x.credit_deduit::numeric as credit into m
        from facturation.montees_demandees d
        join facturation.paiements_en_ligne x on x.montee_demandee_id = d.id
       where d.id = o.demande_id;
      if m.credit > 0 then
        v_credit := least(facturation.solde_crediteur(p.licence_id), m.credit);
      end if;
      -- Le même libellé, aux dates du jour.
      perform facturation.montee_demandee_ouvrir(
        p.licence_id, m.par_societe, v_devis,
        regexp_replace(m.libelle, 'du \d{2}/\d{2}/\d{4} au \d{2}/\d{2}/\d{4}',
                       'du ' || to_char((v_devis -> 'periode' ->> 'du')::date, 'DD/MM/YYYY')
                       || ' au ' || to_char((v_devis -> 'periode' ->> 'au_exclu')::date - 1, 'DD/MM/YYYY')),
        m.demande_par, null, v_credit);
    end if;
  end if;
  if p.objet = 'reglement' then
    -- Le règlement reprend ce qui est ouvert maintenant ; rien d'ouvert : la page dit « rien à régler ».
    if facturation.paiements_a_regler(p.licence_id) is null then
      return p_paiement;
    end if;
    return (public.reglement_preparer(p.licence_id) ->> 'paiement_id')::uuid;
  end if;
  -- Remplacée ou rechiffrée : la demande ouverte la représente. Aucune : la page le dit.
  return coalesce((select x.paiement_id from facturation.demande_ouverte(p.licence_id) x), p_paiement);
end
$function$;
revoke all on function public.paiement_a_jour(uuid) from public, anon;
grant execute on function public.paiement_a_jour(uuid) to authenticated;
comment on function public.paiement_a_jour(uuid) is
  'Le paiement à montrer à l''ouverture de la page : le même, ou celui qui porte le prix du jour.';

create or replace function pg_temp.corriger(p_fonction regprocedure, variadic p_textes text[])
 returns void
 language plpgsql
as $f$
declare
  v_def text := pg_get_functiondef(p_fonction);
  i     integer;
begin
  for i in 1 .. array_length(p_textes, 1) by 2 loop
    if position(p_textes[i] in v_def) = 0 then
      raise exception '% n''a pas la forme attendue : %', p_fonction, left(p_textes[i], 60);
    end if;
    v_def := replace(v_def, p_textes[i], p_textes[i + 1]);
  end loop;
  execute v_def;
end $f$;

-- Un paiement remplacé ou retiré ne s'ouvre pas chez le prestataire, un prix d'hier trop bas non plus.
select pg_temp.corriger('public.paiement_encore_du(uuid)',
$a$  if p.objet is distinct from 'facture' then
    return true;
  end if;$a$,
$b$  if p.objet is distinct from 'facture' then
    if exists (select 1 from facturation.paiements_en_ligne_v v
                where v.paiement_id = p.id and v.etat = 'remplace') then
      raise exception 'refus.paiement.remplace' using errcode = 'check_violation';
    end if;
    if p.objet = 'montee_demandee' and p.payeur_tenant_id is null
       and exists (select 1 from facturation.montees_demandees d
                    where d.id = p.montee_demandee_id
                      and (facturation.demande_a_rechiffrer(d.id) ->> 'ttc')::numeric
                          > (d.devis ->> 'ttc')::numeric) then
      raise exception 'refus.paiement.montant_perime' using errcode = 'check_violation';
    end if;
    return true;
  end if;$b$);

-- ---------------------------------------------------------------- 4. résilier, réactiver
-- La montée contredirait la résiliation : sa demande se retire avec elle.
select pg_temp.corriger('facturation.resiliation_poser(uuid,uuid)',
$a$  returning id into v_id;
  insert into facturation.service_de_licence$a$,
$b$  returning id into v_id;
  insert into facturation.demandes_retirees (demande_id, motif)
  select o.demande_id, 'resiliation' from facturation.demande_ouverte(p_licence) o where o.due_depuis is null
  on conflict (demande_id) do nothing;
  insert into facturation.service_de_licence$b$);

-- Les jours offerts s'écrivent avec la période qui rouvre le dossier.
select pg_temp.corriger('facturation.periode_ouvrir(uuid,jsonb,uuid,date,uuid)',
$a$  v_engagement uuid;
begin$a$, $b$  v_engagement uuid;
  v_offerts  jsonb;
begin$b$,
$a$  select p.display_name into v_nom from identity.profiles p where p.user_id = l.titulaire;$a$,
$b$  if p_devis ->> 'cause' = 'reactivation' then
    v_offerts := facturation.jours_offerts_apres_l_echeance(p_licence, facturation.dette_de(p_licence,
      (select p.montee_demandee_id from facturation.paiements_en_ligne p where p.id = p_paiement)));
  end if;
  select p.display_name into v_nom from identity.profiles p where p.user_id = l.titulaire;$b$,
$a$                            'par', 'periode_ouvrir')$a$,
$b$                            'par', 'periode_ouvrir')
         || case when v_offerts is null then '{}'::jsonb
                 else jsonb_build_object('jours_offerts', v_offerts) end$b$);

-- L'écran du dossier fermé dit, avant de payer, d'où repart la période et quels jours sont offerts.
create function facturation.retour_du_dossier(p_licence uuid, p_dette date, p_jour date)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object('du', p_jour, 'au', (facturation.echeance_de(p_jour, p_jour)).fin - 1,
                            'offerts', facturation.jours_offerts_apres_l_echeance(p_licence, p_dette))
$function$;
revoke all on function facturation.retour_du_dossier(uuid, date, date) from public, anon, authenticated;

select pg_temp.corriger('public.mon_echeance(uuid)',
$a$           'titulaire', l.titulaire = auth.uid(),$a$,
$b$           'titulaire', l.titulaire = auth.uid(),
           'retour', case when d.ferme_le <= plateforme.jour_de_la_plateforme()
                          then facturation.retour_du_dossier(lo.licence_id, d.due_depuis, plateforme.jour_de_la_plateforme()) end,$b$);
select pg_temp.corriger('public.mon_essai(uuid)',
$a$           'titulaire', l.titulaire = auth.uid())$a$,
$b$           'titulaire', l.titulaire = auth.uid(),
           'retour', case when e.converti_le is null and plateforme.jour_de_la_plateforme() >= e.fin
                          then facturation.retour_du_dossier(lo.licence_id, null, plateforme.jour_de_la_plateforme()) end)$b$);

-- Le courriel du dossier fermé le dit aussi.
select pg_temp.corriger('notif.prevenir_les_abonnements()',
$a$                         'devise', r.devise),
      r.titulaire, v_cle,$a$,
$b$                         'devise', r.devise)
      || case when v_code <> 'abonnement.ferme' then '{}'::jsonb
              else (select jsonb_build_object('offerts_du', to_char((o.j ->> 'du')::date, 'DD/MM/YYYY'),
                                              'offerts_au', to_char((o.j ->> 'au')::date, 'DD/MM/YYYY'))
                      from (select coalesce(
                              facturation.jours_offerts_apres_l_echeance(r.licence_id, r.due_depuis),
                              jsonb_build_object('du', r.ferme_le - 1, 'au', r.ferme_le - 1)) as j) o) end,
      r.titulaire, v_cle,$b$);

insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton)
select g.code, g.canal, g.locale, g.sujet, g.titre, x.corps, g.action_libelle, g.action_route, '2026-12-29', g.ton
  from (values
    ('fr', 'Votre renouvellement n''a pas été réglé à temps : votre dossier est fermé. Il était ouvert du {{offerts_du_longue}} au {{offerts_au_longue}} sans être payé : ces jours vous sont offerts. Vos données et vos pièces sont conservées. Un paiement de {{ttc}} {{devise}} TTC rouvre votre dossier : votre nouvelle période part du jour où vous payez, et les jours où il était fermé ne sont pas facturés.'),
    ('en', 'Your renewal was not paid in time: your file is closed. It stayed open from {{offerts_du_longue}} to {{offerts_au_longue}} without being paid: those days are free. Your data and documents are kept. A payment of {{ttc}} {{devise}} incl. tax reopens your file: your new period starts the day you pay, and the days it was closed are not billed.'),
    ('ar', 'لم يُدفع تجديدكم في الموعد: ملفكم مغلق. بقي مفتوحًا من {{offerts_du_longue}} إلى {{offerts_au_longue}} دون دفع: هذه الأيام مهداة لكم. بياناتكم ووثائقكم محفوظة. دفع {{ttc}} {{devise}} باعتبار الأداءات يعيد فتح ملفكم: تبدأ فترتكم الجديدة يوم الدفع، ولا تُفوتر الأيام التي كان فيها مغلقًا.')
  ) x(locale, corps)
  join lateral (select h.* from notif.gabarits h
                 where h.code = 'abonnement.ferme' and h.canal = 'email' and h.locale = x.locale
                 order by h.effective_from desc limit 1) g on true;

commit;
