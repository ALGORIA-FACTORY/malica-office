-- Le côté d'un avoir, d'un bon de livraison ou d'un bon de commande se dit à l'import
-- (24 décembre 2026).
--
-- POURQUOI. À l'import, « Achats » et « Ventes » proposent désormais leurs types précis :
-- facture, avoir, bon de livraison, bon de commande. Une facture porte son côté dans son type
-- (`facture_achat`, `facture_vente`) ; un avoir ou un bon est rangé des deux côtés
-- (`ref.document_types.dossier_si_vente`). Sans ce fait, « Ventes → Avoir » se rangeait aux achats.
--
-- LA RÈGLE est celle du type déclaré (décision du CEO, 23 décembre 2026) : le moteur lit d'abord
-- seul et, s'il prouve le côté, il fait foi ; sinon le côté déclaré sert ; la comptabilité garde
-- le dernier mot. Ce n'est donc PAS une précision (`sens`, `sens_propose`), qui l'emporterait
-- sur la lecture.
--
-- LA LECTURE NE FAIT PLUS D'UN AVOIR UNE FACTURE. Une lecture qui prouve le côté l'inscrit
-- `facture_achat` ou `facture_vente` : ce type remplaçait l'avoir déclaré, et la pièce se
-- proposait en facture, au signe contraire. Un type déclaré rangé des deux côtés reste ; la
-- lecture n'en donne que le côté. Un type lu plus précis (un avoir titré) monte comme avant.
--
-- Une colonne, une porte, la colonne en fin de vue, et `capture.lecture_inscrire` reprise de
-- 20261231673300 avec cette seule condition de plus.

alter table capture.pieces
  add column if not exists cote_declare text
    check (cote_declare in ('facture_achat', 'facture_vente'));

comment on column capture.pieces.cote_declare is
  'Côté (achat ou vente) déclaré à l''import pour un type rangé des deux côtés. Jamais écrasé par une lecture.';

grant select (cote_declare) on capture.pieces to authenticated;
grant update (cote_declare) on capture.pieces to portier;

create or replace function public.capture_piece_declarer_le_cote(p_piece uuid, p_cote text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Le côté se déclare par l'auteur de la pièce, à son import : la même garde que le chemin.
  if not app.piece_modifiable(p_piece)
     or not exists (select 1 from capture.pieces p
                     where p.id = p_piece and p.created_by is not distinct from auth.uid()) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if p_cote is null or p_cote not in ('facture_achat', 'facture_vente') then
    raise exception '%', app.refus_avec_valeurs('refus.precision.sens_inconnu', 'sens', p_cote)
      using errcode = 'check_violation';
  end if;
  -- Une fois, et seulement pour le type déclaré qui se range selon le côté : un renvoi de la
  -- même capture n'écrase rien, une facture garde le côté de son type.
  update capture.pieces p
     set cote_declare = p_cote
    from ref.document_types d
   where p.id = p_piece and p.cote_declare is null
     and d.code = p.type_declare and d.dossier_si_vente is not null;
end
$function$;

comment on function public.capture_piece_declarer_le_cote(uuid, text) is
  'Inscrit, à l''import, le côté déclaré d''une pièce dont le type se range selon le côté.';

alter function public.capture_piece_declarer_le_cote(uuid, text) owner to portier;
revoke all on function public.capture_piece_declarer_le_cote(uuid, text) from public, anon;
grant execute on function public.capture_piece_declarer_le_cote(uuid, text) to authenticated;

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
       p.type_declare,
       -- Le côté déclaré à l'import, pour un type rangé des deux côtés (24 décembre 2026).
       p.cote_declare
  from capture.pieces p;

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
                              -- Un type déclaré rangé des deux côtés reste aussi : la
                              -- lecture n'en prouve que le côté, elle ne dit pas « facture ».
                              when (select d.porte_ecriture or d.dossier_si_vente is not null
                                      from ref.document_types d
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
