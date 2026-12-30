-- L'argent reçu s'inscrit, que la personne qui a préparé le paiement puisse encore payer ou non.
--
-- Quand le serveur relit un paiement chez le prestataire (sa notification, ou la réconciliation), c'est le
-- prestataire qui dit ce qu'il a encaissé : les droits actuels de l'auteur du paiement n'y changent rien.
-- Le serveur ouvre la relecture d'UN paiement, pour sa transaction, par une porte que seul le rôle de l'API
-- appelle. Elle ne permet que de lire ses liens et d'inscrire ce que le prestataire a répondu : ni créer un
-- lien, ni payer.
--
-- Et seul un « payé » clôt un lien. Un refus du prestataire n'empêche pas un nouvel essai sur la même page :
-- le lien refusé se relit quand le prestataire le notifie, quand le client revient, et une dernière fois
-- quand sa page ne peut plus vivre ; ce dernier refus se note (`refus_confirmes`) et clôt le lien. Un argent
-- arrivé en plus, sur un paiement déjà réglé, devient un solde créditeur.

begin;

create or replace function facturation.constat_du_serveur(p_paiement uuid)
returns boolean
language sql
stable
set search_path to ''
as $function$
  select coalesce(current_setting('malica.constat_du_serveur', true), '') = p_paiement::text
$function$;
comment on function facturation.constat_du_serveur(uuid) is
  'Le serveur relit ce paiement chez le prestataire, dans cette transaction (public.paiement_constat_ouvrir).';
revoke all on function facturation.constat_du_serveur(uuid) from public, anon, authenticated;

create or replace function public.paiement_constat_ouvrir(p_paiement uuid, p_reference text default null)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform set_config('malica.constat_du_serveur', p_paiement::text, true);
  perform set_config('malica.constat_reference', coalesce(p_reference, ''), true);
end
$function$;
comment on function public.paiement_constat_ouvrir(uuid, text) is
  'Ouvre, pour la transaction, la relecture d''un paiement par le serveur ; la référence est celle que le prestataire notifie.';
revoke all on function public.paiement_constat_ouvrir(uuid, text) from public, anon, authenticated;
grant execute on function public.paiement_constat_ouvrir(uuid, text) to malica_api;

-- Tout ce que l'API en lit sort d'ici : son rôle n'a de droit sur aucune table ni fonction de la facturation.
create or replace function public.paiement_du_constat(p_paiement uuid)
returns table(paiement_id uuid, objet text, libelle text, montant_ht app.money_t, montant_tva app.money_t,
              timbre app.money_t, montant_ttc app.money_t, devise text, etat text, prestataire text,
              reference text, lien text, impute boolean, cree_le timestamptz, payeur_tenant_id uuid,
              detail jsonb, par_virement boolean)
language sql
stable security definer
set search_path to ''
as $function$
  select v.paiement_id, v.objet, v.libelle, v.montant_ht, v.montant_tva, v.timbre, v.montant_ttc, v.devise,
         v.etat, v.prestataire, v.reference, v.lien, v.impute, v.cree_le, v.payeur_tenant_id,
         facturation.detail_du_paiement(v.paiement_id), facturation.se_regle_par_virement(v.objet)
    from facturation.paiements_en_ligne_v v where v.paiement_id = p_paiement
$function$;
comment on function public.paiement_du_constat(uuid) is
  'Un paiement, lu par le serveur qui le relit chez le prestataire ; réservé au rôle de l''API.';
revoke all on function public.paiement_du_constat(uuid) from public, anon, authenticated;
grant execute on function public.paiement_du_constat(uuid) to malica_api;

create table if not exists facturation.refus_confirmes (
  prestataire text not null references facturation.prestataires_paiement (code),
  reference   text not null,
  paiement_id uuid not null references facturation.paiements_en_ligne (id),
  le          timestamptz not null default now(),
  primary key (prestataire, reference)
);
comment on table facturation.refus_confirmes is
  'Les liens que le prestataire dit sans argent alors que leur page ne vit plus : ils ne se relisent plus.';
create index if not exists refus_confirmes_paiement_idx on facturation.refus_confirmes (paiement_id);
alter table facturation.refus_confirmes enable row level security;
alter table facturation.refus_confirmes force row level security;
revoke all on table facturation.refus_confirmes from public, anon, authenticated;
drop trigger if exists refus_confirmes_ne_se_reecrivent_pas on facturation.refus_confirmes;
create trigger refus_confirmes_ne_se_reecrivent_pas
  before update or delete on facturation.refus_confirmes
  for each row execute function app.deny_mutation();

-- Sans effet tant que la page du lien peut encore servir.
create or replace function public.paiement_refus_confirmer(p_paiement uuid, p_prestataire text, p_reference text)
returns void
language sql
security definer
set search_path to ''
as $function$
  insert into facturation.refus_confirmes (prestataire, reference, paiement_id)
  select e.prestataire, e.reference, e.paiement_id
    from facturation.paiement_evenements e
   where e.paiement_id = p_paiement and e.etat = 'lien_cree'
     and e.prestataire = p_prestataire and e.reference = p_reference
     and e.le < now() - make_interval(mins => (public.abonnement_reglage() ->> 'lien_valide_minutes')::integer)
   limit 1
  on conflict (prestataire, reference) do nothing
$function$;
comment on function public.paiement_refus_confirmer(uuid, text, text) is
  'Le prestataire dit ce lien sans argent ; si sa page ne vit plus, il est clos. Réservée au rôle de l''API.';
revoke all on function public.paiement_refus_confirmer(uuid, text, text) from public, anon, authenticated;
grant execute on function public.paiement_refus_confirmer(uuid, text, text) to malica_api;

create or replace function public.paiement_payeur_a_relire(p_paiement uuid, p_prestataire text, p_reference text)
returns uuid
language sql
stable security definer
set search_path to ''
as $function$
  -- Un lien dont l'argent n'est pas encore inscrit se relit, même refusé, même si un autre a réglé.
  select p.cree_par
    from facturation.paiements_en_ligne p
   where p.id = p_paiement
     and exists (select 1 from facturation.paiement_evenements e
                  where e.paiement_id = p.id and e.etat = 'lien_cree'
                    and e.prestataire = p_prestataire and e.reference = p_reference)
     and not exists (select 1 from facturation.paiement_evenements e
                      where e.paiement_id = p.id and e.etat = 'paye'
                        and e.prestataire = p_prestataire and e.reference = p_reference)
     and not exists (select 1 from facturation.paiements_en_double x
                      where x.prestataire = p_prestataire and x.reference = p_reference)
$function$;

create or replace function public.paiement_notification_inconnue_dire(p_prestataire text, p_paiement uuid, p_reference text)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if exists (select 1 from facturation.paiement_evenements e
              where e.paiement_id = p_paiement and e.etat = 'paye'
                and e.prestataire = p_prestataire and e.reference = p_reference)
     or exists (select 1 from facturation.paiements_en_double x
                 where x.paiement_id = p_paiement
                   and x.prestataire = p_prestataire and x.reference = p_reference) then
    return 'deja_constate';
  end if;
  insert into facturation.notifications_inconnues (prestataire, paiement_id, reference)
  values (p_prestataire, p_paiement, p_reference)
  on conflict (prestataire, paiement_id, reference) do nothing;
  return 'inconnue';
end
$function$;

-- Ce que la tour montre : un lien sans réponse. Un lien clos par son prestataire n'en est plus un.
create or replace function fabrique.paiements_a_reconcilier()
returns table(paiement_id uuid, payeur uuid, depuis timestamp with time zone)
language sql
stable security definer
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
     and not exists (select 1 from facturation.refus_confirmes c
                      where c.prestataire = e.prestataire and c.reference = e.reference)
     and not exists (select 1 from facturation.paiement_evenements f
                      where f.paiement_id = p.id and f.etat = 'paye')
   group by p.id, p.cree_par
   order by min(e.le), p.id
$function$;

-- Ce que la réconciliation relit : tout lien dont la page ne vit plus et que rien n'a clos, qu'il ait été
-- refusé une première fois ou qu'un autre lien ait déjà réglé le paiement.
create or replace function fabrique.liens_a_relire()
returns table(paiement_id uuid, payeur uuid)
language sql
stable security definer
set search_path to ''
as $function$
  with r as (select public.abonnement_reglage() as j)
  select p.id, p.cree_par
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
                      where f.paiement_id = p.id and f.etat = 'paye'
                        and f.prestataire = e.prestataire and f.reference = e.reference)
     and not exists (select 1 from facturation.paiements_en_double x
                      where x.prestataire = e.prestataire and x.reference = e.reference)
     and not exists (select 1 from facturation.refus_confirmes c
                      where c.prestataire = e.prestataire and c.reference = e.reference)
   group by p.id, p.cree_par
   order by min(e.le), p.id
$function$;
comment on function fabrique.liens_a_relire() is
  'Les paiements dont un lien reste à relire chez son prestataire ; réservée au rôle de l''API.';
revoke all on function fabrique.liens_a_relire() from public, anon, authenticated;
grant execute on function fabrique.liens_a_relire() to malica_api;

CREATE OR REPLACE FUNCTION public.paiement_verrouiller(p_paiement uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_payeur  uuid;
begin
  select p.licence_id, p.payeur_tenant_id into v_licence, v_payeur
    from facturation.paiements_en_ligne p where p.id = p_paiement
     for update;
  if not found or not (facturation.peut_payer(v_licence, v_payeur)
                       or facturation.constat_du_serveur(p_paiement)) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
end
$function$;

drop function if exists public.paiement_liens_ouverts(uuid);
CREATE FUNCTION public.paiement_liens_ouverts(p_paiement uuid)
 RETURNS TABLE(prestataire text, reference text, dernier boolean, adaptateur text, url_api text, langue text, unites_attendues numeric, exposant integer, fait_entrer_argent boolean, numero text, refuse boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_payeur  uuid;
begin
  select p.licence_id, p.payeur_tenant_id into v_licence, v_payeur
    from facturation.paiements_en_ligne p where p.id = p_paiement;
  if not found or not (facturation.peut_payer(v_licence, v_payeur)
                       or facturation.constat_du_serveur(p_paiement)) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  return query
  with dernier as (
    select e.id from facturation.paiement_evenements e
     where e.paiement_id = p_paiement
     order by e.le desc, e.id desc limit 1)
  select e.prestataire, e.reference, e.id = (select id from dernier),
         pp.adaptateur,
         (select r.url_api from plateforme.reglages_paiement r
           where r.prestataire = e.prestataire and r.url_api is not null
           order by r.decide_le desc, r.id desc limit 1),
         pp.langue,
         p.montant_ttc * power(10::numeric, d.exposant),
         d.exposant::integer,
         pp.fait_entrer_argent,
         -- Un lien ouvert avant que chaque commande ait son numéro porte celui de son paiement.
         coalesce((select c.numero from facturation.commandes_prestataire c
                    where c.paiement_id = e.paiement_id and c.prestataire = e.prestataire
                      and c.reference = e.reference
                    order by c.tentative desc limit 1),
                  replace(e.paiement_id::text, '-', '')),
         exists (select 1 from facturation.paiement_evenements f
                  where f.paiement_id = e.paiement_id and f.etat = 'refuse'
                    and f.prestataire = e.prestataire and f.reference = e.reference)
    from facturation.paiement_evenements e
    join facturation.paiements_en_ligne p on p.id = e.paiement_id
    join ref.devises d on d.code = p.devise
    join facturation.prestataires_paiement pp on pp.code = e.prestataire
   where e.paiement_id = p_paiement and e.etat = 'lien_cree' and e.reference is not null
     and not exists (select 1 from facturation.paiement_evenements f
                      where f.paiement_id = e.paiement_id and f.etat = 'paye'
                        and f.prestataire = e.prestataire and f.reference = e.reference)
     and not exists (select 1 from facturation.paiements_en_double x
                      where x.prestataire = e.prestataire and x.reference = e.reference)
     -- Clos, sauf si le prestataire notifie ce lien-là.
     and (not exists (select 1 from facturation.refus_confirmes c
                       where c.prestataire = e.prestataire and c.reference = e.reference)
          or (facturation.constat_du_serveur(e.paiement_id)
              and e.reference = current_setting('malica.constat_reference', true)))
   order by e.le desc, e.id desc;
end
$function$;
revoke all on function public.paiement_liens_ouverts(uuid) from public, anon;
grant execute on function public.paiement_liens_ouverts(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.paiement_inscrire(p_paiement uuid, p_etat text, p_prestataire text, p_reference text DEFAULT NULL::text, p_lien text DEFAULT NULL::text, p_detail jsonb DEFAULT '{}'::jsonb, p_moyen text DEFAULT NULL::text)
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
  -- Le payeur, le serveur qui relit ce paiement chez le prestataire (`paiement_constat_ouvrir`), ou la
  -- tour quand elle constate un paiement par sa porte (`paiement_constater`) : jamais
  -- un opérateur par la porte générique.
  if not found or not (facturation.peut_payer(v_licence, v_payeur)
                       or (p_etat in ('paye', 'refuse') and facturation.constat_du_serveur(p_paiement))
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
  -- Un « payé » qui fait entrer de l'argent se constate par l'API (après la réponse du prestataire) ou par la
  -- tour : jamais sur la parole du payeur (F-02).
  if p_etat = 'paye' and v_presta.fait_entrer_argent
     and coalesce(current_setting('malica.constat_de_l_api', true), '') <> 'oui'
     and coalesce(current_setting('malica.constat_par_la_tour', true), '') <> 'oui' then
    raise exception 'refus.paiement.constat_reserve' using errcode = '42501';
  end if;
  -- Un « refusé » est un constat du prestataire : il vient de l'API ou de la tour, jamais du payeur (RC-3).
  if p_etat = 'refuse'
     and coalesce(current_setting('malica.constat_de_l_api', true), '') <> 'oui'
     and coalesce(current_setting('malica.constat_par_la_tour', true), '') <> 'oui' then
    raise exception 'refus.paiement.constat_reserve' using errcode = '42501';
  end if;
  -- Le lien que prépare le payeur ne porte aucun détail libre : la référence et la page suffisent (RC-3).
  if p_etat = 'lien_cree' and coalesce(p_detail, '{}'::jsonb) <> '{}'::jsonb then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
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

CREATE OR REPLACE FUNCTION public.paiement_signaler_anomalie(p_paiement uuid, p_prestataire text, p_reference text, p_detail jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_payeur  uuid;
  v_tenant  uuid;
begin
  select p.licence_id, p.payeur_tenant_id into v_licence, v_payeur
    from facturation.paiements_en_ligne p where p.id = p_paiement;
  if not found or not (facturation.peut_payer(v_licence, v_payeur)
                       or facturation.constat_du_serveur(p_paiement)) then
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

CREATE OR REPLACE FUNCTION facturation.une_societe_archivee_ne_souscrit_rien()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_paiement facturation.paiements_en_ligne%rowtype;
  v_societe  uuid;
  v_licence  uuid;
  v_serveur  boolean := auth.uid() is null and app.api_tenant() is null;
begin
  if (select app.service()) is not null then
    return new;
  end if;
  if tg_table_name = 'montees_demandees' then
    v_societe := new.par_societe;
    v_licence := new.licence_id;
  else
    if tg_table_name = 'paiements_en_ligne' then
      v_paiement := new;
    else
      select * into v_paiement from facturation.paiements_en_ligne p where p.id = new.paiement_id;
    end if;
    v_licence := v_paiement.licence_id;
    v_societe := coalesce(v_paiement.payeur_tenant_id,
                          (select m.par_societe from facturation.montees_demandees m
                            where m.id = v_paiement.montee_demandee_id));
  end if;
  if v_serveur then
    -- Le robot (sans personne derrière l'appel) ne crée ni demande ni paiement pour une licence sans
    -- société vivante. Un paiement déjà fait (`paiement_evenements`, le retour du prestataire) s'inscrit
    -- toujours : l'argent reçu ne se refuse pas, il devient un solde que la tour voit.
    if tg_table_name in ('montees_demandees', 'paiements_en_ligne') and v_licence is not null
       and facturation.licence_sans_societe_vivante(v_licence) then
      raise exception 'refus.societe.archivee'
        using errcode = '42501', hint = 'organisation.archivee';
    end if;
    return new;
  end if;
  -- De même quand le serveur relit ce paiement chez le prestataire, sous le nom de qui l'a préparé.
  if tg_table_name = 'paiement_evenements' and facturation.constat_du_serveur(v_paiement.id) then
    return new;
  end if;
  if (not facturation.societe_comptee(v_societe)
      or (v_licence is not null
          and exists (select 1 from facturation.licence_organisations lo
                       where lo.licence_id = v_licence)
          and facturation.licence_sans_societe_vivante(v_licence)))
     and not app.is_platform() then
    raise exception 'refus.societe.archivee'
      using errcode = '42501', hint = 'organisation.archivee';
  end if;
  return new;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.avertir_du_paiement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if (p.payeur_tenant_id is null and p.objet in ('montee_demandee', 'recharge', 'reglement')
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
      -- Qui a préparé le paiement, s'il est encore de la société ; sinon, ceux qui y sont.
      (select m.user_id from identity.memberships m
        where m.tenant_id = v_tenant and m.user_id = p.cree_par limit 1),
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

commit;
