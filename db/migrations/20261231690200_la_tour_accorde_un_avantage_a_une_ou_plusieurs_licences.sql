-- La tour accorde un avantage à une licence ou à plusieurs (26 décembre 2026).
--
-- Trois avantages, une seule porte pour les demander en lot :
--   - `offrir`   : une durée sans paiement (`facturation.periodes_offertes`) ;
--   - `delai`    : plus de temps pour payer, la somme reste due (`plateforme.demande_prolonger`) ;
--   - `lectures` : des lectures en plus un mois donné (`plateforme.accorder_lectures`).
--
-- `plateforme.avantages_accorder` traite chaque licence à part : un refus n'empêche pas les autres,
-- et chacune rend son effet ou sa clé de refus. L'aperçu (`p_essai`) joue le même geste puis l'annule :
-- ce qu'il annonce est ce qui se fera, par les mêmes règles.
--
-- Un avantage s'ajoute : envoyé deux fois, il compterait deux fois. Chaque envoi porte donc son
-- identifiant ; rejoué après une coupure, il rend l'effet déjà inscrit et n'accorde rien de plus.
--
-- REJEU (R11) : la durée maximale est un paramètre daté en littéral.

begin;

insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, 'abonnement.offert_mois_max', 12, 'Politique d''abonnement ALGORIA', date '2026-12-26'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN'
   and p.effective_from <= date '2026-12-26'
   and (p.effective_to is null or p.effective_to >= date '2026-12-26')
on conflict do nothing;

alter table plateforme.interventions drop constraint interventions_acte_check;
alter table plateforme.interventions add constraint interventions_acte_check check (acte = any (array[
  'suspension', 'reprise', 'supplement_lectures', 'remise_commerciale', 'changement_offre', 'note',
  'retrait_demande', 'resiliation', 'periode_offerte', 'periode_offerte_arretee', 'delai_prolonge']));

create function app.offert_mois_max(p_jour date)
 returns integer
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select sp.value_num::integer from ref.socle_params sp
   where sp.code = 'abonnement.offert_mois_max'
     and sp.valid_from <= p_jour and (sp.valid_to is null or sp.valid_to >= p_jour)
   order by sp.valid_from desc limit 1
$function$;
revoke all on function app.offert_mois_max(date) from public, anon, authenticated;

create function plateforme.abonnement_offrir(
  p_licence uuid, p_jours integer, p_mois integer, p_jusqu_au date, p_offre text, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  v_jour   date := facturation.jour_de_la_plateforme();
  l        facturation.licences;
  e        facturation.essais;
  o        ref.offres;
  v_propre record;
  v_max    integer;
  v_du     date;
  v_fin    date;
  v_offre  text;
  v_lect   integer;
  v_due    record;
  v_compta text;
  v_tenant uuid;
  v_id     uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if num_nonnulls(p_jours, p_mois, p_jusqu_au) <> 1 then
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

  -- La durée suit tout ce qui est déjà acquis : l'essai ouvert, la période payée, une durée offerte.
  select x.* into e from facturation.essais x where x.licence_id = p_licence and x.converti_le is null;
  v_du := greatest(v_jour, e.fin, facturation.offert_jusqu_au(p_licence),
                   (select max(x.fin_effective) from facturation.periodes_effectives_v x
                     where x.licence_id = p_licence));
  v_fin := coalesce(p_jusqu_au + 1, v_du + p_jours, (v_du + make_interval(months => p_mois))::date);
  if p_jusqu_au is not null and v_fin <= v_du then
    raise exception 'refus.avantage.deja_couvert' using errcode = 'check_violation';
  end if;
  v_max := app.offert_mois_max(v_jour);
  if v_fin <= v_du or v_max is null or v_fin > (v_du + make_interval(months => v_max))::date then
    raise exception 'refus.avantage.duree' using errcode = 'check_violation';
  end if;

  -- Une offre plus haute que la sienne n'ajoute que ses lectures ; sinon, c'est la sienne qui est offerte.
  select d.offre_rang, d.offre_libelle, d.organisations, d.sieges_occupes into v_propre
    from facturation.droits_v d where d.licence_id = p_licence;
  if p_offre is not null then
    o := ref.offre_a(p_offre, v_du);
    if o.code is null then
      raise exception 'refus.saisie.mal_formee' using errcode = '22023';
    end if;
    if o.rang > v_propre.offre_rang then
      v_offre := o.code;
      v_lect := o.lectures_par_organisation * greatest(v_propre.organisations, o.organisations_incluses)
                + o.lectures_par_siege_sup * greatest(0, v_propre.sieges_occupes - o.sieges_inclus);
    end if;
  end if;

  -- Qui paierait ces jours : la comptabilité dont le relevé en sera diminué, lue avant de les offrir.
  select org.name into v_compta
    from facturation.payeurs_v pv
    join identity.organizations org on org.id = pv.payeur_tenant_id
   where pv.licence_id = p_licence and pv.payeur_type = 'cabinet'
     and pv.du < v_fin and (pv.au_exclu is null or pv.au_exclu > v_du)
   order by pv.du limit 1;
  select d.montant_ttc, d.devise into v_due from facturation.demande_due_ouverte(p_licence) d;

  insert into facturation.periodes_offertes (licence_id, du, au_exclu, offre_code, motif, accorde_par)
  values (p_licence, v_du, v_fin, v_offre, v_motif, auth.uid())
  returning id into v_id;
  if e.licence_id is not null then
    -- L'essai se ferme à son propre terme : c'est lui qui s'allonge, par sa porte.
    perform plateforme.essai_prolonger(p_licence, v_fin, v_motif);
  end if;
  -- Ce qui était dû ne l'est plus : la demande se retire, la prochaine naîtra au terme.
  perform facturation.demandes_a_retirer(p_licence, 'plus_rien_a_payer', null, true);

  insert into plateforme.interventions (licence_id, acte, motif, valeur_text, effet_du, effet_au)
  values (p_licence, 'periode_offerte', v_motif, v_offre, v_du, v_fin - 1);
  v_tenant := coalesce(facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.offert', 'facturation', 'periodes_offertes', v_id,
            jsonb_build_object('licence', p_licence, 'du', v_du, 'au', v_fin - 1, 'offre', v_offre,
                               'demande_retiree_ttc', v_due.montant_ttc, 'motif', v_motif));
  end if;
  return jsonb_build_object(
    'du', v_du, 'au', v_fin - 1, 'essai', e.licence_id is not null,
    'offre', v_propre.offre_libelle, 'lectures_de', case when v_offre is not null then o.libelle end,
    'lectures', v_lect, 'comptabilite', v_compta,
    'retiree', case when v_due.montant_ttc is not null
                    then jsonb_build_object('ttc', v_due.montant_ttc::text, 'devise', v_due.devise) end);
end
$function$;
revoke all on function plateforme.abonnement_offrir(uuid, integer, integer, date, text, text)
  from public, anon, authenticated;

create function plateforme.offert_arreter(p_licence uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  v_jour   date := facturation.jour_de_la_plateforme();
  v_tenant uuid;
  v_au     date;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  -- Un essai prolongé a été annoncé à son client : rien ne le raccourcit.
  if facturation.essai_ouvert(p_licence) then
    raise exception 'refus.avantage.essai_ne_se_raccourcit_pas' using errcode = 'check_violation';
  end if;
  v_au := facturation.offert_jusqu_au(p_licence);
  if v_au is null or v_au <= v_jour then
    raise exception 'refus.avantage.rien_a_arreter' using errcode = 'check_violation';
  end if;
  insert into facturation.periodes_offertes_closes (periode_id, le, cause, clos_par)
  select o.id, greatest(o.du, v_jour), 'arret', auth.uid()
    from facturation.periodes_offertes_v o
   where o.licence_id = p_licence and o.fin > v_jour
  on conflict (periode_id) do nothing;
  insert into plateforme.interventions (licence_id, acte, motif, effet_du)
  values (p_licence, 'periode_offerte_arretee', v_motif, v_jour);
  v_tenant := coalesce(facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.offert_arrete', 'facturation', 'licences', p_licence,
            jsonb_build_object('le', v_jour, 'au_avant', v_au - 1, 'motif', v_motif));
  end if;
  return jsonb_build_object('le', v_jour, 'au_avant', v_au - 1);
end
$function$;
revoke all on function plateforme.offert_arreter(uuid, text) from public, anon;
grant execute on function plateforme.offert_arreter(uuid, text) to authenticated;

create function plateforme.avantage_accorder(p_licence uuid, p_geste text, p_valeurs jsonb, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_statut text;
  d        record;
  v_du     date;
  v_au     date;
  v_avant  integer;
begin
  if p_geste = 'offrir' then
    return plateforme.abonnement_offrir(
      p_licence, (p_valeurs ->> 'jours')::integer, (p_valeurs ->> 'mois')::integer,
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
revoke all on function plateforme.avantage_accorder(uuid, text, jsonb, text) from public, anon, authenticated;

create table plateforme.avantages_envoyes (
  envoi      uuid not null,
  licence_id uuid not null references facturation.licences (id),
  effet      jsonb not null,
  created_at timestamptz not null default now(),
  primary key (envoi, licence_id)
);
create index avantages_envoyes_licence_idx on plateforme.avantages_envoyes (licence_id);
comment on table plateforme.avantages_envoyes is
  'L''effet accordé à une licence par un envoi de la tour : un envoi rejoué le relit, sans rien ajouter.';
alter table plateforme.avantages_envoyes enable row level security;
revoke all on plateforme.avantages_envoyes from public, anon, authenticated;
create policy avantages_envoyes_lire on plateforme.avantages_envoyes
  for select to authenticated using ((select app.is_platform()));
create trigger avantages_envoyes_ne_se_reecrivent_pas
  before update or delete on plateforme.avantages_envoyes
  for each row execute function app.deny_mutation();

create function plateforme.avantages_accorder(
  p_licences uuid[], p_geste text, p_valeurs jsonb, p_motif text, p_essai boolean, p_envoi uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_licence uuid;
  -- Un aperçu précède le motif : il n'écrit rien, il n'en a pas besoin.
  v_motif   text := case when p_essai then 'apercu' else btrim(coalesce(p_motif, '')) end;
  v_effet   jsonb;
  v_faits   jsonb := '{}'::jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_essai is null or p_envoi is null or coalesce(cardinality(p_licences), 0) = 0 then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  -- Toujours dans le même ordre : deux opérateurs sur les mêmes licences s'attendent, sans se bloquer.
  for v_licence in select distinct x from unnest(p_licences) x where x is not null order by x loop
    begin
      -- Le verrou d'abord : un envoi rejoué attend le premier, puis lit ce qu'il a inscrit.
      perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || v_licence::text, 0));
      select x.effet into v_effet
        from plateforme.avantages_envoyes x where x.envoi = p_envoi and x.licence_id = v_licence;
      if not found then
        v_effet := plateforme.avantage_accorder(v_licence, p_geste, p_valeurs, v_motif);
        if p_essai then
          raise exception using errcode = 'MLM01';   -- l'aperçu : le geste a été joué, il s'annule.
        end if;
        insert into plateforme.avantages_envoyes (envoi, licence_id, effet)
        values (p_envoi, v_licence, v_effet);
      end if;
      v_faits := v_faits || jsonb_build_object(v_licence::text, jsonb_build_object('ok', true, 'effet', v_effet));
    exception
      when sqlstate 'MLM01' then
        v_faits := v_faits || jsonb_build_object(v_licence::text, jsonb_build_object('ok', true, 'effet', v_effet));
      when others then
        -- La clé va à l'écran ; le détail d'une panne qui n'est pas un refus reste au journal du serveur.
        if facturation.cle_du_refus(sqlerrm) = 'refus.regularisation.cause_inconnue' then
          raise warning 'avantage % refusé pour % : %', p_geste, v_licence, sqlerrm;
        end if;
        v_faits := v_faits || jsonb_build_object(
          v_licence::text, jsonb_build_object('ok', false, 'refus', facturation.cle_du_refus(sqlerrm)));
    end;
  end loop;
  -- Rendu dans l'ordre demandé, une fois par licence.
  return (select coalesce(jsonb_agg(jsonb_build_object('licence', q.x) || (v_faits -> q.x::text) order by q.rang), '[]'::jsonb)
            from (select u.x, min(u.rang) as rang
                    from unnest(p_licences) with ordinality u(x, rang)
                   where u.x is not null group by u.x) q);
end
$function$;
revoke all on function plateforme.avantages_accorder(uuid[], text, jsonb, text, boolean, uuid) from public, anon;
grant execute on function plateforme.avantages_accorder(uuid[], text, jsonb, text, boolean, uuid) to authenticated;

commit;
