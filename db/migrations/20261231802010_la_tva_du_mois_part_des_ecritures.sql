-- La TVA du mois part des écritures inscrites.
--
-- Une pièce que la comptabilité a saisie sans que Malica l'ait lue, ou dont la lecture n'a pas tout
-- trouvé, sortait de la déclaration : ses montants sont pourtant dans son écriture. L'extrait que la
-- porte en tire est désormais complet. Un ticket, une note de frais saisis avec un taux ont leur
-- case, comme une facture.
--
-- Aucune donnée touchée.

begin;

-- Repris de 20261231665000 : seule la branche d'une écriture prise en charge change.
create or replace function app.extraits_de_la_tva(p_entrees jsonb)
returns table (piece_id uuid, payload jsonb)
language plpgsql
stable
set search_path = ''
as $$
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

  -- Les articles projetés de toutes les pièces, lus en UNE requête : lus
  -- pièce par pièce, la vue coûtait 5 ms chacune (revue de #145).
  select coalesce(jsonb_object_agg(x.piece_id, x.articles), '{}'::jsonb) into v_articles
    from (select a.piece_id,
                 jsonb_agg(jsonb_build_object(
                   'ordinal', a.ordinal, 'famille', a.famille_code, 'total', a.total_ht,
                   'pack', a.pack_version_id, 'jour', a.document_date)) as articles
            from public.piece_articles_v a
           where a.piece_id = any (v_ids)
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
          'document_kind', v_montants -> 'document_kind')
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
$$;

-- Repris de 20261231760000 : l'avoir d'une vente ne s'y reconnaissait qu'une fois rattaché, et une
-- pièce saisie hors facture n'y était pas.
create or replace function app.tva_piece(p_piece uuid)
returns table (tenant_id uuid, jour date, arrivee date, vente boolean, premier date)
language sql
stable
security definer
set search_path = ''
as $$
  select v.tenant_id, v.jour, v.arrivee, v.vente,
         -- Une prestation encaissée avant sa facture est due au mois de l'encaissement.
         case when v.vente
              then least(v.jour, (select min(r.paye_le)
                                    from app.reglements_vivants(
                                           array(select app.versions_de_la_piece(p_piece))) r))
              else v.jour end
    from (
      select p.tenant_id,
             coalesce(
               (select w.date_ecriture from socle.ecritures w
                 where w.piece_id = p.id and w.nature = 'piece' and app.ecriture_vivante(w.id)
                 order by w.created_at desc limit 1),
               (select case when x.payload ->> 'document_date' ~ '^\d{4}-\d{2}-\d{2}$'
                            then (x.payload ->> 'document_date')::date end
                  from capture.extractions x
                 where x.piece_id = p.id and x.contract = 'extract.v1'
                 order by x.created_at desc limit 1),
               p.created_at::date) as jour,
             coalesce(p.transmise_le, p.created_at)::date as arrivee,
             coalesce(app.cote_de_la_piece_lu(p.id) = 'facture_vente', false) as vente
        from capture.pieces p
        join ref.document_types t on t.code = p.document_kind
       where p.id = p_piece and p.vis = 'partage' and not t.hors_tva
         -- Un ticket, une note de frais n'ont de TVA qu'une fois leur écriture saisie avec un taux.
         and (t.issue = 'proposee'
              or exists (select 1 from socle.ecritures w
                           join socle.ecriture_lignes l on l.ecriture_id = w.id
                          where w.piece_id = p.id and w.nature = 'piece'
                            and app.ecriture_vivante(w.id) and l.tax_code is not null))
    ) v
$$;

-- Les pièces d'une société dont l'écriture vivante porte un taux : elles comptent dans la TVA, lues
-- ou non. Une pièce saisie sans taux et jamais lue (un procès-verbal, un virement) n'en est pas.
create or replace function app.pieces_a_taux_du_dossier(p_tenant uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct e.piece_id
    from socle.ecritures e
    join socle.ecriture_lignes l on l.ecriture_id = e.id and l.tax_code is not null
    -- Qui lit le jour d'une écriture lit qu'elle porte un taux : la même règle, au même endroit.
    join app.jours_des_ecritures_du_dossier(p_tenant) j on j.piece_id = e.piece_id
   where e.tenant_id = p_tenant and e.nature = 'piece' and app.ecriture_vivante(e.id)
$$;
comment on function app.pieces_a_taux_du_dossier(uuid) is
  'Les pièces d''une société, lisibles par l''appelant, dont l''écriture vivante porte un taux de TVA.';
revoke all on function app.pieces_a_taux_du_dossier(uuid) from public, anon;
grant execute on function app.pieces_a_taux_du_dossier(uuid) to authenticated;

commit;
