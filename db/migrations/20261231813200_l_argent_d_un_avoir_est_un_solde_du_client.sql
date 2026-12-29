-- L'argent d'une facture corrigée par un avoir est un solde du client, comme tout argent reçu sans emploi.
--
-- Un avoir sur une facture payée laisse chez nous un argent qui n'est plus dû : il compte dans le solde,
-- se déduit de la prochaine échéance ou se rembourse, une seule fois. Le client lit ses avoirs à côté de
-- ses factures. Deux gestes sur le même solde se suivent : le second relit ce que le premier a écrit.
-- Un remboursement inscrit se dit au payeur, une fois, avec sa référence.

begin;

-- ----------------------------------------------------------------------------------- 1. Les tables

-- Ce que l'avoir rend en plus de son montant : le timbre de la facture annulée, quand l'erreur est la
-- nôtre. Les avoirs déjà émis n'en ont rendu aucun.
alter table facturation.avoirs_manuels
  add column timbre_rendu app.money_t not null default 0 check (timbre_rendu::numeric >= 0);

alter table facturation.remboursements
  add column avoir_id uuid references facturation.factures(id),
  drop constraint remboursements_une_source,
  add constraint remboursements_une_source check (num_nonnulls(paiement_id, double_id, avoir_id) = 1);
create index remboursements_avoir_idx on facturation.remboursements (avoir_id);

create table facturation.avoir_imputations (
  avoir_id        uuid not null references facturation.factures(id),
  encaissement_id uuid primary key references facturation.encaissements(id)
);
create index avoir_imputations_avoir_idx on facturation.avoir_imputations (avoir_id);
alter table facturation.avoir_imputations enable row level security;
revoke all on facturation.avoir_imputations from public, anon, authenticated;
create trigger avoir_imputations_ne_se_reecrivent_pas
  before update or delete on facturation.avoir_imputations
  for each row execute function app.deny_mutation();
comment on table facturation.avoir_imputations is
  'Ce qu''un avoir a réglé d''une facture suivante : l''argent de la facture corrigée, imputé une seule fois.';

-- ------------------------------------------------------------------------------ 2. Le solde se lit

drop function facturation.rembourse_sur(uuid, uuid);
create function facturation.rembourse_sur(p_paiement uuid, p_double uuid, p_avoir uuid default null)
 returns numeric
 language sql
 stable security definer
 set search_path to ''
as $function$
  select coalesce(sum(r.montant), 0)
    from facturation.remboursements r
   where (p_paiement is not null and r.paiement_id = p_paiement)
      or (p_double is not null and r.double_id = p_double)
      or (p_avoir is not null and r.avoir_id = p_avoir)
$function$;
revoke all on function facturation.rembourse_sur(uuid, uuid, uuid) from public, anon, authenticated;

drop function facturation.sources_de_solde(uuid, uuid);
create function facturation.sources_de_solde(p_licence uuid, p_cabinet uuid)
 RETURNS TABLE(paiement_id uuid, double_id uuid, avoir_id uuid, reste numeric, devise text, depuis timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id, null::uuid, null::uuid,
         p.montant_ttc - coalesce(deja.montant, 0) - facturation.rembourse_sur(p.id, null),
         p.devise, p.cree_le
    from facturation.paiements_en_ligne p
    left join lateral (select sum(en.montant) as montant
                         from facturation.paiement_imputations i
                         join facturation.encaissements en on en.id = i.encaissement_id
                        where i.paiement_id = p.id) deja on true
   where p_licence is not null and p.licence_id = p_licence
     and p.objet <> 'facture'
     and p.montant_ttc > coalesce(deja.montant, 0) + facturation.rembourse_sur(p.id, null)
     and exists (select 1 from facturation.paiement_evenements e
                   join facturation.prestataires_paiement pp on pp.code = e.prestataire
                                                            and pp.fait_entrer_argent
                  where e.paiement_id = p.id and e.etat = 'paye')
  union all
  select null::uuid, x.id, null::uuid,
         x.montant - coalesce(deja.montant, 0) - facturation.rembourse_sur(null, x.id),
         x.devise, x.constate_le
    from facturation.paiements_en_double x
    left join lateral (select sum(en.montant) as montant
                         from facturation.double_imputations i
                         join facturation.encaissements en on en.id = i.encaissement_id
                        where i.double_id = x.id) deja on true
   where ((p_licence is not null and x.licence_id = p_licence)
       or (p_cabinet is not null and x.payeur_tenant_id = p_cabinet))
     and x.montant > coalesce(deja.montant, 0) + facturation.rembourse_sur(null, x.id)
  union all
  -- Un avoir rend ce que sa facture a encaissé au-delà de ce qu'elle vaut encore. Plusieurs avoirs d'une
  -- facture se suivent : chacun porte la part que les précédents n'ont pas rendue.
  select null::uuid, null::uuid, c.avoir_id,
         c.part - coalesce(deja.montant, 0) - facturation.rembourse_sur(null, null, c.avoir_id),
         c.devise, c.depuis
    from (select a.avoir_id, a.devise, a.depuis,
                 greatest(0, a.excedent + a.cumul)
                   - case when a.cumul = a.credit then 0
                          else greatest(0, a.excedent + a.cumul - a.credit) end as part
            from (select v.id as avoir_id, v.devise, v.created_at as depuis, k.credit,
                         sum(k.credit) over (partition by v.avoir_de
                                             order by v.created_at, v.numero) as cumul,
                         e.encaisse - o.montant_ttc::numeric as excedent
                    from facturation.avoirs_manuels m
                    join facturation.factures v on v.id = m.avoir_id
                    join facturation.factures o on o.id = v.avoir_de
                    cross join lateral (select -v.montant_ttc::numeric + m.timbre_rendu::numeric as credit) k
                    cross join lateral (select coalesce(sum(en.montant::numeric), 0) as encaisse
                                          from facturation.encaissements en
                                         where en.facture_id = o.id) e
                   where (p_licence is not null and v.licence_id = p_licence
                          and v.payeur_type = 'titulaire')
                      or (p_cabinet is not null and v.payeur_type = 'cabinet'
                          and v.payeur_tenant_id = p_cabinet)) a) c
    left join lateral (select sum(en.montant) as montant
                         from facturation.avoir_imputations i
                         join facturation.encaissements en on en.id = i.encaissement_id
                        where i.avoir_id = c.avoir_id) deja on true
   where c.part > coalesce(deja.montant, 0) + facturation.rembourse_sur(null, null, c.avoir_id)
$function$;
revoke all on function facturation.sources_de_solde(uuid, uuid) from public, anon, authenticated;

-- Les avoirs qui alimentent un solde se nomment : la personne sait d'où vient l'argent.
drop function plateforme.soldes_crediteurs();
drop function facturation.soldes_a_rendre();
create function facturation.soldes_a_rendre()
 returns table(licence_id uuid, cabinet_id uuid, societe_id uuid, solde numeric, devise text, doubles integer, depuis timestamp with time zone, avoirs text[])
 language sql
 stable security definer
 set search_path to ''
as $function$
  select l.id, null::uuid, facturation.societe_facturee(l.id), s.solde, s.devise, s.doubles, s.depuis,
         s.avoirs
    from facturation.licences l
    cross join lateral (select sum(x.reste) as solde, min(x.devise) as devise,
                               count(x.double_id)::integer as doubles, min(x.depuis) as depuis,
                               coalesce(array_agg(a.numero order by a.numero)
                                          filter (where a.id is not null), '{}') as avoirs
                          from facturation.sources_de_solde(l.id, null) x
                          left join facturation.factures a on a.id = x.avoir_id) s
   where s.solde > 0
  union all
  select null::uuid, c.id, c.id, s.solde, s.devise, s.doubles, s.depuis, s.avoirs
    from identity.organizations c
    cross join lateral (select sum(x.reste) as solde, min(x.devise) as devise,
                               count(x.double_id)::integer as doubles, min(x.depuis) as depuis,
                               coalesce(array_agg(a.numero order by a.numero)
                                          filter (where a.id is not null), '{}') as avoirs
                          from facturation.sources_de_solde(null, c.id) x
                          left join facturation.factures a on a.id = x.avoir_id) s
   where (c.id in (select d.payeur_tenant_id from facturation.paiements_en_double d
                    where d.payeur_tenant_id is not null)
       or c.id in (select v.payeur_tenant_id from facturation.avoirs_manuels m
                     join facturation.factures v on v.id = m.avoir_id
                    where v.payeur_type = 'cabinet'))
     and s.solde > 0
$function$;
revoke all on function facturation.soldes_a_rendre() from public, anon, authenticated;

create function plateforme.soldes_crediteurs()
 RETURNS TABLE(licence_id uuid, cabinet_id uuid, societe text, titulaire text, solde numeric, devise text, doubles integer, depuis timestamp with time zone, avoirs text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
    select s.licence_id, s.cabinet_id, o.name::text, coalesce(pr.display_name, '')::text, s.solde,
           s.devise, s.doubles, s.depuis, s.avoirs
      from facturation.soldes_a_rendre() s
      left join identity.organizations o on o.id = s.societe_id
      left join facturation.licences l on l.id = s.licence_id
      left join identity.profiles pr on pr.user_id = l.titulaire
     order by 5 desc;
end
$function$;
revoke all on function plateforme.soldes_crediteurs() from public, anon;
grant execute on function plateforme.soldes_crediteurs() to authenticated;

create or replace function public.mon_solde()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object('solde', s.solde, 'devise', s.devise, 'depuis', s.depuis, 'avoirs', s.avoirs)
    from (select sum(x.solde) as solde, min(x.devise) as devise, min(x.depuis) as depuis,
                 coalesce((select jsonb_agg(n order by n)
                             from facturation.soldes_a_rendre() y
                             join facturation.licences ly on ly.id = y.licence_id
                             cross join lateral unnest(y.avoirs) n
                            where ly.titulaire = auth.uid()), '[]'::jsonb) as avoirs
            from facturation.soldes_a_rendre() x
            join facturation.licences l on l.id = x.licence_id
           where l.titulaire = auth.uid()) s
   where s.solde > 0
$function$;

-- --------------------------------------------------------------- 3. Le solde règle la période suivante

CREATE OR REPLACE FUNCTION facturation.periode_ouvrir(p_licence uuid, p_devis jsonb, p_paiement uuid, p_jour date, p_acteur uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l          facturation.licences;
  v_du       date;
  v_au       date;
  v_ancre    date;
  v_nature   text;
  v_remplace uuid := nullif(p_devis ->> 'remplace_id', '')::uuid;
  v_nom      text;
  v_numero   text;
  v_facture  uuid;
  v_periode  uuid;
  v_sieges   integer;
  v_exp      smallint;
  v_ht       numeric := (p_devis ->> 'ht')::numeric;
  v_tva      numeric := (p_devis ->> 'tva')::numeric;
  v_timbre   numeric := (p_devis ->> 'timbre')::numeric;
  v_ded      jsonb := p_devis -> 'deduction';
  v_ligne    jsonb;
  v_src      record;
  v_reste_du numeric;
  v_impute   numeric;
  v_enc      uuid;
  v_restant  numeric;
  v_engagement uuid;
  v_offerts  jsonb;
begin
  if p_devis is null or not (p_devis ? 'periode') then
    raise exception 'refus.periode.devis_inconnu' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));

  -- Un paiement n'ouvre qu'une période : le même paiement rejoué ne fait rien de plus.
  if p_paiement is not null and exists (select 1 from facturation.periodes_payees x
                                         where x.paiement_id = p_paiement) then
    return jsonb_build_object('deja', true);
  end if;

  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;
  v_du := (p_devis -> 'periode' ->> 'du')::date;
  v_au := (p_devis -> 'periode' ->> 'au_exclu')::date;
  v_ancre := (p_devis -> 'periode' ->> 'ancre')::date;

  -- Le devis dit ce qu'il remplace : si la licence n'est plus dans l'état où il l'a chiffré, il est
  -- périmé (jamais deux périodes pour un jour, jamais une déduction sur une période qui n'est plus).
  if v_remplace is distinct from (select c.id from facturation.periode_effective(p_licence, v_du) c) then
    raise exception 'refus.periode.devis_obsolete' using errcode = 'check_violation';
  end if;

  if p_devis ->> 'cause' = 'reactivation' then
    v_offerts := facturation.jours_offerts_apres_l_echeance(p_licence, facturation.dette_de(p_licence,
      (select p.montee_demandee_id from facturation.paiements_en_ligne p where p.id = p_paiement)));
  end if;
  select p.display_name into v_nom from identity.profiles p where p.user_id = l.titulaire;
  if v_nom is null or length(btrim(v_nom)) = 0 then
    raise exception '%', app.refus_avec_valeurs('refus.facturation.destinataire_sans_nom',
                                                'destinataire', (l.titulaire)::text)
      using errcode = 'no_data_found';
  end if;
  v_nature := case when v_remplace is not null then 'montee' else 'base' end;
  v_sieges := greatest(0, (p_devis ->> 'places')::integer
                          - (ref.offre_a(p_devis ->> 'offre', v_du)).sieges_inclus);
  v_numero := facturation.numero_de_facture(p_jour);

  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations, sieges_payants,
     montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, payeur_type, payeur_personne,
     destinataire_nom, reference_abonne, nature, couvre_du, couvre_au, ancre, part_mensuelle_ht,
     inclut_la_base)
  values
    (p_licence, v_numero, date_trunc('month', v_du)::date, p_jour, p_jour + facturation.jours_d_echeance(p_jour),
     p_devis ->> 'offre', (p_devis ->> 'societes')::smallint, v_sieges,
     v_ht, (p_devis ->> 'taux')::numeric, v_tva, v_timbre, v_ht + v_tva + v_timbre,
     p_devis ->> 'devise', 'titulaire', l.titulaire, v_nom, p_devis ->> 'reference', v_nature,
     v_du, v_au, v_ancre, (p_devis ->> 'prix_cycle_ht')::numeric,
     -- Tant que la comptabilité paie une part de la base, la facture du titulaire ne la contient pas
     -- (le relevé de la comptabilité la porte, lot P4).
     (p_devis ->> 'part_cabinet_ht')::numeric = 0)
  returning id into v_facture;

  for v_ligne in select e from jsonb_array_elements(p_devis -> 'lignes') e loop
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
    values (v_facture, (v_ligne ->> 'ordinal')::smallint, v_ligne ->> 'libelle', 1,
            (v_ligne ->> 'montant_ht')::numeric, (v_ligne ->> 'montant_ht')::numeric);
  end loop;
  insert into facturation.facture_recharges (facture_id, recharge_id)
  select v_facture, (e ->> 'id')::uuid from jsonb_array_elements(p_devis -> 'recharges') e;

  insert into facturation.periodes_payees
    (licence_id, cause, du, au_exclu, ancre, offre_code, places, societes, prix_cycle_ht,
     part_cabinet_ht, remplace_id, deduction_ht, jours_restants, jours_du_cycle, annuelle, devise,
     facture_id, paiement_id, couvert_par_solde)
  values
    (p_licence, p_devis ->> 'cause', v_du, v_au, v_ancre, p_devis ->> 'offre',
     (p_devis ->> 'places')::smallint, (p_devis ->> 'societes')::smallint,
     (p_devis ->> 'prix_cycle_ht')::numeric, (p_devis ->> 'part_cabinet_ht')::numeric, v_remplace,
     coalesce((v_ded ->> 'vnu')::numeric, 0), (v_ded ->> 'jours_restants')::integer,
     (v_ded ->> 'jours_du_cycle')::integer, coalesce((p_devis ->> 'annuel')::boolean, false),
     p_devis ->> 'devise', v_facture, p_paiement, p_paiement is null)
  returning id into v_periode;

  -- La période payée passe d'abord ; les jours offerts qui restaient viennent ensuite.
  perform facturation.offertes_decaler(p_licence, v_du, v_au);

  -- L'année est un engagement : 12 mois, au prix et aux mois offerts du jour de souscription. Il
  -- naît avec sa période et se lie à sa facture (la même fenêtre : du, du + 12 mois).
  if coalesce((p_devis ->> 'annuel')::boolean, false) then
    insert into facturation.engagements_annuels
      (licence_id, offre_code, du, au, prix_mensuel_ht, mois_offerts, montant_ht, souscrit_par)
    values (p_licence, p_devis ->> 'offre', v_du, v_au - 1,
            (ref.offre_a(p_devis ->> 'offre', v_du)).prix_mensuel_ht,
            (p_devis ->> 'mois_offerts')::smallint, (p_devis ->> 'prix_cycle_ht')::numeric,
            coalesce(p_acteur, l.titulaire))
    returning id into v_engagement;
    insert into facturation.facture_annuels (facture_id, engagement_id)
    values (v_facture, v_engagement);
  end if;

  -- L'argent : le paiement de la demande d'abord, puis ce qui reste de dû se règle par les soldes
  -- créditeurs (un paiement reçu sans effet, un paiement en double, un avoir). Jamais deux fois le même euro.
  for v_src in
    select p.id, p.montant_ttc - coalesce(deja.montant, 0) as reste, e.reference, e.prestataire,
           e.le::date as le, facturation.moyen_encaissement_du_paiement(p.id) as moyen
      from facturation.paiements_en_ligne p
      join facturation.paiement_evenements e on e.paiement_id = p.id and e.etat = 'paye'
      join facturation.prestataires_paiement pp on pp.code = e.prestataire and pp.fait_entrer_argent
      left join lateral (select sum(en.montant) as montant
                           from facturation.paiement_imputations i
                           join facturation.encaissements en on en.id = i.encaissement_id
                          where i.paiement_id = p.id) impute on true
      left join lateral (select coalesce(impute.montant, 0)
                                + facturation.rembourse_sur(p.id, null) as montant) deja on true
     where p.licence_id = p_licence and p.objet <> 'facture'
       and p.montant_ttc > coalesce(deja.montant, 0)
     order by (p.id is not distinct from p_paiement) desc, e.le, p.id
  loop
    select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
    exit when v_reste_du <= 0;
    v_impute := least(v_src.reste, v_reste_du);
    insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
    values (v_facture, v_impute, v_src.moyen,
            v_src.prestataire || ' ' || coalesce(v_src.reference, v_src.id::text), v_src.le,
            coalesce(auth.uid(), p_acteur))
    returning id into v_enc;
    insert into facturation.paiement_imputations (paiement_id, encaissement_id) values (v_src.id, v_enc);
  end loop;
  for v_src in
    select x.id, x.montant - coalesce(deja.montant, 0) as reste, x.reference, x.prestataire,
           x.constate_le::date as le, facturation.moyen_encaissement_du_paiement(x.paiement_id) as moyen
      from facturation.paiements_en_double x
      left join lateral (select sum(en.montant) as montant
                           from facturation.double_imputations i
                           join facturation.encaissements en on en.id = i.encaissement_id
                          where i.double_id = x.id) impute on true
      left join lateral (select coalesce(impute.montant, 0)
                                + facturation.rembourse_sur(null, x.id) as montant) deja on true
     where x.licence_id = p_licence and x.montant > coalesce(deja.montant, 0)
     order by x.constate_le, x.id
  loop
    select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
    exit when v_reste_du <= 0;
    v_impute := least(v_src.reste, v_reste_du);
    insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
    values (v_facture, v_impute, v_src.moyen, v_src.prestataire || ' ' || v_src.reference, v_src.le,
            coalesce(auth.uid(), p_acteur))
    returning id into v_enc;
    insert into facturation.double_imputations (double_id, encaissement_id) values (v_src.id, v_enc);
  end loop;
  -- L'argent rendu par un avoir règle par compensation : aucun paiement nouveau n'entre.
  for v_src in
    select x.avoir_id as id, x.reste, a.numero as reference, a.emise_le as le
      from facturation.sources_de_solde(p_licence, null) x
      join facturation.factures a on a.id = x.avoir_id
     order by a.created_at, a.numero
  loop
    select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
    exit when v_reste_du <= 0;
    v_impute := least(v_src.reste, v_reste_du);
    insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
    values (v_facture, v_impute, 'compensation', v_src.reference, p_jour, coalesce(auth.uid(), p_acteur))
    returning id into v_enc;
    insert into facturation.avoir_imputations (avoir_id, encaissement_id) values (v_src.id, v_enc);
  end loop;
  select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
  if v_reste_du > 0 then
    -- Payé moins que le devis : aucune demi-période. L'appelant dit l'échec ; l'argent reste là.
    raise exception 'refus.periode.paiement_insuffisant' using errcode = 'check_violation',
      detail = format('reste %s sur la facture %s', v_reste_du, v_numero);
  end if;
  -- Payé plus que le devis : le surplus reste un solde créditeur, imputé à la période suivante.
  if p_paiement is not null then
    select p.montant_ttc - coalesce(sum(en.montant), 0) into v_restant
      from facturation.paiements_en_ligne p
      left join facturation.paiement_imputations i on i.paiement_id = p.id
      left join facturation.encaissements en on en.id = i.encaissement_id
     where p.id = p_paiement group by p.montant_ttc;
    if v_restant > 0 then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (facturation.societe_facturee(p_licence), p_acteur, 'paiement.trop_percu', 'facturation',
              'paiements_en_ligne', p_paiement,
              jsonb_build_object('facture_id', v_facture, 'trop_percu', v_restant,
                                 'motif', 'surplus_du_devis'));
    end if;
  end if;

  -- Toute autre demande encore ouverte est obsolète : elle se retire, nommée, et ne s'ouvre plus.
  perform facturation.demandes_a_retirer(
    p_licence, 'remplacee_par_une_periode',
    (select p.montee_demandee_id from facturation.paiements_en_ligne p where p.id = p_paiement));

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  select lo.tenant_id, p_acteur, 'facture.emise', 'facturation', 'factures', v_facture,
         jsonb_build_object('numero', v_numero, 'nature', v_nature, 'cause', p_devis ->> 'cause',
                            'du', v_du, 'au', v_au - 1, 'ttc', v_ht + v_tva + v_timbre,
                            'par', 'periode_ouvrir')
         || case when v_offerts is null then '{}'::jsonb
                 else jsonb_build_object('jours_offerts', v_offerts) end
    from (select facturation.societe_facturee(p_licence) as tenant_id) lo;
  perform facturation.avertir_de_la_facture(v_facture);

  return jsonb_build_object('facture_id', v_facture, 'periode_id', v_periode, 'numero', v_numero,
                            'nature', v_nature, 'du', v_du, 'au_exclu', v_au,
                            'ttc', v_ht + v_tva + v_timbre);
end $function$;

-- -------------------------------------------------------------- 4. Un remboursement s'inscrit et se dit

create function facturation.remboursement_dire(p_remboursements uuid[])
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r         record;
  v_donnees jsonb;
begin
  -- Un geste rend à un seul payeur : la société, par son titulaire, ou la comptabilité, par ses experts.
  select coalesce(p.licence_id, d.licence_id, a.licence_id) as licence,
         case when p.id is not null then p.payeur_tenant_id
              when d.id is not null then d.payeur_tenant_id
              when a.payeur_type = 'cabinet' then a.payeur_tenant_id end as cabinet,
         g.montant, x.devise, x.reference, x.created_at, g.pieces
    into r
    from facturation.remboursements x
    left join facturation.paiements_en_ligne p on p.id = x.paiement_id
    left join facturation.paiements_en_double d on d.id = x.double_id
    left join facturation.factures a on a.id = x.avoir_id
    cross join lateral (
      select sum(y.montant::numeric) as montant,
             string_agg(coalesce(ya.numero, yd.reference,
                                 (select e.reference from facturation.paiement_evenements e
                                   where e.paiement_id = y.paiement_id and e.etat = 'paye'
                                     and e.reference is not null
                                   order by e.le limit 1)), ', ' order by y.id) as pieces
        from facturation.remboursements y
        left join facturation.paiements_en_double yd on yd.id = y.double_id
        left join facturation.factures ya on ya.id = y.avoir_id
       where y.id = any (p_remboursements)) g
   where x.id = any (p_remboursements)
   limit 1;
  v_donnees := jsonb_build_object(
    'montant', facturation.montant_en_texte(r.montant, r.devise),
    'devise', r.devise,
    'le', to_char(coalesce(facturation.jour_de_la_plateforme_ou_null(), r.created_at::date), 'DD/MM/YYYY'),
    'reference', r.reference,
    'pieces', coalesce(r.pieces, '—'));
  if r.cabinet is not null then
    perform notif.emettre_aux_experts(r.cabinet, 'paiement.rembourse.cabinet', v_donnees,
      'remboursement:' || p_remboursements[1]::text, notif.fenetre_de('reprise_quotidienne'));
  else
    perform notif.emettre(
      facturation.societe_facturee(r.licence), 'paiement.rembourse', v_donnees,
      (select l.titulaire from facturation.licences l where l.id = r.licence),
      'remboursement:' || p_remboursements[1]::text, notif.fenetre_de('reprise_quotidienne'));
  end if;
end
$function$;
revoke all on function facturation.remboursement_dire(uuid[]) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION plateforme.solde_rembourser(p_licence uuid, p_cabinet uuid, p_reference text, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s        record;
  v_total  numeric := 0;
  v_devise text;
  v_inscrit uuid;
  v_inscrits uuid[] := '{}';
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if (p_licence is null) = (p_cabinet is null)
     or coalesce(btrim(p_reference), '') = '' or coalesce(btrim(p_motif), '') = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  -- Deux gestes sur le même solde se suivent, et une période qui s'ouvre l'impute sous le même verrou :
  -- le second lit ce que le premier a écrit.
  perform pg_advisory_xact_lock(hashtextextended(
    case when p_licence is not null then 'facturation.licence:' else 'facturation.cabinet:' end
    || coalesce(p_licence, p_cabinet)::text, 0));
  for s in select * from facturation.sources_de_solde(p_licence, p_cabinet) loop
    insert into facturation.remboursements
      (paiement_id, double_id, avoir_id, montant, devise, reference, motif, saisi_par)
    values (s.paiement_id, s.double_id, s.avoir_id, s.reste, s.devise, btrim(p_reference),
            btrim(p_motif), auth.uid())
    returning id into v_inscrit;
    v_inscrits := v_inscrits || v_inscrit;
    v_total := v_total + s.reste;
    v_devise := s.devise;
  end loop;
  if v_total = 0 then
    raise exception 'refus.solde.aucun' using errcode = 'check_violation';
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(p_cabinet, facturation.societe_facturee(p_licence)), auth.uid(),
          'solde.rembourse', 'facturation', 'remboursements', coalesce(p_licence, p_cabinet),
          jsonb_build_object('montant', v_total, 'devise', v_devise,
                             'reference', btrim(p_reference), 'motif', btrim(p_motif)));
  perform facturation.remboursement_dire(v_inscrits);
  -- Ce qui était dû se rechiffre sans le solde rendu.
  if p_licence is not null
     and exists (select 1 from facturation.demande_due_ouverte(p_licence)) then
    -- Au jour de la demande au plus tôt : ce qu'elle a chiffré ce jour-là se rechiffre.
    perform facturation.du_a_payer(
      p_licence,
      greatest((select facturation.jour_de_la_plateforme()),
               (select d.le from facturation.montees_demandees d
                  join facturation.demande_due_ouverte(p_licence) o on o.demande_id = d.id)),
      auth.uid());
  end if;
  return jsonb_build_object('montant', v_total, 'devise', v_devise);
end
$function$;

CREATE OR REPLACE FUNCTION plateforme.paiement_rembourser(p_paiement uuid, p_reference text, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_ref     text := btrim(coalesce(p_reference, ''));
  p         facturation.paiements_en_ligne;
  v_effets  text[];
  v_effet   text;
  v_reste   numeric;
  v_tenant  uuid;
  v_inscrit uuid;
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
  -- Le reste d'un paiement est aussi un solde : le geste attend celui qui le rend ou l'impute.
  perform pg_advisory_xact_lock(hashtextextended(
    case when p.payeur_tenant_id is null then 'facturation.licence:' || p.licence_id::text
         else 'facturation.cabinet:' || p.payeur_tenant_id::text end, 0));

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
  values (p_paiement, v_reste, p.devise, v_ref, v_motif, auth.uid())
  returning id into v_inscrit;
  perform facturation.remboursement_dire(array[v_inscrit]);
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

CREATE OR REPLACE FUNCTION plateforme.paiement_trancher_anomalie(p_paiement uuid, p_decision text, p_motif text, p_reference text DEFAULT NULL::text, p_unites bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_inscrit uuid;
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
    values (v_double, v_montant, p.devise, v_ref, v_motif, auth.uid())
    returning id into v_inscrit;
    perform facturation.remboursement_dire(array[v_inscrit]);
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

insert into notif.codes_transactionnels (code, categorie) values
  ('paiement.rembourse', 'facture_paiement'),
  ('paiement.rembourse.cabinet', 'facture_paiement');
insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('paiement.rembourse', 'email', 'paiement.rembourse', '2026-12-01'),
  ('paiement.rembourse.cabinet', 'email', 'paiement.rembourse.cabinet', '2026-12-01');
insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton) values
  ('paiement.rembourse', 'app', 'fr', null, 'Remboursement : {{montant}} {{devise}}', 'Nous vous avons rendu {{montant}} {{devise}} le {{le}}. Référence : {{reference}}.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('paiement.rembourse', 'email', 'fr', 'Malica Office — remboursement de {{montant}} {{devise}}', 'Nous vous avons rendu {{montant}} {{devise}}', 'Le remboursement de {{montant}} {{devise}} est inscrit le {{le_longue}}, sous la référence {{reference}}. Il correspond à : {{pieces}}. Vous n''avez rien à faire.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('paiement.rembourse', 'app', 'en', null, 'Refund: {{montant}} {{devise}}', 'We returned {{montant}} {{devise}} to you on {{le}}. Reference: {{reference}}.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('paiement.rembourse', 'email', 'en', 'Malica Office — refund of {{montant}} {{devise}}', 'We returned {{montant}} {{devise}} to you', 'The refund of {{montant}} {{devise}} was recorded on {{le_longue}}, under reference {{reference}}. It relates to: {{pieces}}. There is nothing you need to do.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('paiement.rembourse', 'app', 'ar', null, 'استرجاع: {{montant}} {{devise}}', 'أعدنا إليكم {{montant}} {{devise}} يوم {{le}}. المرجع: {{reference}}.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('paiement.rembourse', 'email', 'ar', 'Malica Office — استرجاع {{montant}} {{devise}}', 'أعدنا إليكم {{montant}} {{devise}}', 'سُجّل استرجاع {{montant}} {{devise}} يوم {{le_longue}} تحت المرجع {{reference}}. وهو يخصّ: {{pieces}}. لا يُطلب منكم أي إجراء.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('paiement.rembourse.cabinet', 'app', 'fr', null, 'Remboursement : {{montant}} {{devise}}', 'Nous avons rendu {{montant}} {{devise}} à votre comptabilité le {{le}}. Référence : {{reference}}.', null, null, '2026-12-01', 'succes'),
  ('paiement.rembourse.cabinet', 'email', 'fr', 'Malica Office — remboursement de {{montant}} {{devise}}', 'Nous avons rendu {{montant}} {{devise}} à votre comptabilité', 'Le remboursement de {{montant}} {{devise}} est inscrit le {{le_longue}}, sous la référence {{reference}}. Il correspond à : {{pieces}}. Vous n''avez rien à faire.', null, null, '2026-12-01', 'succes'),
  ('paiement.rembourse.cabinet', 'app', 'en', null, 'Refund: {{montant}} {{devise}}', 'We returned {{montant}} {{devise}} to your accounting firm on {{le}}. Reference: {{reference}}.', null, null, '2026-12-01', 'succes'),
  ('paiement.rembourse.cabinet', 'email', 'en', 'Malica Office — refund of {{montant}} {{devise}}', 'We returned {{montant}} {{devise}} to your accounting firm', 'The refund of {{montant}} {{devise}} was recorded on {{le_longue}}, under reference {{reference}}. It relates to: {{pieces}}. There is nothing you need to do.', null, null, '2026-12-01', 'succes'),
  ('paiement.rembourse.cabinet', 'app', 'ar', null, 'استرجاع: {{montant}} {{devise}}', 'أعدنا {{montant}} {{devise}} إلى محاسبتكم يوم {{le}}. المرجع: {{reference}}.', null, null, '2026-12-01', 'succes'),
  ('paiement.rembourse.cabinet', 'email', 'ar', 'Malica Office — استرجاع {{montant}} {{devise}}', 'أعدنا {{montant}} {{devise}} إلى محاسبتكم', 'سُجّل استرجاع {{montant}} {{devise}} يوم {{le_longue}} تحت المرجع {{reference}}. وهو يخصّ: {{pieces}}. لا يُطلب منكم أي إجراء.', null, null, '2026-12-01', 'succes');

-- ------------------------------------------------------------- 5. Le client lit ses avoirs

drop function public.mes_factures();
create function public.mes_factures()
 returns table(facture_id uuid, numero text, periode date, emise_le date, echeance_le date, montant_ttc numeric, reste_du numeric, devise text, etat text, societe_id uuid, cle_de_lecture text, piece_id uuid, offre_code text, objet text, avoir_de uuid, origine_numero text, origine_le date, motif text, avoirs text[])
 language sql
 stable security definer
 set search_path to ''
as $function$
  select f.id, f.numero, f.periode, f.emise_le, f.echeance_le,
         f.montant_ttc, coalesce(e.reste_du, 0), f.devise, e.etat,
         s.societe, k.cle, p.id, f.offre_code,
         (select l.libelle from facturation.facture_lignes l
           where l.facture_id = f.id order by l.ordinal limit 1),
         -- Un avoir dit la facture qu'il corrige et pourquoi ; une facture dit les avoirs qui la corrigent.
         o.id, o.numero, o.emise_le,
         (select m.raison from facturation.avoirs_manuels m where m.avoir_id = f.id),
         coalesce((select array_agg(a.numero order by a.created_at, a.numero)
                     from facturation.factures a where a.avoir_de = f.id), '{}')
    from facturation.factures f
    left join facturation.encours_v e on e.facture_id = f.id
    left join facturation.factures o on o.id = f.avoir_de
    cross join lateral (
      select case when x.id in (select app.member_orgs()) then x.id end as societe
        from (select facturation.societe_facturee(f.licence_id) as id) x
    ) s
    cross join lateral (select 'facture-malica:' || f.id::text as cle) k
    left join capture.pieces p on p.tenant_id = s.societe and p.idempotency_key = k.cle
   where f.payeur_type = 'titulaire'
     and f.licence_id in (select l.id from facturation.licences l where l.titulaire = auth.uid())
   order by f.periode desc, f.numero desc
$function$;
revoke all on function public.mes_factures() from public, anon;
grant execute on function public.mes_factures() to authenticated;

commit;
