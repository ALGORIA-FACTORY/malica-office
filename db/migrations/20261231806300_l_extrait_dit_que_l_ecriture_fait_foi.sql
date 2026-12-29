-- L'extrait de la TVA du mois dit quand il vient de l'écriture.
--
-- `app.extraits_de_la_tva` rend, pour chaque pièce, les montants de son écriture, sinon ceux de sa
-- lecture. L'API doit savoir lesquels : les montants corrigés au crayon et la part de TVA qu'un achat
-- ne déduit pas ne s'appliquent qu'à une lecture. Elle le redemandait à la base pièce par pièce
-- (`app.montants_de_la_tva`, 9 ms chacune) ; l'extrait le dit désormais lui-même (`inscrite`).

begin;

create or replace function app.extraits_de_la_tva(p_entrees jsonb)
 RETURNS TABLE(piece_id uuid, payload jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_entree   jsonb;
  v_piece    uuid;
  v_payload  jsonb;
  v_montants jsonb;
  v_immo     jsonb;
  v_attr     boolean;
  v_exposant integer;
  v_dossier  uuid;
  v_kind     text;
  v_cree     date;
  v_unique   text;
  v_cache    jsonb := '{}'::jsonb;
  v_cle      record;
  v_prises   jsonb;
  v_articles jsonb;
  v_ids      uuid[];
  v_lues     uuid[];
begin
  -- Les pièces demandées, en un tableau : la liste se lit par l'index de
  -- chaque table (`= any`), jamais par une semi-jointure que PostgreSQL
  -- résolvait en parcourant TOUS les articles de la base, RLS comprise.
  v_ids := array(select (e ->> 'piece_id')::uuid
                   from jsonb_array_elements(coalesce(p_entrees, '[]'::jsonb)) e);

  -- Les pièces prises en charge, en une passe sur les dossiers des pièces.
  select coalesce(jsonb_object_agg(x.piece_id, x.ecriture_id), '{}'::jsonb) into v_prises
    from app.prises_des_dossiers(array(
           select distinct p.tenant_id from public.pieces_v p
            where p.id = any (v_ids))) x;

  -- Une pièce inscrite compte de son écriture : ses articles lus n'y décident rien, et les lire
  -- coûtait plus que tout le reste.
  v_lues := array(select x from unnest(v_ids) x
                   where not v_prises ? app.version_courante(x)::text);

  -- Les articles projetés de toutes les pièces, lus en UNE requête : lus
  -- pièce par pièce, la vue coûtait 5 ms chacune (revue de #145).
  select coalesce(jsonb_object_agg(x.piece_id, x.articles), '{}'::jsonb) into v_articles
    from (select a.piece_id,
                 jsonb_agg(jsonb_build_object(
                   'ordinal', a.ordinal, 'famille', a.famille_code, 'total', a.total_ht,
                   'pack', a.pack_version_id, 'jour', a.document_date)) as articles
            from public.piece_articles_v a
           where a.piece_id = any (v_lues)
           group by a.piece_id) x;

  for v_entree in select e from jsonb_array_elements(coalesce(p_entrees, '[]'::jsonb)) e loop
    v_piece := (v_entree ->> 'piece_id')::uuid;
    v_payload := v_entree -> 'payload';
    piece_id := v_piece;

    if not app.piece_lisible(v_piece) then
      payload := null;
      return next;
      continue;
    end if;

    v_immo := null;
    v_attr := null;
    if v_prises ? app.version_courante(v_piece)::text then
      v_montants := app.montants_de_la_tva(v_piece);
      if coalesce((v_montants ->> 'lisible')::boolean, false) then
        -- L'écriture suffit : l'extrait part d'elle, complet même quand rien n'a été lu. De la
        -- lecture, il ne garde que qui a émis la pièce et ce qui y est vendu (la nature d'une vente
        -- en dépend) : un champ mal lu n'écarte plus des montants que la comptabilité a inscrits.
        payload := jsonb_build_object(
          'contract', 'extract.v1',
          'issuer', coalesce(nullif(btrim(v_payload ->> 'issuer'), ''),
                             (select coalesce(app.numero_de_la_piece(p.id), t.libelle)
                                from public.pieces_v p
                                join ref.document_types t on t.code = p.document_kind
                               where p.id = v_piece)),
          'lines', v_montants -> 'lines',
          'articles', coalesce(
            (select jsonb_agg(jsonb_build_object('designation', a ->> 'designation'))
               from jsonb_array_elements(case when jsonb_typeof(v_payload -> 'articles') = 'array'
                                              then v_payload -> 'articles' else '[]'::jsonb end) a
              where btrim(a ->> 'designation') <> ''), '[]'::jsonb),
          'other_charges', v_montants -> 'other_charges',
          'totals', v_montants -> 'totals',
          'document_date', v_montants -> 'date_ecriture',
          'currency', v_montants -> 'currency',
          'document_kind', v_montants -> 'document_kind',
          'inscrite', true)
          || case when v_montants ? 'vat_non_deductible'
                  then jsonb_build_object('vat_non_deductible', v_montants -> 'vat_non_deductible')
                  else '{}'::jsonb end;
        return next;
        continue;
      end if;
    end if;

    if v_payload is null or jsonb_typeof(v_payload -> 'lines') is distinct from 'array' then
      payload := v_payload;
      return next;
      continue;
    end if;
    select d.exposant into v_exposant from ref.devises d where d.code = v_payload ->> 'currency';

    if v_prises ? app.version_courante(v_piece)::text then
      -- Prise en charge : les comptes de l'écriture décident.
      select r.immo, r.attribuable into v_immo, v_attr
        from app.immobilisations_prises(v_piece, v_payload) r;
    else
      -- Aucune écriture prise en charge : les articles lus décident.
      select p.tenant_id, coalesce(v_payload ->> 'document_kind', p.document_kind),
             p.created_at::date
        into v_dossier, v_kind, v_cree
        from public.pieces_v p where p.id = app.version_courante(v_piece);
      select case when count(distinct e ->> 'tax_code') = 1 then min(e ->> 'tax_code') end
        into v_unique
        from jsonb_array_elements(v_payload -> 'lines') e;
      for v_cle in
        select distinct (a ->> 'pack')::uuid as pack_version_id,
               coalesce((a ->> 'jour')::date, v_cree) as jour
          from jsonb_array_elements(coalesce(v_articles -> v_piece::text, '[]'::jsonb)) a
         where a ->> 'pack' is not null
      loop
        if not v_cache ? (v_cle.pack_version_id::text || '|' || v_kind || '|' || v_cle.jour) then
          v_cache := v_cache || jsonb_build_object(
            v_cle.pack_version_id::text || '|' || v_kind || '|' || v_cle.jour,
            to_jsonb(app.familles_immobilisees(v_dossier, v_cle.pack_version_id, v_kind,
                                               v_cle.jour)));
        end if;
      end loop;
      with lus as (
        -- Les articles lus non vides, dans l'ordre de leur projection.
        select t.e, row_number() over (order by t.n) as rang
          from jsonb_array_elements(case when jsonb_typeof(v_payload -> 'articles') = 'array'
                                         then v_payload -> 'articles' else '[]'::jsonb end)
               with ordinality t(e, n)
         where coalesce(btrim(t.e ->> 'designation'), '') <> ''
      ),
      immos as (
        select coalesce(l.e ->> 'tax_code', v_unique) as code, (a ->> 'total')::numeric as total
          from jsonb_array_elements(coalesce(v_articles -> v_piece::text, '[]'::jsonb)) a
          left join lus l on l.rang = (a ->> 'ordinal')::bigint
         where coalesce(v_cache -> ((a ->> 'pack') || '|' || v_kind || '|'
                                    || coalesce((a ->> 'jour')::date, v_cree)), '[]'::jsonb)
               ? (a ->> 'famille')
      )
      select coalesce((select jsonb_object_agg(x.code, x.total::text)
                         from (select im.code, sum(im.total) as total from immos im
                                where im.code is not null group by im.code) x), '{}'::jsonb),
             not exists (select 1 from immos im where im.total is null or im.code is null)
        into v_immo, v_attr;
    end if;

    -- La lecture d'un avoir retranche (MAL-01) : la porte le DIT par `signe`,
    -- et l'API l'applique après les montants corrigés au crayon
    -- (`office.ts`, `avecLeSigneDeLaPiece`). Les montants pris en charge et
    -- lisibles, plus haut, portent déjà le signe de leur écriture.
    payload := v_payload || jsonb_build_object(
      'lines', app.lignes_par_nature(v_payload -> 'lines', v_immo, v_attr, v_exposant))
      || case when app.est_un_avoir(v_piece) then jsonb_build_object('signe', -1)
              else '{}'::jsonb end;
    return next;
  end loop;
end
$function$;

commit;
