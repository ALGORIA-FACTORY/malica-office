-- =============================================================================
-- GOOGLE PEUT DÉSIGNER, ET L'ASSISTANT GARDE SES DEUX MODÈLES.
--
-- Demande du dirigeant du 26 décembre 2026 : quand le moteur a besoin d'une IA, Google doit
-- pouvoir répondre. Trois besoins, trois réglages de la tour :
--
--   relire une image   `plateforme.reglages_lecteur_google` (20261231699000) ;
--   lire une zone      `plateforme.reglages_zones`, ouvert à Gemini depuis le 10 décembre ;
--   désigner un champ  `plateforme.reglages_designation`, ouvert ICI.
--
-- RIEN NE CHANGE À LA LIVRAISON : aucun rang n'est réglé ici. Google n'est qu'un choix de plus
-- dans la liste de la tour, et un choix n'agit qu'une fois enregistré.
--
-- La désignation accepte Claude, DeepSeek, et tout fournisseur branché par la tour qui parle
-- `gemini`. La chaîne en rend l'adresse, l'accès et le délai, comme celle des zones.
--
-- L'ASSISTANT lisait Claude et DeepSeek dans la chaîne de désignation. Google à l'un des deux
-- rangs, il aurait perdu Claude ou son repli. Il lit désormais le dernier réglage de CHACUN des
-- deux (`app.chaine_de_l_assistant`) : tant que la chaîne porte Claude et DeepSeek, c'est la même
-- réponse qu'avant.
-- =============================================================================

alter table plateforme.reglages_designation
  drop constraint if exists reglages_designation_fournisseur_check;
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'reglages_designation_fournisseur_fkey'
                    and conrelid = 'plateforme.reglages_designation'::regclass) then
    alter table plateforme.reglages_designation
      add constraint reglages_designation_fournisseur_fkey
      foreign key (fournisseur) references plateforme.fournisseurs_ia(code);
  end if;
end $$;

-- Les tarifs. Google facture au même prix le texte et l'image en entrée pour ces modèles : le tarif
-- de lecture d'image, relevé le 10 décembre 2026, vaut pour la désignation. Recopié de sa ligne,
-- jamais retapé.
insert into agents.model_pricing
  (provider, model, role, price_in_per_mtok, price_out_per_mtok, currency, sovereign,
   effective_from, effective_to)
select p.provider, p.model, 'chat', p.price_in_per_mtok, p.price_out_per_mtok, p.currency,
       p.sovereign, p.effective_from, p.effective_to
  from agents.model_pricing p
 where p.provider = 'vertex-eu' and p.role = 'vision'
on conflict (provider, model, role, effective_from) do nothing;

-- Les fournisseurs que le serveur sait faire désigner : ses deux d'origine, et ceux qui parlent
-- `gemini`. Une seule déclaration, pour la liste de la tour et pour son contrôle.
create or replace function app.fournisseurs_de_designation()
returns table (fournisseur text)
language sql stable security definer set search_path to ''
as $function$
  select f.fournisseur from app.fournisseurs_ia_en_vigueur() f
   where f.fournisseur in ('anthropic', 'deepseek') or f.protocole = 'gemini'
$function$;
revoke all on function app.fournisseurs_de_designation() from public, anon, authenticated;

create or replace function app.chaine_de_designation()
returns jsonb
language sql stable security definer set search_path to ''
as $function$
  with en_vigueur as (
    select distinct on (r.rang) r.rang, r.fournisseur, r.modele, r.role, r.periode,
           r.plafond_usd, r.motif, r.decide_le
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

create or replace function plateforme.designation_regler(
  p_rang smallint, p_modele text, p_role text, p_periode text, p_plafond numeric, p_motif text)
returns jsonb
language plpgsql security definer set search_path to ''
as $function$
declare
  v_fournisseur text;
  v_autre text;
  v_id uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_rang is null or p_rang not in (1, 2)
     or p_periode is null or p_periode not in ('jour', 'mois')
     or p_role is null or p_role not in ('chat', 'reasoner')
     or p_plafond is null or p_plafond < 0
     or coalesce(btrim(p_motif), '') = '' then
    raise exception 'refus.designation.saisie' using errcode = 'check_violation';
  end if;

  -- R8 : un modèle sans tarif en vigueur s'appellerait sans que son coût
  -- s'inscrive — et aucun plafond ne mordrait sur lui.
  select p.provider into v_fournisseur
    from agents.model_pricing p
    join app.fournisseurs_de_designation() f on f.fournisseur = p.provider
   where p.model = btrim(p_modele) and p.role = p_role
     and p.effective_from <= current_date
     and (p.effective_to is null or p.effective_to >= current_date)
   order by p.effective_from desc
   limit 1;
  if v_fournisseur is null then
    raise exception 'refus.designation.modele_sans_tarif' using errcode = 'check_violation';
  end if;

  -- Deux maillons, deux fournisseurs : un repli chez le même fournisseur ne
  -- couvre ni sa panne, ni son budget.
  select r.fournisseur into v_autre
    from plateforme.reglages_designation r
   where r.rang <> p_rang
   order by r.decide_le desc, r.id desc
   limit 1;
  if v_autre = v_fournisseur then
    raise exception 'refus.designation.meme_fournisseur' using errcode = 'check_violation';
  end if;

  insert into plateforme.reglages_designation
    (rang, fournisseur, modele, role, periode, plafond_usd, motif, decide_par)
  values (p_rang, v_fournisseur, btrim(p_modele), p_role, p_periode, p_plafond, btrim(p_motif),
          auth.uid())
  returning id into v_id;
  return (select to_jsonb(r) - 'decide_par' from plateforme.reglages_designation r where r.id = v_id);
end
$function$;

create or replace function plateforme.designation_etat()
returns jsonb
language plpgsql stable security definer set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'maillons', app.chaine_de_designation(),
    'modeles', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'fournisseur', m.provider, 'modele', m.model, 'role', m.role,
               'prix_entree', m.price_in_per_mtok, 'prix_sortie', m.price_out_per_mtok)
               order by m.provider, m.model, m.role), '[]'::jsonb)
        from (select distinct on (p.model, p.role) p.provider, p.model, p.role,
                     p.price_in_per_mtok, p.price_out_per_mtok
                from agents.model_pricing p
                join app.fournisseurs_de_designation() f on f.fournisseur = p.provider
               where p.role in ('chat', 'reasoner')
                 and p.effective_from <= current_date
                 and (p.effective_to is null or p.effective_to >= current_date)
               order by p.model, p.role, p.effective_from desc) m),
    -- Le mois civil, en PIÈCES : une pièce relue ne compte qu'une fois, par sa dernière lecture
    -- aboutie — sans IA (le Sudoku a tout prouvé), ou par un modèle. Une lecture dont la pièce a été
    -- effacée compte pour elle-même.
    'mois', (
      select jsonb_build_object(
               'sans_ia', count(*) filter (where d.sans_ia),
               'par_modele', count(*) filter (where not d.sans_ia))
        from (select distinct on (coalesce(r.piece_id, r.id)) l.sans_ia
                from agents.agent_runs r
                cross join lateral (
                  select exists (
                           select 1 from agents.model_pricing x
                            where x.model = r.model and x.provider = 'interne'
                              and x.role = 'sudoku') as sans_ia,
                         r.status in ('ok', 'degraded') and exists (
                           select 1 from agents.model_pricing x
                             join app.fournisseurs_de_designation() f on f.fournisseur = x.provider
                            where x.model = r.model) as par_modele) l
               where r.agent = 'malica.lecture.designation'
                 and r.created_at >= date_trunc('month', now())
                 and (l.sans_ia or l.par_modele)
               order by coalesce(r.piece_id, r.id), r.created_at desc, r.id desc) d),
    'bascules', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'le', b.created_at, 'modele', b.model, 'statut', b.status,
               'motif', split_part(coalesce(b.error, ''), ':', 1))
               order by b.created_at desc), '[]'::jsonb)
        from (select r.created_at, r.model, r.status, r.error
                from agents.agent_runs r
               where r.agent = 'malica.lecture.designation'
                 and r.status in ('error', 'degraded')
                 and r.created_at >= now() - interval '30 days'
               order by r.created_at desc
               limit 30) b));
end
$function$;

-- Les deux modèles de l'assistant : le dernier réglage de chacun, qu'il tienne encore un rang de la
-- désignation ou non. Le plafond et la dépense restent ceux du fournisseur.
create or replace function app.chaine_de_l_assistant()
returns jsonb
language sql stable security definer set search_path to ''
as $function$
  with derniers as (
    select distinct on (r.fournisseur) r.rang, r.fournisseur, r.modele, r.role, r.periode,
           r.plafond_usd
      from plateforme.reglages_designation r
     where r.fournisseur in ('anthropic', 'deepseek')
     order by r.fournisseur, r.decide_le desc, r.id desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'rang', e.rang, 'fournisseur', e.fournisseur, 'modele', e.modele, 'role', e.role,
           'periode', e.periode, 'plafond', e.plafond_usd, 'depense', d.depense,
           'epuise', d.depense >= e.plafond_usd) order by e.fournisseur), '[]'::jsonb)
    from derniers e
    cross join lateral (select app.depense_du_fournisseur(e.fournisseur, e.periode) as depense) d
$function$;
revoke all on function app.chaine_de_l_assistant() from public, anon, authenticated;

create or replace function public.assistant_chaine()
returns jsonb
language plpgsql stable security definer set search_path to ''
as $function$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  return app.chaine_de_l_assistant();
end
$function$;
revoke all on function public.assistant_chaine() from public, anon;
grant execute on function public.assistant_chaine() to authenticated;
