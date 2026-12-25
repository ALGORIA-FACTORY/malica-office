-- Le type déclaré à l'import n'est plus écrasé par la lecture (23 décembre 2026).
--
-- POURQUOI. À l'import, la personne range la pièce (« Qu'est-ce que c'est ? » : Achats,
-- Ventes…). Ce choix était inscrit « à confirmer », puis la lecture le remplaçait par le
-- type lu : quand elle ne prouvait pas le sens, la revue reposait la question déjà posée.
--
-- LA RÈGLE (décision du CEO, 23 décembre 2026) :
--   — le choix de l'import reste « à confirmer », et la lecture ne le retourne plus de côté
--     (une facture lue de l'autre sens) ; un type lu qui le précise (un avoir, un BL) monte ;
--   — le moteur lit d'abord seul ; s'il prouve le sens, il fait foi ;
--   — s'il ne le prouve pas, le côté du type déclaré sert à la lecture, avoir et BL compris ;
--   — la comptabilité garde le dernier mot (sa validation fixe le sens).
--
-- `type_declare` est le fait de la personne, figé à l'import. `document_kind` reste le type
-- courant (déclaré, lu ou confirmé). Une pièce dérivée (faite par Malica) n'a rien de déclaré :
-- son type naît confirmé.

alter table capture.pieces
  add column if not exists type_declare text references ref.document_types(code);

comment on column capture.pieces.type_declare is
  'Type déclaré par la personne à l''import d''une pièce autonome. Jamais écrasé par une lecture.';

-- Lu comme les autres colonnes de la pièce ; écrit par la seule porte de l'import, qui
-- s'exécute sous le portier.
grant select (type_declare) on capture.pieces to authenticated;
grant insert (type_declare) on capture.pieces to portier;

-- Les pièces déjà importées : le type déclaré est dans la trace de leur capture. Une version
-- remplacée ne se touche pas (`app.une_version_precedente_ne_bouge_plus`) : elle ne se relit plus,
-- et sa version courante porte son propre type. Sans cette condition, une seule version remplacée
-- arrêtait le déploiement (25 décembre 2026).
update capture.pieces p
   set type_declare = e.payload->>'document_kind'
  from audit.event_log e
 where e.action = 'piece.captured'
   and e.object_schema = 'capture' and e.object_table = 'pieces'
   and e.object_id = p.id
   and p.source_piece_id is null
   and p.type_declare is null
   and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
   and e.payload->>'document_kind' in (select d.code from ref.document_types d);

create or replace function public.capture_piece_register(
  p_tenant uuid, p_source text, p_storage_path text, p_idempotency_key text,
  p_entity uuid default null, p_vis app.vis_t default 'partage'::app.vis_t,
  p_sha256 text default null, p_page_count smallint default null,
  p_document_kind text default null, p_source_piece uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_nouvelle boolean;
  v_source uuid;
  v_tenant_source uuid;
  v_vis_source app.vis_t;
  v_vis app.vis_t := p_vis;
begin
  if p_document_kind is not null
     and not exists (select 1 from ref.document_types d where d.code = p_document_kind) then
    raise exception '%', app.refus_avec_valeurs('refus.referentiel.type_de_document', 'type', (p_document_kind)::text)
      using errcode = 'foreign_key_violation';
  end if;

  -- La pièce source doit être du MÊME dossier. Sinon le lien pointerait hors
  -- du dossier et la RLS rendrait un reçu orphelin sans dire pourquoi.
  if p_source_piece is not null then
    -- Une pièce issue d'une version précédente l'est de sa version courante :
    -- rien de nouveau ne s'accroche à une version gelée, et le côté est celui
    -- de la courante.
    select id, tenant_id, vis into v_source, v_tenant_source, v_vis_source
      from capture.pieces where id = app.version_courante(p_source_piece);
    if v_tenant_source is null or v_tenant_source <> p_tenant then
      raise exception 'refus.introuvable.piece'
        using errcode = '42501';
    end if;
    -- Une pièce dérivée a la visibilité de sa source, quoi qu'on déclare :
    -- jamais partagée si sa source ne l'est pas.
    v_vis := v_vis_source;
  end if;

  insert into capture.pieces (tenant_id, entity_id, vis, source, storage_path,
                              sha256, page_count, idempotency_key,
                              document_kind, document_kind_statut, source_piece_id, type_declare)
  values (p_tenant, p_entity, v_vis, p_source, p_storage_path,
          p_sha256, p_page_count, p_idempotency_key,
          p_document_kind,
          -- Sans type déclaré : à déterminer, la lecture tranchera.
          -- Type déclaré sur une pièce DÉRIVÉE : confirmé — Malica l'a faite.
          -- Type déclaré sur une pièce autonome : à confirmer, la lecture a
          -- le dernier mot.
          case
            when p_document_kind is null then 'a_determiner'
            when v_source is not null then 'confirme'
            else 'a_confirmer'
          end,
          v_source,
          -- Le type que la personne déclare à l'import d'une pièce autonome : gardé tel
          -- quel, jamais écrasé par une lecture (23 décembre 2026).
          case when v_source is null then p_document_kind end)
  on conflict (tenant_id, idempotency_key) do update
     set updated_at = now()
  returning id, (xmax = 0) into v_id, v_nouvelle;

  -- Un renvoi (même clé) rend la même pièce, et n'est pas une capture de plus.
  if v_nouvelle then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (p_tenant, auth.uid(), 'piece.captured', 'capture', 'pieces', v_id,
            jsonb_build_object('source', p_source, 'document_kind', p_document_kind,
                               'source_piece_id', v_source));
  end if;

  return v_id;
end
$$;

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
                              -- Le type déclaré à l'import n'est jamais retourné de côté : une
                              -- facture (un type qui porte l'écriture, au référentiel) lue de
                              -- l'autre sens garde le type déclaré (le moteur
                              -- en tranche le sens). Un type lu qui le PRÉCISE (un avoir, un
                              -- BL, rangés des deux côtés ; un ticket) monte comme avant.
                              when (select d.porte_ecriture from ref.document_types d
                                     where d.code = type_declare)
                               and (select d.porte_ecriture from ref.document_types d
                                     where d.code = v_kind)
                              then document_kind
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

create or replace view public.pieces_v with (security_invoker = true) as
select p.id, p.tenant_id, p.entity_id, p.vis, p.source, p.storage_path, p.sha256,
       p.page_count, p.status, p.idempotency_key, p.created_by, p.created_at,
       p.updated_at, p.content_type, p.document_kind, p.document_kind_statut,
       p.transmise_le,
       case when p.gardee_le is null then null
            else app.garde_en_vigueur(p.id, p.gardee_le) end as gardee_le,
       p.source_piece_id, p.archivee_le,
       (select r.remplacee_par from capture.remplacements r where r.piece_id = p.id) as remplacee_par,
       (select r.piece_id from capture.remplacements r where r.remplacee_par = p.id) as remplace,
       -- La photo qui fait foi : elle-même, ou la dernière de sa chaîne. Un lien
       -- vers une version précédente mène là en un geste, même au bout de A → B → C.
       case when exists (select 1 from capture.remplacements r where r.piece_id = p.id)
            then app.version_courante(p.id) else p.id end as version_courante,
       -- Le jour de réception, au fuseau du dossier.
       (p.created_at at time zone app.fuseau_defini(
          (select coalesce(o.fuseau, c.fuseau)
             from identity.organizations o
             left join ref.calendrier_juridiction c on c.jurisdiction = o.jurisdiction
            where o.id = p.tenant_id)))::date as recue_le,
       -- Le type déclaré à l'import (23 décembre 2026).
       p.type_declare
  from capture.pieces p;
