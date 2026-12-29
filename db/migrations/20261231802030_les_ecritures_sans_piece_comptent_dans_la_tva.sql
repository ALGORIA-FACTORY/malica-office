-- Une écriture sans pièce compte dans la TVA de son mois.
--
-- La cession d'une immobilisation, des frais inscrits depuis le relevé : l'écriture porte de la TVA,
-- aucune pièce ne la justifie dans Malica, et la déclaration ne la voyait pas. Elle entre au mois de
-- l'écriture, sans case à cocher, et l'écran la nomme.
--
-- N'y entrent pas : un règlement (la TVA retenue à un fournisseur étranger a déjà sa lecture) ; la
-- liquidation d'une déclaration ou son paiement, qui déplacent une TVA déjà comptée.
--
-- Aucune donnée touchée. Les comptes viennent des rôles (`app.comptes_du_role`), les taux de
-- `ref.tva_rates`.

begin;

create or replace function app.tva_des_ecritures_sans_piece(p_tenant uuid, p_du date, p_au date)
returns table (ecriture_id uuid, sens text, jour date, inscrite_le timestamptz, libelle text,
               montant numeric, extrait jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with e as materialized (
    select x.id, x.libelle, x.date_ecriture, x.booked_at, x.devise, x.pack_version_id,
           d.exposant::int as exposant,
           -- Une société dont une comptabilité tient les livres ne lit pas ses écritures.
           p_tenant in (select app.engaged_orgs()) or not app.livres_tenus_par_le_cabinet(p_tenant)
             as nommee
      from socle.ecritures x
      join ref.devises d on d.code = x.devise
     where x.tenant_id = p_tenant and x.piece_id is null and x.paiement_id is null
       and x.nature <> 'reglement' and x.status = 'booked' and x.date_ecriture <= p_au
       and (p_tenant in (select app.orgs_avec_droit('societe.tout_voir'))
            or p_tenant in (select app.engaged_orgs()))
       and app.ecriture_vivante(x.id)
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
  )
  select e.id, x.sens, j.jour, e.booked_at, case when e.nommee then e.libelle end, x.montant,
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
    -- Une vente se déclare au mois de son écriture, déposé ou non : une rectificative la reprend. Un
    -- achat arrivé après le dépôt passe au mois de son inscription, comme une pièce.
    cross join lateral (
      select case when x.sens = 'collectee' then e.date_ecriture
                  else (select h.jour from app.jour_de_tva_calcule(
                                             p_tenant, null, e.date_ecriture, e.booked_at::date, null) h
                         where h.exigibilite = 'livraison') end as jour
    ) j
   where j.jour between p_du and p_au
   order by j.jour, e.id, x.sens
$$;
comment on function app.tva_des_ecritures_sans_piece(uuid, date, date) is
  'La TVA des écritures sans pièce d''une période, au contrat `extract.v1`, une ligne par sens. '
  'Libellé nul : l''appelant ne lit pas les écritures de cette société.';
revoke all on function app.tva_des_ecritures_sans_piece(uuid, date, date) from public, anon;
grant execute on function app.tva_des_ecritures_sans_piece(uuid, date, date) to authenticated;

-- Repris de 20261231760000 : une TVA collectée inscrite sans pièce dans un mois déjà déposé appelle
-- une rectificative, comme une vente prise après le dépôt.
create or replace function app.tva_a_revoir(p_echeance uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with derniere as (
    select e.tenant_id, e.period, d.credit_anterieur, d.calcul_credit, r.recu_le, e.fait_le
      from schedule.echeances e
      left join (schedule.declarations_tva d
                 join collab.depots_recus r on r.depot_id = d.depot_id) on d.echeance_id = e.id
     where e.id = p_echeance
       and (e.tenant_id in (select app.member_orgs()) or e.tenant_id in (select app.engaged_orgs()))
     order by r.recu_le desc nulls last, d.created_at desc
     limit 1
  )
  select case
    when exists (
      select 1
        from schedule.tva_choix c
        join socle.ecritures w on w.piece_id = c.piece_id and w.nature = 'piece'
       where c.tenant_id = v.tenant_id and c.mois = v.period
         and c.rang = (select max(x.rang) from schedule.tva_choix x where x.piece_id = c.piece_id)
         and c.created_at > coalesce(v.recu_le, '-infinity')
         and app.ecriture_vivante(w.id)
         and app.tva_piece_figee(c.piece_id) is null
    ) or exists (
      select 1
        from (select to_date(v.period || '-01', 'YYYY-MM-DD') as du
               where v.period ~ '^\d{4}-\d{2}$') m
        cross join lateral app.tva_des_ecritures_sans_piece(
               v.tenant_id, m.du, (m.du + interval '1 month - 1 day')::date) s
       where s.sens = 'collectee'
         and coalesce(s.inscrite_le > v.recu_le, s.inscrite_le::date > v.fait_le)
    ) then 'rectificative'
    when v.recu_le is not null
     and app.tva_credit_reporte(v.tenant_id,
           to_char(to_date(v.period || '-01', 'YYYY-MM-DD') - interval '1 month', 'YYYY-MM'))
         <> coalesce(v.calcul_credit, v.credit_anterieur)
      then 'credit'
  end
  from derniere v
$$;

commit;
