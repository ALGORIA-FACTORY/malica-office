-- Une écriture sans pièce, déjà déclarée à la TVA, se suit après le dépôt de son mois.
--
-- Des frais inscrits depuis le relevé, une vente saisie sans facture : annulés ou corrigés après le
-- dépôt, ils suivent la règle des pièces (20261231900000). Leur mois ne se choisit pas, il se lit de
-- leurs dates : aucune donnée de plus.
--   * Plus de taxe due : le mois déposé se rectifie.
--   * Moins de taxe due : le mois déposé garde l'écriture, celui de l'annulation porte sa
--     contre-passation (Code de la TVA, art. 9).
--   * Corrigée sur la même ligne du relevé, sans changer de taxe : elle reste où elle a été déclarée.
--
-- REJEU (R11) : fonctions seules, aucune donnée touchée.

begin;

CREATE FUNCTION app.tva_lue_des_ecritures(p_tenant uuid, p_ecritures uuid[])
 RETURNS TABLE(ecriture_id uuid, sens text, inscrite_le timestamp with time zone, date_ecriture date, prorata boolean, libelle text, montant numeric, extrait jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with e as materialized (
    select x.id, x.libelle, x.date_ecriture, x.booked_at, x.devise, x.pack_version_id,
           d.exposant::int as exposant,
           -- Une société dont une comptabilité tient les livres ne lit pas ses écritures.
           p_tenant in (select app.engaged_orgs()) or not app.livres_tenus_par_le_cabinet(p_tenant)
             as nommee
      from socle.ecritures x
      join ref.devises d on d.code = x.devise
     where x.id = any (p_ecritures) and x.tenant_id = p_tenant
  ),
  prorata as materialized (
    select e.id from e where app.est_une_regularisation_du_prorata(e.id)
  ),
  -- Le type de facture dont la TVA va de chaque côté : celui que le référentiel y inscrit.
  cotes as materialized (
    select distinct a.pack_version_id as pack,
           case b.role_code when 'TVA_COLLECTEE' then 'collectee' else 'deductible' end as sens,
           a.document_kind
      from ref.account_mappings a
      join ref.role_bindings b on b.pack_version_id = a.pack_version_id
       and b.account_code = a.vat_account and b.role_code in ('TVA_COLLECTEE', 'TVA_DEDUCTIBLE')
     where a.pack_version_id in (select e.pack_version_id from e)
  ),
  roles as materialized (
    select k.pack, r.sens, c.compte
      from (select distinct e.pack_version_id as pack from e) k
      cross join (values ('TVA_COLLECTEE', 'collectee'), ('TVA_DEDUCTIBLE', 'deductible'),
                         ('TVA_DEDUCTIBLE_AUTRES_BIENS', 'deductible'),
                         ('TVA_DEDUCTIBLE_IMMOBILISATIONS', 'deductible'),
                         ('TVA_A_PAYER', 'liquidation'), ('TVA_CREDIT_A_REPORTER', 'liquidation'),
                         ('TVA_A_REGULARISER', 'autre'), ('TVA_RETENUE_SUBIE', 'autre'),
                         ('TVA_RETENUE_OPEREE', 'autre')) r(role, sens)
      cross join lateral app.comptes_du_role(p_tenant, r.role, k.pack, null) c(compte)
     where c.compte is not null
  ),
  brutes as materialized (
    select l.ecriture_id, l.ordinal, l.account_code, l.tax_code, l.debit, l.credit,
           -- Le compte le plus précis l'emporte : un crédit à reporter n'est pas une TVA déductible.
           (select r.sens from roles r
             where r.pack = e.pack_version_id and l.account_code like r.compte || '%'
             order by length(r.compte) desc, r.sens limit 1) as tva
      from e join socle.ecriture_lignes l on l.ecriture_id = e.id
  ),
  lignes as materialized (
    select b.*, n.nature = 'base' as base, coalesce(n.immobilisation, false) as immobilisation
      from e
      cross join lateral app.nature_des_comptes(
        (select g.cabinet_org_id from identity.engagements g
          where g.pme_org_id = p_tenant
            and app.engagement_en_vigueur(g.status, g.starts_on, g.ends_on)
          order by g.starts_on desc limit 1),
        p_tenant, e.pack_version_id,
        (select c.document_kind from cotes c
          where c.pack = e.pack_version_id
            and c.sens = case when exists (select 1 from brutes x
                                            where x.ecriture_id = e.id and x.tva = 'deductible')
                              then 'deductible' else 'collectee' end),
        e.date_ecriture,
        array(select distinct x.account_code from brutes x
               where x.ecriture_id = e.id and x.tva is null)) n
      join brutes b on b.ecriture_id = e.id and b.account_code = n.account_code
    union all
    select b.*, false, false from brutes b where b.tva is not null
  ),
  taxees as materialized (
    select l.ecriture_id,
           bool_or(l.tva = 'collectee') and bool_or(l.tva = 'deductible') as des_deux_cotes
      from lignes l
     group by l.ecriture_id
    having bool_or(l.tva in ('collectee', 'deductible'))
       and l.ecriture_id not in (select p.id from prorata p)
       and not coalesce(bool_or(l.tva = 'liquidation'), false)
       -- Sans charge ni produit, une collectée soldée ou compensée est le paiement d'une TVA déjà
       -- comptée ; une déductible seule est celle de frais dont la base est inscrite à part.
       and (bool_or(l.base)
            or not coalesce(bool_or(l.tva = 'collectee' and l.debit > 0), false)
               and not (bool_or(l.tva = 'collectee') and bool_or(l.tva = 'deductible')))
  ),
  tva as (
    select e.id, x.des_deux_cotes, l.tva as sens, l.tax_code,
           sum(case when l.tva = 'collectee' then l.credit - l.debit
                    else l.debit - l.credit end) as montant
      from taxees x
      join e on e.id = x.ecriture_id
      join lignes l on l.ecriture_id = e.id and l.tva in ('collectee', 'deductible')
     group by e.id, x.des_deux_cotes, l.tva, l.tax_code
  ),
  -- La base d'un taux : les lignes qui le portent ; sans taux, celles d'une TVA seule de son sens.
  bases as (
    select t.*, b.base, b.immobilisee
      from tva t
      cross join lateral (
        select coalesce(sum(s.v), 0) as base,
               coalesce(sum(s.v) filter (where l.immobilisation), 0) as immobilisee
          from lignes l
          -- Une taxe due et déduite par la même écriture a la même base : l'achat.
          cross join lateral (select case when t.sens = 'collectee' and not t.des_deux_cotes
                                          then l.credit - l.debit
                                          else l.debit - l.credit end as v) s
         where l.ecriture_id = t.id and l.base
           and (l.tax_code = t.tax_code
                or (l.tax_code is null
                    and (select count(*) from tva u where u.id = t.id and u.sens = t.sens) = 1))
      ) b
  ),
  codees as (
    select b.*,
           -- Le taux dit ; sinon le seul du référentiel qui donne cette TVA sur cette base. Aucun, ou
           -- plusieurs : personne ne le devine, le calcul refuse l'écriture et la nomme.
           coalesce(b.tax_code,
             (select min(r.code)
                from ref.tva_rates r join e on e.id = b.id
               where r.pack_version_id = e.pack_version_id and r.rate > 0
                 and r.valid_from <= e.date_ecriture
                 and (r.valid_to is null or r.valid_to >= e.date_ecriture)
                 and abs(b.base * r.rate - b.montant) <= power(10::numeric, -e.exposant)
              having count(*) = 1)) as code
      from bases b
  ),
  extraits as (
    select c.id, c.sens, sum(c.montant) as montant, sum(c.base) as base,
           app.lignes_par_nature(
             jsonb_agg(jsonb_build_object(
               'label', coalesce(c.code, c.sens), 'tax_code', c.code, 'base_ht', c.base::text,
               'vat_amount', c.montant::text, 'ttc', (c.base + c.montant)::text) order by c.code),
             coalesce(jsonb_object_agg(c.code, c.immobilisee::text)
                        filter (where c.code is not null and c.immobilisee <> 0), '{}'::jsonb),
             true, min(e.exposant)) as lignes
      from codees c join e on e.id = c.id
     group by c.id, c.sens
    union all
    -- La régularisation du prorata : une TVA sans base, l'achat a déjà déclaré la sienne.
    select b.ecriture_id, b.tva, sum(b.debit - b.credit), 0,
           jsonb_agg(jsonb_build_object(
             'label', b.tax_code, 'tax_code', b.tax_code, 'base_ht', '0',
             'vat_amount', (b.debit - b.credit)::text, 'ttc', (b.debit - b.credit)::text,
             'nature', n.code, 'nature_attribuee', true) order by b.ordinal)
      from prorata p
      join brutes b on b.ecriture_id = p.id and b.tva = 'deductible'
      join e on e.id = p.id
      join ref.tva_natures n on n.immobilisation = exists (
        select 1 from app.comptes_du_role(p_tenant, 'TVA_DEDUCTIBLE_IMMOBILISATIONS',
                                          e.pack_version_id, null) c(compte)
         where b.account_code like c.compte || '%')
     group by b.ecriture_id, b.tva
  )
  select e.id, x.sens, e.booked_at, e.date_ecriture, e.id in (select p.id from prorata p),
         case when e.nommee then e.libelle end, x.montant,
         jsonb_build_object(
           'contract', 'extract.v1',
           'issuer', coalesce(case when e.nommee then nullif(btrim(e.libelle), '') end, x.sens),
           'document_date', e.date_ecriture, 'currency', e.devise,
           'document_kind', m.document_kind, 'lines', x.lignes,
           'totals', jsonb_build_object('base_ht', x.base::text, 'vat', x.montant::text,
                                        'ttc', (x.base + x.montant)::text))
    from extraits x
    join e on e.id = x.id
    join cotes m on m.pack = e.pack_version_id and m.sens = x.sens
$function$;

-- Un dépôt de TVA de ce mois a-t-il été calculé dans l'intervalle ? Un mois marqué fait sans montants
-- compte par son jour.
create function app.tva_deposee_entre(p_tenant uuid, p_jour date, p_depuis timestamptz,
                                      p_avant timestamptz)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1
      from schedule.echeances e
      join identity.organizations o on o.id = e.tenant_id
      join ref.fiscal_obligations f on f.jurisdiction = o.jurisdiction and f.code = e.kind
       and f.exige_assujettissement_tva
      left join (schedule.declarations_tva d
                 join collab.depots_recus r on r.depot_id = d.depot_id) on d.echeance_id = e.id
     where e.tenant_id = p_tenant and e.period = to_char(p_jour, 'YYYY-MM')
       and case when d.id is not null then d.created_at >= p_depuis and d.created_at < p_avant
                else e.fait_le >= p_depuis::date and e.fait_le < p_avant::date end)
$function$;

create function app.tva_jour_sans_piece(p_tenant uuid, p_sens text, p_prorata boolean, p_date date,
                                         p_inscrite_le timestamptz)
returns date
language sql
stable
security definer
set search_path to ''
as $function$
  -- Une vente se déclare au mois de son écriture, déposé ou non : une rectificative la reprend. Un
  -- achat arrivé après le dépôt passe au mois de son inscription, comme une pièce. Le prorata se
  -- régularise au mois que la loi dit, quel que soit le jour où il est confirmé.
  select case when p_sens = 'collectee' or p_prorata then p_date
              else (select h.jour
                      from app.jour_de_tva_calcule(p_tenant, null, p_date, p_inscrite_le::date, null) h
                     where h.exigibilite = 'livraison') end
$function$;

create function app.tva_sans_piece_suivies(p_tenant uuid)
returns table(ecriture_id uuid, jour date, a_rectifier text, change_le timestamptz)
language plpgsql
stable
security definer
set search_path to ''
as $function$
#variable_conflict use_column
declare
  x         record;
  v_jours   jsonb := '{}'::jsonb;
  v_jour    date;
  v_change  record;
  v_suite   record;
  v_suivante uuid;
  v_ecart   numeric;
begin
  for x in
    select w.id, sum(case when t.sens = 'collectee' then t.montant else -t.montant end) as due,
           max(t.date_ecriture) as date_ecriture, max(t.inscrite_le) as inscrite_le,
           max(t.sens) filter (where t.sens = 'deductible') is null as vente
      from (select array(
              select e.id from socle.ecritures e
                join socle.ecritures c on c.reverses_id = e.id and c.status = 'booked'
               where e.tenant_id = p_tenant and e.piece_id is null and e.paiement_id is null
                 and e.nature <> 'reglement' and e.status = 'booked'
                 and not app.est_une_regularisation_du_prorata(e.id)) as liste) a
      cross join lateral app.tva_lue_des_ecritures(p_tenant, a.liste) t
      join socle.ecritures w on w.id = t.ecriture_id
     group by w.id
     order by max(t.inscrite_le), w.id
  loop
    v_jour := coalesce((v_jours ->> x.id::text)::date,
                       app.tva_jour_sans_piece(p_tenant,
                         case when x.vente then 'collectee' else 'deductible' end, false,
                         x.date_ecriture, x.inscrite_le));
    select c.id, c.booked_at, greatest(c.date_ecriture, c.booked_at::date) as jour into v_change
      from socle.ecritures c where c.reverses_id = x.id and c.status = 'booked';
    -- Jamais déposée : son annulation ne laisse rien.
    continue when not app.tva_deposee_entre(p_tenant, v_jour, x.inscrite_le, v_change.booked_at);

    -- Ce qui la remplace sur la même ligne du relevé : la dernière correction en vigueur, ou celle
    -- qu'un dépôt a déjà comptée.
    v_suite := null;
    v_suivante := x.id;
    loop
      select w.id, w.booked_at, c.booked_at as annulee_le into v_suite
        from banque.ecritures_de_ligne r
        join socle.ecritures w on w.id = r.ecriture_id and w.status = 'booked'
        left join socle.ecritures c on c.reverses_id = w.id and c.status = 'booked'
       where r.remplace_ecriture_id = v_suivante
       order by w.booked_at desc limit 1;
      select coalesce(sum(case when t.sens = 'collectee' then t.montant else -t.montant end), 0)
             - x.due into v_ecart
        from app.tva_lue_des_ecritures(p_tenant, array[v_suite.id]) t;
      exit when v_suite.id is null or v_suite.annulee_le is null
        or app.tva_deposee_entre(p_tenant, case when v_ecart < 0 then v_change.jour else v_jour end,
                                 v_suite.booked_at, v_suite.annulee_le);
      v_suivante := v_suite.id;
    end loop;
    if v_ecart < 0 then
      -- Moins de taxe due : le mois déposé garde l'écriture, le mois de l'annulation la reprend.
      ecriture_id := x.id; jour := v_jour; a_rectifier := null; change_le := v_change.booked_at;
      return next;
      ecriture_id := v_change.id; jour := v_change.jour;
      return next;
      v_jour := v_change.jour;
    elsif v_ecart > 0 then
      ecriture_id := x.id; jour := null; a_rectifier := to_char(v_jour, 'YYYY-MM');
      change_le := coalesce(v_suite.booked_at, v_change.booked_at);
      return next;
    end if;
    if v_suite.id is not null then
      v_jours := v_jours || jsonb_build_object(v_suite.id::text, v_jour);
      if app.ecriture_vivante(v_suite.id) then
        ecriture_id := v_suite.id; jour := v_jour; a_rectifier := null;
        change_le := v_suite.booked_at;
        return next;
      end if;
    end if;
  end loop;
end
$function$;

CREATE OR REPLACE FUNCTION app.tva_des_ecritures_sans_piece(p_tenant uuid, p_du date, p_au date)
 RETURNS TABLE(ecriture_id uuid, sens text, jour date, inscrite_le timestamp with time zone, libelle text, montant numeric, extrait jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with suivies as materialized (
    select s.ecriture_id, s.jour from app.tva_sans_piece_suivies(p_tenant) s
     where s.jour is not null
  ),
  ids as materialized (
    select array(
      select x.id from socle.ecritures x
       where x.tenant_id = p_tenant and x.piece_id is null and x.paiement_id is null
         and x.nature <> 'reglement' and x.status = 'booked'
         and (x.date_ecriture <= p_au or x.id in (select s.ecriture_id from suivies s))
         and (p_tenant in (select app.orgs_avec_droit('societe.tout_voir'))
              or p_tenant in (select app.engaged_orgs()))
         and (app.ecriture_vivante(x.id) or x.id in (select s.ecriture_id from suivies s))) as liste
  )
  select x.ecriture_id, x.sens, j.jour, x.inscrite_le, x.libelle, x.montant, x.extrait
    from ids
    cross join lateral app.tva_lue_des_ecritures(p_tenant, ids.liste) x
    left join suivies s on s.ecriture_id = x.ecriture_id
    cross join lateral (
      select coalesce(s.jour, app.tva_jour_sans_piece(p_tenant, x.sens, x.prorata, x.date_ecriture,
                                                      x.inscrite_le)) as jour
    ) j
   where j.jour between p_du and p_au
   order by j.jour, x.ecriture_id, x.sens
$function$;

revoke all on function app.tva_lue_des_ecritures(uuid, uuid[]) from public, anon, authenticated;
revoke all on function app.tva_jour_sans_piece(uuid, text, boolean, date, timestamptz) from public, anon, authenticated;
revoke all on function app.tva_deposee_entre(uuid, date, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function app.tva_sans_piece_suivies(uuid) from public, anon, authenticated;

commit;
