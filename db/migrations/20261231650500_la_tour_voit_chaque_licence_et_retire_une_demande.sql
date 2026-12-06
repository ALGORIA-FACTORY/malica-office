-- La tour voit chaque licence, et elle archive et solde sans trou (6 décembre 2026).
--
-- Constat sur le pilote (lecture seule) : un titulaire porte trois demandes `montee_demandee` ouvertes,
-- nées de licences qui n'ont AUCUNE société. `tour.licences()` ne les nommait pas, « à traiter » ne les
-- listait que si le passage du robot avait échoué (blocage `licence_sans_societe`), et aucune porte de la
-- tour ne retirait une demande impayée ni ne résiliait une licence sans société. Règle 8 : aucun silence ;
-- tout état bloqué a sa porte.
--
-- Ce que pose cette migration (lectures et gestes de la tour seulement ; le robot, `du_a_payer` et
-- `periode_due` ne changent pas) :
--   1. deux lectures partagées : `facturation.societes_de_la_licence(licence)` (« servie », « sans_societe »,
--      « toutes_archivees ») et `facturation.demandes_impayees(licence)` (les demandes ouvertes non payées) ;
--   2. `plateforme.licences_de_la_tour()` : CHAQUE licence, son titulaire, ses sociétés, ses demandes ;
--   3. « à traiter » : la licence dont aucune société n'est servie, et chacune de ses demandes impayées ;
--   4. `plateforme.demande_retirer` : la tour retire une demande impayée par la porte existante
--      (`facturation.demandes_retirees`, motif `retiree_par_la_tour`) ; son paiement devient « remplacé » ;
--   5. `plateforme.licence_resilier` : la résiliation d'une licence sans société servie, par la même
--      règle que celle du titulaire (`facturation.resiliation_poser`, extraite d'`abonnement_resilier`).
-- Une facture émise ne bouge jamais ; une demande payée ne se retire pas (refus nommé).

begin;

-- ---------------------------------------------------------------- 0. les motifs et les actes nommés
-- `aucune_societe_vivante` vient de 20261231650200 (une licence sans société vivante ne doit rien) : la
-- contrainte se redéfinit comme l'union des deux motifs, jamais l'un sans l'autre.
alter table facturation.demandes_retirees drop constraint demandes_retirees_motif_check;
alter table facturation.demandes_retirees add constraint demandes_retirees_motif_check
  check (motif in ('plus_rien_a_payer', 'devis_perime', 'remplacee_par_une_periode',
                   'aucune_societe_vivante', 'retiree_par_la_tour'));

alter table plateforme.interventions drop constraint interventions_acte_check;
alter table plateforme.interventions add constraint interventions_acte_check
  check (acte in ('suspension', 'reprise', 'supplement_lectures', 'remise_commerciale',
                  'changement_offre', 'note', 'retrait_demande', 'resiliation'));

-- ---------------------------------------------------------------- 1. les lectures partagées
-- Ce que les sociétés d'une licence lui laissent servir : au moins une non archivée (« servie »), aucune
-- (« sans_societe »), ou seulement des archivées (« toutes_archivees »).
create function facturation.societes_de_la_licence(p_licence uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select case when count(o.id) = 0 then 'sans_societe'
              when count(o.id) filter (where o.archived_at is null) = 0 then 'toutes_archivees'
              else 'servie' end
    from facturation.licence_organisations lo
    join identity.organizations o on o.id = lo.tenant_id
   where lo.licence_id = p_licence
$$;
revoke all on function facturation.societes_de_la_licence(uuid) from public, anon, authenticated;

-- Les demandes d'une licence encore ouvertes et non payées : ni payées, ni remplacées, ni retirées. L'état
-- est celui du paiement (`paiements_en_ligne_v`), jamais recalculé ici.
create function facturation.demandes_impayees(p_licence uuid)
returns table (demande_id uuid, paiement_id uuid, montant_ttc numeric, devise text, du date, au date,
               cree_le timestamptz, etat text)
language sql stable security definer set search_path = '' as $$
  select d.id, v.paiement_id, v.montant_ttc::numeric, v.devise,
         coalesce((d.devis -> 'periode' ->> 'du')::date, d.le),
         (d.devis -> 'periode' ->> 'au_exclu')::date - 1,
         d.cree_le, v.etat
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne_v v on v.objet = 'montee_demandee'
     and v.paiement_id = (select p.id from facturation.paiements_en_ligne p
                           where p.montee_demandee_id = d.id order by p.cree_le desc limit 1)
   where d.licence_id = p_licence
     and v.etat not in ('paye', 'remplace')
   order by d.cree_le
$$;
revoke all on function facturation.demandes_impayees(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. chaque licence, vue de la tour
-- Toutes les licences, celles sans société et celles dont les sociétés sont toutes archivées comprises :
-- le titulaire (nom, adresse), l'offre, le statut, les sociétés, les demandes impayées, et les compteurs
-- de `licences_v` quand la licence en a. Des métadonnées, jamais un papier.
create function plateforme.licences_de_la_tour()
returns table (licence_id uuid, titulaire uuid, titulaire_nom text, titulaire_email text,
               offre_code text, statut text, motif_suspension text, nee_le timestamptz,
               etat_societes text, societes jsonb, demandes jsonb, lectures_droit integer,
               lectures_consommees integer, sieges_occupes integer, recharges_disponibles integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
  -- Le nom du titulaire se lit comme ailleurs (`plateforme.nom_du_titulaire`, 20261231650200), le motif de
  -- suspension aussi (`sans_societe_vivante` : suspendue d'elle-même, sa dernière société archivée).
  select l.id, l.titulaire, coalesce(plateforme.nom_du_titulaire(l.id), pr.display_name::text),
         u.email::text, l.offre_code, l.statut, l.motif_suspension, l.created_at,
         facturation.societes_de_la_licence(l.id),
         coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'nom', o.name,
                                                       'archivee_le', o.archived_at)
                                    order by (o.archived_at is not null), o.name, o.id)
                     from facturation.licence_organisations lo
                     join identity.organizations o on o.id = lo.tenant_id
                    where lo.licence_id = l.id), '[]'::jsonb),
         coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('montant_ttc', d.montant_ttc::text)
                                   order by d.cree_le)
                     from facturation.demandes_impayees(l.id) d), '[]'::jsonb),
         v.lectures_droit, v.lectures_consommees, v.sieges_occupes, v.recharges_disponibles
    from facturation.licences l
    left join identity.profiles pr on pr.user_id = l.titulaire
    left join auth.users u on u.id = l.titulaire
    left join plateforme.licences_v v on v.licence_id = l.id
   -- Ce qui attend la tour d'abord : aucune société servie, puis résiliée en dernier.
   order by (facturation.societes_de_la_licence(l.id) = 'servie'), (l.statut = 'resiliee'),
            l.offre_code, l.id;
end $$;
revoke all on function plateforme.licences_de_la_tour() from public, anon;
grant execute on function plateforme.licences_de_la_tour() to authenticated;

-- ---------------------------------------------------------------- 3. « à traiter »
-- Une licence vivante (active, ou suspendue avec une demande impayée) qu'aucune société ne sert, et
-- chacune de ses demandes impayées. La licence sans société déjà listée par l'échec du passage
-- (`a_traiter_de_la_licence_sans_societe`) ne se répète pas.
create function plateforme.a_traiter_des_licences_sans_societe_servie()
returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
               depuis timestamptz, cle_du_refus text, porte text)
language sql stable security definer set search_path = '' as $$
  with orphelines as (
    select l.id, facturation.societes_de_la_licence(l.id) as etat, l.created_at
      from facturation.licences l
     where l.statut <> 'resiliee'
       and facturation.societes_de_la_licence(l.id) <> 'servie'
       and (l.statut = 'active' or exists (select 1 from facturation.demandes_impayees(l.id)))
  )
  select case o.etat when 'sans_societe' then 'licence_sans_societe'
                     else 'licence_toutes_archivees' end,
         o.id,
         facturation.societe_facturee(o.id),
         (select sum(d.montant_ttc) from facturation.demandes_impayees(o.id) d),
         (select min(d.devise) from facturation.demandes_impayees(o.id) d),
         coalesce((select min(d.cree_le) from facturation.demandes_impayees(o.id) d), o.created_at),
         case o.etat when 'sans_societe' then 'refus.facturation.licence_sans_societe'
                     else 'refus.facturation.licence_toutes_archivees' end,
         case o.etat when 'sans_societe' then 'plateforme.licence_rattacher'
                     else 'plateforme.licence_resilier' end
    from orphelines o
   where not exists (select 1 from plateforme.a_traiter_de_la_licence_sans_societe() b
                      where b.objet_id = o.id)
  union all
  select 'demande_sans_societe', d.demande_id, null::uuid, d.montant_ttc, d.devise, d.cree_le,
         case o.etat when 'sans_societe' then 'refus.facturation.licence_sans_societe'
                     else 'refus.facturation.licence_toutes_archivees' end,
         'plateforme.demande_retirer'
    from orphelines o
    cross join lateral facturation.demandes_impayees(o.id) d
$$;
revoke all on function plateforme.a_traiter_des_licences_sans_societe_servie() from public, anon, authenticated;

create or replace function plateforme.a_traiter_suite()
returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
               depuis timestamptz, cle_du_refus text, porte text)
language sql stable security definer set search_path = '' as $$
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
$$;

-- ---------------------------------------------------------------- 4. retirer une demande impayée
-- La porte existante retire la demande (`facturation.demandes_a_retirer`, un marqueur ajout seul) : son
-- paiement se lit « remplacé », la base refuse d'en ouvrir le lien. Une demande payée ne se retire pas ;
-- une facture émise n'est jamais touchée. Idempotent : une demande déjà retirée ou remplacée ne change pas.
create function plateforme.demande_retirer(p_demande uuid, p_motif text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  d        facturation.montees_demandees;
  v_etat   text;
  v_n      integer;
  v_tenant uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into d from facturation.montees_demandees x where x.id = p_demande;
  if d.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = 'no_data_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
  select v.etat into v_etat
    from facturation.paiements_en_ligne_v v
   where v.objet = 'montee_demandee'
     and v.paiement_id = (select p.id from facturation.paiements_en_ligne p
                           where p.montee_demandee_id = d.id order by p.cree_le desc limit 1);
  if v_etat = 'paye' or exists (select 1 from facturation.montees_ouvertes o where o.montee_id = d.id) then
    raise exception 'refus.demande.deja_payee' using errcode = 'check_violation';
  end if;
  if v_etat is null or v_etat = 'remplace' then
    return jsonb_build_object('demande', p_demande, 'change', false, 'retirees', 0);
  end if;

  v_n := facturation.demandes_a_retirer(d.licence_id, 'retiree_par_la_tour');
  insert into plateforme.interventions (licence_id, acte, motif, valeur_text)
  values (d.licence_id, 'retrait_demande', v_motif, p_demande::text);
  v_tenant := coalesce(facturation.societe_facturee(d.licence_id),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.demande_retiree', 'facturation', 'montees_demandees',
            p_demande, jsonb_build_object('motif', v_motif, 'licence', d.licence_id, 'retirees', v_n));
  end if;
  return jsonb_build_object('demande', p_demande, 'change', true, 'retirees', v_n);
end $$;
revoke all on function plateforme.demande_retirer(uuid, text) from public, anon;
grant execute on function plateforme.demande_retirer(uuid, text) to authenticated;

-- ---------------------------------------------------------------- 5. résilier
-- La règle d'une résiliation, une seule fois : elle prend effet à la fin de ce qui est payé (la période
-- d'avance, ou l'année engagée), le jour même sans rien de payé qui court. Idempotente. Extraite
-- d'`abonnement_resilier`, qui garde sa garde (le titulaire) et l'appelle.
create function facturation.resiliation_poser(p_licence uuid, p_tenant uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_jour   date;
  v_statut text;
  v_prog   facturation.resiliations;
  v_fin    date;
  v_annee  date;
  v_effet  date;
  v_id     uuid;
  v_tenant uuid;
begin
  v_jour := facturation.jour_de_la_plateforme();
  select l.statut into v_statut from facturation.licences l where l.id = p_licence for update;
  if v_statut = 'resiliee' then
    return jsonb_build_object(
      'resiliee', true, 'immediate', true,
      'effet_le', (select r.effet_le from facturation.resiliations r
                    where r.licence_id = p_licence and r.statut = 'appliquee'
                    order by r.effet_le desc limit 1));
  end if;
  select r.* into v_prog from facturation.resiliations r
   where r.licence_id = p_licence and r.statut = 'programmee';
  if v_prog.id is not null then
    return jsonb_build_object('resiliee', false, 'immediate', false, 'effet_le', v_prog.effet_le);
  end if;

  v_fin := (facturation.periode_payee_d_avance(p_licence, v_jour)).fin;
  select max(e.au) + 1 into v_annee from facturation.engagements_annuels e
   where e.licence_id = p_licence and e.au >= v_jour;
  v_effet := greatest(coalesce(v_fin, v_jour), coalesce(v_annee, v_jour), v_jour);

  insert into facturation.resiliations (licence_id, effet_le, demandee_par)
  values (p_licence, v_effet, auth.uid())
  returning id into v_id;
  insert into facturation.service_de_licence (licence_id, le, servie, cause)
  values (p_licence, v_effet, false, 'resiliation');
  -- Une licence sans société n'a pas de locataire : l'acte se journalise chez la plateforme.
  v_tenant := coalesce(p_tenant, facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.resiliation', 'facturation', 'resiliations', v_id,
            jsonb_build_object('effet_le', v_effet, 'immediate', v_effet <= v_jour));
  end if;

  if v_effet <= v_jour then
    perform facturation.resiliation_appliquer(p_licence, v_effet);
    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = v_id;
  end if;
  return jsonb_build_object('resiliee', v_effet <= v_jour, 'immediate', v_effet <= v_jour,
                            'effet_le', v_effet);
end $$;
revoke all on function facturation.resiliation_poser(uuid, uuid) from public, anon, authenticated;

create or replace function public.abonnement_resilier(p_tenant uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
begin
  if v_licence is null or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  return facturation.resiliation_poser(v_licence, p_tenant);
end $$;

-- La tour résilie une licence qu'aucune société ne sert (aucune, ou toutes archivées) : celle d'une
-- société servie appartient à son titulaire. Ses demandes impayées se retirent avec elle, nommément.
create function plateforme.licence_resilier(p_licence uuid, p_motif text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  v_statut text;
  v_res    jsonb;
  v_n      integer := 0;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select l.statut into v_statut from facturation.licences l where l.id = p_licence;
  if v_statut is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  if v_statut = 'resiliee' then
    return facturation.resiliation_poser(p_licence, null) || jsonb_build_object('change', false);
  end if;
  if facturation.societes_de_la_licence(p_licence) = 'servie' then
    raise exception 'refus.licence.sert_une_societe' using errcode = 'check_violation';
  end if;
  if exists (select 1 from facturation.resiliations r
              where r.licence_id = p_licence and r.statut = 'programmee') then
    return facturation.resiliation_poser(p_licence, null) || jsonb_build_object('change', false);
  end if;
  v_n := facturation.demandes_a_retirer(p_licence, 'retiree_par_la_tour');
  v_res := facturation.resiliation_poser(p_licence, null);
  insert into plateforme.interventions (licence_id, acte, motif, avant, effet_du)
  values (p_licence, 'resiliation', v_motif, v_statut, (v_res ->> 'effet_le')::date);
  return v_res || jsonb_build_object('change', true, 'demandes_retirees', v_n);
end $$;
revoke all on function plateforme.licence_resilier(uuid, text) from public, anon;
grant execute on function plateforme.licence_resilier(uuid, text) to authenticated;

comment on function plateforme.licences_de_la_tour() is
  'Chaque licence pour la tour, celles sans société comprises : titulaire, offre, statut, sociétés, demandes impayées.';
comment on function plateforme.demande_retirer(uuid, text) is
  'La tour retire une demande impayée (motif obligatoire, journalisé) : son paiement devient « remplacé ». Une demande payée est refusée.';
comment on function plateforme.licence_resilier(uuid, text) is
  'La tour résilie une licence qu''aucune société ne sert, par la règle du titulaire ; ses demandes impayées se retirent avec elle.';

commit;
