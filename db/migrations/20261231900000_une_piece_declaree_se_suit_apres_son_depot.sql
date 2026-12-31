-- Une pièce déjà déclarée à la TVA se suit après son dépôt.
--
-- Une déclaration déposée est un fait : elle dit ce qu'elle a compté. Quand l'écriture d'une pièce
-- déclarée est annulée ou corrigée, la différence se régularise, et une seule fois :
--   * elle augmente la taxe due (un achat déduit annulé ou réduit, une vente augmentée) : le mois
--     déclaré se rectifie, l'impôt payé en moins portant pénalité depuis ce mois (Code des droits et
--     procédures fiscaux, art. 81, édition 2026) ;
--   * elle la diminue (une vente annulée ou réduite) : la taxe s'impute sur celle « due sur les
--     opérations réalisées ultérieurement » (Code de la TVA, art. 9, éditions 1988 à 2024). Le mois
--     déposé garde son montant ; la première déclaration à venir, à partir du mois où l'écriture a
--     changé, reprend la différence.
--
-- 1. Chaque ligne d'une déclaration garde l'écriture qu'elle a comptée, et celle qu'elle reprend.
--    Les lignes d'avant ne la disent pas : c'est celle qui vivait au moment de leur calcul.
-- 2. L'écriture annulée se lit avec les mêmes règles que l'écriture en vigueur : un seul rangement.
-- 3. Un avoir de vente s'impute sur une déclaration à venir, jamais sur un mois déposé.
--
-- REJEU (R11) : colonnes ajoutées sans donnée touchée ; fonctions remplacées.

begin;

alter table schedule.declarations_tva_pieces
  add column ecriture_id uuid references socle.ecritures (id),
  add column reprend uuid references socle.ecritures (id);
create index declarations_tva_pieces_ecriture_idx on schedule.declarations_tva_pieces (ecriture_id);
create index declarations_tva_pieces_reprend_idx on schedule.declarations_tva_pieces (reprend);
comment on column schedule.declarations_tva_pieces.ecriture_id is
  'L''écriture comptée par ce dépôt ; nulle avec `reprend` : la pièce a été annulée ; nulle sans : '
  'dépôt d''avant le 30 décembre 2026.';
comment on column schedule.declarations_tva_pieces.reprend is
  'L''écriture déjà déclarée un autre mois, que ce dépôt retranche.';

-- --- 1. Lire une écriture, en vigueur ou annulée -------------------------------------------------

CREATE FUNCTION app.lignes_rangees_de(p_ecriture uuid, p_cabinet uuid, p_cote text)
 RETURNS TABLE(ecriture_id uuid, ordinal smallint, nature text, droit_code text, tax_code text, montant numeric, account_code text, libelle text, date_ecriture date, pack_version_id uuid, devise text, immobilisation boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return query
  with e as (
    select x.id, x.pack_version_id, x.date_ecriture, x.devise, x.tenant_id as dossier,
           p_cabinet as cabinet
      from socle.ecritures x where x.id = p_ecriture
  ),
  k as materialized (select p_cote as cote),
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
$function$;

CREATE OR REPLACE FUNCTION app.lignes_rangees(p_piece uuid, p_origine text)
 RETURNS TABLE(ecriture_id uuid, ordinal smallint, nature text, droit_code text, tax_code text, montant numeric, account_code text, libelle text, date_ecriture date, pack_version_id uuid, devise text, immobilisation boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return query
  -- L'écriture en vigueur de la pièce ; un avoir suit le côté de ce qu'il corrige : ses montants
  -- sortent négatifs des deux côtés.
  select l.*
    from (select x.id, pc.tenant_id as cabinet
            from socle.ecritures x
            join socle.prises_en_charge pc on pc.ecriture_id = x.id
           -- Une fois : écrite nue, l'égalité passait aux deux tables de la
           -- jointure et la fonction s'évaluait deux fois.
           where x.id = (select app.ecriture_prise_en_charge_de(p_piece))
             and exists (select 1 from app.ecriture_prise_en_charge(pc.tenant_id, x.id) o
                          where p_origine is null or o.origine = p_origine)
           order by pc.prise_le desc
           limit 1) e
    cross join lateral app.lignes_rangees_de(e.id, e.cabinet, app.cote_de_la_piece_lu(p_piece)) l;
end
$function$;

CREATE FUNCTION app.montants_des_lignes(p_lignes jsonb, p_cote text, p_meme_illisible boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return (select r.* from (
  with l as (
    select * from jsonb_to_recordset(p_lignes) as x (
      ecriture_id uuid, ordinal smallint, nature text, droit_code text, tax_code text,
      montant numeric, date_ecriture date, devise text, immobilisation boolean)),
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
      'document_kind', p_cote,
      'date_ecriture', (select min(date_ecriture) from l),
      'currency', (select min(devise) from l))
    || case when p_meme_illisible or (select ok from lisible) then jsonb_build_object(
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
$function$;

CREATE OR REPLACE FUNCTION app.montants_de_l_ecriture(p_piece uuid, p_origine text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return app.montants_des_lignes(
    (select jsonb_agg(to_jsonb(l) order by l.ordinal) from app.lignes_rangees(p_piece, p_origine) l),
    coalesce(app.cote_de_la_piece_lu(p_piece),
             (select p.document_kind from capture.pieces p
               where p.id = app.version_courante(p_piece))),
    false);
end
$function$;

create function app.cote_de_l_ecriture(p_ecriture uuid)
returns text
language sql
stable
security definer
set search_path to ''
as $function$
  with v as (
    select e.id, e.journal, e.pack_version_id, e.date_ecriture
      from socle.ecritures e where e.id = p_ecriture
  )
  select d.cote from (
    select 6 as rang, min(m.document_kind) as cote
      from v join ref.account_mappings m
        on m.pack_version_id = v.pack_version_id and m.journal_code = v.journal
    having count(distinct m.document_kind) = 1
    union all
    select 7, min(m.document_kind)
      from v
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
  ) d
   order by d.rang limit 1
$function$;
comment on function app.cote_de_l_ecriture(uuid) is
  'Le côté, achat ou vente, qu''une écriture dit par son journal, sinon par ses comptes.';

CREATE OR REPLACE FUNCTION app.cote_de_la_piece_lu(p_piece uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    select e.id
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
    -- Rien ne le dit : ce que dit son écriture.
    union all select 6, app.cote_de_l_ecriture(v.id) from vivante v
  )
  select d.cote from dits d
   where d.cote in (select c.code from cotes c)
   order by d.rang
   limit 1
  ) r limit 1);
end
$function$;

create function app.tva_montants_de(p_ecriture uuid)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select app.montants_des_lignes(
           (select jsonb_agg(to_jsonb(l) order by l.ordinal)
              from app.lignes_rangees_de(e.id, coalesce(pc.tenant_id, e.tenant_id), k.cote) l),
           k.cote, true)
    from socle.ecritures e
    left join lateral (select x.tenant_id from socle.prises_en_charge x
                        where x.ecriture_id = e.id order by x.prise_le desc limit 1) pc on true
    cross join lateral (
      select coalesce(app.cote_de_l_ecriture(e.id), app.cote_de_la_piece_lu(e.piece_id)) as cote) k
   where e.id = p_ecriture
$function$;
comment on function app.tva_montants_de(uuid) is
  'Ce qu''une écriture porte de TVA, même annulée. Sans garde : réservée aux fonctions qui jugent '
  'le droit de lire.';

-- La taxe qu'une écriture ajoute à l'impôt dû : collectée, elle l'augmente ; déduite, elle le réduit.
create function app.tva_due_par(p_ecriture uuid)
returns numeric
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce((select case when m ->> 'document_kind' = 'facture_vente' then 1 else -1 end
                          * (m #>> '{totals,vat}')::numeric
                     from (select app.tva_montants_de(p_ecriture) as m) x), 0)
$function$;

-- --- 2. Ce que les dépôts ont compté -------------------------------------------------------------

-- La dernière version déposée de chaque mois fait foi.
create function app.tva_depots_en_vigueur(p_tenant uuid)
returns table(declaration_id uuid, mois text, comptee_le timestamptz, premier_le timestamptz)
language sql
stable
security definer
set search_path to ''
as $function$
  select distinct on (d.echeance_id) d.id, e.period, d.created_at,
         min(d.created_at) over (partition by d.echeance_id)
    from schedule.declarations_tva d
    join schedule.echeances e on e.id = d.echeance_id
    join collab.depots_recus r on r.depot_id = d.depot_id
   where d.tenant_id = p_tenant
   order by d.echeance_id, r.recu_le desc, d.created_at desc
$function$;

-- Le premier mois encore à déclarer, à partir de celui où l'écriture a changé et après `p_apres`.
create function app.tva_mois_de_reprise(p_tenant uuid, p_change_le timestamptz, p_apres text)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_mois date := greatest(
    date_trunc('month', p_change_le at time zone app.fuseau_du_cabinet(
      case when app.dossier_ouvert(p_tenant)
           then coalesce(app.cabinet_du_parametrage(p_tenant), p_tenant) end)),
    to_date(p_apres || '-01', 'YYYY-MM-DD') + interval '1 month')::date;
begin
  while app.mois_tva_declare(p_tenant, v_mois) loop
    v_mois := (v_mois + interval '1 month')::date;
  end loop;
  return to_char(v_mois, 'YYYY-MM');
end
$function$;

create function app.tva_lignes_suivies(p_tenant uuid, p_mois text)
returns table(piece_id uuid, mois text, ecriture_id uuid, reprend uuid, a_rectifier boolean)
language plpgsql
stable
security definer
set search_path to ''
as $function$
#variable_conflict use_column
declare
  v_piece     uuid;
  v_versions  uuid[];
  l           record;
  v_vivante   uuid;
  v_change_le timestamptz;
  v_ecart     numeric;
begin
  for v_piece in
    -- Les pièces déclarées dont une écriture a été annulée depuis leur premier dépôt.
    select distinct app.version_courante(x.piece_id)
      from app.tva_depots_en_vigueur(p_tenant) d
      join schedule.declarations_tva_pieces x on x.declaration_id = d.declaration_id
     where (p_mois is null or d.mois = p_mois)
       and (x.reprend is not null
            or exists (select 1 from socle.ecritures w
                         join socle.ecritures c on c.reverses_id = w.id and c.status = 'booked'
                        where w.nature = 'piece' and c.booked_at >= d.premier_le
                          and (w.piece_id = x.piece_id
                               or w.piece_id in (select v from app.versions_de_la_piece(x.piece_id) v
                                                  where app.reprises_ouvertes(x.piece_id)))))
  loop
    v_versions := array(select app.versions_de_la_piece(v_piece));
    v_vivante := (select w.id from socle.ecritures w
                   where w.piece_id = any (v_versions) and w.nature = 'piece'
                     and app.ecriture_vivante(w.id)
                   order by w.booked_at desc limit 1);
    for l in
      select d.mois, x.reprend, c.id as comptee,
             row_number() over (order by d.mois desc) = 1 as derniere
        from app.tva_depots_en_vigueur(p_tenant) d
        join schedule.declarations_tva_pieces x on x.declaration_id = d.declaration_id
        -- Un dépôt d'avant : l'écriture qui vivait quand il a été calculé.
        left join lateral (
          select w.id from socle.ecritures w
           where case when x.ecriture_id is null and x.reprend is null
                      then w.piece_id = any (v_versions) and w.nature = 'piece'
                       and w.status = 'booked' and w.reverses_id is null
                       and w.booked_at <= d.comptee_le
                       and not exists (select 1 from socle.ecritures r
                                        where r.reverses_id = w.id and r.status = 'booked'
                                          and r.booked_at <= d.comptee_le)
                      else w.id = x.ecriture_id end
           order by w.booked_at desc limit 1) c on true
       where x.piece_id = any (v_versions)
       order by d.mois
    loop
      piece_id := v_piece;
      mois := l.mois;
      ecriture_id := l.comptee;
      reprend := l.reprend;
      a_rectifier := false;
      if l.derniere and l.comptee is distinct from v_vivante then
        v_ecart := coalesce(app.tva_due_par(v_vivante), 0) - coalesce(app.tva_due_par(l.comptee), 0);
        if v_ecart >= 0 then
          ecriture_id := v_vivante;
          a_rectifier := v_ecart > 0;
        end if;
      end if;
      return next;
      if l.derniere and v_ecart < 0 then
        v_change_le := coalesce(
          (select r.booked_at from socle.ecritures r
            where r.reverses_id = l.comptee and r.status = 'booked'),
          (select w.booked_at from socle.ecritures w where w.id = v_vivante));
        mois := app.tva_mois_de_reprise(p_tenant, v_change_le, l.mois);
        ecriture_id := v_vivante;
        reprend := l.comptee;
        return next;
      end if;
    end loop;
    v_ecart := null;
  end loop;
end
$function$;
comment on function app.tva_lignes_suivies(uuid, text) is
  'Les pièces déclarées dont l''écriture a changé depuis : ce que chaque mois en porte, l''écriture '
  'comptée moins celle qu''il reprend. `a_rectifier` : le mois déposé doit de la taxe en plus.';

-- L'écriture que chaque pièce d'un dépôt compte, et celle qu'il reprend.
create function app.tva_lignes_comptees(p_tenant uuid, p_mois text, p_pieces uuid[])
returns table(piece_id uuid, ecriture_id uuid, reprend uuid)
language sql
stable
security definer
set search_path to ''
as $function$
  with suivies as materialized (
    select s.piece_id, s.ecriture_id, s.reprend from app.tva_lignes_suivies(p_tenant, null) s
     where s.mois = p_mois and s.piece_id = any (p_pieces)
       and (s.ecriture_id is not null or s.reprend is not null)
  )
  select * from suivies
  union all
  select x.id, (select w.id from socle.ecritures w
                 where w.piece_id = x.id and w.nature = 'piece' and app.ecriture_vivante(w.id)
                 order by w.booked_at desc limit 1), null
    from (select distinct u as id from unnest(p_pieces) u) x
   where x.id not in (select s.piece_id from suivies s)
$function$;

-- Ce que le calcul du mois lit de ces pièces : une ligne par écriture, `signe` -1 pour celle qui est
-- reprise ; une ligne sans extrait nomme la pièce, que la lecture ordinaire ne compte plus.
create function app.tva_extraits_suivis(p_tenant uuid, p_du date, p_au date)
returns table(piece_id uuid, versions uuid[], jour date, signe integer, extrait jsonb)
language sql
stable
security definer
set search_path to ''
as $function$
  with suivies as materialized (
    select s.* from app.tva_lignes_suivies(p_tenant, null) s
     where p_tenant in (select app.orgs_avec_droit('societe.tout_voir'))
        or p_tenant in (select app.engaged_orgs())
        or (p_tenant in (select app.member_orgs()) and app.piece_lisible(s.piece_id))
  ),
  lues as (
    select s.piece_id, e.signe, w.date_ecriture, m.m,
           case when to_char(w.date_ecriture, 'YYYY-MM') = s.mois then w.date_ecriture
                else to_date(s.mois || '-01', 'YYYY-MM-DD') end as jour
      from suivies s
      cross join lateral (values (1, s.ecriture_id), (-1, s.reprend)) e(signe, id)
      join socle.ecritures w on w.id = e.id
      cross join lateral (select app.tva_montants_de(w.id) as m) m
     where to_date(s.mois || '-01', 'YYYY-MM-DD') between date_trunc('month', p_du) and p_au
  )
  select distinct s.piece_id, array(select app.versions_de_la_piece(s.piece_id)), null::date, 1,
         null::jsonb
    from suivies s
  union all
  select l.piece_id, null, l.jour, l.signe,
         jsonb_build_object(
           'contract', 'extract.v1',
           'issuer', (select coalesce(app.numero_de_la_piece(p.id), t.libelle)
                        from capture.pieces p join ref.document_types t on t.code = p.document_kind
                       where p.id = l.piece_id),
           'document_date', l.date_ecriture, 'currency', l.m -> 'currency',
           'document_kind', l.m -> 'document_kind', 'lines', l.m -> 'lines',
           'other_charges', l.m -> 'other_charges', 'totals', l.m -> 'totals')
         || case when l.m ? 'vat_non_deductible'
                 then jsonb_build_object('vat_non_deductible', l.m -> 'vat_non_deductible')
                 else '{}'::jsonb end
    from lues l
   where l.jour between p_du and p_au
$function$;

create or replace function app.tva_piece_figee(p_piece uuid)
returns text
language sql
stable
security definer
set search_path to ''
as $function$
  -- Le dernier mois dont le dépôt en vigueur la porte, sous l'une ou l'autre de ses photos.
  select e.period
    from schedule.declarations_tva_pieces x
    join schedule.declarations_tva d on d.id = x.declaration_id
    join schedule.echeances e on e.id = d.echeance_id
    join collab.depots_recus r on r.depot_id = d.depot_id
   where x.piece_id = any (array(select app.versions_de_la_piece(p_piece)))
     and not exists (select 1 from schedule.declarations_tva s
                       join collab.depots_recus q on q.depot_id = s.depot_id
                      where s.echeance_id = d.echeance_id
                        and (q.recu_le, s.created_at) > (r.recu_le, d.created_at))
   order by e.period desc
   limit 1
$function$;

-- --- 3. La case, la liste et le dépôt -----------------------------------------------------------

CREATE OR REPLACE FUNCTION app.tva_pieces_prises(p_tenant uuid, p_mois text, p_pieces uuid[])
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.id
    from unnest(p_pieces) x(id)
    cross join lateral app.tva_piece(x.id) v
    left join lateral (select c.mois, true as existe from schedule.tva_choix c
                        where c.piece_id = x.id order by c.rang desc limit 1) c on true
   where v.tenant_id = p_tenant
     and (p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs()))
     and coalesce(app.tva_piece_figee(x.id), p_mois) = p_mois
     and case when c.existe
              then c.mois = p_mois and (v.vente or to_char(v.jour, 'YYYY-MM') <= p_mois)
              else app.tva_inscrite_avant_la_case(x.id, p_tenant) end
  union
  -- Déjà déclarée, et changée depuis : ce que ce mois en porte.
  select s.piece_id
    from app.tva_lignes_suivies(p_tenant, null) s
   where s.mois = p_mois and s.piece_id = any (p_pieces)
     and (s.ecriture_id is not null or s.reprend is not null)
     and (p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs()))
$function$;

CREATE OR REPLACE FUNCTION app.tva_a_cocher(p_tenant uuid, p_mois text)
 RETURNS TABLE(piece_id uuid, libelle text, jour date, montant numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.piece_id, e.libelle, e.date_ecriture,
         (select sum(l.debit) from socle.ecriture_lignes l where l.ecriture_id = e.id)
    from socle.ecritures e
    left join lateral (select c.mois, c.created_at, true as existe from schedule.tva_choix c
                        where c.piece_id = e.piece_id order by c.rang desc limit 1) c on true
   where e.tenant_id = p_tenant
     and (p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs()))
     and e.nature = 'piece' and app.ecriture_vivante(e.id)
     and e.date_ecriture < to_date(p_mois || '-01', 'YYYY-MM-DD') + interval '1 month'
     and exists (select 1 from app.tva_piece(e.piece_id))
     and exists (select 1 from socle.ecriture_lignes l
                  where l.ecriture_id = e.id and l.tax_code is not null)
     and case when c.existe
              then c.mois is null
                   or c.mois < to_char(e.date_ecriture, 'YYYY-MM')
                   or exists (select 1 from schedule.declarations_tva d
                                join schedule.echeances h on h.id = d.echeance_id
                                join collab.depots_recus r on r.depot_id = d.depot_id
                               where d.tenant_id = p_tenant and h.period = c.mois
                                 and r.recu_le >= c.created_at)
              else e.booked_at >= app.tva_a_prendre_des(p_tenant) end
     -- Déclarée, elle suit sa déclaration : la comptabilité n'a plus rien à choisir.
     and app.tva_piece_figee(e.piece_id) is null
   order by e.date_ecriture, e.piece_id
$function$;

CREATE OR REPLACE FUNCTION app.tva_hors_du_calcul(p_tenant uuid, p_mois text, p_comptees uuid[], p_refusees uuid[])
 RETURNS TABLE(piece_id uuid, libelle text, jour date, montant numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with prises as (
    select distinct on (c.piece_id) c.piece_id, c.mois
      from schedule.tva_choix c
     where c.tenant_id = p_tenant
     order by c.piece_id, c.rang desc
  ), dehors as (
    select x.id from unnest(p_refusees) x(id)
    union
    select c.piece_id
      from prises c
     where c.mois = p_mois and c.piece_id <> all (p_comptees)
       -- Remplacée par une autre photo, archivée ou retirée de la TVA : elle n'y est plus attendue.
       and app.version_courante(c.piece_id) = c.piece_id
       and exists (select 1 from capture.pieces p where p.id = c.piece_id and p.archivee_le is null)
       and coalesce(app.tva_piece_figee(c.piece_id), p_mois) = p_mois
       -- Annulée depuis le dépôt de ce mois : sa taxe en sort, elle n'y manque pas.
       and (exists (select 1 from socle.ecritures w
                     where w.piece_id = c.piece_id and w.nature = 'piece'
                       and app.ecriture_vivante(w.id))
            or not app.mois_tva_declare(p_tenant, to_date(p_mois || '-01', 'YYYY-MM-DD')))
       and not exists (select 1 from app.tva_a_cocher(p_tenant, p_mois) k
                        where k.piece_id = c.piece_id)
  )
  select d.id,
         coalesce(nullif(btrim(e.libelle), ''), app.numero_de_la_piece(d.id), t.libelle),
         v.jour,
         (select sum(l.debit) from socle.ecriture_lignes l where l.ecriture_id = e.id)
    from dehors d
    join capture.pieces p on p.id = d.id and p.tenant_id = p_tenant
    join ref.document_types t on t.code = p.document_kind
    cross join lateral app.tva_piece(d.id) v
    left join lateral (select w.id, w.libelle from socle.ecritures w
                        where w.piece_id = d.id and w.nature = 'piece' and app.ecriture_vivante(w.id)
                        order by w.created_at desc limit 1) e on true
   where p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs())
   order by v.jour, d.id
$function$;

CREATE OR REPLACE FUNCTION app.tva_piece(p_piece uuid)
 RETURNS TABLE(tenant_id uuid, jour date, arrivee date, vente boolean, premier date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
             -- Une vente due reste dans son mois ; l'avoir qui la réduit s'impute, comme un achat, sur
             -- une déclaration à venir (Code de la TVA, art. 9).
             coalesce(app.cote_de_la_piece_lu(p.id) = 'facture_vente'
                      and not app.la_piece_retranche(p.id), false) as vente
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
$function$;

CREATE OR REPLACE FUNCTION public.tva_declarer(p_piece uuid, p_montants jsonb, p_calcul jsonb, p_pieces uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d        collab.documents_deposes;
  e        schedule.echeances;
  v_exp    int;
  v_id     uuid;
  -- Un écran d'avant ne la donne pas : zéro, et l'écart avec le calcul demande son motif.
  v_retenue text := coalesce(p_montants ->> 'tvaRetenue', '0');
  v_motif  text := nullif(btrim(p_montants ->> 'motif'), '');
  v_jour   date;
  v_m      numeric[];
begin
  select * into d from collab.documents_deposes x
   where x.piece_id = p_piece and x.depose_par = auth.uid();
  if d.id is null or not app.prepare_le_dossier(d.tenant_id) then
    raise exception 'refus.tva.reserve' using errcode = '42501';
  end if;
  -- Rejouable : le même dépôt garde ses montants.
  if exists (select 1 from schedule.declarations_tva x where x.depot_id = d.id) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tva:' || d.tenant_id::text, 0));
  -- L'échéance de TVA du dépôt : la sienne, ou l'une de celles que le même PDF couvre.
  select x.* into e
    from schedule.echeances x
    join identity.organizations s on s.id = x.tenant_id
   where (x.id = d.echeance_id
          or x.id in (select a.echeance_id from collab.depots_autres_echeances a
                       where a.depot_id = d.id))
     and exists (select 1 from ref.fiscal_obligations o
                  where o.jurisdiction = s.jurisdiction and o.code = x.kind
                    and o.exige_assujettissement_tva)
   limit 1;
  if e.id is null then
    raise exception 'refus.tva.echeance' using errcode = 'check_violation';
  end if;
  select v.exposant into v_exp from ref.devises v
    join identity.organizations s on s.currency = v.code where s.id = d.tenant_id;
  if exists (select 1 from unnest(array['collectee', 'deductible', 'credit']) k(c)
              where coalesce(p_montants ->> k.c, '') !~ '^-?\d{1,15}(\.\d{1,6})?$')
     or v_retenue !~ '^\d{1,15}(\.\d{1,6})?$' then
    raise exception 'refus.tva.montants' using errcode = 'check_violation';
  end if;
  v_m := array[(p_montants ->> 'collectee')::numeric, (p_montants ->> 'deductible')::numeric,
               (p_montants ->> 'credit')::numeric, v_retenue::numeric];
  if v_m[3] < 0 or exists (select 1 from unnest(v_m) x(n) where x.n <> round(x.n, v_exp)) then
    raise exception 'refus.tva.montants' using errcode = 'check_violation';
  end if;
  if length(v_motif) > 300 or v_motif is null
     and (v_m[1] <> (p_calcul ->> 'collectee')::numeric
          or v_m[2] <> (p_calcul ->> 'deductible')::numeric
          or v_m[3] <> coalesce((p_calcul ->> 'credit')::numeric, v_m[3])
          or v_m[4] <> coalesce((p_calcul ->> 'tvaRetenue')::numeric, 0)) then
    raise exception 'refus.tva.motif' using errcode = 'check_violation';
  end if;
  v_jour := (p_montants ->> 'deposeeLe')::date;
  if v_jour is null or v_jour > (select plateforme.jour_de_la_plateforme())
     or v_jour < to_date(e.period || '-01', 'YYYY-MM-DD') then
    raise exception 'refus.tva.jour' using errcode = 'check_violation';
  end if;
  -- La liste que l'API a comptée est toujours celle que la comptabilité a prise.
  if (select count(distinct x) from unnest(p_pieces) x)
     <> (select count(*) from app.tva_pieces_prises(d.tenant_id, e.period, p_pieces)) then
    raise exception 'refus.tva.liste' using errcode = 'check_violation';
  end if;

  insert into schedule.declarations_tva (
    tenant_id, echeance_id, depot_id, collectee, deductible, credit_anterieur,
    calcul_collectee, calcul_deductible, calcul_credit, tva_retenue, calcul_tva_retenue,
    motif, deposee_le, par_nom)
  values (d.tenant_id, e.id, d.id, v_m[1], v_m[2], v_m[3],
          (p_calcul ->> 'collectee')::numeric, (p_calcul ->> 'deductible')::numeric,
          (p_calcul ->> 'credit')::numeric, v_m[4],
          coalesce((p_calcul ->> 'tvaRetenue')::numeric, 0), v_motif, v_jour, app.nom_au_moment(auth.uid()))
  returning id into v_id;
  insert into schedule.declarations_tva_pieces (declaration_id, piece_id, tenant_id, ecriture_id,
                                                reprend)
  select v_id, x.id, d.tenant_id, l.ecriture_id, l.reprend
    from (select distinct u as id from unnest(p_pieces) u) x
    left join app.tva_lignes_comptees(d.tenant_id, e.period, p_pieces) l on l.piece_id = x.id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (d.tenant_id, auth.uid(), 'tva.declaree', 'schedule', 'declarations_tva', v_id,
          jsonb_build_object('periode', e.period, 'montants', p_montants, 'calcul', p_calcul,
                             'pieces', cardinality(p_pieces)));
end
$function$;

CREATE OR REPLACE FUNCTION app.tva_la_liste_tient()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_mois   text;
  v_pieces uuid[];
begin
  -- Un envoi rejoué : la liste a été vérifiée à la première réception.
  if exists (select 1 from collab.depots_recus r where r.depot_id = new.depot_id) then
    return new;
  end if;
  select e.period, array(select x.piece_id from schedule.declarations_tva_pieces x
                          where x.declaration_id = d.id)
    into v_mois, v_pieces
    from schedule.declarations_tva d
    join schedule.echeances e on e.id = d.echeance_id
   where d.depot_id = new.depot_id;
  if v_mois is null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tva:' || new.tenant_id::text, 0));
  if cardinality(v_pieces)
     <> (select count(*) from app.tva_pieces_prises(new.tenant_id, v_mois, v_pieces))
     -- Une reprise ne vaut que pour ce qu'elle reprend : déjà déclarée ailleurs, elle se recompte.
     or exists (select 1
                  from schedule.declarations_tva d
                  join schedule.declarations_tva_pieces x on x.declaration_id = d.id
                 where d.depot_id = new.depot_id and x.reprend is not null
                   and not exists (select 1 from app.tva_lignes_suivies(new.tenant_id, null) s
                                    where s.mois = v_mois and s.piece_id = x.piece_id
                                      and s.reprend = x.reprend)) then
    raise exception 'refus.tva.liste' using errcode = '22023';
  end if;
  return new;
end
$function$;

revoke all on function app.lignes_rangees_de(uuid, uuid, text) from public, anon, authenticated;
revoke all on function app.montants_des_lignes(jsonb, text, boolean) from public, anon, authenticated;
revoke all on function app.cote_de_l_ecriture(uuid) from public, anon, authenticated;
revoke all on function app.tva_montants_de(uuid) from public, anon, authenticated;
revoke all on function app.tva_due_par(uuid) from public, anon, authenticated;
revoke all on function app.tva_depots_en_vigueur(uuid) from public, anon, authenticated;
revoke all on function app.tva_mois_de_reprise(uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function app.tva_lignes_suivies(uuid, text) from public, anon, authenticated;
revoke all on function app.tva_lignes_comptees(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function app.tva_lignes_comptees(uuid, text, uuid[]) to portier;
revoke all on function app.tva_extraits_suivis(uuid, date, date) from public, anon, authenticated;
grant execute on function app.tva_extraits_suivis(uuid, date, date) to authenticated;

commit;
