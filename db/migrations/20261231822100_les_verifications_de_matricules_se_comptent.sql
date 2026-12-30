-- La vérification d'un matricule se compte, et ne dit que l'utile.
--
-- Un cabinet vérifie des matricules avant d'ajouter ses clients : à la frappe
-- (`matricule_examiner`) ou par liste (`dossiers_verifier`). La réponse dit si la société est
-- déjà inscrite, pour proposer un mandat au lieu d'un doublon. Rien d'autre de la société ne
-- sort (20261219090400) : son nom ne se rend plus que pour un client du cabinet.
--
-- Les deux portes partagent un compteur, par cabinet et par jour civil de ce cabinet :
--   - les matricules distincts demandés, hors ses clients ;
--   - parmi eux, les sociétés déjà inscrites.
-- L'appel qui dépasserait l'un des deux plafonds est refusé en entier, avant toute réponse. Le
-- message est le même pour les deux. Un matricule revu le même jour ne compte pas une seconde fois.
--
-- Le compteur garde une empreinte à clé, jamais le matricule. Les plafonds sont une donnée datée
-- (R4) : le défaut de la plateforme, et la décision propre à un cabinet que la tour ajoute. Un
-- dépassement se lit dans « À traiter », et la décision de la tour le solde.

begin;

/* ------------------------------------------------------------------ le réglage */

create table plateforme.reglages_verification_matricules (
  id                   uuid primary key default gen_random_uuid(),
  -- Nul : le défaut de la plateforme.
  tenant_id            uuid references identity.organizations (id),
  par_jour             integer check (par_jour > 0),
  decouvertes_par_jour integer check (decouvertes_par_jour > 0),
  -- Le reste à partir duquel l'écran annonce les vérifications qui restent.
  reste_annonce        integer check (reste_annonce >= 0),
  conservation_jours   integer check (conservation_jours > 0),
  motif                text not null check (length(btrim(motif)) > 0),
  decide_par           uuid,
  decide_le            timestamptz not null default now(),
  -- Départage deux décisions de même instant : la plus tardive vaut.
  rang                 bigint generated always as identity,
  constraint reglages_verification_matricules_defaut_dit
    check (tenant_id is null or decide_par is not null),
  constraint reglages_verification_matricules_plafonds_ensemble
    check ((par_jour is null) = (decouvertes_par_jour is null)
           and (par_jour is not null or tenant_id is not null)),
  constraint reglages_verification_matricules_du_defaut
    check ((tenant_id is null) = (reste_annonce is not null)
           and (tenant_id is null) = (conservation_jours is not null))
);

comment on table plateforme.reglages_verification_matricules is
  'Combien de matricules un cabinet vérifie par jour, et combien de sociétés déjà inscrites il '
  'peut y rencontrer : le défaut de la plateforme (tenant_id nul) et la décision propre à un '
  'cabinet. La dernière vaut ; des plafonds nuls rendent le cabinet au défaut. Rien ne se réécrit.';

create index reglages_verification_matricules_tenant_idx
  on plateforme.reglages_verification_matricules (tenant_id, decide_le desc, rang desc);

-- Aucun client ne lit ces tables : ses droits sont retirés, et la politique ne nomme que la tour.
alter table plateforme.reglages_verification_matricules enable row level security;
alter table plateforme.reglages_verification_matricules force row level security;
revoke all on table plateforme.reglages_verification_matricules from public, anon, authenticated;
create policy reglages_verification_matricules_lire on plateforme.reglages_verification_matricules
  for select to authenticated using ((select app.is_platform()));
create policy service_hors_perimetre on plateforme.reglages_verification_matricules as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger reglages_verification_matricules_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_verification_matricules
  for each row execute function app.deny_mutation();
create trigger service_hors_perimetre before insert or update or delete
  on plateforme.reglages_verification_matricules
  for each statement execute function app.service_hors_perimetre();

insert into plateforme.reglages_verification_matricules
  (tenant_id, par_jour, decouvertes_par_jour, reste_annonce, conservation_jours, motif, decide_le)
values (null, 1000, 50, 200, 90,
        'Livraison : deux imports complets de 500 lignes par jour, et cinquante sociétés déjà '
        'inscrites. Le reste s''annonce à partir de 800 vérifications ; le compteur se garde 90 jours.',
        timestamptz '2026-12-29 00:00:00+00');

/* ----------------------------------------------------------------- le compteur */

create table plateforme.cle_des_empreintes (
  seule boolean primary key default true check (seule),
  cle   bytea not null
);
comment on table plateforme.cle_des_empreintes is
  'La clé des empreintes du compteur de matricules, tirée à la livraison sur chaque base. Aucun rôle ne la lit.';
alter table plateforme.cle_des_empreintes enable row level security;
alter table plateforme.cle_des_empreintes force row level security;
revoke all on table plateforme.cle_des_empreintes from public, anon, authenticated;
insert into plateforme.cle_des_empreintes (cle) values (extensions.gen_random_bytes(32));

create table plateforme.matricules_verifies (
  tenant_id  uuid not null references identity.organizations (id) on delete cascade,
  jour       date not null,
  empreinte  bytea not null,
  decouverte boolean not null,
  primary key (tenant_id, jour, empreinte)
);
comment on table plateforme.matricules_verifies is
  'Les matricules qu''un cabinet a vérifiés dans la journée, par empreinte à clé : ni matricule ni '
  'nom. `decouverte` : la société est déjà inscrite et n''est pas cliente du cabinet.';
create index matricules_verifies_jour_idx on plateforme.matricules_verifies (jour);
alter table plateforme.matricules_verifies enable row level security;
alter table plateforme.matricules_verifies force row level security;
revoke all on table plateforme.matricules_verifies from public, anon, authenticated;
create policy matricules_verifies_lire on plateforme.matricules_verifies
  for select to authenticated using ((select app.is_platform()));
create policy service_hors_perimetre on plateforme.matricules_verifies as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger service_hors_perimetre before insert or update or delete
  on plateforme.matricules_verifies
  for each statement execute function app.service_hors_perimetre();

create table plateforme.verifications_depassees (
  tenant_id uuid not null references identity.organizations (id) on delete cascade,
  jour      date not null,
  plafond   text not null check (plafond in ('par_jour', 'decouvertes')),
  constate_le timestamptz not null default now(),
  primary key (tenant_id, jour, plafond)
);
comment on table plateforme.verifications_depassees is
  'Les jours où un cabinet a atteint un plafond de vérification : ce que la tour doit regarder. '
  'Une décision de la tour sur ce cabinet, postérieure, le solde.';
alter table plateforme.verifications_depassees enable row level security;
alter table plateforme.verifications_depassees force row level security;
revoke all on table plateforme.verifications_depassees from public, anon, authenticated;
create policy verifications_depassees_lire on plateforme.verifications_depassees
  for select to authenticated using ((select app.is_platform()));
create policy service_hors_perimetre on plateforme.verifications_depassees as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger service_hors_perimetre before insert or update or delete
  on plateforme.verifications_depassees
  for each statement execute function app.service_hors_perimetre();

/* Les plafonds en vigueur d'un cabinet : les siens, sinon le défaut. */
create function app.plafonds_de_verification(p_cabinet uuid)
returns table (par_jour integer, decouvertes_par_jour integer, reste_annonce integer)
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(p.par_jour, d.par_jour), coalesce(p.decouvertes_par_jour, d.decouvertes_par_jour),
         d.reste_annonce
    from (select r.* from plateforme.reglages_verification_matricules r
           where r.tenant_id is null
           order by r.decide_le desc, r.rang desc limit 1) d
    left join lateral (
          select r.* from plateforme.reglages_verification_matricules r
           where r.tenant_id = p_cabinet
           order by r.decide_le desc, r.rang desc limit 1) p on true
$function$;
revoke all on function app.plafonds_de_verification(uuid) from public, anon, authenticated;

/*
 * Compte des matricules complets et bien formés, ou refuse l'appel.
 *
 * Le verrou est celui du cabinet et du jour : deux appels simultanés se suivent, aucun ne passe
 * sous le plafond de l'autre. Le refus annule la transaction, donc ce qu'elle vient de compter. Le
 * plafond atteint voyage dans le détail de l'erreur, que l'API garde pour elle.
 */
create function app.compter_les_matricules(p_cabinet uuid, p_matricules text[])
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_jour        date := (now() at time zone app.fuseau_du_cabinet(p_cabinet))::date;
  v_plafonds    record;
  v_nouveaux    integer;
  v_total       integer;
  v_decouvertes integer;
begin
  perform pg_advisory_xact_lock(
    hashtextextended('verification_de_matricules:' || p_cabinet || ':' || v_jour, 0));

  insert into plateforme.matricules_verifies as v (tenant_id, jour, empreinte, decouverte)
  select p_cabinet, v_jour, extensions.hmac(convert_to(m.mf, 'UTF8'), c.cle, 'sha256'),
         exists (select 1 from identity.organizations o
                  where o.id <> p_cabinet and upper(btrim(o.legal_id)) = m.mf)
    from (select distinct u.mf from unnest(p_matricules) as u(mf)) m
   cross join plateforme.cle_des_empreintes c
   where not exists (select 1
                       from identity.organizations o
                       join identity.engagements e on e.pme_org_id = o.id
                      where upper(btrim(o.legal_id)) = m.mf and o.archived_at is null
                        and e.cabinet_org_id = p_cabinet and e.status in ('propose', 'actif'))
      on conflict (tenant_id, jour, empreinte) do update set decouverte = true
   where excluded.decouverte and not v.decouverte;
  get diagnostics v_nouveaux = row_count;
  if v_nouveaux = 0 then
    return;
  end if;

  select * into strict v_plafonds from app.plafonds_de_verification(p_cabinet);
  select count(*), count(*) filter (where v.decouverte) into v_total, v_decouvertes
    from plateforme.matricules_verifies v
   where v.tenant_id = p_cabinet and v.jour = v_jour;
  if v_decouvertes > v_plafonds.decouvertes_par_jour then
    raise exception 'refus.verification.plafond_du_jour'
      using errcode = '22023', detail = 'decouvertes';
  end if;
  if v_total > v_plafonds.par_jour then
    raise exception 'refus.verification.plafond_du_jour'
      using errcode = '22023', detail = 'par_jour';
  end if;
end
$function$;
revoke all on function app.compter_les_matricules(uuid, text[]) from public, anon, authenticated;

/* Ce qui reste au cabinet aujourd'hui, à partir du reste annoncé ; nul avant. */
create function public.verifications_restantes(p_cabinet uuid)
returns integer
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_plafonds record;
  v_reste    integer;
begin
  if not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  select * into strict v_plafonds from app.plafonds_de_verification(p_cabinet);
  select v_plafonds.par_jour - count(*) into v_reste
    from plateforme.matricules_verifies v
   where v.tenant_id = p_cabinet
     and v.jour = (now() at time zone app.fuseau_du_cabinet(p_cabinet))::date;
  return case when v_reste <= v_plafonds.reste_annonce then greatest(v_reste, 0) end;
end
$function$;
revoke all on function public.verifications_restantes(uuid) from public, anon;
grant execute on function public.verifications_restantes(uuid) to authenticated;

/*
 * L'API inscrit le plafond atteint par sa propre connexion : la transaction du refus s'est annulée.
 * Aucun client ne l'appelle.
 */
create function plateforme.verification_depassee_inscrire(p_cabinet uuid, p_plafond text)
returns void
language sql
security definer
set search_path to ''
as $function$
  insert into plateforme.verifications_depassees (tenant_id, jour, plafond)
  values (p_cabinet, (now() at time zone app.fuseau_du_cabinet(p_cabinet))::date, p_plafond)
  on conflict do nothing;
$function$;
revoke all on function plateforme.verification_depassee_inscrire(uuid, text) from public, anon, authenticated;
grant execute on function plateforme.verification_depassee_inscrire(uuid, text) to malica_api;

/* La purge, au passage du journal : le compteur et les dépassements soldés, au-delà de la conservation. */
create function plateforme.verifications_purger()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_limite date := current_date - (
    select r.conservation_jours from plateforme.reglages_verification_matricules r
     where r.tenant_id is null order by r.decide_le desc, r.rang desc limit 1);
  v_n integer;
begin
  delete from plateforme.verifications_depassees d
   where d.jour < v_limite
     and exists (select 1 from plateforme.reglages_verification_matricules r
                  where r.tenant_id = d.tenant_id and r.decide_le > d.constate_le);
  delete from plateforme.matricules_verifies v
   where v.ctid = any (array(select x.ctid from plateforme.matricules_verifies x
                              where x.jour < v_limite limit 5000));
  get diagnostics v_n = row_count;
  return v_n;
end
$function$;
revoke all on function plateforme.verifications_purger() from public, anon, authenticated;
grant execute on function plateforme.verifications_purger() to malica_api;

/* ---------------------------------------------------------------------- la tour */

/*
 * La tour règle le défaut (p_tenant nul) ou un cabinet : daté, motivé, en ajout seul. Des plafonds
 * nuls rendent le cabinet au défaut. Rend les plafonds désormais en vigueur.
 */
create function plateforme.verification_matricules_regler(
  p_tenant uuid, p_par_jour integer, p_decouvertes integer, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_avant jsonb;
  v_apres jsonb;
  v_id    uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_motif is null or length(btrim(p_motif)) = 0
     or (p_par_jour is null) <> (p_decouvertes is null)
     or (p_tenant is null and p_par_jour is null) then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_par_jour <= 0 or p_decouvertes <= 0 then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  if p_tenant is not null
     and not exists (select 1 from identity.organizations o
                      where o.id = p_tenant and o.kind = 'cabinet') then
    raise exception 'refus.introuvable.organisation' using errcode = 'P0002';
  end if;
  v_avant := to_jsonb(p) from app.plafonds_de_verification(p_tenant) p;
  insert into plateforme.reglages_verification_matricules
    (tenant_id, par_jour, decouvertes_par_jour, reste_annonce, conservation_jours,
     motif, decide_par, decide_le)
  select p_tenant, p_par_jour, p_decouvertes,
         case when p_tenant is null then d.reste_annonce end,
         case when p_tenant is null then d.conservation_jours end,
         btrim(p_motif), auth.uid(),
         greatest(now(), (select max(r.decide_le) + interval '1 millisecond'
                            from plateforme.reglages_verification_matricules r
                           where r.tenant_id is not distinct from p_tenant))
    from (select r.reste_annonce, r.conservation_jours
            from plateforme.reglages_verification_matricules r
           where r.tenant_id is null
           order by r.decide_le desc, r.rang desc limit 1) d
  returning id into v_id;
  v_apres := to_jsonb(p) from app.plafonds_de_verification(p_tenant) p;
  -- L'audit est celui d'une organisation ; le défaut a pour trace la table elle-même (ajout seul).
  if p_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (p_tenant, auth.uid(), 'verification.plafonds_regles', 'plateforme',
            'reglages_verification_matricules', v_id,
            jsonb_build_object('avant', v_avant, 'apres', v_apres, 'motif', btrim(p_motif)));
  end if;
  return v_apres;
end
$function$;
revoke all on function plateforme.verification_matricules_regler(uuid, integer, integer, text) from public, anon;
grant execute on function plateforme.verification_matricules_regler(uuid, integer, integer, text) to authenticated;

/* Une ligne par cabinet dont un dépassement attend : la cause nomme le cabinet et ses plafonds. */
create function plateforme.a_traiter_des_verifications()
returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
               depuis timestamptz, cle_du_refus text, porte text)
language sql
stable
security definer
set search_path to ''
as $function$
  select 'verification_depassee'::text, x.tenant_id, x.tenant_id, null::numeric, null::text, x.depuis,
         app.refus_avec_valeurs(
           case when x.decouvertes then 'refus.verification.decouvertes_depassees'
                else 'refus.verification.par_jour_depasse' end,
           'cabinet', o.name, 'par_jour', p.par_jour::text, 'decouvertes', p.decouvertes_par_jour::text),
         'plateforme.verification_matricules_regler'::text
    from (select d.tenant_id, min(d.constate_le) as depuis,
                 bool_or(d.plafond = 'decouvertes') as decouvertes
            from plateforme.verifications_depassees d
           where not exists (select 1 from plateforme.reglages_verification_matricules r
                              where r.tenant_id = d.tenant_id and r.decide_le > d.constate_le)
           group by d.tenant_id) x
    join identity.organizations o on o.id = x.tenant_id
   cross join lateral app.plafonds_de_verification(x.tenant_id) p
$function$;
revoke all on function plateforme.a_traiter_des_verifications() from public, anon, authenticated;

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
$function$;

/* ------------------------------------------------------- les deux portes, comptées */

CREATE OR REPLACE FUNCTION public.dossiers_verifier(p_cabinet uuid, p_lignes jsonb)
 RETURNS TABLE(ligne integer, statut text, motif text, organisation text, avertissement text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cab   record;
  r       record;
  v_mf    text;
  v_nom   text;
  v_mail  text;
  v_refus text;
  v_org   record;
  v_vus   text[] := array[]::text[];
  v_lettre record;
begin
  select id, kind, jurisdiction into v_cab
    from identity.organizations where id = p_cabinet and archived_at is null;
  if v_cab.id is null or v_cab.kind <> 'cabinet'
     or not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) is distinct from 'array' or jsonb_array_length(p_lignes) > 500 then
    raise exception 'refus.import.trop_de_lignes' using errcode = '22023';
  end if;
  -- La liste entière compte avant la première réponse : au-delà du plafond du jour, rien n'est dit.
  perform app.compter_les_matricules(p_cabinet, array(
    select upper(btrim(e.value ->> 'matricule'))
      from jsonb_array_elements(p_lignes) e
      cross join lateral app.lettre_de_controle_du_matricule(
                           v_cab.jurisdiction, upper(btrim(e.value ->> 'matricule'))) l
     where nullif(btrim(coalesce(e.value ->> 'matricule', '')), '') is not null
       and public.identifiant_verifier(v_cab.jurisdiction, 'matricule_fiscal',
                                       upper(btrim(e.value ->> 'matricule'))) is null
       and (l.attendue is null or l.attendue is not distinct from l.lue
            or l.effet is distinct from 'bloque')));
  for r in select e.value as v, e.ordinality::int as n
             from jsonb_array_elements(p_lignes) with ordinality e loop
    ligne := r.n;
    organisation := null;
    avertissement := null;
    v_mf := upper(nullif(trim(coalesce(r.v ->> 'matricule', '')), ''));
    v_nom := nullif(trim(coalesce(r.v ->> 'raison_sociale', '')), '');
    v_mail := lower(nullif(trim(coalesce(r.v ->> 'email', '')), ''));
    if v_mf is null then
      statut := 'a_corriger'; motif := 'refus.dossier.matricule_requis'; return next; continue;
    end if;
    v_refus := public.identifiant_verifier(v_cab.jurisdiction, 'matricule_fiscal', v_mf);
    if v_refus is not null then
      statut := 'a_corriger'; motif := v_refus; return next; continue;
    end if;
    -- La lettre de contrôle, par la règle du pack (3.4) : elle avertit, ou
    -- bloque si le pack le dit ; sans règle au pack, rien n'est jugé.
    select * into v_lettre from app.lettre_de_controle_du_matricule(v_cab.jurisdiction, v_mf);
    if v_lettre.attendue is not null and v_lettre.attendue is distinct from v_lettre.lue then
      if v_lettre.effet = 'bloque' then
        statut := 'a_corriger'; motif := 'refus.identifiant.lettre_de_controle';
        return next; continue;
      end if;
      avertissement := 'cab.cli.matricule.lettre';
    end if;
    if v_mf = any(v_vus) then
      statut := 'a_corriger'; motif := 'refus.import.matricule_en_double'; return next; continue;
    end if;
    v_vus := v_vus || v_mf;
    select o.id, o.name into v_org
      from identity.organizations o
     where o.archived_at is null and upper(trim(o.legal_id)) = v_mf;
    if v_org.id is not null then
      if exists (select 1 from identity.engagements e
                  where e.cabinet_org_id = p_cabinet and e.pme_org_id = v_org.id
                    and e.status in ('propose', 'actif')) then
        statut := 'deja_client'; motif := null;
        -- Le nom ne se rend que pour un client du cabinet : une demande sans réponse n'en fait pas un.
        organisation := (select v_org.name
                          where exists (select 1 from identity.engagements e
                                         where e.cabinet_org_id = p_cabinet
                                           and e.pme_org_id = v_org.id and e.status = 'actif'));
      else
        statut := 'existant'; motif := null;
      end if;
      return next; continue;
    end if;
    if v_nom is null then
      statut := 'a_corriger'; motif := 'refus.dossier.raison_sociale_requise'; return next; continue;
    end if;
    if v_mail is null or v_mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      statut := 'a_corriger'; motif := 'refus.invitation.adresse'; return next; continue;
    end if;
    statut := 'pret'; motif := null;
    return next;
  end loop;
end
$function$;

CREATE OR REPLACE FUNCTION public.matricule_examiner(p_cabinet uuid, p_valeur text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_juridiction text;
  v_mf text := upper(nullif(btrim(coalesce(p_valeur, '')), ''));
  v_lettre record;
  v_societe uuid;
begin
  select o.jurisdiction into v_juridiction
    from identity.organizations o
   where o.id = p_cabinet and o.kind = 'cabinet' and o.archived_at is null;
  if v_juridiction is null or not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  if v_mf is null
     or public.identifiant_verifier(v_juridiction, 'matricule_fiscal', v_mf) is not null then
    return jsonb_build_object('complet', false);
  end if;

  perform app.compter_les_matricules(p_cabinet, array[v_mf]);

  select * into v_lettre from app.lettre_de_controle_du_matricule(v_juridiction, v_mf);
  select o.id into v_societe
    from identity.organizations o
   where o.kind = 'pme' and o.archived_at is null and upper(btrim(o.legal_id)) = v_mf
   order by o.created_at
   limit 1;

  return jsonb_build_object(
    'complet', true,
    'lettre', case when v_lettre.attendue is null then null
                   when v_lettre.attendue = v_lettre.lue then 'conforme'
                   else 'discordante' end,
    'societe', case
      when v_societe is null
           and exists (select 1 from identity.organizations o
                        where o.jurisdiction = v_juridiction and o.archived_at is not null
                          and upper(btrim(o.legal_id)) = v_mf) then 'archivee'
      when v_societe is null then 'nouvelle'
      when exists (select 1 from identity.engagements e
                    where e.cabinet_org_id = p_cabinet and e.pme_org_id = v_societe
                      and e.status in ('propose', 'actif')) then 'deja_cliente'
      else 'existante' end);
end
$function$;

commit;
