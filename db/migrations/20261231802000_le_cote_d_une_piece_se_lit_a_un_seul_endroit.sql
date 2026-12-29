-- Le côté d'une pièce, achat ou vente, se lit à un seul endroit.
--
-- Un avoir saisi par la comptabilité sortait de la TVA du mois : ses montants partaient avec le
-- type « avoir », qui ne dit pas s'il corrige un achat ou une vente. Et l'avoir d'une vente se
-- lisait comme un achat. `app.cote_de_la_piece_lu` le dit pour tous : les lignes rangées d'une
-- écriture, les montants pris en charge, la case de la TVA et la saisie d'une écriture.
--
-- Aucune donnée touchée. Aucun compte écrit ici : le journal et les comptes d'un achat ou d'une
-- vente viennent de `ref.account_mappings`.
--
-- Ces fonctions se lisent pièce par pièce : en PL/pgSQL, leur plan se garde pour la session
-- (`la_lisibilite_ne_se_replanifie_plus`).

begin;

-- --- 1. Le côté d'une pièce ----------------------------------------------------------------------

create or replace function app.cote_de_la_piece_lu(p_piece uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return (select r.* from (
  -- SANS garde : réservée aux fonctions qui ont déjà jugé la pièce lisible.
  with p as (
    select x.id, x.tenant_id, x.document_kind, x.cote_declare, t.porte_ecriture, t.signe
      from capture.pieces x join ref.document_types t on t.code = x.document_kind
     where x.id = app.version_courante(p_piece)
  ),
  -- Les types qui disent un côté par eux-mêmes : ceux d'une facture.
  cotes as (select t.code from ref.document_types t where t.porte_ecriture and t.signe > 0),
  vivante as (
    select e.id, e.journal, e.pack_version_id, e.date_ecriture
      from p join socle.ecritures e on e.piece_id in (select app.versions_de_la_piece(p.id))
     where e.nature = 'piece' and app.ecriture_vivante(e.id)
     order by e.created_at desc
     limit 1
  ),
  dits as (
    select 1 as rang, p.document_kind as cote from p
    union all select 2, app.cote_dit(p.id) from p
    union all
    (select 3, f.document_kind
       from p join capture.avoirs_rattaches r
              on r.piece_id in (select app.versions_de_la_piece(p.id))
       join capture.pieces f on f.id = app.version_courante(r.facture_piece_id)
      order by r.decide_le desc, r.id desc limit 1)
    union all
    (select 4, x.payload ->> 'document_kind'
       from p join capture.extractions x on x.piece_id = p.id
      order by x.created_at desc limit 1)
    union all select 5, p.cote_declare from p
    -- Rien ne le dit : le journal de l'écriture, puis ce qu'elle porte, une charge ou un produit.
    union all
    select 6, min(m.document_kind)
      from vivante v join ref.account_mappings m
        on m.pack_version_id = v.pack_version_id and m.journal_code = v.journal
    having count(distinct m.document_kind) = 1
    union all
    select 7, min(m.document_kind)
      from vivante v
      join socle.ecriture_lignes l on l.ecriture_id = v.id
      join ref.account_classes c
        on c.pack_version_id = v.pack_version_id and l.account_code like c.prefix || '%'
       and c.nature in ('charge', 'produit')
       and c.valid_from <= v.date_ecriture
       and (c.valid_to is null or c.valid_to >= v.date_ecriture)
      join (select distinct m.pack_version_id, m.document_kind, k.nature
              from ref.account_mappings m
              join ref.account_classes k
                on k.pack_version_id = m.pack_version_id
               and m.main_account like k.prefix || '%') m
        on m.pack_version_id = v.pack_version_id and m.nature = c.nature
    having count(distinct m.document_kind) = 1
  )
  select d.cote from dits d
   where d.cote in (select c.code from cotes c)
   order by d.rang
   limit 1
  ) r limit 1);
end
$$;
comment on function app.cote_de_la_piece_lu(uuid) is
  'Le côté d''une pièce, achat ou vente : son type s''il le dit ; pour un avoir, ce qu''une personne '
  'a dit, sa facture d''origine, sa lecture, ce que la société a déclaré, puis son écriture. Nul : '
  'personne ne le sait. Sans garde.';
revoke all on function app.cote_de_la_piece_lu(uuid) from public, anon, authenticated;

create or replace function app.cote_de_la_piece(p_piece uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select app.cote_de_la_piece_lu(p_piece) where app.piece_lisible(p_piece)
$$;
comment on function app.cote_de_la_piece(uuid) is
  'Le côté d''une pièce que l''appelant lit : facture d''achat ou de vente (app.cote_de_la_piece_lu).';
revoke all on function app.cote_de_la_piece(uuid) from public, anon;
grant execute on function app.cote_de_la_piece(uuid) to authenticated;

-- --- 2. Les lignes et les montants d'une écriture prise en charge --------------------------------

-- Repris de 20261112090000 : le type de la pièce y tenait lieu de côté.
create or replace function app.lignes_rangees(p_piece uuid, p_origine text)
returns table (ecriture_id uuid, ordinal smallint, nature text, droit_code text, tax_code text,
               montant numeric, account_code text, libelle text, date_ecriture date,
               pack_version_id uuid, devise text, immobilisation boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with e as (
    select x.id, x.pack_version_id, x.date_ecriture, x.devise, x.tenant_id as dossier,
           pc.tenant_id as cabinet
      from socle.ecritures x
      join socle.prises_en_charge pc on pc.ecriture_id = x.id
     -- Une fois : écrite nue, l'égalité passait aux deux tables de la
     -- jointure et la fonction s'évaluait deux fois.
     where x.id = (select app.ecriture_prise_en_charge_de(p_piece))
       and exists (select 1 from app.ecriture_prise_en_charge(pc.tenant_id, x.id) o
                    where p_origine is null or o.origine = p_origine)
     order by pc.prise_le desc
     limit 1
  ),
  k as materialized (
    -- Un avoir suit le côté de ce qu'il corrige : ses montants sortent négatifs des deux côtés.
    select app.cote_de_la_piece_lu(p_piece) as cote from e
  ),
  natures as (
    select n.*
      from e cross join k
      cross join lateral app.nature_des_comptes(
        e.cabinet, e.dossier, e.pack_version_id, k.cote, e.date_ecriture,
        array(select distinct l.account_code from socle.ecriture_lignes l
               where l.ecriture_id = e.id)) n
  ),
  rangees as (
    select l.ecriture_id, l.ordinal, l.account_code, l.libelle, l.tax_code,
           e.pack_version_id, e.date_ecriture, e.devise, n.nature, n.droit_code,
           n.immobilisation,
           case when k.cote = 'facture_vente' then l.credit - l.debit
                else l.debit - l.credit end as cote
      from e
      cross join k
      join socle.ecriture_lignes l on l.ecriture_id = e.id
      join natures n on n.account_code = l.account_code
  ),
  unique_tva as (
    select case when count(*) = count(r.tax_code) and count(distinct r.tax_code) = 1
                then min(r.tax_code) end as code
      from rangees r where r.nature = 'tva'
  )
  select r.ecriture_id, r.ordinal, r.nature, r.droit_code,
         case r.nature
           when 'tva' then r.tax_code
           when 'base' then coalesce(r.tax_code, (select code from unique_tva))
         end,
         case when r.nature in ('tiers', 'autre') then -r.cote else r.cote end,
         r.account_code, r.libelle, r.date_ecriture, r.pack_version_id, r.devise,
         r.immobilisation
    from rangees r
   order by r.ordinal;
end
$$;

-- Ce qu'une écriture a consigné de la TVA qu'elle laisse au coût, ligne par ligne : son motif, si la
-- ligne est la taxe elle-même, et le code de taxe que la pièce imprime, quand il est connu.
create or replace function app.tva_au_cout_des_ecritures(p_ecritures uuid[])
returns table (ecriture_id uuid, ordinal smallint, motif text, taxe boolean, code_lu text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  -- Le fait d'abord, le droit de le lire ensuite : presque aucune écriture n'en porte, et le droit
  -- coûte à chaque pièce.
  with faits as materialized (
    select e.id, e.piece_id, f.payload
      from socle.ecritures e
      cross join lateral (
        select a.payload from audit.event_log a
         where a.object_table = 'ecritures' and a.object_id = e.id
           and a.action = 'ecriture.tva_non_deductible'
         order by a.at desc limit 1) f
     where e.id = any (p_ecritures)
  ),
  lisibles as materialized (
    select f.id, f.payload from faits f where app.piece_lisible(f.piece_id)
  )
  select f.id, (x ->> 'ordinal')::smallint, x ->> 'motif', (x ->> 'taxe')::boolean,
         x ->> 'code_lu'
    from lisibles f
    cross join lateral jsonb_array_elements(f.payload -> 'lignes') x;
end
$$;
comment on function app.tva_au_cout_des_ecritures(uuid[]) is
  'La TVA qu''une écriture laisse au coût, ligne par ligne, telle qu''elle l''a consignée.';
revoke all on function app.tva_au_cout_des_ecritures(uuid[]) from public, anon;
grant execute on function app.tva_au_cout_des_ecritures(uuid[]) to authenticated;

-- Repris de 20261231665000 : `document_kind` rend le côté. Un avoir dont personne ne sait le côté
-- garde son type : le calcul le refuse en le nommant. `p_origine` choisit l'écriture lue
-- (`app.lignes_rangees`).
create or replace function app.montants_de_l_ecriture(p_piece uuid, p_origine text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return (select r.* from (
  with l as (select * from app.lignes_rangees(p_piece, p_origine)),
  -- Les lignes de coût qui sont une TVA payée et non déduite, telles que l'écriture les a consignées.
  taxes as (
    select c.ordinal
      from app.tva_au_cout_des_ecritures(
             array[(select min(l.ecriture_id::text) from l)::uuid]) c
     where c.taxe
  ),
  non_deduite as (
    select l.tax_code, sum(l.montant) as montant
      from l join taxes t on t.ordinal = l.ordinal
     where l.nature = 'base' and l.tax_code is not null
     group by l.tax_code
  ),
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
      'document_kind', coalesce(app.cote_de_la_piece_lu(p_piece),
                                (select p.document_kind from capture.pieces p
                                  where p.id = app.version_courante(p_piece))),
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
      || coalesce((select jsonb_build_object('vat_non_deductible',
                                             jsonb_object_agg(n.tax_code, n.montant::text))
                     from non_deduite n having count(*) > 0), '{}'::jsonb)
    else '{}'::jsonb end
  end
  ) r limit 1);
end
$$;

comment on function app.montants_de_l_ecriture(uuid, text) is
  'Les montants d''une pièce tirés de son écriture prise en charge, à la forme d''une lecture extract.v1.';
revoke all on function app.montants_de_l_ecriture(uuid, text) from public, anon, authenticated;

-- Les montants que la comptabilité a saisis ou changés : forcée seulement, comme
-- `app.lignes_prises_en_charge`.
create or replace function app.montants_pris_en_charge(p_piece uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return (select r.* from (
  select app.montants_de_l_ecriture(p_piece, 'forcee')
  ) r limit 1);
end
$$;

-- Ce qu'une pièce prise en charge pèse dans la TVA. Validée telle quelle, elle garde sa lecture,
-- sauf quand son écriture a laissé de la taxe dans le coût : la lecture ne le sait pas, les lignes si.
create or replace function app.montants_de_la_tva(p_piece uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return (select r.* from (
  select case when exists (
                select 1 from app.tva_au_cout_des_ecritures(
                                array[app.ecriture_prise_en_charge_lue(p_piece)]))
              then app.montants_de_l_ecriture(p_piece, null)
              else app.montants_pris_en_charge(p_piece) end
  ) r limit 1);
end
$$;
comment on function app.montants_de_la_tva(uuid) is
  'Ce qu''une pièce prise en charge pèse dans la TVA : les montants saisis, ou ceux de l''écriture validée qui a laissé de la taxe dans le coût. Nul quand la lecture fait foi.';
revoke all on function app.montants_de_la_tva(uuid) from public, anon;
grant execute on function app.montants_de_la_tva(uuid) to authenticated;

commit;
