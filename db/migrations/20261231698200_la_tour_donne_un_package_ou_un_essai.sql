-- La tour donne un package du… au…, des mois gratuits ou un essai (26 décembre 2026).
--
-- Cause. « Offrir » ne savait que prolonger ce qui était couvert, avec les lectures d'une autre offre au
-- plus. Donner une offre complète à dates choisies, ou l'essayer à un client déjà abonné, n'avait pas de
-- porte.
--
-- La règle. Une seule porte, `plateforme.abonnement_offrir`, et trois natures :
--   duree   : des jours ou des mois sans payer, à la suite de ce qui est couvert, ou plus tard ;
--   package : une offre complète du… au…, jamais plus basse que celle du client ;
--   essai   : une offre complète quelques jours ; un client déjà en essai la reçoit à la suite.
-- Ce qui est payé ne change jamais. L'effet rendu dit chaque date : ce qui est couvert, ce qui est
-- offert, et le premier jour à payer.
--
-- REJEU (R11) : les fonctions sont remplacées ; aucune donnée de référence datée du jour.

begin;

alter table plateforme.interventions drop constraint interventions_acte_check;
alter table plateforme.interventions add constraint interventions_acte_check check (acte = any (array[
  'suspension', 'reprise', 'supplement_lectures', 'remise_commerciale', 'changement_offre', 'note',
  'retrait_demande', 'resiliation', 'periode_offerte', 'periode_offerte_arretee', 'delai_prolonge',
  'package_offert', 'essai_offert']));

drop function plateforme.abonnement_offrir(uuid, integer, integer, date, text, text);
create function plateforme.abonnement_offrir(
  p_licence uuid, p_nature text, p_du date, p_jours integer, p_mois integer, p_jusqu_au date,
  p_offre text, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
revoke all on function plateforme.abonnement_offrir(uuid, text, date, integer, integer, date, text, text)
  from public, anon, authenticated;

CREATE OR REPLACE FUNCTION plateforme.avantage_accorder(p_licence uuid, p_geste text, p_valeurs jsonb, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_statut text;
  d        record;
  v_du     date;
  v_au     date;
  v_avant  integer;
begin
  if p_geste in ('offrir', 'package', 'essai') then
    return plateforme.abonnement_offrir(
      p_licence, case p_geste when 'offrir' then 'duree' else p_geste end, (p_valeurs ->> 'du')::date,
      (p_valeurs ->> 'jours')::integer, (p_valeurs ->> 'mois')::integer,
      (p_valeurs ->> 'jusqu_au')::date, nullif(p_valeurs ->> 'offre', ''), p_motif);
  end if;
  select l.statut into v_statut from facturation.licences l where l.id = p_licence;
  if v_statut is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;

  if p_geste = 'delai' then
    if v_statut <> 'active' then
      raise exception 'refus.avantage.abonnement_suspendu' using errcode = 'check_violation';
    end if;
    v_au := (p_valeurs ->> 'jusqu_au')::date;
    select x.demande_id, x.ferme_le into d from facturation.demande_due_ouverte(p_licence) x;
    if d.demande_id is null then
      raise exception 'refus.avantage.rien_a_payer' using errcode = 'check_violation';
    end if;
    perform plateforme.demande_prolonger(d.demande_id, v_au, p_motif);
    insert into plateforme.interventions (licence_id, acte, motif, effet_au)
    values (p_licence, 'delai_prolonge', p_motif, v_au);
    return jsonb_build_object('avant', d.ferme_le - 1, 'apres', v_au);
  end if;

  if p_geste = 'lectures' then
    v_du := to_date(p_valeurs ->> 'mois', 'YYYY-MM');
    v_au := (v_du + interval '1 month - 1 day')::date;
    -- Le droit de CE mois : l'offre, et ce que la tour y a déjà ajouté.
    select x.lectures_droit
           + coalesce((select sum(i.valeur)::integer from plateforme.interventions i
                        where i.licence_id = p_licence and i.acte = 'supplement_lectures'
                          and coalesce(i.effet_du, '-infinity') <= v_au
                          and coalesce(i.effet_au, 'infinity') >= v_du), 0)
      into v_avant
      from facturation.droits_v x where x.licence_id = p_licence;
    perform plateforme.accorder_lectures(p_licence, (p_valeurs ->> 'nombre')::integer, p_motif, v_du, v_au);
    return jsonb_build_object('avant', v_avant, 'apres', v_avant + (p_valeurs ->> 'nombre')::integer);
  end if;
  raise exception 'refus.saisie.mal_formee' using errcode = '22023';
end
$function$;


-- Le dernier jour couvert de chaque abonnement (essai, période payée, jours offerts qui les suivent) :
-- la même règle que celle qui dit quand payer, lue par la liste de la tour.
create function plateforme.abonnements_couverts()
 returns table(licence_id uuid, au date)
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_jour date := facturation.jour_de_la_plateforme();
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
  select x.id, x.fin - 1
    from (select l.id, facturation.offert_a_la_suite(l.id, greatest(v_jour, e.fin, p.fin), v_jour) as fin
            from facturation.licences l
            left join facturation.essais e on e.licence_id = l.id and e.converti_le is null
            left join (select v.licence_id, max(v.fin_effective) as fin
                         from facturation.periodes_effectives_v v group by v.licence_id) p
              on p.licence_id = l.id) x
   where x.fin > v_jour;
end
$function$;
revoke all on function plateforme.abonnements_couverts() from public, anon;
grant execute on function plateforme.abonnements_couverts() to authenticated;
comment on function plateforme.abonnements_couverts() is
  'Le dernier jour payé, offert ou d''essai de chaque abonnement couvert aujourd''hui. Lu par la tour.';
commit;
