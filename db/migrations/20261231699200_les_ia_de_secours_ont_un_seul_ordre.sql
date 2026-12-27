-- Les IA de secours : un seul ordre, réglé en un geste dans la tour (27 décembre 2026).
--
-- ================================================================== LA DÉCISION
--
-- Le dirigeant, le 27 décembre 2026 : Google participe à tout quand notre lecteur échoue, et toutes
-- les IA entrent dans ce même processus, chacune avec son modèle, son budget et son rang, réglables
-- dans la tour. Maquette approuvée : Google, puis Claude, puis DeepSeek, sur toutes les pièces.
--
-- ================================================================== CE QUI CHANGE
--
-- 1. `reglages_lecteur_google.rang` : la place de Google parmi les trois. En premier à la livraison.
--    Marche, arrêt et pages par mois restent ceux que la tour a réglés.
-- 2. `reglages_designation.en_marche` : un modèle s'arrête sans perdre son budget.
-- 3. `plateforme.secours_etat()` et `plateforme.secours_regler(ordre, motif)` : les trois ensemble,
--    dans une seule transaction. Ils remplacent les portes d'avant (`designation_etat`,
--    `designation_regler`, `lecteur_google_etat`, `lecteur_google_regler`), qui réglaient un rang à
--    la fois et ne pouvaient pas échanger deux modèles.
--
-- L'assistant n'est pas concerné : `app.chaine_de_l_assistant` lit le modèle et le budget de Claude
-- et de DeepSeek, jamais leur rang ni leur arrêt ici.
--
-- REJEU (R11) : `if not exists`, `create or replace`, dates en littéral.

begin;

alter table plateforme.reglages_lecteur_google
  add column if not exists rang smallint not null default 1 check (rang between 1 and 3);
alter table plateforme.reglages_lecteur_google alter column rang drop default;
comment on column plateforme.reglages_lecteur_google.rang is
  'La place de Google parmi les trois IA de secours : 1, avant tout modèle ; 3, après les deux.';

alter table plateforme.reglages_designation
  add column if not exists en_marche boolean not null default true;
comment on column plateforme.reglages_designation.en_marche is
  'Faux : ce modèle n''est pas appelé pour lire une pièce. L''assistant n''en dépend pas.';

create or replace function app.chaine_de_designation()
returns jsonb
language sql stable security definer set search_path to ''
as $function$
  with en_vigueur as (
    select distinct on (r.rang) r.rang, r.fournisseur, r.modele, r.role, r.periode,
           r.plafond_usd, r.motif, r.decide_le, r.en_marche
      from plateforme.reglages_designation r
     order by r.rang, r.decide_le desc, r.id desc
  ),
  -- Les modèles tarifés en lecture d'image, à la date du jour.
  vision as (
    select distinct p.provider, p.model
      from agents.model_pricing p
     where p.role = 'vision'
       and p.effective_from <= current_date
       and (p.effective_to is null or p.effective_to > current_date)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'rang', e.rang,
           'fournisseur', e.fournisseur,
           'modele', e.modele,
           'role', e.role,
           'periode', e.periode,
           'plafond', e.plafond_usd,
           'depense', d.depense,
           'epuise', d.depense >= e.plafond_usd,
           'en_marche', e.en_marche,
           'motif', e.motif,
           'decide_le', e.decide_le,
           'protocole', f.protocole,
           'url', replace(f.url, '{modele}', e.modele),
           'acces', f.acces,
           'cle_env', f.cle_env,
           'delai_ms', f.delai_ms,
           'modele_vision', coalesce(
             (select v.model from vision v
               where v.provider = e.fournisseur and v.model = e.modele),
             (select min(v.model) from vision v
               where v.provider = e.fournisseur
              having count(*) = 1))) order by e.rang), '[]'::jsonb)
    from en_vigueur e
    left join app.fournisseurs_ia_en_vigueur() f on f.fournisseur = e.fournisseur
    cross join lateral (select app.depense_du_fournisseur(e.fournisseur, e.periode) as depense) d
$function$;

-- Ce que le serveur appelle : un modèle arrêté n'y est pas.
create or replace function public.designation_chaine()
returns jsonb
language plpgsql stable security definer set search_path to ''
as $function$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(m order by (m ->> 'rang')::int)
                     from jsonb_array_elements(app.chaine_de_designation()) m
                    where (m ->> 'en_marche')::boolean), '[]'::jsonb);
end
$function$;

create or replace function public.lecture_google()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $function$
declare
  r plateforme.reglages_lecteur_google;
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  r := app.lecteur_google_en_vigueur();
  if r.en_marche is distinct from true then
    return null;
  end if;
  return jsonb_build_object(
    'url', replace(r.url, '{modele}', r.modele),
    'modele', r.modele,
    'delai_ms', r.delai_ms,
    'rang', r.rang,
    'restantes', greatest(0, r.pages_par_mois - app.pages_google_du_mois(clock_timestamp())));
end
$function$;

-- Rien ne part quand les TROIS sont arrêtées ou à zéro. Les deux modèles à zéro suffisaient
-- (`20261231681700`) : ils auraient coupé Google, qui a sa propre limite de pages.
create or replace function app.envoi_sous_les_plafonds(p_tenant uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with rangs as (
    select distinct on (r.rang) r.plafond_usd > 0 and r.en_marche as sert
      from plateforme.reglages_designation r
     order by r.rang, r.decide_le desc, r.id desc
  ),
  google as (
    select coalesce(g.en_marche and g.pages_par_mois > 0, false) as sert
      from app.lecteur_google_en_vigueur() g
  )
  select case
    when (select r.plafond_usd_par_org_mois from plateforme.reglages_ia r
           order by r.decide_le desc, r.id desc limit 1) = 0
      or not (coalesce((select bool_or(sert) from rangs), true)
              or coalesce((select sert from google), false))
      then 'aucun'
    when n.niveau = 'texte_et_image' and p_tenant is not null and app.plafond_ia_atteint(p_tenant)
      then 'texte'
    else n.niveau
  end
  from (select app.envoi_de_la_lecture(p_tenant) as niveau) n
$$;

-- --- La tour voit et règle les trois ensemble -----------------------------------------------------

create or replace function plateforme.secours_etat()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $function$
declare
  r plateforme.reglages_lecteur_google;
  v_pages integer;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  r := app.lecteur_google_en_vigueur();
  v_pages := app.pages_google_du_mois(clock_timestamp());
  return jsonb_build_object(
    -- Un modèle se range devant Google quand son rang est plus petit que la place de Google.
    'ordre', (
      select jsonb_agg(x.ligne order by x.place)
        from (select r.rang - 0.5 as place,
                     jsonb_build_object(
                       'lecteur', 'google', 'modele', r.modele, 'en_marche', r.en_marche,
                       'pages_par_mois', r.pages_par_mois, 'pages', v_pages,
                       'epuise', v_pages >= r.pages_par_mois,
                       'pages_gratuites', r.pages_gratuites,
                       'prix_mille_usd', r.prix_mille_usd) as ligne
              union all
              select (m ->> 'rang')::numeric,
                     jsonb_build_object('lecteur', 'modele')
                     || (select jsonb_object_agg(k.key, k.value) from jsonb_each(m) k
                          where k.key in ('fournisseur', 'modele', 'role', 'en_marche', 'plafond',
                                          'depense', 'epuise'))
                from jsonb_array_elements(app.chaine_de_designation()) m) x),
    'modeles', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'fournisseur', m.provider, 'modele', m.model, 'role', m.role)
               order by m.provider, m.model, m.role), '[]'::jsonb)
        from (select distinct p.provider, p.model, p.role
                from agents.model_pricing p
                join app.fournisseurs_de_designation() f on f.fournisseur = p.provider
               where p.role in ('chat', 'reasoner')
                 and p.effective_from <= current_date
                 and (p.effective_to is null or p.effective_to >= current_date)) m));
end
$function$;

-- `p_ordre` : les trois IA, dans l'ordre voulu. Google : `lecteur`, `en_marche`, `pages_par_mois`.
-- Un modèle : `lecteur`, `modele`, `role`, `en_marche`, `plafond` (dollars par mois). Tout, ou rien.
create or replace function plateforme.secours_regler(p_ordre jsonb, p_motif text)
returns jsonb
language plpgsql security definer set search_path = ''
as $function$
declare
  r plateforme.reglages_lecteur_google;
  v record;
  v_rang smallint := 0;
  v_fournisseur text;
  v_pris text[] := '{}';
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if coalesce(btrim(p_motif), '') = '' or jsonb_typeof(p_ordre) is distinct from 'array'
     or jsonb_array_length(p_ordre) <> 3
     or (select count(*) from jsonb_array_elements(p_ordre) m
          where m ->> 'lecteur' = 'google') <> 1
     or (select count(*) from jsonb_array_elements(p_ordre) m
          where m ->> 'lecteur' = 'modele') <> 2
     or exists (select 1 from jsonb_array_elements(p_ordre) m
                 where jsonb_typeof(m -> 'en_marche') is distinct from 'boolean') then
    raise exception 'refus.secours.saisie' using errcode = 'check_violation';
  end if;
  -- Un réglage à la fois : deux opérateurs ne mêlent pas leurs ordres.
  perform pg_advisory_xact_lock(hashtextextended('plateforme.secours', 0));

  for v in select m, i from jsonb_array_elements(p_ordre) with ordinality as e (m, i) order by i loop
    if v.m ->> 'lecteur' = 'google' then
      if coalesce(v.m ->> 'pages_par_mois', '') !~ '^\d{1,6}$'
         or (v.m ->> 'pages_par_mois')::integer > 100000 then
        raise exception 'refus.google.saisie' using errcode = 'check_violation';
      end if;
      r := app.lecteur_google_en_vigueur();
      -- L'adresse, le modèle et le prix ne se règlent pas à l'écran : ils suivent.
      insert into plateforme.reglages_lecteur_google
        (en_marche, pages_par_mois, rang, url, modele, delai_ms, pages_gratuites, prix_mille_usd,
         motif, decide_par)
      values ((v.m ->> 'en_marche')::boolean, (v.m ->> 'pages_par_mois')::integer, v.i, r.url,
              r.modele, r.delai_ms, r.pages_gratuites, r.prix_mille_usd, btrim(p_motif), auth.uid());
      continue;
    end if;

    if coalesce(v.m ->> 'plafond', '') !~ '^\d{1,8}(\.\d{1,4})?$' then
      raise exception 'refus.designation.saisie' using errcode = 'check_violation';
    end if;
    -- R8 : sans tarif en vigueur, l'appel n'aurait ni coût inscrit, ni budget.
    v_fournisseur := null;
    select p.provider into v_fournisseur
      from agents.model_pricing p
      join app.fournisseurs_de_designation() f on f.fournisseur = p.provider
     where p.model = v.m ->> 'modele' and p.role = v.m ->> 'role'
       and p.role in ('chat', 'reasoner')
       and p.effective_from <= current_date
       and (p.effective_to is null or p.effective_to >= current_date)
     order by p.effective_from desc
     limit 1;
    if v_fournisseur is null then
      raise exception 'refus.designation.modele_sans_tarif' using errcode = 'check_violation';
    end if;
    -- Deux rangs chez le même fournisseur ne couvrent ni sa panne, ni son budget.
    if v_fournisseur = any (v_pris) then
      raise exception 'refus.designation.meme_fournisseur' using errcode = 'check_violation';
    end if;
    v_pris := v_pris || v_fournisseur;
    v_rang := v_rang + 1;
    insert into plateforme.reglages_designation
      (rang, fournisseur, modele, role, periode, plafond_usd, en_marche, motif, decide_par,
       decide_le)
    values (v_rang, v_fournisseur, v.m ->> 'modele', v.m ->> 'role', 'mois',
            (v.m ->> 'plafond')::numeric, (v.m ->> 'en_marche')::boolean, btrim(p_motif),
            auth.uid(), clock_timestamp());
  end loop;
  return plateforme.secours_etat();
end
$function$;

revoke all on function plateforme.secours_etat() from public, anon;
revoke all on function plateforme.secours_regler(jsonb, text) from public, anon;
grant execute on function plateforme.secours_etat() to authenticated;
grant execute on function plateforme.secours_regler(jsonb, text) to authenticated;

drop function if exists plateforme.designation_etat();
drop function if exists plateforme.designation_regler(smallint, text, text, text, numeric, text);
drop function if exists plateforme.lecteur_google_etat();
drop function if exists plateforme.lecteur_google_regler(boolean, integer, text);

delete from observabilite.gestes
 where depot = 'tour' and methode in ('reglerDesignation', 'reglerLecteurGoogle');
insert into observabilite.gestes (depot, methode, etape, geste, objet_type, objet_chemin, dossier_chemin)
values ('tour', 'reglerSecours', 'reglage', 'plateforme.secours_regler', 'plateforme', null, null)
on conflict do nothing;

commit;
