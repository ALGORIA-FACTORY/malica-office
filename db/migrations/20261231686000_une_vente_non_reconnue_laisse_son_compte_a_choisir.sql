-- Une vente dont la nature ne se reconnaît pas laisse son compte à choisir.
--
-- ================================================================== POURQUOI
--
-- Une vente qu'aucun motif ne reconnaissait se proposait au compte de repli, le 701, « ventes de
-- produits finis ». Ce compte ne convient qu'à un bien que la société a fabriqué : une revente,
-- des travaux ou un service y étaient mal classés, et la proposition se validait d'un geste.
--
-- La nomenclature relue le 25 décembre 2026 ne donne aucun compte par défaut à une vente :
--   * NC 01, partie 3, classe 7 (exercices ouverts à partir du 1er janvier 1997) : 701 ventes de
--     produits finis, 702 produits intermédiaires, 703 produits résiduels, 704 travaux, 705 études
--     et prestations de services, 706 produits des activités annexes, 707 ventes de marchandises.
--     Lue sur une COPIE (alliance-tunisie.com). L'original publié au JORT n'est PAS lu.
--   * NC 01, partie 2, § 33 : « Les opérations sont inscrites dans les comptes dont l'intitulé
--     correspond à leur nature. » Lue sur une COPIE (procomptable.com).
--   * NCT 42, annexe 5 (exercices ouverts à partir du 1er janvier 2011) : mêmes intitulés pour
--     704 à 707. Lue sur le site OFFICIEL du ministère des Finances (finances.gov.tn, nc42.pdf).
--
-- ================================================================== CE QUI SE FAIT
--
--   1. Les travaux (704) entrent dans les natures d'une vente : sans eux, une entreprise de
--      travaux n'aurait aucun choix juste. Aucun motif ne les reconnaît : ils se choisissent.
--   2. `capture.natures_de_vente_choisies` : la nature que la comptabilité a choisie pour un
--      article, ou pour toute la pièce, et si elle vaut pour les prochaines ventes de cet article.
--      Écrite une fois ; la dernière fait foi.
--   3. `public.vente_classer` : la porte. La comptabilité du dossier choisit ; la société le fait
--      quand elle tient elle-même ses livres.
--   4. `public.natures_de_la_vente` : ce qui est retenu pour chaque article, et d'où cela vient.
--
-- Une vente reconnue garde son compte. Le compte unique au choix du cabinet (`ventes.compte` =
-- `unique_cabinet`) reste. Aucune écriture inscrite n'est touchée.

begin;

-- --- 1. Les natures, et leur texte --------------------------------------------

insert into ref.natures_de_vente
  (pack_version_id, code, role_code, rang, repli, exigibilite, legal_reference, valid_from)
select n.pack_version_id, 'travaux', 'VENTE_TRAVAUX', max(n.rang) + 1, false,
       -- Travaux immobiliers : l'exécution, au plus tard la facturation. C'est donc la date de la
       -- facture, comme pour un bien, et pas l'encaissement.
       'livraison',
       'Code de la TVA, art. 5-5 (exécution, au plus tard facturation), lu sur une copie au 1er janvier 2022.',
       n.valid_from
  from ref.natures_de_vente n
 where n.valid_to is null
 group by n.pack_version_id, n.valid_from;

update ref.natures_de_vente n
   set legal_reference = 'NC 01, partie 3, classe 7 : ' || v.intitule
       || ' Lu sur une copie (alliance-tunisie.com), original du JORT non lu.'
       || v.confirme
       || case when n.code = 'travaux' then ' ' || n.legal_reference else '' end
  from (values
    ('annexes', '706 « Produits des activités annexes ».', true),
    ('prestations', '705 « Études et prestations de services ».', true),
    ('marchandises', '707 « Ventes de marchandises ».', true),
    ('travaux', '704 « Travaux ».', true),
    ('produits_finis', '701 « Ventes de produits finis ».', false)
  ) as x (code, intitule, au_nct_42)
  cross join lateral (select x.intitule,
    case when x.au_nct_42
         then ' Même intitulé : NCT 42, annexe 5, site officiel finances.gov.tn.' else '' end
    as confirme) v
 where n.code = x.code and n.valid_to is null;

insert into ref.labels (ns, key, locale, value) values
  ('nature_de_vente', 'travaux', 'fr', 'Travaux'),
  ('nature_de_vente', 'travaux', 'en', 'Construction work'),
  ('nature_de_vente', 'travaux', 'ar', 'أشغال');

comment on column ref.natures_de_vente.repli is
  'La nature dont le compte reçoit toute vente quand le cabinet choisit un compte unique '
  '(`ventes.compte` = `unique_cabinet`). Une vente non reconnue n''y va plus : son compte est à '
  'choisir (25 décembre 2026).';

-- --- 2. Le choix ----------------------------------------------------------------

create table capture.natures_de_vente_choisies (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references identity.organizations (id) on delete cascade,
  piece_id       uuid not null references capture.pieces (id) on delete cascade,
  -- L'article, tel que `app.designation_comparable` le lit ; nul : toute la pièce.
  designation    text check (designation is null or length(designation) > 0),
  nature         text not null check (nature ~ '^[a-z][a-z_]*$'),
  pour_l_article boolean not null default false,
  decided_by     uuid not null default auth.uid(),
  decided_at     timestamptz not null default clock_timestamp(),
  constraint natures_de_vente_choisies_article_ck check (designation is not null or not pour_l_article)
);
comment on table capture.natures_de_vente_choisies is
  'La nature d''une vente que la comptabilité a choisie, par article ou pour toute la pièce. '
  'Une ligne ne se modifie pas : la dernière fait foi.';
comment on column capture.natures_de_vente_choisies.pour_l_article is
  'La nature se propose aussi aux prochaines ventes du même article.';

create index natures_de_vente_choisies_piece_idx
  on capture.natures_de_vente_choisies (piece_id, decided_at desc);
create index natures_de_vente_choisies_article_idx
  on capture.natures_de_vente_choisies (tenant_id, designation, decided_at desc);

alter table capture.natures_de_vente_choisies enable row level security;
alter table capture.natures_de_vente_choisies force row level security;

create policy natures_de_vente_choisies_sel on capture.natures_de_vente_choisies
  for select to authenticated
  using ((tenant_id in (select app.member_orgs())
          or tenant_id in (select app.engaged_orgs())
          or app.plateforme_requise(tenant_id))
         and app.piece_lisible(piece_id));
create policy service_hors_perimetre on capture.natures_de_vente_choisies as restrictive
  for select to authenticated using ((select app.service()) is null);

create trigger natures_de_vente_choisies_no_upd
  before update or delete on capture.natures_de_vente_choisies
  for each row execute function app.deny_mutation_hors_effacement_de_piece();
create trigger pas_de_geste_sur_une_version_precedente
  before insert on capture.natures_de_vente_choisies
  for each row execute function app.pas_de_geste_sur_une_version_precedente();
create trigger service_hors_perimetre
  before insert or update or delete on capture.natures_de_vente_choisies
  for each statement execute function app.service_hors_perimetre();

-- Une société archivée se lit, elle ne s'écrit plus (F-03) : le garde commun (`20261231600600`).
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on capture.natures_de_vente_choisies
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

revoke all on capture.natures_de_vente_choisies from public, anon, authenticated;
grant select on capture.natures_de_vente_choisies to authenticated;

-- Le même article d'une facture à l'autre : sans casse, les espaces ramenées à une seule.
create function app.designation_comparable(p_designation text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select nullif(lower(btrim(regexp_replace(coalesce(p_designation, ''), '\s+', ' ', 'g'))), '')
$$;

-- --- 3. La porte ----------------------------------------------------------------

create function public.vente_classer(
  p_piece uuid, p_designation text, p_nature text, p_pour_l_article boolean default false)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant  uuid;
  v_vis     app.vis_t;
  v_article text := app.designation_comparable(p_designation);
  v_jour    date;
  v_id      uuid;
begin
  select p.tenant_id, p.vis into v_tenant, v_vis
    from capture.pieces p where p.id = p_piece for update;
  if v_tenant is null or not app.piece_lisible(p_piece)
     or not ((app.prepare_le_dossier(v_tenant) and v_vis = 'partage'::app.vis_t)
             or (v_tenant in (select app.member_orgs())
                 and not app.livres_tenus_par_le_cabinet(v_tenant))) then
    raise exception 'refus.introuvable.piece' using errcode = 'insufficient_privilege';
  end if;
  if app.ecriture_prise_en_charge_lue(p_piece) is not null then
    raise exception 'refus.charge.deja_comptabilisee' using errcode = 'check_violation';
  end if;
  if v_article is not null
     and not exists (select 1 from capture.piece_articles a
                      where a.piece_id = p_piece
                        and app.designation_comparable(a.designation) = v_article) then
    raise exception 'refus.vente.article_inconnu' using errcode = 'check_violation';
  end if;
  v_jour := app.jour_de_la_nature(p_piece);
  if not exists (select 1 from ref.natures_de_vente n
                  where n.pack_version_id = app.pack_de_la_piece(p_piece) and n.code = p_nature
                    and n.valid_from <= v_jour and (n.valid_to is null or n.valid_to >= v_jour)) then
    raise exception 'refus.vente.nature_inconnue' using errcode = 'check_violation';
  end if;

  insert into capture.natures_de_vente_choisies
    (tenant_id, piece_id, designation, nature, pour_l_article)
  values (v_tenant, p_piece, v_article, p_nature,
          v_article is not null and coalesce(p_pour_l_article, false))
  returning id into v_id;
  return v_id;
end
$$;

-- --- 4. Ce qui est retenu -------------------------------------------------------

/*
 * Pour chaque article des pièces (une ligne sans désignation quand la lecture n'en a pas) :
 *   - `choisie` : le dernier choix fait sur cette pièce, pour l'article ou pour toute la pièce ;
 *   - `habitude` : la dernière nature retenue pour le même article sur une autre vente du dossier.
 * Les motifs du référentiel se lisent dans l'application : ils passent entre les deux.
 */
create function public.natures_de_la_vente(p_pieces uuid[])
returns table (piece_id uuid, designation text, choisie text, pour_l_article boolean, habitude text)
language sql stable set search_path = ''
as $$
  with articles as (
    select a.piece_id, min(a.ordinal) as ordinal, min(btrim(a.designation)) as designation,
           app.designation_comparable(a.designation) as article
      from capture.piece_articles a
     where a.piece_id = any (p_pieces)
     group by a.piece_id, app.designation_comparable(a.designation)
    union all
    select p.id, 0, null, null
      from capture.pieces p
     where p.id = any (p_pieces)
       and not exists (select 1 from capture.piece_articles a where a.piece_id = p.id))
  select l.piece_id, l.designation, c.nature, coalesce(c.pour_l_article, false), h.nature
    from articles l
    join capture.pieces p on p.id = l.piece_id
    left join lateral (
      select x.nature, x.pour_l_article from capture.natures_de_vente_choisies x
       where x.piece_id = l.piece_id and (x.designation is null or x.designation = l.article)
       order by x.decided_at desc limit 1) c on true
    left join lateral (
      select x.nature from capture.natures_de_vente_choisies x
       where x.tenant_id = p.tenant_id and x.piece_id <> l.piece_id
         and x.pour_l_article and x.designation = l.article
         -- Décochée ensuite sur la même vente, elle n'est plus retenue.
         and not exists (select 1 from capture.natures_de_vente_choisies y
                          where y.piece_id = x.piece_id and y.designation = x.designation
                            and y.decided_at > x.decided_at)
       order by x.decided_at desc limit 1) h on true
   order by l.piece_id, l.ordinal
$$;

revoke all on function app.designation_comparable(text) from public, anon;
revoke all on function public.vente_classer(uuid, text, text, boolean) from public, anon;
revoke all on function public.natures_de_la_vente(uuid[]) from public, anon;
grant execute on function app.designation_comparable(text),
  public.vente_classer(uuid, text, text, boolean),
  public.natures_de_la_vente(uuid[]) to authenticated;

commit;
