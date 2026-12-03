-- Un prix publié ne se réécrit jamais, et se dit à tous un mois avant.
--
-- ================================================================== POURQUOI
--
-- Décisions du CEO du 28 novembre 2026 : un changement de prix ne touche jamais ce qui est déjà
-- facturé ni une période déjà payée ; il est notifié à tous au moins un mois avant ; les prix
-- sont datés en base et jamais modifiés après coup ; le préavis est un paramètre (30 jours) ;
-- la trace est nominative.
--
-- Mesuré par l'audit des prix D8 (28 novembre 2026, prototype `correctif_prototype.sql`) :
--   - la tour pouvait publier un prix pour DEMAIN : aucun préavis, ni dans le code ni en base ;
--   - `ref.offres` n'avait aucun déclencheur : le propriétaire de la base réécrivait un prix déjà
--     utilisé, et le robot émettait alors un complément de 5,806 HT sur une période déjà payée ;
--   - aucun message ne prévenait personne d'un changement de prix ;
--   - deux prix pour la même date étaient refusés, mais par un message brut de la base ;
--   - la trace nominative existait déjà (`plateforme.grilles_publiees`, `publie_par`).
--
-- ================================================================== CE QUI SE FAIT
--
--   1. Le préavis est une donnée : `notif.preavis`, code `grille.changement`, 30 jours, daté.
--      Sans ligne en vigueur, la publication est refusée (`preavis_non_regle`) : jamais un repli
--      à zéro. Le plafond de 30 jours du CHECK d'origine (écrit pour l'échéance qui approche)
--      est relevé : un préavis plus long doit pouvoir se régler.
--   2. Un prix daté ne se réécrit plus : `app.deny_mutation` sur les colonnes de prix (et celles
--      qui disent ce que le prix achète) de `ref.offres` et `ref.recharges`, et sur tout DELETE.
--      Les autres colonnes (rang, recharges permises, plafonds) restent modifiables : les
--      migrations d'avant se rejouent. LIMITE connue : un INSERT daté du passé n'est pas
--      refusé ici (l'ajout reste permis) ; seule la porte `grille_publier` impose préavis et
--      date libre.
--   3. `plateforme.grille_trous` (la tour affiche tous les trous ensemble) dit désormais, en plus
--      de `date_passee` : `preavis_insuffisant` (avec la première date permise),
--      `preavis_non_regle`, et `date_deja_publiee` (deux prix pour la même date). Le jour de
--      référence est celui de la plateforme (son fuseau), plus l'heure du serveur.
--   4. L'annonce naît avec la publication, dans la même transaction (`plateforme.annonces_de_prix`) :
--      un prix publié sans annonce à faire n'existe pas.
--   5. Le gabarit `grille.changement` (app et courriel, fr/en/ar) et la porte de reprise
--      `plateforme.annonce_de_prix_reprendre` : idempotente, une clé de sujet par personne,
--      par `notif.emettre`. AUCUN envoi réel : seule l'alerte de l'application s'écrit ; le
--      courriel ne part que si une ligne de `notif.diffusions` l'ouvre, et aucune ne l'ouvre.
--      Qui est « tout le monde » : INCERTAIN, à confirmer avec le CEO (voir
--      `annonce_de_prix_destinataires`).
--
-- Hors périmètre, volontairement : que le renouvellement prenne le prix du début de période
-- (D8-bis, lot P1/P4) ; sans lui, le préavis ne touche que les périodes qui s'ouvrent après la
-- date d'effet par un changement d'offre.

begin;

-- --- 1. Le préavis -----------------------------------------------------------------------

alter table notif.preavis drop constraint preavis_jours_check;
alter table notif.preavis add constraint preavis_jours_check check (jours between 1 and 365);

insert into notif.preavis (code, jours, valid_from)
values ('grille.changement', 30, date '2026-11-28');

create or replace function notif.preavis_en_vigueur(p_code text, p_jour date)
returns smallint
language sql
stable
security definer
set search_path = ''
as $$
  select p.jours
    from notif.preavis p
   where p.code = p_code and p.valid_from <= p_jour
     and (p.valid_to is null or p.valid_to > p_jour)
   order by p.valid_from desc
   limit 1
$$;
revoke all on function notif.preavis_en_vigueur(text, date) from public, anon, authenticated;

-- --- 2. Un prix daté ne se réécrit pas ---------------------------------------------------

create trigger offres_prix_ne_se_reecrivent_pas
  before update of code, prix_mensuel_ht, prix_siege_sup, prix_organisation_sup,
                   lectures_par_organisation, lectures_par_siege_sup, sieges_inclus,
                   organisations_incluses, effective_from
         or delete
  on ref.offres
  for each row execute function app.deny_mutation();

create trigger recharges_prix_ne_se_reecrivent_pas
  before update of code, prix_ht, lectures, effective_from
         or delete
  on ref.recharges
  for each row execute function app.deny_mutation();

-- --- 4. L'annonce ---------------------------------------------------------------------------

create table plateforme.annonces_de_prix (
  grille_id        uuid primary key references plateforme.grilles_publiees(id),
  effective_from   date not null,
  preavis_jours    smallint not null check (preavis_jours >= 1),
  a_annoncer_avant date not null,
  creee_le         timestamptz not null default now(),
  annoncee_le      timestamptz,
  destinataires    integer not null default 0 check (destinataires >= 0),
  erreurs          integer not null default 0 check (erreurs >= 0),
  check (a_annoncer_avant = effective_from - preavis_jours)
);
alter table plateforme.annonces_de_prix enable row level security;
create policy annonces_de_prix_lire on plateforme.annonces_de_prix for select to authenticated
  using ((select app.is_platform()));
grant select on plateforme.annonces_de_prix to authenticated;
comment on table plateforme.annonces_de_prix is
  'Une ligne par grille publiée : ce qui reste à dire aux utilisateurs avant le changement de '
  'prix. Seuls annoncee_le, destinataires et erreurs bougent, par la porte de reprise.';

create or replace function plateforme.annonce_de_prix_ne_se_reecrit_pas()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE'
     or (to_jsonb(new) - 'annoncee_le' - 'destinataires' - 'erreurs')
        is distinct from (to_jsonb(old) - 'annoncee_le' - 'destinataires' - 'erreurs')
     or (old.annoncee_le is not null and new.annoncee_le is distinct from old.annoncee_le) then
    raise exception 'R7 : % interdit sur %.% — une annonce de prix ne se réécrit pas',
      tg_op, tg_table_schema, tg_table_name using errcode = 'restrict_violation';
  end if;
  return new;
end
$$;
revoke all on function plateforme.annonce_de_prix_ne_se_reecrit_pas() from public;
create trigger annonces_de_prix_ne_se_reecrivent_pas
  before update or delete on plateforme.annonces_de_prix
  for each row execute function plateforme.annonce_de_prix_ne_se_reecrit_pas();

-- Qui a lancé chaque reprise, quand, avec quel résultat : ajout seul, nominatif.
create table plateforme.annonces_de_prix_reprises (
  id         uuid primary key default gen_random_uuid(),
  grille_id  uuid not null references plateforme.annonces_de_prix(grille_id),
  repris_par uuid not null,
  repris_le  timestamptz not null default now(),
  emis       integer not null check (emis >= 0),
  erreurs    integer not null check (erreurs >= 0)
);
create index annonces_de_prix_reprises_grille_idx on plateforme.annonces_de_prix_reprises (grille_id);
alter table plateforme.annonces_de_prix_reprises enable row level security;
create policy annonces_de_prix_reprises_lire on plateforme.annonces_de_prix_reprises
  for select to authenticated using ((select app.is_platform()));
grant select on plateforme.annonces_de_prix_reprises to authenticated;
create trigger annonces_de_prix_reprises_ne_se_reecrivent_pas
  before update or delete on plateforme.annonces_de_prix_reprises
  for each row execute function app.deny_mutation();

-- --- 3 et 4. La porte de la grille : les trous, puis l'annonce -----------------------------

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
  v_jour  date := facturation.jour_de_la_plateforme();
  v_preavis smallint := notif.preavis_en_vigueur('grille.changement', v_jour);
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;

  if p_effective_from is null or p_effective_from <= v_jour then
    code := 'date_passee';
    detail := 'une grille se publie pour demain ou plus tard';
    return next;
  else
    -- Un changement de prix se dit à tous un mois avant au moins (décision du CEO du
    -- 28 novembre 2026) : le délai est un paramètre daté, jamais un nombre du code.
    if v_preavis is null then
      code := 'preavis_non_regle';
      detail := 'aucun préavis en vigueur pour un changement de grille';
      return next;
    elsif p_effective_from < v_jour + v_preavis then
      code := 'preavis_insuffisant';
      detail := format('au plus tôt le %s (%s jours de préavis)', v_jour + v_preavis, v_preavis);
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
    code := 'offres_absentes'; detail := 'la grille ne porte aucune offre'; return next;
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

CREATE OR REPLACE FUNCTION plateforme.grille_publier(p_effective_from date, p_offres jsonb, p_recharges jsonb, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_trous jsonb;
  v_id    uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'detail', t.detail)), '[]')
    into v_trous
    from plateforme.grille_trous(p_effective_from, p_offres, p_recharges) t;
  if jsonb_array_length(v_trous) > 0 then
    raise exception '%', app.refus_avec_valeurs('refus.grille.trous', 'trous', (v_trous)::text) using errcode = 'check_violation';
  end if;

  insert into ref.offres
    (code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max,
     prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max,
     prix_organisation_sup, rang, recharges_permises, places_comptable_incluses,
     effective_from)
  select e ->> 'code', e ->> 'libelle', (e ->> 'prix_mensuel_ht')::numeric,
         (e ->> 'lectures_par_organisation')::int, (e ->> 'sieges_inclus')::int,
         (e ->> 'sieges_max')::int, coalesce((e ->> 'prix_siege_sup')::numeric, 0),
         coalesce((e ->> 'lectures_par_siege_sup')::int, 0),
         coalesce((e ->> 'organisations_incluses')::int, 1), (e ->> 'organisations_max')::int,
         coalesce((e ->> 'prix_organisation_sup')::numeric, 0), (e ->> 'rang')::int,
         coalesce((e ->> 'recharges_permises')::boolean, true),
         (e ->> 'places_comptable_incluses')::int, p_effective_from
    from jsonb_array_elements(p_offres) e;

  insert into ref.recharges (code, libelle, prix_ht, lectures, validite_mois, rang, effective_from)
  select e ->> 'code', e ->> 'libelle', (e ->> 'prix_ht')::numeric, (e ->> 'lectures')::int,
         (e ->> 'validite_mois')::int, (e ->> 'rang')::int, p_effective_from
    from jsonb_array_elements(coalesce(p_recharges, '[]'::jsonb)) e;

  insert into plateforme.grilles_publiees (effective_from, offres, recharges, motif, publie_par)
  values (p_effective_from, p_offres, coalesce(p_recharges, '[]'::jsonb), p_motif, auth.uid())
  returning id into v_id;

  -- L'annonce naît avec la publication, dans la même transaction : un prix publié sans annonce
  -- à faire n'existe pas.
  insert into plateforme.annonces_de_prix (grille_id, effective_from, preavis_jours, a_annoncer_avant)
  select v_id, p_effective_from, v.p, p_effective_from - v.p
    from (select notif.preavis_en_vigueur('grille.changement',
                                          facturation.jour_de_la_plateforme()) as p) v;

  return jsonb_build_object('grille_id', v_id, 'effective_from', p_effective_from,
                            'offres', jsonb_array_length(p_offres),
                            'recharges', jsonb_array_length(coalesce(p_recharges, '[]'::jsonb)));
end
$function$;

-- --- 5. Le gabarit et la porte de reprise --------------------------------------------------
-- Courriel : inerte tant qu'aucune ligne de `notif.diffusions` ne l'ouvre (aucune ne le fait).

insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, ton, effective_from)
values
  ('grille.changement', 'app', 'fr', null,
   'Changement de tarif au {{date}}',
   'Les tarifs de Malica Office changent le {{date}}. Ce qui est déjà facturé et les périodes déjà payées ne changent pas.',
   null, null, 'alerte', date '2026-11-28'),
  ('grille.changement', 'app', 'en', null,
   'Price change on {{date}}',
   'Malica Office prices change on {{date}}. What is already invoiced and the periods already paid do not change.',
   null, null, 'alerte', date '2026-11-28'),
  ('grille.changement', 'app', 'ar', null,
   'تغيير في الأسعار بتاريخ {{date}}',
   'تتغيّر أسعار Malica Office بتاريخ {{date}}. ما سبقت فوترته والفترات المدفوعة مسبقًا لا يتغيّر.',
   null, null, 'alerte', date '2026-11-28'),
  ('grille.changement', 'email', 'fr', 'Malica Office — changement de tarif au {{date}}',
   'Changement de tarif au {{date}}',
   'Les tarifs de Malica Office changent le {{date}}, soit au moins {{preavis}} jours après cette annonce. Ce qui est déjà facturé et les périodes déjà payées ne changent pas.',
   null, null, 'neutre', date '2026-11-28'),
  ('grille.changement', 'email', 'en', 'Malica Office — price change on {{date}}',
   'Price change on {{date}}',
   'Malica Office prices change on {{date}}, at least {{preavis}} days after this notice. What is already invoiced and the periods already paid do not change.',
   null, null, 'neutre', date '2026-11-28'),
  ('grille.changement', 'email', 'ar', 'Malica Office — تغيير في الأسعار بتاريخ {{date}}',
   'تغيير في الأسعار بتاريخ {{date}}',
   'تتغيّر أسعار Malica Office بتاريخ {{date}}، أي بعد {{preavis}} يومًا على الأقل من هذا الإعلان. ما سبقت فوترته والفترات المدفوعة مسبقًا لا يتغيّر.',
   null, null, 'neutre', date '2026-11-28');

-- Qui est prévenu. INCERTAIN : « tous les utilisateurs » reste à définir avec le CEO. Retenu
-- ici : toute personne qui peut voir l'abonnement d'une licence non résiliée (le titulaire et
-- les candidats de chaque société de la licence) et celles de la comptabilité qui paie un
-- abonnement actif ou suspendu. Une personne n'est prévenue qu'une fois, dans une société.
create or replace function plateforme.annonce_de_prix_destinataires()
returns table (tenant_id uuid, personne uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (x.personne) x.tenant_id, x.personne
    from (
      select lo.tenant_id, c as personne
        from facturation.licences l
        join facturation.licence_organisations lo on lo.licence_id = l.id
        cross join lateral notif.candidats(lo.tenant_id) c
       where l.statut <> 'resiliee'
      union
      select facturation.societe_facturee(l.id), l.titulaire
        from facturation.licences l
       where l.statut <> 'resiliee'
      union
      select a.cabinet_tenant_id, c
        from facturation.acces a
        cross join lateral notif.candidats(a.cabinet_tenant_id) c
       where a.statut in ('actif', 'suspendu') and a.cabinet_tenant_id is not null
    ) x
    join identity.organizations o on o.id = x.tenant_id and o.archived_at is null
   where x.tenant_id is not null and x.personne is not null
   order by x.personne, x.tenant_id
$$;
revoke all on function plateforme.annonce_de_prix_destinataires() from public, anon, authenticated;

create or replace function plateforme.annonces_de_prix_lire()
returns table (grille_id uuid, effective_from date, a_annoncer_avant date, annoncee_le timestamptz,
               destinataires integer, erreurs integer, restants integer, en_retard boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
    select a.grille_id, a.effective_from, a.a_annoncer_avant, a.annoncee_le, a.destinataires,
           a.erreurs,
           (select count(*)::int from plateforme.annonce_de_prix_destinataires() d
             where not exists (select 1 from notif.envois e
                                where e.destinataire = d.personne and e.code = 'grille.changement'
                                  and e.sujet_cle = 'grille:' || a.grille_id::text || ':' || d.personne::text)),
           a.annoncee_le is null and facturation.jour_de_la_plateforme() > a.a_annoncer_avant
      from plateforme.annonces_de_prix a
     order by a.effective_from desc;
end
$$;
revoke all on function plateforme.annonces_de_prix_lire() from public, anon;
grant execute on function plateforme.annonces_de_prix_lire() to authenticated;

create or replace function plateforme.annonce_de_prix_reprendre(p_grille uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a        plateforme.annonces_de_prix;
  d        record;
  v_cle    text;
  v_emis   integer := 0;
  v_erreur integer := 0;
  v_jour   date := facturation.jour_de_la_plateforme();
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  -- Deux reprises ensemble : la seconde attend, puis ne voit plus que ce qui reste.
  perform pg_advisory_xact_lock(hashtextextended('annonce_de_prix:' || p_grille::text, 0));
  select x.* into a from plateforme.annonces_de_prix x where x.grille_id = p_grille;
  if a.grille_id is null then
    raise exception 'refus.annonce.introuvable' using errcode = 'no_data_found';
  end if;

  for d in select * from plateforme.annonce_de_prix_destinataires() loop
    v_cle := 'grille:' || a.grille_id::text || ':' || d.personne::text;
    continue when exists (select 1 from notif.envois e
                           where e.destinataire = d.personne and e.code = 'grille.changement'
                             and e.sujet_cle = v_cle);
    begin
      perform notif.emettre(d.tenant_id, 'grille.changement',
        jsonb_build_object('date', to_char(a.effective_from, 'DD/MM/YYYY'),
                           'effective_from', a.effective_from::text,
                           'preavis', a.preavis_jours),
        d.personne, v_cle, interval '1 day');
      v_emis := v_emis + 1;
    exception when others then
      -- Une personne qui échoue ne défait pas les autres : elle reste à reprendre, comptée.
      v_erreur := v_erreur + 1;
    end;
  end loop;

  update plateforme.annonces_de_prix x
     set destinataires = x.destinataires + v_emis,
         erreurs = v_erreur,
         annoncee_le = case when v_erreur = 0 then coalesce(x.annoncee_le, now())
                            else x.annoncee_le end
   where x.grille_id = a.grille_id;

  insert into plateforme.annonces_de_prix_reprises (grille_id, repris_par, emis, erreurs)
  values (a.grille_id, auth.uid(), v_emis, v_erreur);

  return jsonb_build_object('grille_id', a.grille_id, 'emis', v_emis, 'erreurs', v_erreur,
                            'annoncee', v_erreur = 0,
                            'en_retard', v_jour > a.a_annoncer_avant);
end
$$;
revoke all on function plateforme.annonce_de_prix_reprendre(uuid) from public, anon;
grant execute on function plateforme.annonce_de_prix_reprendre(uuid) to authenticated;

commit;
