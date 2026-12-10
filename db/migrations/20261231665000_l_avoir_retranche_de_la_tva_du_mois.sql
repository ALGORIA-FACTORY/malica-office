-- L'avoir retranche de la TVA du mois (MAL-01, audit du 9 décembre 2026).
--
-- ================================================================= LE DÉFAUT
--
-- Une facture d'achat (TVA 234,566) et son avoir total, tous deux validés par
-- le cabinet : le journal est juste — l'avoir s'inscrit en extourne de la
-- facture (`proposerLAvoir`) — mais la TVA du mois disait 469,132 au lieu de
-- 0,000, sur la synthèse du cabinet (`bookedExtracts`), la carte TVA de la PME
-- (`extraitsTransmis`) et l'outil `tva_du_mois` de l'assistant. Sans signal, sur
-- un chemin actif par défaut (`avoirs.traitement` = `lie_facture`).
--
-- Deux causes, une par chemin de `app.extraits_de_la_tva` :
--
--   1. VALIDÉ (ou pas encore inscrit), la pièce pèse de sa LECTURE. La lecture
--      d'un avoir porte ses montants comme imprimés, positifs, et le sens d'une
--      facture (`document_kind` = facture_achat | facture_vente) : le calcul
--      l'additionnait comme une facture de plus.
--   2. FORCÉ, la pièce pèse des montants de son écriture
--      (`app.montants_pris_en_charge`), mais une écriture à rebours était
--      « illisible » : la porte retombait sur la lecture, donc sur 1.
--
-- ================================================================= LA RÈGLE
--
--   1. `app.est_un_avoir` : la pièce est un avoir si le cabinet l'a liée à sa
--      facture (`capture.avoirs_rattaches`), si son type confirmé retranche
--      (`ref.document_types.signe` = -1), ou si son dernier jugement l'a
--      reconnue (`nature_piece`, preuve `avoir` — la même que la proposition).
--   2. La porte marque la lecture d'un avoir (`signe` = -1) ; l'API rend ses
--      montants négatifs APRÈS les corrections au crayon, qui remplacent les
--      montants lus par ceux que la personne a dits, imprimés positifs.
--   3. Une écriture prise en charge entièrement à rebours se lit : ses
--      montants, négatifs, sont ceux du journal.
--
-- Aucun taux, compte ni signe écrit ici : le signe d'un type vient de
-- `ref.document_types` (20261231090000), la nature des comptes du paramétrage.
--
-- _Gardé par_ apps/api/src/les-ventes-par-nature-et-les-avoirs-lies.test.ts
-- (« la TVA du mois »).

begin;

-- --- 1. Une pièce est-elle un avoir ? -----------------------------------------------------------

create or replace function app.est_un_avoir(p_piece uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.piece_lisible(p_piece) and (
    exists (select 1 from capture.avoirs_rattaches r
             where r.piece_id in (select app.versions_de_la_piece(p_piece)))
    or exists (select 1 from capture.pieces p
                 join ref.document_types t on t.code = p.document_kind
                where p.id = app.version_courante(p_piece) and t.signe < 0)
    or exists (select 1
                 from (select a.controles from capture.analyses a
                        where a.piece_id = app.version_courante(p_piece)
                        order by a.created_at desc limit 1) j
                 cross join lateral jsonb_array_elements(j.controles) c
                where c ->> 'code' = 'nature_piece' and c -> 'preuves' ->> 'avoir' = 'true'))
$$;

revoke all on function app.est_un_avoir(uuid) from public, anon;
grant execute on function app.est_un_avoir(uuid) to authenticated;

comment on function app.est_un_avoir(uuid) is
  'La pièce est un avoir : liée à sa facture, d''un type qui retranche (ref.document_types.signe), '
  'ou reconnue par son dernier jugement (nature_piece, preuve avoir). Faux pour une pièce que '
  'l''appelant ne lit pas (MAL-01, 10 décembre 2026).';

-- --- 2. Une écriture à rebours se lit ---------------------------------------------------------------
--
-- Repris de `20261103090000`, la clause `lisible` seule élargie.

create or replace function app.montants_pris_en_charge(p_piece uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with l as (select * from app.lignes_prises_en_charge(p_piece)),
  t as (
    select coalesce(sum(montant) filter (where nature = 'base'), 0)  as ht,
           coalesce(sum(montant) filter (where nature = 'tva'), 0)   as tva,
           coalesce(sum(montant) filter (where nature = 'droit'), 0) as droits,
           coalesce(sum(montant) filter (where nature in ('tiers', 'autre')), 0) as contreparties,
           count(*) filter (where nature in ('tiers', 'autre') and montant < 0) as a_rebours,
           count(*) filter (where nature in ('tiers', 'autre') and montant > 0) as a_l_endroit
      from l
  ),
  par_code as (
    select tax_code,
           coalesce(sum(montant) filter (where nature = 'base'), 0) as ht,
           coalesce(sum(montant) filter (where nature = 'tva'), 0)  as tva,
           coalesce(sum(montant) filter (where nature = 'base' and immobilisation), 0) as ht_immo
      from l
     where nature in ('base', 'tva')
     group by tax_code
  ),
  droits as (
    select droit_code, sum(montant) as montant
      from l where nature = 'droit'
     group by droit_code
  ),
  lisible as (
    -- Une facture : aucune contrepartie du côté de la pièce, des totaux
    -- positifs, et HT + TVA + droits = ce que doivent les contreparties.
    -- Un avoir (MAL-01) : la même écriture, entièrement à rebours — aucune
    -- contrepartie à l'endroit, des totaux négatifs, et la même égalité. Ses
    -- montants restent négatifs : la TVA du mois les retranche, comme le journal.
    select t.ht + t.tva + t.droits = t.contreparties
           and ((t.a_rebours = 0 and t.ht >= 0 and t.tva >= 0 and t.droits >= 0
                 and t.ht + t.tva + t.droits > 0)
             or (t.a_l_endroit = 0 and t.ht <= 0 and t.tva <= 0 and t.droits <= 0
                 and t.ht + t.tva + t.droits < 0)) as ok
      from t
  )
  select case when exists (select 1 from l) then
    jsonb_build_object(
      'ecriture_id', (select min(ecriture_id::text) from l),
      'lisible', (select ok from lisible),
      'document_kind', (select p.document_kind from capture.pieces p
                         where p.id = app.version_courante(p_piece)),
      'date_ecriture', (select min(date_ecriture) from l),
      'currency', (select min(devise) from l))
    || case when (select ok from lisible) then jsonb_build_object(
      'lines', app.lignes_par_nature(
                 coalesce((select jsonb_agg(jsonb_build_object(
                             'label', pc.tax_code,
                             'tax_code', pc.tax_code,
                             'base_ht', pc.ht::text,
                             'vat_amount', pc.tva::text,
                             'ttc', (pc.ht + pc.tva)::text) order by pc.tax_code)
                             from par_code pc), '[]'::jsonb),
                 coalesce((select jsonb_object_agg(pc.tax_code, pc.ht_immo::text)
                             from par_code pc where pc.ht_immo <> 0), '{}'::jsonb),
                 true,
                 (select d.exposant::integer from ref.devises d
                   where d.code = (select min(devise) from l))),
      'other_charges', coalesce((select jsonb_agg(jsonb_build_object(
                                   'code', d.droit_code, 'label', d.droit_code,
                                   'amount', d.montant::text) order by d.droit_code)
                                   from droits d where d.montant <> 0), '[]'::jsonb),
      'totals', (select jsonb_build_object('base_ht', t.ht::text, 'vat', t.tva::text,
                                           'ttc', (t.ht + t.tva + t.droits)::text) from t))
    else '{}'::jsonb end
  end
$$;

-- --- 3. La porte de la TVA dit le signe de la lecture d'un avoir ---------------------------------
--
-- Repris de `20261112090000`, le payload de la lecture seul complété.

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
      v_montants := app.montants_pris_en_charge(v_piece);
      if coalesce((v_montants ->> 'lisible')::boolean, false) then
        payload := coalesce(v_payload, '{}'::jsonb) || jsonb_build_object(
          'lines', v_montants -> 'lines',
          'other_charges', v_montants -> 'other_charges',
          'totals', v_montants -> 'totals',
          'document_date', v_montants -> 'date_ecriture',
          'currency', v_montants -> 'currency',
          'document_kind', v_montants -> 'document_kind');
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

commit;
