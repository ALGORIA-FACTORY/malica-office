-- ======================================================================
--  Ce que la lecture d'une pièce a le droit d'envoyer à un fournisseur
--  extérieur se règle, par organisation, avec un défaut de plateforme.
--
--  POURQUOI. La lecture peut appeler un modèle hébergé à l'étranger : la
--  page (l'image) chez le modèle de vision, le plan de mots relevé et le nom
--  des tiers chez le désignateur. Rien ne permettait de l'interdire pour un
--  dossier ; la seule façon de s'en passer était d'ôter une clé du serveur,
--  pour tout le monde.
--
--  TROIS NIVEAUX.
--    aucun           rien ne part : le moteur et les lecteurs locaux seuls ;
--    texte           le texte relevé peut partir, jamais une image ;
--    texte_et_image  le comportement d'avant.
--
--  LE DÉFAUT DE PLATEFORME EST `texte_et_image` : cette migration ne change
--  aucune lecture. Le durcir est une décision, prise par la porte.
--
--  UNE DÉCISION NE SE RÉÉCRIT PAS (R7) : la dernière vaut. Pour une
--  organisation, un niveau nul veut dire « suit de nouveau le défaut ».
--
--  Le serveur lit le niveau (`public.lecture_envoi_externe`) et l'applique en
--  un seul point (`malica/lecture/envoi-externe.ts`).
--
--  REJEU (R11) : la décision initiale est datée d'un littéral.
-- ======================================================================

begin;

create table plateforme.reglages_envoi_lecture (
  id         uuid primary key default gen_random_uuid(),
  -- Nul : le défaut de la plateforme.
  tenant_id  uuid references identity.organizations (id),
  niveau     text
    constraint reglages_envoi_lecture_niveau check (niveau in ('aucun', 'texte', 'texte_et_image')),
  motif      text not null check (length(btrim(motif)) > 0),
  decide_par uuid,
  decide_le  timestamptz not null default now(),
  -- Départage deux décisions de même instant : la plus tardive vaut.
  rang       bigint generated always as identity,
  constraint reglages_envoi_lecture_defaut_toujours_dit check (tenant_id is null or decide_par is not null),
  constraint reglages_envoi_lecture_suit_le_defaut check (niveau is not null or tenant_id is not null)
);

comment on table plateforme.reglages_envoi_lecture is
  'Ce que la lecture d''une pièce peut envoyer à un fournisseur extérieur : le défaut de la '
  'plateforme (tenant_id nul) et la décision propre à une organisation. La dernière vaut ; un '
  'niveau nul rend l''organisation au défaut. Rien ne se réécrit.';

create index reglages_envoi_lecture_tenant_idx
  on plateforme.reglages_envoi_lecture (tenant_id, decide_le desc, rang desc);

alter table plateforme.reglages_envoi_lecture enable row level security;
alter table plateforme.reglages_envoi_lecture force row level security;
revoke all on table plateforme.reglages_envoi_lecture from public, anon;
grant select on table plateforme.reglages_envoi_lecture to authenticated;
create policy reglages_envoi_lecture_lire on plateforme.reglages_envoi_lecture
  for select to authenticated using ((select app.is_platform()));
create trigger reglages_envoi_lecture_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_envoi_lecture
  for each row execute function app.deny_mutation();
-- Hors du périmètre du relecteur de nuit : il lit le niveau par la fonction, jamais la table.
create trigger service_hors_perimetre before insert or update or delete
  on plateforme.reglages_envoi_lecture
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on plateforme.reglages_envoi_lecture as restrictive
  for select to authenticated using ((select app.service()) is null);

insert into plateforme.reglages_envoi_lecture (tenant_id, niveau, motif, decide_par, decide_le)
values (null, 'texte_et_image',
        'Livraison du réglage : le comportement d''avant, à l''identique. Le défaut se choisit par '
        'plateforme.envoi_lecture_regler.',
        null, timestamptz '2026-12-25 00:00:00+00');

/* Le niveau en vigueur d'une organisation : le sien, sinon le défaut de la plateforme. */
create function app.envoi_de_la_lecture(p_tenant uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select r.niveau from plateforme.reglages_envoi_lecture r
      where r.tenant_id = p_tenant
      order by r.decide_le desc, r.rang desc limit 1),
    (select r.niveau from plateforme.reglages_envoi_lecture r
      where r.tenant_id is null
      order by r.decide_le desc, r.rang desc limit 1))
$$;

revoke all on function app.envoi_de_la_lecture(uuid) from public, anon, authenticated;

/*
 * Ce que la lecture en cours peut envoyer. Le serveur seul la lit.
 *
 * Sans dossier (la carte fiscale d'une personne qui n'a pas nommé le sien), le plus STRICT du
 * défaut et des réglages de ses organisations : dans le doute, une page ne part pas.
 */
create function public.lecture_envoi_externe(p_tenant uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  if p_tenant is not null then
    return app.envoi_de_la_lecture(p_tenant);
  end if;
  return (
    select n.niveau
      from (select app.envoi_de_la_lecture(null) as niveau
            union all
            select app.envoi_de_la_lecture(o.id) from app.member_orgs() as o(id)) n
     order by array_position(array['aucun', 'texte', 'texte_et_image'], n.niveau)
     limit 1);
end
$$;

revoke all on function public.lecture_envoi_externe(uuid) from public, anon;
grant execute on function public.lecture_envoi_externe(uuid) to authenticated;

/*
 * La plateforme règle le défaut (p_tenant nul) ou une organisation : daté, motivé, en ajout seul.
 * `p_niveau` nul rend une organisation au défaut ; le défaut, lui, a toujours un niveau.
 */
create function plateforme.envoi_lecture_regler(p_tenant uuid, p_niveau text, p_motif text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_avant text;
  v_id    uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_motif is null or length(btrim(p_motif)) = 0 or (p_tenant is null and p_niveau is null) then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_niveau is not null and p_niveau not in ('aucun', 'texte', 'texte_et_image') then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  if p_tenant is not null
     and not exists (select 1 from identity.organizations o where o.id = p_tenant) then
    raise exception 'refus.introuvable.organisation' using errcode = 'P0002';
  end if;
  v_avant := app.envoi_de_la_lecture(p_tenant);
  -- La décision nouvelle passe toujours devant la précédente, même si celle-ci porte une date
  -- livrée postérieure à l'horloge du serveur.
  insert into plateforme.reglages_envoi_lecture (tenant_id, niveau, motif, decide_par, decide_le)
  select p_tenant, p_niveau, btrim(p_motif), auth.uid(),
         greatest(now(), max(r.decide_le) + interval '1 millisecond')
    from plateforme.reglages_envoi_lecture r
   where r.tenant_id is not distinct from p_tenant
  returning id into v_id;
  -- L'audit est celui d'une organisation ; le défaut a pour trace la table elle-même (ajout seul).
  if p_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (p_tenant, auth.uid(), 'lecture.envoi_externe_regle', 'plateforme',
            'reglages_envoi_lecture', v_id,
            jsonb_build_object('avant', v_avant, 'demande', p_niveau, 'motif', btrim(p_motif)));
  end if;
  return app.envoi_de_la_lecture(p_tenant);
end
$$;

revoke all on function plateforme.envoi_lecture_regler(uuid, text, text) from public, anon;
grant execute on function plateforme.envoi_lecture_regler(uuid, text, text) to authenticated;

commit;
