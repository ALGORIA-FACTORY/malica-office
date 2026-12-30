-- Chaque porte qui répond d'un matricule le compte, et un trou de la grille se dit dans la langue lue.
--
-- Corriger le matricule d'une société, modifier un dossier, définir ou créer une organisation se
-- comptent comme les autres vérifications du jour (20261231822100), sous les mêmes plafonds.
--
-- Pour un cabinet, le compte est celui du cabinet. Pour une personne qui agit sur sa propre société, il
-- n'y a pas de cabinet : le compte est le sien. Une société dont elle est déjà membre ne compte pas.
--
-- Un refus annule la transaction : l'API compte donc d'abord par sa propre connexion. L'erreur dit le
-- cabinet concerné (`hint`), pour que la tour le voie ; elle ne sort pas de l'API.
--
-- Le détail d'un trou de la grille ne porte plus de phrase : une date, un code ou rien. La phrase est
-- celle de l'écran.
--
-- REJEU (R11) : aucune horloge dans les écritures.

begin;

/* ============================================ LE COMPTE D'UNE PERSONNE */

alter table plateforme.matricules_verifies drop constraint matricules_verifies_pkey;
alter table plateforme.matricules_verifies
  alter column tenant_id drop not null,
  add column personne_id uuid references auth.users (id) on delete cascade,
  add constraint matricules_verifies_un_compte check (num_nonnulls(tenant_id, personne_id) = 1),
  add constraint matricules_verifies_une_fois
      unique nulls not distinct (tenant_id, personne_id, jour, empreinte);
create index matricules_verifies_personne_idx on plateforme.matricules_verifies (personne_id);
comment on column plateforme.matricules_verifies.personne_id is
  'La personne qui a vérifié pour sa propre société, sans cabinet. Vide pour un cabinet.';

drop function app.compter_les_matricules(uuid, text[]);
create function app.compter_les_matricules(p_cabinet uuid, p_matricules text[], p_personne uuid default null)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_jour        date := case when p_cabinet is null then plateforme.jour_de_la_plateforme()
                             else (now() at time zone app.fuseau_du_cabinet(p_cabinet))::date end;
  v_plafonds    record;
  v_nouveaux    integer;
  v_total       integer;
  v_decouvertes integer;
begin
  perform pg_advisory_xact_lock(
    hashtextextended('verification_de_matricules:' || coalesce(p_cabinet, p_personne) || ':' || v_jour, 0));

  insert into plateforme.matricules_verifies as v (tenant_id, personne_id, jour, empreinte, decouverte)
  select p_cabinet, p_personne, v_jour, extensions.hmac(convert_to(m.mf, 'UTF8'), c.cle, 'sha256'),
         exists (select 1 from identity.organizations o
                  where o.id is distinct from p_cabinet and upper(btrim(o.legal_id)) = m.mf)
    from (select distinct u.mf from unnest(p_matricules) as u(mf)) m
   cross join plateforme.cle_des_empreintes c
   where not exists (select 1
                       from identity.organizations o
                       join identity.engagements e on e.pme_org_id = o.id
                      where upper(btrim(o.legal_id)) = m.mf and o.archived_at is null
                        and e.cabinet_org_id = p_cabinet and e.status in ('propose', 'actif'))
     and not exists (select 1
                       from identity.organizations o
                       join identity.memberships a on a.tenant_id = o.id
                      where upper(btrim(o.legal_id)) = m.mf and o.archived_at is null
                        and a.user_id = p_personne)
      on conflict (tenant_id, personne_id, jour, empreinte) do update set decouverte = true
   where excluded.decouverte and not v.decouverte;
  get diagnostics v_nouveaux = row_count;
  if v_nouveaux = 0 then
    return;
  end if;

  select * into strict v_plafonds from app.plafonds_de_verification(p_cabinet);
  select count(*), count(*) filter (where v.decouverte) into v_total, v_decouvertes
    from plateforme.matricules_verifies v
   where v.tenant_id is not distinct from p_cabinet
     and v.personne_id is not distinct from p_personne and v.jour = v_jour;
  if v_decouvertes > v_plafonds.decouvertes_par_jour then
    raise exception 'refus.verification.plafond_du_jour'
      using errcode = '22023', detail = 'decouvertes', hint = coalesce(p_cabinet::text, '');
  end if;
  if v_total > v_plafonds.par_jour then
    raise exception 'refus.verification.plafond_du_jour'
      using errcode = '22023', detail = 'par_jour', hint = coalesce(p_cabinet::text, '');
  end if;
end
$function$;

revoke all on function app.compter_les_matricules(uuid, text[], uuid) from public, anon, authenticated;

/* Compte un matricule bien formé pour la personne de la session, ou refuse l'appel. */
create function app.compter_un_matricule_de_la_personne(p_juridiction text, p_matricule text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_mf text := upper(btrim(p_matricule));
begin
  if auth.uid() is not null
     and public.identifiant_verifier(p_juridiction, 'matricule_fiscal', v_mf) is null then
    perform app.compter_les_matricules(null, array[v_mf], auth.uid());
  end if;
end
$function$;
revoke all on function app.compter_un_matricule_de_la_personne(text, text)
  from public, anon, authenticated;
grant execute on function app.compter_un_matricule_de_la_personne(text, text) to portier;

/* Le cabinet au nom duquel la personne de la session corrige une société, ou rien. */
create function app.cabinet_qui_corrige(p_org uuid)
returns uuid
language sql
stable
security definer
set search_path to ''
as $function$
  select e.cabinet_org_id
    from identity.engagements e
   where e.pme_org_id = p_org and e.status = 'actif'
     and app.has_org_role(e.cabinet_org_id, array['expert'])
   order by e.cabinet_org_id
   limit 1
$function$;
revoke all on function app.cabinet_qui_corrige(uuid) from public, anon, authenticated;
grant execute on function app.cabinet_qui_corrige(uuid) to portier;

/*
 * Le compte d'avant la porte, pour une société (`p_org`) que la personne corrige : le sien si elle la
 * dirige, celui de son cabinet sinon. Sans droit sur elle, rien ne compte : la porte refusera.
 */
create function plateforme.matricule_de_la_societe_compter(p_acteur uuid, p_org uuid, p_matricule text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_cabinet uuid;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_acteur)::text, true);
  if app.has_org_role(p_org, array['dirigeant', 'expert']) then
    perform app.compter_un_matricule_de_la_personne(
      (select o.jurisdiction from identity.organizations o where o.id = p_org), p_matricule);
    return;
  end if;
  v_cabinet := app.cabinet_qui_corrige(p_org);
  if v_cabinet is not null then
    perform app.compter_un_matricule(v_cabinet, p_matricule);
  end if;
end
$function$;
revoke all on function plateforme.matricule_de_la_societe_compter(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function plateforme.matricule_de_la_societe_compter(uuid, uuid, text) to malica_api;

/* Le même, avant qu'une organisation existe : le compte est celui de la personne. */
create function plateforme.matricule_de_la_personne_compter(p_acteur uuid, p_juridiction text, p_matricule text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_acteur)::text, true);
  perform app.compter_un_matricule_de_la_personne(p_juridiction, p_matricule);
end
$function$;
revoke all on function plateforme.matricule_de_la_personne_compter(uuid, text, text)
  from public, anon, authenticated;
grant execute on function plateforme.matricule_de_la_personne_compter(uuid, text, text) to malica_api;

/* ============================================ LES PORTES */

CREATE OR REPLACE FUNCTION public.cabinet_modifier_dossier(p_cabinet uuid, p_pme uuid, p_nom text, p_legal_id text, p_adresse text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_nom     text := nullif(trim(coalesce(p_nom, '')), '');
  v_mf      text := upper(nullif(trim(coalesce(p_legal_id, '')), ''));
  v_adresse text := nullif(trim(coalesce(p_adresse, '')), '');
  v_org     record;
  v_refus   text;
begin
  if not app.has_org_role(p_cabinet, array['expert'])
     or not exists (select 1 from identity.engagements e
                     where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_pme
                       and e.status = 'actif') then
    raise exception 'refus.reserve.expert_mandate' using errcode = '42501';
  end if;
  select id, name, legal_id, jurisdiction, adresse into v_org
    from identity.organizations where id = p_pme and archived_at is null;
  if v_org.id is null then
    raise exception 'refus.reserve.expert_mandate' using errcode = '42501';
  end if;
  if v_nom is null then
    raise exception 'refus.dossier.raison_sociale_requise' using errcode = '22023';
  end if;
  if v_mf is null then
    raise exception 'refus.dossier.matricule_requis' using errcode = '22023';
  end if;
  if v_mf is distinct from upper(coalesce(v_org.legal_id, '')) then
    -- Le matricule se fige à la première pièce reçue.
    if exists (select 1 from public.pieces_v p where p.tenant_id = p_pme) then
      raise exception 'refus.dossier.matricule_fige' using errcode = '22023';
    end if;
    v_refus := public.identifiant_verifier(v_org.jurisdiction, 'matricule_fiscal', v_mf);
    if v_refus is not null then
      raise exception '%', v_refus using errcode = '22023';
    end if;
    perform app.compter_un_matricule(p_cabinet, v_mf);
    if exists (select 1 from identity.organizations o
                where o.archived_at is null and o.id <> p_pme
                  and upper(trim(o.legal_id)) = v_mf) then
      raise exception 'refus.dossier.matricule_existant' using errcode = '23505';
    end if;
  end if;
  update identity.organizations
     set name = v_nom, legal_id = v_mf, adresse = v_adresse
   where id = p_pme;
  update identity.entities set name = v_nom
   where tenant_id = p_pme and is_default and name = v_org.name;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_pme, auth.uid(), 'dossier.modifie', 'identity', 'organizations', p_pme,
          jsonb_build_object('cabinet', p_cabinet,
                             'avant', jsonb_build_object('nom', v_org.name, 'legalId', v_org.legal_id,
                                                         'adresse', v_org.adresse),
                             'apres', jsonb_build_object('nom', v_nom, 'legalId', v_mf,
                                                         'adresse', v_adresse)));
  return jsonb_build_object('id', p_pme, 'name', v_nom, 'legalId', v_mf, 'adresse', v_adresse);
end
$function$;

CREATE OR REPLACE FUNCTION public.organisation_corriger_matricule(p_org uuid, p_matricule text, p_piece uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_mf      text := upper(nullif(btrim(coalesce(p_matricule, '')), ''));
  v_org     record;
  v_cabinet uuid;
  v_refus   text;
  v_lettre  record;
  v_avert   text;
begin
  select o.id, o.name, o.legal_id, o.jurisdiction, o.adresse into v_org
    from identity.organizations o
   where o.id = p_org and o.archived_at is null;
  if v_org.id is null then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  if not app.has_org_role(p_org, array['dirigeant', 'expert']) then
    v_cabinet := app.cabinet_qui_corrige(p_org);
    if v_cabinet is null then
      raise exception 'refus.introuvable.organisation' using errcode = '42501';
    end if;
  end if;

  if v_mf is null then
    raise exception 'refus.dossier.matricule_requis' using errcode = '22023';
  end if;
  v_refus := public.identifiant_verifier(v_org.jurisdiction, 'matricule_fiscal', v_mf);
  if v_refus is not null then
    raise exception '%', v_refus using errcode = '22023';
  end if;
  select * into v_lettre from app.lettre_de_controle_du_matricule(v_org.jurisdiction, v_mf);
  if v_lettre.attendue is not null and v_lettre.attendue is distinct from v_lettre.lue then
    if v_lettre.effet = 'bloque' then
      raise exception 'refus.identifiant.lettre_de_controle' using errcode = '22023';
    end if;
    v_avert := 'lettre';
  end if;
  if p_piece is not null and not app.piece_de_l_organisation(p_org, p_piece) then
    raise exception 'refus.organisation.carte_inconnue' using errcode = '22023';
  end if;

  -- Le même matricule : rien ne change, rien ne s'écrit.
  if v_mf = upper(btrim(coalesce(v_org.legal_id, ''))) then
    return jsonb_build_object('id', p_org, 'legalId', v_mf, 'avant', v_org.legal_id,
                              'change', false, 'avertissement', v_avert);
  end if;

  if v_cabinet is null then
    if app.matricule_fige_par_les_pieces(p_org) then
      raise exception 'refus.organisation.matricule_par_le_cabinet' using errcode = '22023';
    end if;
    perform app.compter_un_matricule_de_la_personne(v_org.jurisdiction, v_mf);
    update identity.organizations set legal_id = v_mf where id = p_org;
  else
    -- La règle du cabinet, telle quelle : figé dès la première pièce, doublon refusé.
    perform public.cabinet_modifier_dossier(v_cabinet, p_org, v_org.name, v_mf, v_org.adresse);
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_org, auth.uid(), 'organisation.matricule_corrige', 'identity', 'organizations', p_org,
          jsonb_build_object('avant', v_org.legal_id, 'apres', v_mf, 'piece_id', p_piece,
                             'cabinet', v_cabinet, 'avertissement', v_avert));

  return jsonb_build_object('id', p_org, 'legalId', v_mf, 'avant', v_org.legal_id,
                            'change', true, 'avertissement', v_avert);
end
$function$;

/* ============================================ LE DÉTAIL D'UN TROU */

CREATE OR REPLACE FUNCTION plateforme.grille_trous(p_effective_from date, p_offres jsonb, p_recharges jsonb)
 RETURNS TABLE(code text, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o       record;
  r       record;
  -- L'offre et le palier précédents, rang après rang (vides au premier).
  p_code  text;
  p_prix  numeric;
  p_lect  integer;
  p_siege integer;
  p_rech  boolean;
  p_compt integer;
  v_marge numeric := 0;
  v_jour   date;
  v_preavis smallint;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  v_preavis := notif.preavis_en_vigueur('grille.changement', v_jour);

  if p_effective_from is null or p_effective_from <= v_jour then
    code := 'date_passee';
    detail := (v_jour + 1)::text;
    return next;
  else
    -- Un changement de prix se dit à tous un mois avant au moins (décision du CEO du
    -- 28 novembre 2026) : le délai est un paramètre daté, jamais un nombre du code.
    if v_preavis is null then
      code := 'preavis_non_regle';
      detail := '';
      return next;
    elsif p_effective_from < v_jour + v_preavis then
      code := 'preavis_insuffisant';
      detail := (v_jour + v_preavis)::text;
      return next;
    end if;
    -- Un prix daté ne se remplace pas : deux grilles pour la même date, jamais.
    if exists (select 1 from plateforme.grilles_publiees g where g.effective_from = p_effective_from)
       or exists (select 1 from ref.offres x where x.effective_from = p_effective_from)
       or exists (select 1 from ref.recharges x where x.effective_from = p_effective_from) then
      code := 'date_deja_publiee';
      detail := p_effective_from::text;
      return next;
    end if;
  end if;

  if jsonb_typeof(p_offres) is distinct from 'array' or jsonb_array_length(p_offres) = 0 then
    code := 'offres_absentes'; detail := ''; return next;
    return;
  end if;

  -- Une offre connue ne disparaît pas de la grille.
  for o in
    select distinct x.code from ref.offres x
     where not exists (select 1 from jsonb_array_elements(p_offres) e where e ->> 'code' = x.code)
  loop
    code := 'offre_manquante'; detail := o.code; return next;
  end loop;

  for o in
    select e ->> 'rang' as rang, count(*) as n
      from jsonb_array_elements(p_offres) e group by 1 having count(*) > 1
  loop
    code := 'rang_double'; detail := o.rang; return next;
  end loop;

  -- Rang après rang : plus cher, plus de lectures, pas moins de personnes, et
  -- une lecture qui revient moins cher.
  p_code := null;
  for o in
    select e ->> 'code' as code,
           (e ->> 'rang')::int as rang,
           (e ->> 'prix_mensuel_ht')::numeric as prix,
           ((e ->> 'lectures_par_organisation')::int
             * coalesce((e ->> 'organisations_incluses')::int, 1)) as lectures,
           (e ->> 'sieges_inclus')::int as sieges,
           (e ->> 'sieges_max')::int as sieges_max,
           coalesce((e ->> 'recharges_permises')::boolean, true) as recharges,
           (e ->> 'places_comptable_incluses')::int as comptable
      from jsonb_array_elements(p_offres) e
     order by (e ->> 'rang')::int
  loop
    if o.prix is null or o.lectures is null or o.lectures <= 0 or o.sieges is null then
      code := 'offre_incomplete'; detail := o.code; return next;
      continue;
    end if;
    -- La place « comptable » est comprise dans chaque offre, dès la première
    -- (décision du 12 novembre 2026, 7.2) : une offre qui n'en porte pas a un
    -- trou, et une offre supérieure n'en donne jamais moins.
    if o.comptable is null or o.comptable < 1 then
      code := 'place_comptable_absente'; detail := o.code; return next;
    elsif p_code is not null and p_compt is not null and o.comptable < p_compt then
      code := 'places_comptable_decroissantes'; detail := p_code || ' -> ' || o.code;
      return next;
    end if;
    if o.sieges_max is not null and o.sieges_max < o.sieges then
      code := 'places_incoherentes'; detail := o.code; return next;
    end if;
    if p_code is not null then
      if o.prix <= p_prix then
        code := 'prix_non_croissant'; detail := p_code || ' -> ' || o.code; return next;
      end if;
      if o.lectures <= p_lect then
        code := 'lectures_non_croissantes'; detail := p_code || ' -> ' || o.code; return next;
      end if;
      if o.sieges < p_siege then
        code := 'personnes_decroissantes'; detail := p_code || ' -> ' || o.code; return next;
      end if;
      if o.prix / o.lectures > p_prix / p_lect then
        code := 'monter_coute_plus_a_la_lecture'; detail := p_code || ' -> ' || o.code;
        return next;
      end if;
      -- Ce que coûte une lecture de plus en montant : une recharge ne doit
      -- jamais faire mieux, sur une offre qui admet les recharges.
      if p_rech and o.lectures > p_lect then
        v_marge := greatest(v_marge, (o.prix - p_prix) / (o.lectures - p_lect));
      end if;
    end if;
    p_code := o.code; p_prix := o.prix; p_lect := o.lectures;
    p_siege := o.sieges; p_rech := o.recharges; p_compt := o.comptable;
  end loop;

  -- Les recharges : plus chères et plus grosses rang après rang, la plus
  -- grosse la plus avantageuse, et aucune moins chère que de monter.
  if jsonb_typeof(p_recharges) = 'array' then
    p_code := null;
    for r in
      select e ->> 'code' as code,
             (e ->> 'rang')::int as rang,
             (e ->> 'prix_ht')::numeric as prix,
             (e ->> 'lectures')::int as lectures
        from jsonb_array_elements(p_recharges) e
       order by (e ->> 'rang')::int
    loop
      if r.prix is null or r.prix <= 0 or r.lectures is null or r.lectures <= 0 then
        code := 'recharge_incomplete'; detail := r.code; return next;
        continue;
      end if;
      if r.prix / r.lectures < v_marge then
        code := 'recharge_brule_l_offre_suivante'; detail := r.code; return next;
      end if;
      if p_code is not null then
        if r.prix <= p_prix or r.lectures <= p_lect then
          code := 'paliers_non_croissants'; detail := p_code || ' -> ' || r.code; return next;
        end if;
        if r.prix / r.lectures > p_prix / p_lect then
          code := 'gros_palier_moins_avantageux'; detail := p_code || ' -> ' || r.code;
          return next;
        end if;
      end if;
      p_code := r.code; p_prix := r.prix; p_lect := r.lectures;
    end loop;
  end if;
end
$function$;

commit;
