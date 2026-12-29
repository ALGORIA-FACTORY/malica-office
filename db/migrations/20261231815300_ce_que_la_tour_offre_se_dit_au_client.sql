-- Ce que la tour offre se dit au client, et se lit dans son abonnement.
--
-- 1. Une durée, une offre plus haute, un essai ou des lectures offerts : le titulaire reçoit un avis
--    (application et courriel) avec ses dates. Le motif de la tour reste interne.
-- 2. `public.mon_forfait` rend aussi `offert` : l'offre donnée et ses dates. Le titulaire et le dirigeant
--    les lisent ; les autres membres, non.

begin;

insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('abonnement.offert', 'email', 'abonnement.offert', '2026-12-01'),
  ('abonnement.offre_offerte', 'email', 'abonnement.offre_offerte', '2026-12-01'),
  ('abonnement.lectures_offertes', 'email', 'abonnement.lectures_offertes', '2026-12-01');

insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton) values
  ('abonnement.offert', 'app', 'fr', null, 'Votre abonnement vous est offert', 'Offre {{offre}}, du {{du}} au {{au}}. Rien n''est à payer pour ces jours.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offert', 'email', 'fr', null, 'Votre abonnement vous est offert', 'Offre {{offre}}, du {{du}} au {{au}}. Rien n''est à payer pour ces jours.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offert', 'app', 'en', null, 'Your subscription is on us', '{{offre}} plan, from {{du}} to {{au}}. Nothing to pay for these days.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offert', 'email', 'en', null, 'Your subscription is on us', '{{offre}} plan, from {{du}} to {{au}}. Nothing to pay for these days.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offert', 'app', 'ar', null, 'اشتراككم مهدى إليكم', 'العرض {{offre}}، من {{du}} إلى {{au}}. لا شيء للدفع عن هذه الأيام.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offert', 'email', 'ar', null, 'اشتراككم مهدى إليكم', 'العرض {{offre}}، من {{du}} إلى {{au}}. لا شيء للدفع عن هذه الأيام.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offre_offerte', 'app', 'fr', null, 'L''offre {{offre}} vous est offerte', 'Du {{du}} au {{au}}, sans supplément à payer.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offre_offerte', 'email', 'fr', null, 'L''offre {{offre}} vous est offerte', 'Du {{du}} au {{au}}, sans supplément à payer.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offre_offerte', 'app', 'en', null, 'The {{offre}} plan is on us', 'From {{du}} to {{au}}, at no extra cost.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offre_offerte', 'email', 'en', null, 'The {{offre}} plan is on us', 'From {{du}} to {{au}}, at no extra cost.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offre_offerte', 'app', 'ar', null, 'العرض {{offre}} مهدى إليكم', 'من {{du}} إلى {{au}}، دون أي مبلغ إضافي.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.offre_offerte', 'email', 'ar', null, 'العرض {{offre}} مهدى إليكم', 'من {{du}} إلى {{au}}، دون أي مبلغ إضافي.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.lectures_offertes', 'app', 'fr', null, 'Des lectures en plus vous sont offertes', 'Lectures offertes : {{nombre}}, à partir du {{du}}.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.lectures_offertes', 'email', 'fr', null, 'Des lectures en plus vous sont offertes', 'Lectures offertes : {{nombre}}, à partir du {{du}}.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.lectures_offertes', 'app', 'en', null, 'Extra readings are on us', 'Free readings: {{nombre}}, from {{du}}.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.lectures_offertes', 'email', 'en', null, 'Extra readings are on us', 'Free readings: {{nombre}}, from {{du}}.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.lectures_offertes', 'app', 'ar', null, 'قراءات إضافية مهداة إليكم', 'القراءات المهداة: {{nombre}}، ابتداءً من {{du}}.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.lectures_offertes', 'email', 'ar', null, 'قراءات إضافية مهداة إليكم', 'القراءات المهداة: {{nombre}}، ابتداءً من {{du}}.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes');

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('valeur.au', 'fr', '{{au_longue}}', '2026-12-01'),
  ('valeur.au', 'en', '{{au_longue}}', '2026-12-01'),
  ('valeur.au', 'ar', '{{au_longue}}', '2026-12-01');

-- Des lectures offertes sans terme n'ont pas cette ligne.
insert into notif.cartes_courriel (code, rang, genre, libelle_cle, valeur_cle) values
  ('abonnement.lectures_offertes', 1, 'ligne', 'donnee.valableJusqua', 'valeur.au');

-- Le don qui court, à défaut le prochain, jusqu'au bout de ceux qui le suivent sans interruption.
create function facturation.offert_en_cours(p_licence uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $function$
  with recursive offerts as (
    select v.du, v.fin, v.offre_code, v.nature, v.capacite,
           coalesce((ref.offre_a(v.offre_code, v.du)).rang, 0) as rang
      from facturation.periodes_offertes_v v
     where v.licence_id = p_licence and v.fin > facturation.jour_de_la_plateforme()
  ), premier as (
    select * from offerts o
     order by (o.du <= facturation.jour_de_la_plateforme()) desc,
              case when o.du > facturation.jour_de_la_plateforme() then o.du end, o.rang desc, o.fin desc
     limit 1
  ), suite as (
    select p.fin from premier p
    union
    select o.fin from suite s cross join premier p
      join offerts o on o.du <= s.fin and o.fin > s.fin
                    and o.capacite = p.capacite and o.offre_code is not distinct from p.offre_code
  )
  select jsonb_build_object('offre', p.offre_code, 'nature', p.nature, 'du', p.du,
                            'au', (select max(s.fin) from suite s) - 1,
                            'commence', p.du <= facturation.jour_de_la_plateforme())
    from premier p
$function$;
revoke all on function facturation.offert_en_cours(uuid) from public, anon, authenticated;

-- Une colonne de plus : la fonction se recrée, avec les mêmes droits.
drop function public.mon_forfait(uuid);
create function public.mon_forfait(p_tenant uuid DEFAULT NULL::uuid)
 RETURNS TABLE(licence_id uuid, tenant_id uuid, offre text, statut text, lectures_droit integer, lectures_consommees integer, lectures_restantes integer, organisations integer, sieges_occupes integer, sieges_inclus integer, sieges_max integer, prix_mensuel_ht numeric, titulaire boolean, pris_en_charge_par text, offert jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_n       bigint;
  v_choisie record;
  v_proprietaire boolean;
begin
  -- 1. TITULAIRE : la ligne entière — sauf ce que la comptabilité paie pour lui.
  if p_tenant is null then
    select count(*), (array_agg(l.id))[1] into v_n, v_licence
      from facturation.licences l
     where l.titulaire = auth.uid();
  else
    select count(*), (array_agg(l.id))[1] into v_n, v_licence
      from facturation.licences l
      join facturation.licence_organisations lo on lo.licence_id = l.id
     where l.titulaire = auth.uid() and lo.tenant_id = p_tenant;
  end if;

  if v_n > 1 then
    raise exception
      'plusieurs licences pour ce titulaire : precisez l''organisation (public.mon_forfait(p_tenant))'
      using errcode = '21000';
  end if;

  if v_n = 1 then
    select p.offre_code, p.comptabilite, p.offre_depuis into v_choisie
      from facturation.prise_en_charge_de(v_licence) p;
    return query
      select v_licence, p_tenant,
             c.offre_code, c.statut, c.lectures_droit, c.lectures_consommees,
             c.lectures_restantes, c.organisations, c.sieges_occupes,
             c.sieges_inclus::integer, c.sieges_max::integer,
             case
               when v_choisie.offre_code is null then c.prix_mensuel_ht::numeric
               else nullif(greatest(
                      c.prix_mensuel_ht::numeric
                        - coalesce((ref.offre_a(v_choisie.offre_code, v_choisie.offre_depuis)).prix_mensuel_ht::numeric, 0),
                      0), 0)
             end,
             true,
             v_choisie.comptabilite,
             facturation.offert_en_cours(v_licence)
        from facturation.consommation_v c
       where c.licence_id = v_licence;
    return;
  end if;

  -- 2. MEMBRE d'une organisation rattachée : le nom de l'offre et le compteur
  -- de lectures. Ce qui limite son travail le concerne ; ce que son employeur
  -- paie, non. Un membre de cabinet n'est membre que du cabinet : il ne lit
  -- pas le compteur de sa cliente.
  if p_tenant is null then
    select count(distinct lo.licence_id), (array_agg(distinct lo.licence_id))[1]
      into v_n, v_licence
      from facturation.licence_organisations lo
     where lo.tenant_id in (select app.member_orgs());
  else
    select count(distinct lo.licence_id), (array_agg(distinct lo.licence_id))[1]
      into v_n, v_licence
      from facturation.licence_organisations lo
     where lo.tenant_id = p_tenant
       and lo.tenant_id in (select app.member_orgs());
  end if;

  v_proprietaire := exists (
    select 1 from facturation.licence_organisations lo
     where lo.licence_id = v_licence and app.has_org_role(lo.tenant_id, array['dirigeant']));

  if v_n > 1 then
    raise exception
      'plusieurs licences pour ce membre : precisez l''organisation (public.mon_forfait(p_tenant))'
      using errcode = '21000';
  end if;

  if v_n = 1 then
    -- Un PROPRIÉTAIRE (dirigeant) qui n'est pas le titulaire — un co-propriétaire,
    -- ou l'ancienne titulaire après une transmission — lit aussi les comptes :
    -- sociétés et places. Aucun prix : ce que la licence coûte reste au
    -- titulaire (recette du 11 novembre 2026, 3.9 : « Utilisateurs — / — » et
    -- une offre à vendre alors que la société l'a déjà).
    return query
      select v_licence, p_tenant,
             c.offre_code, null::text, c.lectures_droit, c.lectures_consommees,
             c.lectures_restantes,
             case when v_proprietaire then c.organisations end,
             case when v_proprietaire then c.sieges_occupes end,
             case when v_proprietaire then c.sieges_inclus::integer end,
             case when v_proprietaire then c.sieges_max::integer end,
             null::numeric, false, null::text,
             case when v_proprietaire then facturation.offert_en_cours(v_licence) end
        from facturation.consommation_v c
       where c.licence_id = v_licence;
  end if;

  return;
end
$function$;
revoke all on function public.mon_forfait(uuid) from public, anon;
grant execute on function public.mon_forfait(uuid) to authenticated;
comment on function public.mon_forfait(uuid) is 'Le forfait de l''appelant POUR UNE ORGANISATION. Titulaire : la ligne entière, sauf ce que la comptabilité paie pour lui — sous prise en charge, `prix_mensuel_ht` est le seul complément qu''il paie lui-même. Membre d''une organisation rattachée : le nom de l''offre et le compteur de lectures, le reste à null. Sans organisation, elle répond s''il n''y a qu''une réponse possible, et lève sinon. Un AFFICHAGE : la décision d''une lecture se prend dans `lecture_autorisee`. `offert` : ce que la plateforme donne en ce moment ou bientôt (offre, dates).';

CREATE OR REPLACE FUNCTION plateforme.abonnement_offrir(p_licence uuid, p_nature text, p_du date, p_jours integer, p_mois integer, p_jusqu_au date, p_offre text, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_jour    date := facturation.jour_de_la_plateforme();
  l         facturation.licences;
  e         facturation.essais;
  o         ref.offres;
  v_propre  record;
  v_max     integer;
  v_paye    date;
  v_couvert date;
  v_du      date;
  v_fin     date;
  v_offre   text;
  v_due     record;
  v_retiree jsonb;
  v_compta  text;
  v_tenant  uuid;
  v_id      uuid;
  v_lect    integer;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if num_nonnulls(p_jours, p_mois, p_jusqu_au) <> 1
     or p_nature <> 'duree' and (p_du is null or p_offre is null) then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;
  if l.statut <> 'active' then
    raise exception 'refus.avantage.abonnement_suspendu' using errcode = 'check_violation';
  end if;
  if exists (select 1 from facturation.resiliations r
              where r.licence_id = p_licence and r.statut = 'programmee') then
    raise exception 'refus.avantage.resiliation_programmee' using errcode = 'check_violation';
  end if;
  if p_du < v_jour then
    raise exception 'refus.avantage.debut_passe' using errcode = 'check_violation';
  end if;

  -- Ce qui est déjà couvert : l'essai ouvert, la période payée, puis les jours offerts qui les suivent.
  select x.* into e from facturation.essais x where x.licence_id = p_licence and x.converti_le is null;
  select greatest(e.fin, max(x.fin_effective)) into v_paye
    from facturation.periodes_effectives_v x where x.licence_id = p_licence;
  v_couvert := facturation.offert_a_la_suite(p_licence, greatest(v_jour, v_paye), v_jour);

  select d.offre_code, d.offre_rang, d.offre_libelle, d.organisations, d.sieges_occupes into v_propre
    from facturation.droits_v d where d.licence_id = p_licence;
  if p_offre is not null then
    o := ref.offre_a(p_offre, coalesce(p_du, v_jour));
    if o.code is null then
      raise exception 'refus.saisie.mal_formee' using errcode = '22023';
    end if;
  end if;

  if p_nature = 'duree' then
    v_du := greatest(p_du, v_couvert, facturation.offert_jusqu_au(p_licence));
    -- Une offre plus haute que la sienne n'ajoute que ses lectures ; sinon, c'est la sienne qui est offerte.
    v_offre := case when o.rang > v_propre.offre_rang then o.code end;
  else
    if o.rang < v_propre.offre_rang then
      raise exception '%', app.refus_avec_valeurs('refus.avantage.offre_plus_haute', 'offre', v_propre.offre_libelle)
        using errcode = 'check_violation';
    end if;
    if p_nature = 'essai' and o.code = v_propre.offre_code and e.licence_id is null then
      raise exception '%', app.refus_avec_valeurs('refus.avantage.deja_cette_offre', 'offre', v_propre.offre_libelle)
        using errcode = 'check_violation';
    end if;
    v_du := p_du;
    -- Un essai s'ajoute à celui qui court ; sa propre offre donnée commence après ce qu'il a déjà.
    if p_nature = 'essai' or o.code = v_propre.offre_code then
      v_du := greatest(v_du, case when p_nature = 'essai' then e.fin else v_paye end);
    end if;
    v_offre := o.code;
  end if;
  v_fin := coalesce(p_jusqu_au + 1, v_du + p_jours, (v_du + make_interval(months => p_mois))::date);
  if p_jusqu_au < p_du then
    raise exception 'refus.avantage.fin_avant_debut' using errcode = 'check_violation';
  end if;
  if p_jusqu_au is not null and v_fin <= v_du
     or p_nature <> 'duree' and exists (
          select 1 from facturation.periodes_offertes_v g
           where g.licence_id = p_licence and g.capacite and g.du <= v_du and g.fin >= v_fin
             and (ref.offre_a(g.offre_code, g.du)).rang >= o.rang) then
    raise exception 'refus.avantage.deja_couvert' using errcode = 'check_violation';
  end if;
  v_max := app.offert_mois_max(v_jour);
  if v_fin <= v_du or v_max is null or v_fin > (v_du + make_interval(months => v_max))::date
     or p_du > (v_jour + make_interval(months => v_max))::date then
    raise exception 'refus.avantage.duree' using errcode = 'check_violation';
  end if;
  -- Un essai se ferme à son terme : ce qui commencerait plus tard laisserait le dossier fermé entre-temps.
  if e.licence_id is not null and v_du > greatest(e.fin, v_jour) then
    raise exception '%', app.refus_avec_valeurs('refus.avantage.essai_finit_avant',
                                                'date', to_char(greatest(e.fin, v_jour), 'DD/MM/YYYY'))
      using errcode = 'check_violation';
  end if;

  -- Qui paierait ces jours : la comptabilité dont le relevé en sera diminué, lue avant de les offrir.
  select org.name into v_compta
    from facturation.payeurs_v pv
    join identity.organizations org on org.id = pv.payeur_tenant_id
   where pv.licence_id = p_licence and pv.payeur_type = 'cabinet'
     and pv.du < v_fin and (pv.au_exclu is null or pv.au_exclu > v_du)
   order by pv.du limit 1;
  select d.montant_ttc, d.devise into v_due from facturation.demande_due_ouverte(p_licence) d;

  insert into facturation.periodes_offertes (licence_id, du, au_exclu, offre_code, nature, motif, accorde_par)
  values (p_licence, v_du, v_fin, v_offre, p_nature, v_motif, auth.uid())
  returning id into v_id;
  if v_fin > e.fin then
    -- L'essai se ferme à son propre terme : c'est lui qui s'allonge, par sa porte.
    perform plateforme.essai_prolonger(p_licence, v_fin, v_motif);
  end if;
  -- Ce qui n'est plus dû se retire ; ce qui reste à payer avant l'offre garde sa demande et son délai.
  if v_due.montant_ttc is not null and facturation.periode_due(p_licence, v_jour) is null then
    perform facturation.demandes_a_retirer(p_licence, 'plus_rien_a_payer', null, true);
    v_retiree := jsonb_build_object('ttc', v_due.montant_ttc::text, 'devise', v_due.devise);
  end if;

  insert into plateforme.interventions (licence_id, acte, motif, valeur_text, effet_du, effet_au)
  values (p_licence, case p_nature when 'duree' then 'periode_offerte' else p_nature || '_offert' end,
          v_motif, v_offre, v_du, v_fin - 1);
  v_tenant := coalesce(facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.offert', 'facturation', 'periodes_offertes', v_id,
            jsonb_build_object('licence', p_licence, 'nature', p_nature, 'du', v_du, 'au', v_fin - 1,
                               'offre', v_offre, 'demande_retiree_ttc', v_retiree ->> 'ttc',
                               'motif', v_motif));
  end if;
  -- Le client l'apprend : ce qui lui est offert, et jusqu'à quand. Jamais le motif, qui est interne.
  if l.titulaire is not null and facturation.societe_facturee(p_licence) is not null then
    perform notif.emettre(
      v_tenant, case when p_nature = 'duree' then 'abonnement.offert' else 'abonnement.offre_offerte' end,
      jsonb_build_object('offre', case when v_offre is null then v_propre.offre_libelle else o.libelle end,
                         'du', to_char(v_du, 'DD/MM/YYYY'), 'au', to_char(v_fin - 1, 'DD/MM/YYYY')),
      l.titulaire, 'offert:' || v_id::text, notif.fenetre_de('rappel_annuel'));
  end if;
  if v_offre <> v_propre.offre_code then
    v_lect := o.lectures_par_organisation * greatest(v_propre.organisations, o.organisations_incluses)
              + o.lectures_par_siege_sup * greatest(0, v_propre.sieges_occupes - o.sieges_inclus);
  end if;
  return jsonb_build_object(
    'du', v_du, 'au', v_fin - 1, 'nature', p_nature,
    'offre', v_propre.offre_libelle, 'offerte', case when v_offre is not null then o.libelle end,
    'lectures', v_lect,
    -- Ce qui était couvert avant ce geste, et comment ; vide : rien ne l'était.
    'couvert_au', case when v_couvert > v_jour then v_couvert - 1 end,
    'couvert_par', case when v_couvert <= v_jour then null
                        when v_couvert > greatest(v_jour, v_paye) then 'offert'
                        when e.licence_id is not null then 'essai' else 'paye' end,
    'a_payer_le', facturation.offert_a_la_suite(
                    p_licence, greatest(v_paye, case when v_du <= v_couvert then v_couvert else v_fin end), v_du),
    'comptabilite', v_compta, 'retiree', v_retiree);
end
$function$;

CREATE OR REPLACE FUNCTION plateforme.accorder_lectures(p_licence uuid, p_nombre integer, p_motif text, p_du date DEFAULT NULL::date, p_au date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id        uuid;
  v_tenant    uuid := facturation.societe_facturee(p_licence);
  v_titulaire uuid := (select l.titulaire from facturation.licences l where l.id = p_licence);
  v_du        date := coalesce(p_du, date_trunc('month', (select plateforme.jour_de_la_plateforme()))::date);
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_nombre <= 0 then
    raise exception 'refus.lecture.supplement_positif'
      using errcode = 'check_violation';
  end if;

  insert into plateforme.interventions
    (licence_id, acte, motif, valeur, effet_du, effet_au)
  values (p_licence, 'supplement_lectures', p_motif, p_nombre,
          v_du, p_au)
  returning id into v_id;

  if v_titulaire is not null and v_tenant is not null then
    perform notif.emettre(
      v_tenant, 'abonnement.lectures_offertes',
      jsonb_strip_nulls(jsonb_build_object('nombre', p_nombre, 'du', to_char(v_du, 'DD/MM/YYYY'),
                                           'au', to_char(p_au, 'DD/MM/YYYY'))),
      v_titulaire, 'lectures_offertes:' || v_id::text, notif.fenetre_de('rappel_annuel'));
  end if;

  return jsonb_build_object('licence_id', p_licence, 'lectures_accordees', p_nombre);
end
$function$;

commit;
