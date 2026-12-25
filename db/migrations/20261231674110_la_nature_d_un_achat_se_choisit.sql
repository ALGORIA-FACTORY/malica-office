-- La nature d'un achat se choisit, elle ne se devine pas.
--
-- ================================================================== POURQUOI
--
-- 24 décembre 2026 : une facture de domiciliation, qu'aucune règle ne reconnaissait, se proposait
-- au 601, « achats de matières premières », le compte du paramétrage. La réserve « nature de
-- l'achat à préciser » existait, mais rien ne permettait de la préciser : le comptable forçait
-- l'écriture, et la facture suivante du même fournisseur recommençait. La société, elle,
-- voyait « Non classée » avec un crayon qui ouvrait une liste, et plus rien dès qu'un cabinet
-- tenait ses livres.
--
-- ================================================================== CE QUI SE FAIT
--
--   1. La domiciliation d'une société est un loyer (613) : décision du dirigeant, 24 décembre
--      2026. Une règle du pack, comme les autres. La domiciliation BANCAIRE (d'un effet, d'un
--      titre d'importation) est un service de banque : elle n'y entre pas.
--   2. `capture.familles_choisies` dit aussi qui a choisi (la société ou sa comptabilité), les
--      mots d'une nature que le référentiel ne porte pas (`nature_libre`), et si le choix vaut
--      pour les prochaines factures du même fournisseur (`pour_le_fournisseur`).
--   3. `public.charge_classer` : la comptabilité qui prépare le dossier choisit la nature d'un
--      achat ; la société l'indique même quand un cabinet tient ses livres, tant que la
--      comptabilité ne l'a pas fait et que la pièce n'est pas comptabilisée.
--   4. `public.natures_de_l_achat` : ce qui est retenu pour chaque article d'un achat, et d'où
--      cela vient. L'ordinal 0 vaut pour toute la pièce.
--   5. `public.natures_proposees` : trois natures au plus, dans un ordre qui s'explique : celle
--      déjà donnée à ce fournisseur, celles que ses mots appellent, les plus fréquentes du dossier.
--
-- Aucune donnée existante n'est réécrite.

begin;

-- --- 1. La domiciliation -----------------------------------------------------

insert into ref.charge_famille_rules
  (pack_version_id, famille_code, match_kind, pattern, priority, valid_from)
select f.pack_version_id, f.code, 'designation_pattern',
       '(domiciliation(?! +(bancaire|(de +|du +|des +|d.)?(effet|traite|titre|ch[eè]que|importation|exportation|cr[eé]dit))))',
       3, f.valid_from
  from ref.charge_familles f
 where f.code = 'LOYER' and f.main_account = '613' and f.valid_to is null
   and not exists (select 1 from ref.charge_famille_rules r
                    where r.pack_version_id = f.pack_version_id
                      and r.famille_code = f.code and r.pattern like '(domiciliation%');

-- « Matières premières » au pluriel : la règle du catalogue n'attendait que le singulier, et la
-- charge la plus courante d'un fabricant restait « non classée ».
insert into ref.charge_famille_rules
  (pack_version_id, famille_code, match_kind, pattern, priority, valid_from)
select r.pack_version_id, r.famille_code, r.match_kind, '(mati[eè]res +premi[eè]res)',
       r.priority, r.valid_from
  from ref.charge_famille_rules r
 where r.famille_code = 'MATIERES_PREMIERES' and r.match_kind = 'designation_pattern'
   and r.pattern like '(mati[eè]re +premi[eè]re%' and r.valid_to is null
on conflict do nothing;

-- PostgreSQL ne garde que trente-deux expressions compilées par session. Une règle de plus, et chaque
-- libellé recompilait tout le référentiel : 3 ms par article au lieu de 0,1. Les motifs d'une même
-- famille, à même priorité, se lisent donc ensemble ; le résultat est le même, mot pour mot.
create or replace function public.charge_famille_resolve(
  p_pack uuid,
  p_account text,
  p_designation text,
  p_at date default current_date
)
returns table(famille_code text, famille_source text)
language sql
stable
set search_path = ''
as $$
  with rules as (
    select r.famille_code, r.match_kind, r.priority,
           array_agg(r.pattern || '%') as prefixes,
           -- `\y` : chaque motif commence à un début de mot. Rien à la fin.
           string_agg('\y' || r.pattern, '|' order by r.pattern) as motifs
      from ref.charge_famille_rules r
     where r.pack_version_id = p_pack
       and r.valid_from <= p_at
       and (r.valid_to is null or r.valid_to >= p_at)
     group by r.famille_code, r.match_kind, r.priority
  ),
  hit as (
    select r.famille_code, r.match_kind as famille_source
      from rules r
     where case r.match_kind
             when 'account_prefix' then p_account like any (r.prefixes)
             when 'designation_pattern' then p_designation ~* r.motifs
           end
     order by r.priority, r.match_kind, r.famille_code
     limit 1
  )
  select coalesce((select h.famille_code from hit h),
                  (select f.code from ref.charge_familles f
                    where f.pack_version_id = p_pack and f.is_fallback
                      and f.valid_from <= p_at
                      and (f.valid_to is null or f.valid_to >= p_at)
                    order by f.code limit 1),
                  'NON_CLASSE'),
         coalesce((select h.famille_source from hit h), 'fallback');
$$;

-- --- 2. Ce que le choix dit de plus ------------------------------------------

alter table capture.familles_choisies
  add column origine text not null default 'societe'
    constraint familles_choisies_origine_ck check (origine in ('societe', 'cabinet')),
  add column nature_libre text
    constraint familles_choisies_nature_libre_ck
      check (nature_libre is null or length(btrim(nature_libre)) between 2 and 80),
  add column pour_le_fournisseur boolean not null default false;

comment on column capture.familles_choisies.origine is
  'Qui a choisi : la société, ou la comptabilité qui prépare son dossier.';
comment on column capture.familles_choisies.nature_libre is
  'Les mots de la personne, quand aucune famille du pack ne convient : la famille est alors celle de repli.';
comment on column capture.familles_choisies.pour_le_fournisseur is
  'La comptabilité veut cette nature pour les prochaines factures du même fournisseur.';

-- Choisir la famille de repli sans un mot, c'est défaire son choix.
create function app.choix_defait(p_pack uuid, p_famille text, p_libre text) returns boolean
language sql stable set search_path = ''
as $$
  select p_libre is null
     and exists (select 1 from ref.charge_familles f
                  where f.pack_version_id = p_pack and f.code = p_famille and f.is_fallback)
$$;

-- « Vos charges » et l'écriture lisent le même choix : celui de l'article ou de toute la pièce.
create or replace view public.piece_articles_v with (security_invoker = true) as
 SELECT a.id,
    a.tenant_id,
    a.piece_id,
    a.ordinal,
    a.designation,
    a.quantity,
    a.unit_price_ht,
    a.unit_price_ttc,
    a.total_ht,
    COALESCE(c.famille_code, r.famille_code, a.famille_code) AS famille_code,
    CASE WHEN c.famille_code IS NOT NULL THEN 'personne'
         ELSE COALESCE(r.famille_source, a.famille_source) END AS famille_source,
    a.famille_code AS famille_code_projete,
    a.famille_source AS famille_source_projete,
    a.period,
    a.document_date,
    a.citation_field,
    a.citation_quantity,
    a.citation_unit_price_ht,
    a.citation_unit_price_ttc,
    a.citation_total_ht,
    a.pack_version_id,
    a.vis,
    a.created_at,
    c.nature_libre
   FROM capture.piece_articles a
     LEFT JOIN capture.pieces p ON p.id = a.piece_id
     LEFT JOIN LATERAL ( SELECT mm.main_account
           FROM ref_account_mappings_v mm
          WHERE mm.pack_version_id = a.pack_version_id AND mm.document_kind = p.document_kind
          ORDER BY mm.main_account
         LIMIT 1) m ON true
     LEFT JOIN LATERAL charge_famille_resolve(a.pack_version_id, m.main_account, a.designation,
                         COALESCE(a.document_date, p.created_at::date)) r(famille_code, famille_source) ON true
     -- Le dernier choix, pour cet article ou pour toute la pièce ; défait, il ne retient plus rien.
     LEFT JOIN LATERAL ( SELECT d.famille_code, d.nature_libre
           FROM ( SELECT fc.famille_code, fc.nature_libre
                   FROM capture.familles_choisies fc
                  WHERE fc.piece_id = a.piece_id AND fc.ordinal IN (0, a.ordinal)
                  ORDER BY fc.decided_at DESC
                 LIMIT 1) d
          WHERE NOT app.choix_defait(a.pack_version_id, d.famille_code, d.nature_libre)) c ON true;

-- --- 3. La porte ------------------------------------------------------------

-- Les trois premiers arguments gardent leur place : un appel d'avant la migration passe encore.
drop function public.charge_classer(uuid, integer, text);
create function public.charge_classer(
  p_piece uuid, p_ordinal integer, p_famille text,
  p_libre text default null, p_pour_le_fournisseur boolean default false)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant  uuid;
  v_vis     app.vis_t;
  v_cabinet boolean;
  v_libre   text := nullif(btrim(regexp_replace(coalesce(p_libre, ''), '\s+', ' ', 'g')), '');
  v_famille text := p_famille;
  v_repli   boolean;
  v_jour    date;
  v_id      uuid;
begin
  select p.tenant_id, p.vis into v_tenant, v_vis
    from capture.pieces p where p.id = p_piece for update;
  if v_tenant is null or not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = 'insufficient_privilege';
  end if;
  v_cabinet := app.prepare_le_dossier(v_tenant) and v_vis = 'partage'::app.vis_t;
  if not v_cabinet and v_tenant not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.piece' using errcode = 'insufficient_privilege';
  end if;
  if app.ecriture_prise_en_charge_lue(p_piece) is not null then
    raise exception 'refus.charge.deja_comptabilisee' using errcode = 'check_violation';
  end if;
  -- La société indique ; ce que la comptabilité a choisi ne se défait que par elle. Un choix
  -- pour toute la pièce (ordinal 0) toucherait chaque article : aucun ne doit être choisi.
  if not v_cabinet and app.livres_tenus_par_le_cabinet(v_tenant)
     and exists (
       select 1
         from (select p_ordinal as ordinal
               union
               select c.ordinal from capture.familles_choisies c
                where c.piece_id = p_piece and p_ordinal = 0) o
         cross join lateral (
           select c.origine, c.famille_code, c.nature_libre from capture.familles_choisies c
            where c.piece_id = p_piece and c.ordinal in (0, o.ordinal)
            order by c.decided_at desc limit 1) d
        where d.origine = 'cabinet'
          and not app.choix_defait(app.pack_de_la_piece(p_piece), d.famille_code, d.nature_libre)
     ) then
    raise exception 'refus.charge.classee_par_le_cabinet' using errcode = 'insufficient_privilege';
  end if;
  if p_ordinal is null or p_ordinal < 0
     or (p_ordinal > 0 and not exists (select 1 from capture.piece_articles a
                                        where a.piece_id = p_piece and a.ordinal = p_ordinal)) then
    raise exception 'refus.charge.ligne_inconnue' using errcode = 'check_violation';
  end if;
  if v_libre is not null and length(v_libre) not between 2 and 80 then
    raise exception 'refus.charge.nature_illisible' using errcode = 'check_violation';
  end if;

  v_jour := app.jour_de_la_nature(p_piece);
  if v_libre is not null then
    v_famille := app.famille_de_repli(app.pack_de_la_piece(p_piece), v_jour);
  end if;
  select f.is_fallback into v_repli
    from ref.charge_familles f
   where f.pack_version_id = app.pack_de_la_piece(p_piece)
     and f.code = v_famille
     and f.valid_from <= v_jour and (f.valid_to is null or f.valid_to > v_jour)
   limit 1;
  if v_repli is null then
    raise exception '%', app.refus_avec_valeurs('refus.charge.famille_inconnue', 'famille',
                                                coalesce(p_famille, ''))
      using errcode = 'check_violation';
  end if;

  insert into capture.familles_choisies
    (tenant_id, piece_id, ordinal, famille_code, origine, nature_libre, pour_le_fournisseur)
  values (v_tenant, p_piece, p_ordinal, v_famille,
          case when v_cabinet then 'cabinet' else 'societe' end, v_libre,
          v_cabinet and not v_repli and coalesce(p_pour_le_fournisseur, false))
  returning id into v_id;
  return v_id;
end
$$;

-- La date où se lit le référentiel : celle que la personne a dite, à défaut celle de la
-- facture, à défaut le jour où la pièce est arrivée.
create function app.jour_de_la_nature(p_piece uuid) returns date
language sql stable set search_path = ''
as $$
  select coalesce(app.date_dite(v.id),
                  case when x.payload ->> 'document_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                       then (x.payload ->> 'document_date')::date end,
                  v.recue_le)
    from public.pieces_v v
    left join lateral (select z.payload from capture.extractions z
                        where z.piece_id = v.id order by z.created_at desc limit 1) x on true
   where v.id = p_piece
$$;

create function app.famille_de_repli(p_pack uuid, p_jour date) returns text
language sql stable set search_path = ''
as $$
  select f.code from ref.charge_familles f
   where f.pack_version_id = p_pack and f.is_fallback
     and f.valid_from <= p_jour and (f.valid_to is null or f.valid_to > p_jour)
   order by f.valid_from desc limit 1
$$;

-- --- 4. La nature retenue ----------------------------------------------------

-- Le fournisseur d'une pièce : son matricule, et son nom tel que la lecture ou une personne le dit.
create function app.fournisseur_de_la_piece(p_piece uuid)
returns table (matricule text, nom text)
language sql stable set search_path = ''
as $$
  select nullif(upper(regexp_replace(
           coalesce((select x.payload -> 'references' ->> 'matricule_fiscal'
                       from capture.extractions x where x.piece_id = p_piece
                      order by x.created_at desc limit 1), ''), '[^0-9A-Za-z]', '', 'g')), ''),
         nullif(lower(btrim(regexp_replace(coalesce(app.emetteur_avant(p_piece), ''),
                                           '\s+', ' ', 'g'))), '')
$$;

/*
 * La nature donnée la dernière fois à ce fournisseur : le même matricule, ou le même nom quand
 * l'une des deux lectures n'a pas de matricule. La même désignation passe d'abord. `p_retenue` :
 * seulement ce que la comptabilité a voulu retenir ; sinon, ce que la société a indiqué aussi.
 */
create function app.nature_du_fournisseur(p_piece uuid, p_designation text, p_retenue boolean)
returns text
language sql stable set search_path = ''
as $$
  with ici as (select p.tenant_id, f.matricule, f.nom
                 from capture.pieces p, app.fournisseur_de_la_piece(p.id) f
                where p.id = p_piece),
  derniers as (
    select distinct on (c.piece_id, c.ordinal) c.*
      from capture.familles_choisies c
     where c.tenant_id = (select i.tenant_id from ici i) and c.piece_id <> p_piece
     order by c.piece_id, c.ordinal, c.decided_at desc)
  select c.famille_code
    from derniers c
    cross join ici i
    cross join lateral app.fournisseur_de_la_piece(c.piece_id) f
    left join capture.piece_articles a on a.piece_id = c.piece_id and a.ordinal = c.ordinal
   where c.nature_libre is null
     and (c.pour_le_fournisseur or (not p_retenue and c.origine = 'societe'))
     and not exists (select 1 from ref.charge_familles r
                      where r.code = c.famille_code and r.is_fallback)
     and case when f.matricule is not null and i.matricule is not null
              then f.matricule = i.matricule
              else f.nom = i.nom end
   order by (lower(btrim(coalesce(a.designation, ''))) = lower(btrim(coalesce(p_designation, ''))))
              desc, c.decided_at desc
   limit 1
$$;

/*
 * Ce qui est retenu pour chaque article d'un achat, et d'où cela vient :
 *   - `personne` : quelqu'un l'a choisi (`origine` dit qui) ;
 *   - `regle` : une règle du pack reconnaît la désignation ;
 *   - `habitude` : la comptabilité l'a retenu pour ce fournisseur ;
 *   - `repli` : personne ne sait. La nature est à choisir.
 * Une pièce lue sans articles rend une ligne, d'ordinal 0. Un choix d'ordinal 0 vaut pour tous
 * les articles, sauf celui qu'on a choisi ensuite pour lui-même. Choisir la famille de repli
 * défait le choix.
 */
create function public.natures_de_l_achat(p_piece uuid)
returns table (ordinal smallint, designation text, total_ht numeric, pack_version_id uuid,
               famille_code text, source text, origine text, nature_libre text,
               pour_le_fournisseur boolean)
language sql stable set search_path = ''
as $$
  with lignes as (
    select a.ordinal, a.designation, a.total_ht, a.pack_version_id, a.famille_code
      from public.piece_articles_v a where a.piece_id = p_piece
    union all
    select 0::smallint, null, null, app.pack_de_la_piece(p_piece), null
     where not exists (select 1 from public.piece_articles_v a where a.piece_id = p_piece)),
  jour as (select app.jour_de_la_nature(p_piece) as j)
  select l.ordinal, l.designation, l.total_ht, l.pack_version_id,
         coalesce(c.famille_code, n.famille_code, h.famille_code, r.code),
         case when c.famille_code is not null then 'personne'
              when n.famille_code is not null then 'regle'
              when h.famille_code is not null then 'habitude'
              else 'repli' end,
         c.origine, c.nature_libre, coalesce(c.pour_le_fournisseur, false)
    from lignes l
    cross join jour
    cross join lateral (select app.famille_de_repli(l.pack_version_id, jour.j) as code) r
    left join lateral (
      select fc.famille_code, fc.origine, fc.nature_libre, fc.pour_le_fournisseur
        from capture.familles_choisies fc
       where fc.piece_id = p_piece and fc.ordinal in (0, l.ordinal)
       order by fc.decided_at desc limit 1) d on true
    -- Un choix défait (la famille de repli, sans un mot) ne retient plus rien.
    left join lateral (
      select d.famille_code, d.origine, d.nature_libre, d.pour_le_fournisseur
       where d.famille_code is distinct from r.code or d.nature_libre is not null) c on true
    left join lateral (
      select l.famille_code where l.famille_code is distinct from r.code) n on true
    left join lateral (
      select app.nature_du_fournisseur(p_piece, l.designation, true) as famille_code
       where c.famille_code is null and n.famille_code is null) h on true
   order by l.ordinal
$$;

-- --- 5. Les natures proposées ------------------------------------------------

/*
 * Trois au plus. Rien n'est calculé au hasard : le même fournisseur, puis les règles du pack sur
 * la désignation et le nom du fournisseur ensemble, puis ce que ce dossier achète le plus.
 */
create function public.natures_proposees(p_piece uuid, p_designation text)
returns table (famille_code text, raison text)
language sql stable set search_path = ''
as $$
  with ici as (select p.tenant_id, app.pack_de_la_piece(p.id) as pack,
                      app.jour_de_la_nature(p.id) as jour,
                      concat_ws(' ', p_designation, app.emetteur_avant(p.id)) as mots
                 from capture.pieces p where p.id = p_piece),
  familles as (select f.code, f.ordinal from ici i
                 join ref.charge_familles f on f.pack_version_id = i.pack
                where not f.is_fallback
                  and f.valid_from <= i.jour and (f.valid_to is null or f.valid_to > i.jour)),
  candidates as (
    select app.nature_du_fournisseur(p_piece, p_designation, false) as code,
           'fournisseur'::text as raison, 1 as rang, 0::bigint as second
    union all
    select r.famille_code, 'mots', 2, min(r.priority)
      from ici i join ref.charge_famille_rules r on r.pack_version_id = i.pack
     where r.match_kind = 'designation_pattern'
       and r.valid_from <= i.jour and (r.valid_to is null or r.valid_to > i.jour)
       and i.mots ~* ('\y' || r.pattern)
     group by r.famille_code
    union all
    select a.famille_code, 'dossier', 3, -count(*)
      from ici i join capture.piece_articles a on a.tenant_id = i.tenant_id
     group by a.famille_code
    union all
    select c.famille_code, 'dossier', 3, -count(*)
      from ici i join capture.familles_choisies c on c.tenant_id = i.tenant_id
     group by c.famille_code),
  uniques as (
    select distinct on (c.code) c.code, c.raison, c.rang, c.second, f.ordinal
      from candidates c join familles f on f.code = c.code
     order by c.code, c.rang, c.second)
  select u.code, u.raison from uniques u order by u.rang, u.second, u.ordinal limit 3
$$;

-- --- Les droits ---------------------------------------------------------------

revoke all on function public.charge_classer(uuid, integer, text, text, boolean) from public, anon;
revoke all on function app.choix_defait(uuid, text, text) from public, anon;
revoke all on function app.jour_de_la_nature(uuid) from public, anon;
revoke all on function app.famille_de_repli(uuid, date) from public, anon;
revoke all on function app.fournisseur_de_la_piece(uuid) from public, anon;
revoke all on function app.nature_du_fournisseur(uuid, text, boolean) from public, anon;
revoke all on function public.natures_de_l_achat(uuid) from public, anon;
revoke all on function public.natures_proposees(uuid, text) from public, anon;
grant execute on function public.charge_classer(uuid, integer, text, text, boolean),
  app.choix_defait(uuid, text, text),
  app.jour_de_la_nature(uuid), app.famille_de_repli(uuid, date),
  app.fournisseur_de_la_piece(uuid), app.nature_du_fournisseur(uuid, text, boolean),
  public.natures_de_l_achat(uuid), public.natures_proposees(uuid, text) to authenticated;

commit;
