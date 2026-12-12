-- La lecture garde ses doutes, et une correction garde la lecture qu'elle corrige.
--
-- ================================================================== POURQUOI
--
-- Audit de la chaîne de lecture (11 décembre 2026), lot 1, décision du dirigeant : ce que
-- l'OCR savait de ses propres doutes se perdait à la persistance, et une correction au
-- crayon ne disait plus quelle lecture elle corrigeait.
--
--   1. LES DOUTES DU JETON. Le plan de jetons ne gardait que la confiance de la LIGNE
--      (`confidence`, une moyenne). Le caractère le moins sûr du mot (`faible`) et la trace
--      d'une lettre avalée (`manque`), que l'OCR rend et que le moteur utilise, ne survivaient
--      pas à la lecture : impossible, ensuite, de retrouver les mots difficiles.
--
--   2. LA PAGE LUE. L'homographie qui porte la page redressée vers la photo reçue
--      (`versLaPhoto`) était répétée sur chaque jeton en mémoire et perdue en base. Elle vaut
--      par PAGE : une ligne par page lue (`capture.pages_lues`), jamais recopiée par jeton.
--
--   3. LA LECTURE CORRIGÉE. Une précision (`capture.precisions`) ne nommait pas la lecture
--      que la personne avait sous les yeux. Les lectures, leurs jetons et leurs citations
--      sont gardés (R7), et le champ d'une précision porte le nom du chemin de citation
--      (`20261212090000`) : il ne manquait que le LIEN. Il est posé à l'insertion
--      (`extraction_id`, la lecture en vigueur), sans rien recopier ; la vue
--      `capture.lectures_corrigees_v` retrouve la boîte et le texte lus. C'est la matière des
--      futurs exemples d'apprentissage : là où l'OCR s'est trompé, ce que la personne a dit.
--
-- Rien ne change dans les signatures : `capture.lecture_inscrire` lit `faible`, `manque` et
-- `versLaPhoto` sur les jetons qu'elle reçoit déjà (`PageToken`, sérialisé tel quel).
--
-- _Gardé par_ apps/api/src/la-lecture-garde-ses-doutes.test.ts.

-- ------------------------------------------------------- 1. Les doutes du jeton

alter table capture.token_plan
  add column faible numeric(4,3) check (faible is null or faible between 0 and 1),
  add column manque numeric(4,3) check (manque is null or manque between 0 and 1);

comment on column capture.token_plan.faible is
  'La probabilité du caractère le moins sûr du mot (OCR), quand le lecteur la rend. Nulle pour '
  'une couche de texte de PDF et pour les lectures d''avant le 11 décembre 2026.';
comment on column capture.token_plan.manque is
  'La plus forte trace d''une lettre avalée dans le mot (OCR) : une autre lettre presque lue là '
  'où le blanc l''a emporté. Nulle quand le lecteur ne la rend pas.';

-- ------------------------------------------------------- 2. La page lue

create table capture.pages_lues (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references identity.organizations (id) on delete cascade,
  piece_id uuid not null references capture.pieces (id) on delete cascade,
  extraction_id uuid not null references capture.extractions (id) on delete cascade,
  page smallint not null check (page >= 1),
  -- L'homographie 3×3, ligne par ligne, qui porte un point de la page lue (normalisé 0..1)
  -- vers l'image reçue (normalisée de même). Nulle quand l'image a été lue telle quelle.
  vers_la_photo double precision[] check (vers_la_photo is null or cardinality(vers_la_photo) = 9),
  created_at timestamptz not null default now(),
  constraint pages_lues_extraction_page_key unique (extraction_id, page)
);

create index pages_lues_tenant_idx on capture.pages_lues (tenant_id, piece_id);
create index pages_lues_piece_idx on capture.pages_lues (piece_id, extraction_id);

comment on table capture.pages_lues is
  'Une page d''une lecture : la géométrie qui relie la page lue (redressée) à la photo reçue. '
  'Une ligne par page, jamais recopiée par jeton. Ajout seul (R7).';

select app.enable_tenant_rls('capture', 'pages_lues', false, true);
-- Comme le plan de jetons : immuable, sauf la cascade d'une pièce non engagée.
drop trigger if exists capture_pages_lues_no_upd on capture.pages_lues;
create trigger capture_pages_lues_no_upd
  before delete or update on capture.pages_lues
  for each row execute function app.deny_mutation_hors_effacement_de_piece();
revoke all on capture.pages_lues from public, anon, authenticated;
grant select on capture.pages_lues to authenticated;
grant insert on capture.pages_lues to portier;

-- Le relecteur de nuit l'écrit (sa relecture retenue passe par lecture_inscrire), sur la
-- pièce qu'il relit seulement ; il ne la lit pas (apps/api/src/verrous/relecteur-de-nuit.json).
create trigger service_sur_sa_piece before insert or update or delete on capture.pages_lues
  for each row execute function app.service_sur_sa_piece('piece_id');
create policy service_hors_perimetre on capture.pages_lues as restrictive for select
  to authenticated using ((select app.service()) is null);

-- Une société archivée se lit, elle ne s'écrit plus (F-03) : le garde commun, comme à
-- `capture.token_plan` (`20261231600600`, `20261231665170`).
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on capture.pages_lues
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- ------------------------------------------------------- 3. Le corps de la persistance

create or replace function capture.lecture_inscrire(
  p_piece uuid, p_tokens jsonb, p_contract text, p_extract jsonb, p_citations jsonb,
  p_flags jsonb, p_mode text, p_confiance jsonb, p_relecture uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_tenant uuid;
  v_tok jsonb;
  v_cit jsonb;
  v_token_id uuid;
  v_count int := 0;
  v_kind text;
  v_extraction uuid;
  v_page smallint;
  v_ordinal int;
  v_fin int;
begin
  select tenant_id into v_tenant from capture.pieces where id = p_piece;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  insert into capture.extractions (tenant_id, piece_id, contract, payload, flags,
                                   mode_lecture, confiance_par_champ)
  values (v_tenant, p_piece, p_contract, p_extract, coalesce(p_flags, '[]'::jsonb),
          nullif(trim(coalesce(p_mode, '')), ''), coalesce(p_confiance, '{}'::jsonb))
  returning id into v_extraction;

  for v_tok in select * from jsonb_array_elements(p_tokens)
  loop
    insert into capture.token_plan (tenant_id, piece_id, extraction_id, page, ordinal, text,
                                    x0, y0, x1, y1, confidence, faible, manque)
    values (v_tenant, p_piece, v_extraction,
            (v_tok->>'page')::smallint, (v_tok->>'ordinal')::int, v_tok->>'text',
            (v_tok->>'x0')::numeric, (v_tok->>'y0')::numeric,
            (v_tok->>'x1')::numeric, (v_tok->>'y1')::numeric,
            nullif(v_tok->>'confidence','')::numeric,
            -- Les doutes du mot, quand le lecteur les rend (`PageToken.faible`, `.manque`).
            round(nullif(v_tok->>'faible','')::numeric, 3),
            round(nullif(v_tok->>'manque','')::numeric, 3));
  end loop;

  -- La géométrie de chaque page lue, une fois : la première homographie que portent ses
  -- jetons (elles sont toutes égales : `jetonsDesLignes` pose la même sur la page).
  insert into capture.pages_lues (tenant_id, piece_id, extraction_id, page, vers_la_photo)
  select distinct on (p.page) v_tenant, p_piece, v_extraction, p.page, p.vers_la_photo
    from (
      select (t->>'page')::smallint as page,
             case when jsonb_typeof(t->'versLaPhoto') = 'array'
                       and jsonb_array_length(t->'versLaPhoto') = 9
                  then array(select jsonb_array_elements_text(t->'versLaPhoto')::double precision)
             end as vers_la_photo,
             (t->>'ordinal')::int as ordinal
        from jsonb_array_elements(p_tokens) t
    ) p
   order by p.page, (p.vers_la_photo is null), p.ordinal;

  for v_cit in select * from jsonb_array_elements(p_citations)
  loop
    v_page := (v_cit->>'page')::smallint;
    v_ordinal := (v_cit->>'ordinal')::int;
    -- La clé arrive en camelCase : c'est le nom du champ TypeScript
    -- (`TokenRef.ordinalEnd`), sérialisé tel quel, comme l'est déjà `bbox`.
    v_fin := nullif(v_cit->>'ordinalEnd', '')::int;
    if v_fin is not null and v_fin <= v_ordinal then
      v_fin := null;
    end if;

    select t.id into v_token_id
      from capture.token_plan t
     where t.extraction_id = v_extraction
       and t.page = v_page
       and t.ordinal = v_ordinal;
    if v_token_id is null then
      raise exception '%', app.refus_avec_valeurs('refus.lecture.citation_orpheline', 'champ', (v_cit->>'field')::text) using errcode = 'check_violation';
    end if;

    -- Une fin de plage qui ne désigne aucun jeton élargirait le cadre cité
    -- sans rien derrière : c'est le même défaut que la citation orpheline.
    if v_fin is not null and not exists (
      select 1 from capture.token_plan t
       where t.extraction_id = v_extraction and t.page = v_page and t.ordinal = v_fin
    ) then
      raise exception '%', app.refus_avec_valeurs('refus.lecture.citation_orpheline', 'champ', (v_cit->>'field')::text) using errcode = 'check_violation';
    end if;

    -- Le cadre est l'union des jetons cités. Pour un jeton seul, c'est le sien.
    insert into capture.citations (tenant_id, piece_id, extraction_id, field, token_id, page,
                                   ordinal_end, bbox, zone, ui_field, ui_role, bbox_page_px)
    select v_tenant, p_piece, v_extraction, v_cit->>'field', v_token_id, v_page, v_fin,
           jsonb_build_object('x0', min(t.x0), 'y0', min(t.y0),
                              'x1', max(t.x1), 'y1', max(t.y1)),
           nullif(v_cit->>'zone',''),
           nullif(v_cit->>'ui_field',''),
           nullif(v_cit->>'ui_role',''),
           case when v_cit ? 'bbox' then v_cit->'bbox' else null end
      from capture.token_plan t
     where t.extraction_id = v_extraction
       and t.page = v_page
       and t.ordinal between v_ordinal and coalesce(v_fin, v_ordinal);
    v_count := v_count + 1;
  end loop;

  -- Le type lu, s'il fait partie du vocabulaire, monte sur la pièce : lu,
  -- pas encore confirmé. Un type déjà confirmé par la personne n'est jamais
  -- écrasé par une lecture.
  select t.code into v_kind
    from ref.document_types t
   where t.code = p_extract->>'document_kind';

  update capture.pieces
     set status = case when status = 'capturee' then 'lue' else status end,
         document_kind = case when document_kind_statut = 'confirme' then document_kind
                              else coalesce(v_kind, document_kind) end,
         document_kind_statut = case when document_kind_statut = 'confirme' then 'confirme'
                                     when v_kind is not null then 'a_confirmer'
                                     else document_kind_statut end,
         updated_at = now()
   where id = p_piece;

  -- Qui a lu quoi, comment : l'audit de la lecture. Une relecture nomme son travail.
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.read', 'capture', 'extractions', v_extraction,
          jsonb_build_object('piece', p_piece, 'contract', p_contract,
                             'mode', nullif(trim(coalesce(p_mode, '')), ''),
                             'citations', v_count,
                             'flags', jsonb_array_length(coalesce(p_flags, '[]'::jsonb)))
          || case when p_relecture is null then '{}'::jsonb
                  else jsonb_build_object('relecture', p_relecture) end);

  return jsonb_build_object('piece_id', p_piece, 'citations', v_count,
                            'document_kind', v_kind, 'extraction_id', v_extraction);
end
$function$;

-- ------------------------------------------------------- 4. La lecture que la correction corrige

alter table capture.precisions
  add column extraction_id uuid references capture.extractions (id) on delete cascade;

create index precisions_extraction_id_fk_idx on capture.precisions (extraction_id);

comment on column capture.precisions.extraction_id is
  'La lecture en vigueur quand la personne a tranché : celle qu''elle avait sous les yeux. '
  'Nulle pour les précisions d''avant le 11 décembre 2026, ou sans lecture.';

-- Posée à l'insertion, quelle que soit la porte qui écrit (crayon, date donnée à la main,
-- côté d'un avoir…) : aucune porte n'a à la recopier. Elle s'exécute sous les droits de
-- l'appelant : la lecture qu'il voit est celle qu'il corrige.
create function app.precision_nomme_sa_lecture()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.extraction_id is null then
    select x.id into new.extraction_id
      from capture.extractions x
     where x.piece_id = new.piece_id
     order by x.created_at desc, x.id desc
     limit 1;
  end if;
  return new;
end
$function$;

revoke all on function app.precision_nomme_sa_lecture() from public, anon;

create trigger capture_precisions_nomme_sa_lecture
  before insert on capture.precisions
  for each row execute function app.precision_nomme_sa_lecture();

-- Un cadre de la page lue (normalisé 0..1), porté dans l'image reçue par l'homographie de sa
-- page : ses quatre coins passent par `h`, le cadre rendu les englobe, borné à l'image. Le
-- jumeau SQL de `dansLaVue` (apps/api/src/malica/lecture/token-plan.ts). Sans homographie,
-- le cadre tel quel : la page a été lue telle qu'elle a été reçue.
create function app.cadre_dans_la_photo(p_cadre jsonb, h double precision[])
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_cadre is null then null
    when h is null then p_cadre
    else (
      select jsonb_build_object(
               'x0', greatest(0, least(1, min(c.x))), 'y0', greatest(0, least(1, min(c.y))),
               'x1', greatest(0, least(1, max(c.x))), 'y1', greatest(0, least(1, max(c.y))))
        from (
          select (h[1] * k.x + h[2] * k.y + h[3]) / (h[7] * k.x + h[8] * k.y + h[9]) as x,
                 (h[4] * k.x + h[5] * k.y + h[6]) / (h[7] * k.x + h[8] * k.y + h[9]) as y
            from (values ((p_cadre->>'x0')::double precision, (p_cadre->>'y0')::double precision),
                         ((p_cadre->>'x1')::double precision, (p_cadre->>'y0')::double precision),
                         ((p_cadre->>'x1')::double precision, (p_cadre->>'y1')::double precision),
                         ((p_cadre->>'x0')::double precision, (p_cadre->>'y1')::double precision))
                 as k (x, y)
        ) c)
  end
$function$;

revoke all on function app.cadre_dans_la_photo(jsonb, double precision[]) from public, anon;

-- Ce que la personne a corrigé, en face de ce que la lecture avait lu à cet endroit : la
-- boîte citée, la page et le texte des jetons. `bbox` est DANS L'IMAGE REÇUE (celle qu'un
-- export découpera) : le cadre que l'écran a montré quand la citation le garde, sinon le
-- cadre des jetons porté par l'homographie de la page. `bbox_page_lue` est le même cadre
-- dans la page que l'OCR a lue (redressée, remise d'aplomb). Une ligne par citation
-- du champ dans la lecture corrigée. Aucun droit n'est ouvert aux clients : c'est la matière
-- d'un export d'apprentissage, à ouvrir avec lui.
create view capture.lectures_corrigees_v with (security_invoker = true) as
select q.id as precision_id,
       q.tenant_id,
       q.piece_id,
       q.extraction_id,
       q.champ,
       q.valeur,
       q.decided_at,
       c.page,
       coalesce(c.bbox_page_px, app.cadre_dans_la_photo(c.bbox, pl.vers_la_photo)) as bbox,
       c.bbox as bbox_page_lue,
       (select string_agg(t.text, ' ' order by t.ordinal)
          from capture.token_plan t
         where t.extraction_id = c.extraction_id
           and t.page = c.page
           and t.ordinal between tc.ordinal and coalesce(c.ordinal_end, tc.ordinal)) as texte_lu,
       (select min(t.faible)
          from capture.token_plan t
         where t.extraction_id = c.extraction_id
           and t.page = c.page
           and t.ordinal between tc.ordinal and coalesce(c.ordinal_end, tc.ordinal)) as faible_lu
  from capture.precisions q
  join capture.citations c on c.extraction_id = q.extraction_id and c.field = q.champ
  join capture.token_plan tc on tc.id = c.token_id
  left join capture.pages_lues pl on pl.extraction_id = c.extraction_id and pl.page = c.page;

revoke all on capture.lectures_corrigees_v from public, anon, authenticated;

comment on view capture.lectures_corrigees_v is
  'Chaque précision, en face de la lecture qu''elle corrige : boîte citée (bbox dans l''image '
  'reçue, bbox_page_lue dans la page lue), page, texte et doute lus. Matière des exemples d''apprentissage ; aucun droit client.';
