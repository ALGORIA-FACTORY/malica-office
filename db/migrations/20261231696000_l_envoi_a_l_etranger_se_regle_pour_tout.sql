-- ======================================================================
--  Le réglage d'envoi à l'étranger vaut pour tout ce que Malica écrit, et
--  la tour le lit.
--
--  POURQUOI. `plateforme.reglages_envoi_lecture` ne gardait que la LECTURE
--  d'une pièce. Un dossier réglé à « aucun » envoyait encore son texte par
--  l'assistant, le conseil, le briefing, le procès-verbal et la génération
--  d'une recette. Et rien ne montrait le réglage : il se posait à l'aveugle.
--
--  LA RÈGLE. Ces gestes n'envoient que du texte : seul « aucun » les ferme.
--  Les plafonds de dépense n'entrent pas ici, ils ont déjà leur porte
--  (`public.conseil_budget_exiger`) et leur phrase.
--
--  Aucun réglage ne change : le défaut livré reste « texte et image ».
-- ======================================================================

begin;

/*
 * Avant d'envoyer du texte à un modèle : refuse si l'un des dossiers dont il parle est fermé.
 * Rend, parmi `p_compares`, ceux qui sont fermés : l'appelant les laisse dehors et le dit.
 */
create function public.envoi_de_texte_exiger(p_dossiers uuid[], p_compares uuid[])
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_dossiers) as d(id)
              where app.envoi_de_la_lecture(d.id) = 'aucun') then
    raise exception 'refus.ia.envoi_ferme' using errcode = '22023';
  end if;
  return coalesce(
    (select array_agg(c.id) from unnest(p_compares) as c(id)
      where app.envoi_de_la_lecture(c.id) = 'aucun'),
    '{}');
end
$$;
revoke all on function public.envoi_de_texte_exiger(uuid[], uuid[]) from public, anon;
grant execute on function public.envoi_de_texte_exiger(uuid[], uuid[]) to authenticated;
comment on function public.envoi_de_texte_exiger(uuid[], uuid[]) is
  'Le réglage d''envoi, avant tout texte remis à un modèle extérieur : refuse un dossier fermé, '
  'et rend ceux qu''une comparaison doit laisser dehors. Réservée au serveur.';

/* Le réglage commun et les organisations réglées à part, pour la tour. */
create function plateforme.envois_lire()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    with dernieres as (
      select distinct on (r.tenant_id) r.tenant_id, r.niveau, r.decide_le
        from plateforme.reglages_envoi_lecture r
       order by r.tenant_id, r.decide_le desc, r.rang desc
    )
    select jsonb_build_object(
      'defaut', (select jsonb_build_object('niveau', d.niveau, 'depuis', d.decide_le)
                   from dernieres d where d.tenant_id is null),
      'propres', coalesce(
        (select jsonb_agg(jsonb_build_object(
                  'organisation_id', d.tenant_id, 'nom', o.name,
                  'niveau', d.niveau, 'depuis', d.decide_le) order by o.name, o.id)
           from dernieres d
           join identity.organizations o on o.id = d.tenant_id
          where d.niveau is not null and o.archived_at is null),
        '[]'::jsonb)));
end
$$;
revoke all on function plateforme.envois_lire() from public, anon;
grant execute on function plateforme.envois_lire() to authenticated;
comment on function plateforme.envois_lire() is
  'Ce que chaque dossier laisse partir vers un modèle extérieur : le réglage commun, et ceux qui en ont un propre.';

commit;
