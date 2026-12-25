-- ======================================================================
--  Un règlement en devise retient l'impôt, et une dette en devise se réévalue à la clôture
--  (25 décembre 2026).
--
--  Demandé par Wissem Barouni avant le gel ; maquette « Retenue et clôture en devise » validée par
--  délégation le même jour.
--
--  1. La retenue d'un règlement en devise se convertit au cours du règlement. Deux retenues
--     s'ajoutent au règlement d'un achat : 25 % pour un régime fiscal privilégié (CIRPPIS art. 52-IV)
--     et la TVA d'un fournisseur non établi (CTVA art. 19-1), que le client doit à l'État sans rien
--     ôter au fournisseur. Les taux restent ceux de `ref.fiscal_parameters` et de `ref.tva_rates`,
--     datés ; la comptabilité peut écrire le taux, plus bas, d'une convention fiscale.
--     Base TVA comprise : note commune 2/2015 (ex. 3) et cahier des charges TEJ (09/2026).
--  2. Une dette ou une créance en devise encore ouverte à la clôture se convertit au cours de
--     clôture, l'écart en perte ou en gain de change (NC 15 § 11 et 12, arrêté du 31/12/1996) ; le
--     règlement suivant éteint la valeur réévaluée. Annuler inscrit l'écriture inverse.
--
--  Rien d'inscrit n'est modifié. R4 : comptes, journaux, taux et cours viennent du référentiel.
-- ======================================================================

begin;

-- --- 1. Le référentiel ------------------------------------------------------------------------------

insert into ref.account_roles (code, libelle, famille, classes_admises, resolution, note)
values ('TVA_RETENUE_OPEREE', 'TVA retenue à un fournisseur non établi', 'etat', '{4}', 'fixe',
        'Dette envers l''Etat (CTVA art. 19-1). A ne jamais confondre avec TVA_RETENUE_SUBIE.')
on conflict (code) do nothing;

-- Le même compte que l'impôt retenu : le plan n'en ouvre pas d'autre pour une taxe retenue.
insert into ref.role_bindings (pack_version_id, role_code, account_code, justification)
select b.pack_version_id, 'TVA_RETENUE_OPEREE', b.account_code,
       'Taxe retenue et due à l''État : le compte des impôts et taxes retenus à la source.'
  from ref.role_bindings b
 where b.role_code = 'RETENUE_SOURCE_OPEREE'
on conflict (pack_version_id, role_code) do nothing;

insert into ref.journaux_du_role (pack_version_id, role_code, journal_code, justification)
select j.pack_version_id, 'change.reevaluation', j.journal_code,
       'Réévaluation à la clôture d''une dette ou d''une créance en devise : opération d''inventaire (NC 15 § 11).'
  from ref.journaux_du_role j
 where j.role_code = 'stocks.depreciation'
on conflict do nothing;

insert into ref.labels (ns, key, locale, value) values
  ('retenue_au_reglement', 'RAS_PARADIS_FISCAL_MAJORATION', 'fr', 'Retenue à la source, régime fiscal privilégié (art. 52-IV)'),
  ('retenue_au_reglement', 'RAS_PARADIS_FISCAL_MAJORATION', 'en', 'Withholding tax, preferential tax regime (art. 52-IV)'),
  ('retenue_au_reglement', 'RAS_PARADIS_FISCAL_MAJORATION', 'ar', 'الخصم من المورد، نظام جبائي تفاضلي (الفصل 52-IV)'),
  ('retenue_au_reglement', 'rs_tva_non_etabli', 'fr', 'TVA d''un fournisseur non établi en Tunisie (art. 19 CTVA)'),
  ('retenue_au_reglement', 'rs_tva_non_etabli', 'en', 'VAT of a supplier not established in Tunisia (art. 19 VAT Code)'),
  ('retenue_au_reglement', 'rs_tva_non_etabli', 'ar', 'الأداء على القيمة المضافة لمزود غير مستقر بتونس (الفصل 19)')
on conflict (ns, key, locale) do nothing;

-- Ce que l'écriture d'un règlement peut retenir : le catalogue d'une facture lue
-- (`ref.retenues_au_reglement`, que la lecture partage et qui ne change pas), et les deux retenues
-- que seule la comptabilité déclare.
create or replace function ref.retenues_d_un_reglement(p_jurisdiction text, p_le date)
returns table (
  code text, taux numeric, libelle text, seuil numeric,
  -- `ttc`, `tva`, ou `tva_due` : la TVA que la facture ne porte pas et que le client doit.
  base text, famille text, sens text, rang integer,
  -- Une convention fiscale peut abaisser ce taux.
  conventionnable boolean,
  -- La TVA payée avec cette retenue se déduit (CTVA art. 10-4 : pas envers un régime privilégié).
  tva_deductible boolean
)
language sql
stable
set search_path = ''
as $$
  select r.code, r.taux, coalesce(n.value, r.libelle), r.seuil, r.base, r.famille, r.sens, r.rang,
         r.code = 'RAS_NON_RESIDENTS_GENERAL', true
    from ref.retenues_au_reglement(p_jurisdiction, p_le) r
    left join ref.labels n
      on n.ns = 'retenue_au_reglement' and n.key = r.code and n.locale = 'fr'
  union all
  select c.code, p.valeur_num, coalesce(l.value, p.libelle), null::numeric,
         c.base, c.famille, 'achat', c.rang, false,
         not exists (select 1 from ref.fiscal_parameters x
                      where x.code = c.exclusion and x.jurisdiction = p_jurisdiction
                        and x.confiance = 'confirme' and x.valeur_num = 1
                        and x.valid_from <= p_le and (x.valid_to is null or x.valid_to > p_le))
    from (values ('RAS_PARADIS_FISCAL_MAJORATION', 'ttc', 'ir', 101, 'exclusion_deduction_paradis'),
                 ('rs_tva_non_etabli', 'tva_due', 'tva', 102, null))
         as c (code, base, famille, rang, exclusion)
    join ref.fiscal_parameters p
      on p.code = c.code and p.jurisdiction = p_jurisdiction and p.confiance = 'confirme'
     and p.valeur_num is not null
     and p.valid_from <= p_le and (p.valid_to is null or p.valid_to > p_le)
    left join ref.labels l
      on l.ns = 'retenue_au_reglement' and l.key = c.code and l.locale = 'fr'
$$;

comment on function ref.retenues_d_un_reglement(text, date) is
  'Les retenues que la comptabilité peut déclarer en inscrivant un règlement : celles d''une facture '
  'lue, le régime fiscal privilégié et la TVA d''un fournisseur non établi.';

revoke all on function ref.retenues_d_un_reglement(text, date) from public, anon;
grant execute on function ref.retenues_d_un_reglement(text, date) to authenticated;

-- Les retenues du mois comptent la TVA retenue, même si le dossier lui ouvre un compte à elle.
create or replace function public.retenues_du_mois(p_tenant uuid, p_periode date)
returns table (ecriture_id uuid, date_ecriture date, ecriture text, ligne text, compte text, sens text, montant numeric, statut text)
language sql
stable
set search_path = ''
as $function$
  with roles (role, sens) as (values
    ('RETENUE_SOURCE_OPEREE', 'operee'),
    ('TVA_RETENUE_OPEREE',    'operee'),
    ('RETENUE_SOURCE_SUBIE',  'subie'),
    ('TVA_RETENUE_SUBIE',     'subie')),
  ecritures as (
    select e.* from socle.ecritures e
     where e.status = 'booked' and e.tenant_id = p_tenant
       and e.date_ecriture >= date_trunc('month', p_periode)::date
       and e.date_ecriture < (date_trunc('month', p_periode) + interval '1 month')::date),
  comptes as (
    select distinct e.pack_version_id, ro.sens,
           coalesce(d.account_code, c.account_code, p.account_code) as compte
      from (select distinct pack_version_id from ecritures) e
      cross join roles ro
      left join ref.role_bindings p
        on p.role_code = ro.role and p.pack_version_id = e.pack_version_id
      left join public.parametrage_role_bindings_v d
        on d.role_code = ro.role and d.portee = 'dossier' and d.portee_id = p_tenant
      left join public.parametrage_role_bindings_v c
        on c.role_code = ro.role and c.portee = 'cabinet'
       and c.portee_id in (select g.cabinet_org_id from identity.engagements g
                            where g.pme_org_id = p_tenant and app.engagement_en_vigueur(g.status, g.starts_on, g.ends_on)))
  select e.id, e.date_ecriture, e.libelle, l.libelle, l.account_code, k.sens,
         case k.sens when 'operee' then l.credit - l.debit else l.debit - l.credit end,
         e.status
    from ecritures e
    join socle.ecriture_lignes l on l.ecriture_id = e.id
    join comptes k on k.pack_version_id = e.pack_version_id and k.compte = l.account_code
   order by k.sens, e.date_ecriture, e.id, l.ordinal
$function$;

-- --- 2. Les réévaluations ----------------------------------------------------------------------------

create table socle.reevaluations_de_change (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references identity.organizations (id) on delete cascade,
  piece_id        uuid not null references capture.pieces (id) on delete cascade,
  cloture         date not null,
  -- Le montant encore dû à la clôture, dans la devise de la pièce.
  devise          text not null references ref.devises (code),
  montant_origine numeric(38,4) not null check (montant_origine > 0),
  cours_id        uuid not null references parametrage.cours_de_change (id),
  compte_tiers    text not null,
  -- Sa valeur au journal avant et après, dans la devise du dossier.
  valeur_avant    app.money_t not null,
  valeur_apres    app.money_t not null,
  ecriture_id     uuid not null references socle.ecritures (id) on delete cascade,
  created_by      uuid not null default auth.uid(),
  created_at      timestamptz not null default now(),
  constraint reevaluations_change_la_valeur check (valeur_avant <> valeur_apres)
);

comment on table socle.reevaluations_de_change is
  'La réévaluation, à une clôture, d''une dette ou d''une créance en devise (NC 15 § 11). Elle vit '
  'tant que son écriture vit ; rien ne se réécrit.';

create index reevaluations_de_change_piece_idx on socle.reevaluations_de_change (piece_id, cloture);
create index reevaluations_de_change_tenant_idx on socle.reevaluations_de_change (tenant_id);
create index reevaluations_de_change_devise_idx on socle.reevaluations_de_change (devise);
create index reevaluations_de_change_cours_idx on socle.reevaluations_de_change (cours_id);
create unique index reevaluations_de_change_ecriture_idx on socle.reevaluations_de_change (ecriture_id);

alter table socle.reevaluations_de_change enable row level security;
alter table socle.reevaluations_de_change force row level security;
revoke all on table socle.reevaluations_de_change from public, anon;
grant select on table socle.reevaluations_de_change to authenticated;
grant insert on table socle.reevaluations_de_change to portier;
-- Comme l'écriture qu'elle porte : la comptabilité, ou la société qui tient seule ses livres.
create policy reevaluations_de_change_sel on socle.reevaluations_de_change for select to authenticated
  using (tenant_id in (select app.mes_dossiers_sans_cabinet())
         or tenant_id in (select app.engaged_orgs()));
create policy reevaluations_de_change_ins on socle.reevaluations_de_change for insert to authenticated
  with check (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()));
create policy service_hors_perimetre on socle.reevaluations_de_change as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger reevaluations_de_change_ne_se_reecrivent_pas
  before update or delete on socle.reevaluations_de_change
  for each row execute function app.deny_mutation();
create trigger service_hors_perimetre before insert or update or delete
  on socle.reevaluations_de_change
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus before insert or update or delete
  on socle.reevaluations_de_change
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- --- 3. Ce qu'une facture en devise vaut au journal --------------------------------------------------

-- La dette éteinte est dans la devise du règlement. Converti, il l'écrit sur ses lignes : l'argent et
-- l'impôt retenu, de part et d'autre la TVA due à l'État, qui n'éteint rien. Dans la devise du
-- dossier, cette TVA se reconnaît à sa paire : même libellé, même montant, au débit et au crédit.
create or replace function app.dette_eteinte(p_paiement uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select case when x.devise = p.devise then x.total
              else round(coalesce(x.origine, p.montant_mineur / power(10::numeric, d.exposant)),
                         d.exposant) end
    from public.paiements_v p
    join ref.devises d on d.code = p.devise
   cross join lateral (
     select e.devise,
            sum(l.debit) - coalesce(sum(l.debit) filter (
              where l.debit > 0
                and exists (select 1 from public.ecriture_lignes_v a
                             where a.ecriture_id = e.id and a.id <> l.id and a.debit > 0)
                and exists (select 1 from public.ecriture_lignes_v c
                             where c.ecriture_id = e.id and c.credit = l.debit
                               and c.libelle = l.libelle)), 0) as total,
            nullif(abs(sum(case when l.devise_origine is distinct from p.devise then 0
                                when l.debit > 0 then l.montant_origine
                                else -l.montant_origine end)), 0) as origine
       from public.ecritures_v e
       join public.ecriture_lignes_v l on l.ecriture_id = e.id
      where e.paiement_id = p.id and e.nature = 'reglement' and app.ecriture_vivante(e.id)
      group by e.devise) x
   where p.id = p_paiement
$$;

-- Ce qu'il reste au compte du tiers, dans les deux devises, à un jour donné ou à ce jour. Le
-- règlement et la réévaluation partent de la même valeur.
create or replace function app.dette_en_devise(p_piece uuid, p_au date default null, p_sauf uuid default null)
returns table (
  piece_id uuid, tenant_id uuid, sens text, devise text, vers_devise text, decimales integer,
  pack_version_id uuid, inscrite_le date, compte_tiers text,
  -- La facture inscrite : son total dans sa devise, sa valeur et son cours au journal.
  total numeric, montant numeric, cours_facture numeric, cours_facture_date date,
  -- Ce qui reste, avoirs non déduits.
  origine_ouverte numeric, valeur_ouverte numeric,
  avoirs numeric, valeur_avoirs numeric,
  reevaluee boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with piece as (
    select c.id, c.tenant_id, c.document_kind as sens, app.devise_de_la_piece(c.id) as devise,
           o.currency as vers, dv.exposant as decimales,
           capture.ttc_mineur(c.id) as ttc, array(select app.versions_de_la_piece(c.id)) as versions
      from capture.pieces c
      join identity.organizations o on o.id = c.tenant_id
      join ref.devises dv on dv.code = o.currency
     where c.id = app.version_courante(p_piece)
       and c.document_kind in ('facture_achat', 'facture_vente') and app.piece_lisible(c.id)
  ),
  facture as (
    select p.*, p.ttc / power(10::numeric, d.exposant) as total, d.exposant as exposant
      from piece p join ref.devises d on d.code = p.devise
     where p.devise <> p.vers and p.ttc > 0
  ),
  -- Les lignes du côté du tiers, dans l'écriture vivante de la facture.
  lignes as (
    select l.account_code, greatest(l.debit, l.credit)::numeric as montant, l.montant_origine,
           l.taux_de_change, l.cours_id, e.date_ecriture, e.pack_version_id, f.total,
           count(*) over () as n
      from facture f
      join socle.ecritures e on e.piece_id = any (f.versions)
       and e.nature = 'piece' and app.ecriture_vivante(e.id)
      join socle.ecriture_lignes l on l.ecriture_id = e.id
       and ((f.sens = 'facture_achat' and l.credit > 0) or (f.sens = 'facture_vente' and l.debit > 0))
  ),
  -- Celle qui porte le total de la facture ; à défaut (une écriture saisie sans cours), la seule.
  tiers as (
    select * from lignes where montant_origine = total or (montant_origine is null and n = 1)
  ),
  tiers_unique as (
    select min(account_code) as compte, min(montant) as montant, min(taux_de_change) as taux,
           (select c.date_du_cours from parametrage.cours_de_change c
             where c.id = min(tiers.cours_id::text)::uuid) as jour,
           min(date_ecriture) as inscrite_le, min(pack_version_id::text)::uuid as pack
      from tiers having count(*) = 1
  ),
  -- Ce que les règlements inscrits ont déjà éteint, dans les deux devises.
  regle as (
    select coalesce(sum(x.dette), 0) as valeur, coalesce(sum(app.dette_eteinte(a.id)), 0) as origine
      from facture f
      join tiers_unique t on true
      join capture.paiements a on a.piece_id = any (f.versions)
       and a.id is distinct from p_sauf and a.annule_paiement_id is null
       and (p_au is null or a.paye_le <= p_au)
      join socle.ecritures e on e.paiement_id = a.id and e.nature = 'reglement'
       and app.ecriture_vivante(e.id)
     cross join lateral (
       select sum(greatest(l.debit, l.credit)::numeric) as dette
         from socle.ecriture_lignes l
        where l.ecriture_id = e.id and l.account_code = t.compte
          and ((f.sens = 'facture_achat' and l.debit > 0)
            or (f.sens = 'facture_vente' and l.credit > 0))) x
  ),
  -- Ce que les clôtures précédentes y ont ajouté ou retiré.
  reevalue as (
    select coalesce(sum(r.valeur_apres::numeric - r.valeur_avant::numeric), 0) as valeur, count(*) > 0 as une
      from facture f
      join tiers_unique t on true
      join socle.reevaluations_de_change r on r.piece_id = any (f.versions)
       and r.compte_tiers = t.compte and app.ecriture_vivante(r.ecriture_id)
     where p_au is null or r.cloture < p_au
  ),
  -- Un avoir se déduit au cours de la facture ; à un jour donné, s'il est inscrit à ce jour.
  avoirs as (
    select coalesce(sum(a.montant_mineur), 0) / power(10::numeric, max(f.exposant)) as origine
      from facture f
      join app.avoirs_deduits(f.id) a on p_au is null or exists (
        select 1 from socle.ecritures e
         where e.piece_id in (select app.versions_de_la_piece(a.avoir_id)) and e.nature = 'piece'
           and app.ecriture_vivante(e.id) and e.date_ecriture <= p_au)
  )
  select f.id, f.tenant_id, f.sens, f.devise, f.vers, f.decimales, t.pack, t.inscrite_le, t.compte,
         f.total, t.montant, coalesce(t.taux, t.montant / f.total), t.jour,
         f.total - regle.origine, t.montant + reevalue.valeur - regle.valeur,
         coalesce(avoirs.origine, 0),
         app.arrondi_au_pair(t.montant * coalesce(avoirs.origine, 0) / f.total, f.decimales),
         reevalue.une
    from facture f cross join tiers_unique t cross join regle cross join reevalue cross join avoirs
$$;

comment on function app.dette_en_devise(uuid, date, uuid) is
  'Ce qu''une facture en devise vaut encore au compte du tiers, dans sa devise et au journal, à un '
  'jour donné, sans le règlement nommé. Aucune ligne tant que la facture n''est pas inscrite.';

revoke all on function app.dette_en_devise(uuid, date, uuid) from public, anon;
grant execute on function app.dette_en_devise(uuid, date, uuid) to authenticated;

-- Le règlement en devise, avec l'impôt qu'il retient : la dette s'éteint pour l'argent et la retenue.
drop function app.reglement_converti(uuid);

create function app.reglement_converti(p_paiement uuid, p_retenu numeric default 0)
returns table (
  compte_tiers text,
  -- La dette de la facture inscrite, et son montant d'origine.
  dette_totale numeric, montant_origine numeric,
  -- La part de dette que ce règlement éteint, à sa valeur au journal.
  dette numeric,
  -- L'argent sorti ou entré, au cours du règlement ; nul sans cours.
  tresorerie numeric,
  cours_facture numeric, cours_facture_date date,
  -- Un exercice s'est clos entre la facture et le règlement, et sa dette n'a pas été réévaluée.
  exercice_clos_depuis boolean,
  -- La dette vaut ce que sa dernière clôture en a dit.
  reevaluee boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.compte_tiers, d.montant, d.total,
         -- Le règlement qui solde la facture éteint ce qui reste de la dette, au dernier chiffre.
         case when p.eteint = d.origine_ouverte then d.valeur_ouverte
              when d.avoirs > 0 and p.eteint = d.origine_ouverte - d.avoirs
                then d.valeur_ouverte - d.valeur_avoirs
              when d.reevaluee and d.origine_ouverte > 0
                then app.arrondi_au_pair(d.valeur_ouverte * p.eteint / d.origine_ouverte, d.decimales)
              else app.arrondi_au_pair(d.montant * p.eteint / d.total, d.decimales) end,
         (select app.arrondi_au_pair(p.paye * c.taux_unitaire, d.decimales)
            from app.cours_du_reglement(p.id) c where c.cours_id is not null),
         d.cours_facture, d.cours_facture_date,
         exists (
           select 1
             from identity.fiches_fiscales f
            cross join lateral generate_series(extract(year from d.inscrite_le)::integer,
                                               extract(year from p.paye_le)::integer) as an
            cross join lateral (select app.cloture_de_l_exercice(p.tenant_id, an) as jour) c
            where f.tenant_id = p.tenant_id and f.valid_to is null and f.cloture_exercice is not null
              and c.jour >= d.inscrite_le and c.jour < p.paye_le
              and not exists (
                select 1 from socle.reevaluations_de_change r
                 where r.piece_id in (select app.versions_de_la_piece(d.piece_id))
                   and r.cloture >= c.jour and app.ecriture_vivante(r.ecriture_id))),
         d.reevaluee
    from (select x.*, x.montant_mineur / power(10::numeric, dp.exposant) as paye,
                 x.montant_mineur / power(10::numeric, dp.exposant) + coalesce(p_retenu, 0) as eteint
            from capture.paiements x join ref.devises dp on dp.code = x.devise
           where x.id = p_paiement) p
   cross join lateral app.dette_en_devise(p.piece_id, null, p.id) d
   where p.devise = d.devise
$$;

comment on function app.reglement_converti(uuid, numeric) is
  'Un règlement en devise dans les livres du dossier : la dette éteinte à sa valeur au journal, pour '
  'l''argent et l''impôt retenu ; la trésorerie au cours du règlement. Aucune ligne tant que la '
  'facture n''est pas inscrite.';

revoke all on function app.reglement_converti(uuid, numeric) from public, anon;
grant execute on function app.reglement_converti(uuid, numeric) to authenticated;

-- --- 4. Le contrôle d'un règlement inscrit : les retenues se lisent à un endroit -----------------------

-- Ce que la qualification consignée engage, dans la devise du paiement. Un compte ou un montant nul :
-- la qualification ne tient pas.
create or replace function app.retenues_declarees(p_ecriture uuid)
returns table (
  code text, montant numeric,
  compte text,
  -- La TVA due à l'État pour le fournisseur : ce compte la porte au débit, et la dette n'en change pas.
  compte_de_tva text
)
language sql
stable
security definer
set search_path = ''
as $$
  with ecriture as (
    select e.tenant_id, p.pack_version_id, p.paye_le, d.exposant, o.jurisdiction,
           c.document_kind as sens,
           (select a.payload -> 'qualification' from audit.event_log a
             where a.object_id = e.id and a.action = 'reglement.qualifie'
             order by a.at desc limit 1) as q
      from socle.ecritures e
      join capture.paiements p on p.id = e.paiement_id
      join ref.devises d on d.code = p.devise
      join identity.organizations o on o.id = e.tenant_id
      join capture.pieces c on c.id = app.version_courante(e.piece_id)
     where e.id = p_ecriture
  ),
  declares as (
    select e.*, x.code, nullif(e.q ->> 'baseReglee', '')::numeric as brut,
           nullif(e.q ->> 'assietteIR', '')::numeric as assiette_ir,
           nullif(e.q ->> 'tvaReglee', '')::numeric as tva,
           nullif(e.q ->> 'tauxConvention', '')::numeric as convention,
           e.q ->> 'codeTva' as code_tva
      from ecriture e
     cross join lateral jsonb_array_elements_text(
       case when jsonb_typeof(e.q -> 'codes') = 'array' then e.q -> 'codes' else '[]'::jsonb end) x(code)
  ),
  taux as (
    select d.*, r.famille, r.base, r.tva_deductible,
           case when d.convention is null or not r.conventionnable then r.taux
                when d.convention > 0 and d.convention < r.taux then d.convention end as taux,
           case r.base when 'ttc' then coalesce(d.assiette_ir, d.brut)
                       when 'tva' then d.tva
                       -- La TVA due se calcule : la part réglée, à un taux du référentiel.
                       else (select d.tva from ref.tva_rates t
                              where t.pack_version_id = d.pack_version_id and t.code = d.code_tva
                                and t.valid_from <= d.paye_le
                                and (t.valid_to is null or t.valid_to >= d.paye_le)
                                and app.arrondi_au_pair(d.brut * t.rate, d.exposant) = d.tva) end as assiette
      from declares d
      left join ref.retenues_d_un_reglement(d.jurisdiction, d.paye_le) r
        on r.code = d.code
       and r.sens in ('tous', case when d.sens = 'facture_achat' then 'achat' else 'vente' end)
  )
  select t.code, app.arrondi_au_pair(t.assiette * t.taux, t.exposant),
         (select c from app.comptes_du_role(
            t.tenant_id,
            case when t.base = 'tva_due' then 'TVA_RETENUE_OPEREE'
                 when t.famille = 'tva' then 'TVA_RETENUE_SUBIE'
                 when t.sens = 'facture_achat' then 'RETENUE_SOURCE_OPEREE'
                 else 'RETENUE_SOURCE_SUBIE' end,
            t.pack_version_id, null) c),
         case when t.base = 'tva_due' then
           (select c from app.comptes_du_role(
              t.tenant_id,
              case when (select bool_and(coalesce(x.tva_deductible, true)) from taux x)
                   then 'TVA_DEDUCTIBLE' else 'TVA_NON_RECUPERABLE_CHARGE' end,
              t.pack_version_id, null) c) end
    from taux t
$$;

revoke all on function app.retenues_declarees(uuid) from public, anon, authenticated;

create or replace function app.un_reglement_est_ce_que_son_paiement_dit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_p          capture.paiements%rowtype;
  v_m          ref.payment_means%rowtype;
  v_sens       text;
  v_exposant   integer;
  v_paye       numeric;
  v_q          jsonb;
  v_codes      integer;
  v_tresorerie text[];
  v_tiers      text[];
  v_attendues  text[];
  v_autres     text[];
  v_retenues   numeric;
  v_retenues_au_journal numeric;
  v_tva_due    numeric;
  v_declarees  boolean;
  v_change     record;
  v_cours      numeric := 1;
  v_decimales  integer;
  v_argent     numeric;
  v_dette      numeric;
  v_ecart      numeric := 0;
  v_ligne_tres uuid;
  v_ligne_tiers uuid;
begin
  -- Une proposition remplacée dans la même transaction n'a plus rien à dire.
  if new.nature <> 'reglement' or new.reverses_id is not null
     or not exists (select 1 from socle.ecritures e where e.id = new.id) then
    return null;
  end if;

  select * into v_p from capture.paiements where id = new.paiement_id;
  select p.document_kind into v_sens
    from capture.pieces p where p.id = app.version_courante(new.piece_id);
  select * into v_m from ref.payment_means m
   where m.pack_version_id = v_p.pack_version_id and m.code = v_p.moyen_code
     and m.valid_from <= v_p.paye_le and (m.valid_to is null or m.valid_to >= v_p.paye_le);
  select d.exposant into v_exposant from ref.devises d where d.code = v_p.devise;
  select d.exposant into v_decimales from ref.devises d where d.code = new.devise;

  if v_p.id is null or v_m.id is null or v_p.montant_mineur is null or v_exposant is null
     or v_sens not in ('facture_achat', 'facture_vente')
     -- Un règlement en devise s'inscrit dans celle du dossier, et dans aucune autre.
     or (v_p.devise is distinct from new.devise
         and new.devise is distinct from (select o.currency from identity.organizations o
                                           where o.id = new.tenant_id))
     or new.journal is distinct from v_m.journal_code
     or new.date_ecriture is distinct from v_p.paye_le then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  v_paye := v_p.montant_mineur / power(10::numeric, v_exposant);

  -- La trésorerie : le compte du moyen, par son rôle quand le moyen en nomme un.
  v_tresorerie := case
    when (case when v_sens = 'facture_vente' then v_m.role_vente else v_m.role_achat end) is null
      then array[case when v_sens = 'facture_vente' then v_m.tresorerie_account_vente
                      else v_m.tresorerie_account end]
    else array(select app.comptes_du_role(
                 new.tenant_id,
                 case when v_sens = 'facture_vente' then v_m.role_vente else v_m.role_achat end,
                 v_p.pack_version_id,
                 case when v_sens = 'facture_vente' then v_m.tresorerie_account_vente
                      else v_m.tresorerie_account end))
  end;
  -- Le tiers : celui de l'écriture vivante de la pièce ; sans elle, celui du pack.
  v_tiers := array(select distinct t.account_code
                     from app.comptes_du_tiers_de_la_piece(new.piece_id, v_sens) t);
  if cardinality(v_tiers) = 0 then
    v_tiers := array(select distinct m.counterparty_account from ref.account_mappings m
                      where m.pack_version_id = v_p.pack_version_id and m.document_kind = v_sens);
  end if;

  -- Les retenues : celles que le paiement déclare, et rien d'autre.
  select a.payload -> 'qualification' into v_q
    from audit.event_log a
   where a.object_id = new.id and a.action = 'reglement.qualifie'
   order by a.at desc limit 1;
  v_codes := case when jsonb_typeof(v_q -> 'codes') = 'array'
                  then jsonb_array_length(v_q -> 'codes') else 0 end;
  select coalesce(sum(r.montant) filter (where r.compte_de_tva is null), 0),
         coalesce(sum(r.montant) filter (where r.compte_de_tva is not null), 0),
         count(*) = v_codes and coalesce(bool_and(r.compte is not null and r.montant > 0), true)
    into v_retenues, v_tva_due, v_declarees
    from app.retenues_declarees(new.id) r;
  if v_declarees is not true then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  -- Un règlement en devise : la dette à sa valeur au journal, l'argent et la retenue au cours du
  -- jour payé, l'écart au compte de perte ou de gain de change.
  if v_p.devise = new.devise then
    v_argent := v_paye;
    v_dette := v_paye + v_retenues;
    v_retenues_au_journal := v_retenues;
  else
    select c.compte_tiers, c.dette, c.tresorerie into v_change
      from app.reglement_converti(v_p.id, v_retenues) c;
    select c.taux_unitaire into v_cours from app.cours_du_reglement(v_p.id) c;
    if v_change.dette is null or v_change.dette <= 0 or v_change.tresorerie is null
       or v_cours is null then
      raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
    end if;
    v_tiers := array[v_change.compte_tiers];
    v_argent := v_change.tresorerie;
    v_dette := v_change.dette;
    select coalesce(sum(app.arrondi_au_pair(r.montant * v_cours, v_decimales)), 0)
      into v_retenues_au_journal
      from app.retenues_declarees(new.id) r where r.compte_de_tva is null;
    -- Positif : une perte (on a payé plus, ou encaissé moins, que la dette inscrite).
    v_ecart := (v_argent + v_retenues_au_journal - v_dette)
               * case when v_sens = 'facture_achat' then 1 else -1 end;
  end if;

  -- La trésorerie et le tiers : une ligne chacun.
  select min(l.id::text)::uuid into v_ligne_tres
    from socle.ecriture_lignes l
   where l.ecriture_id = new.id and l.account_code = any (v_tresorerie)
     and ((v_sens = 'facture_achat' and l.credit = v_argent and l.debit = 0)
       or (v_sens = 'facture_vente' and l.debit = v_argent and l.credit = 0))
  having count(*) = 1;
  select min(l.id::text)::uuid into v_ligne_tiers
    from socle.ecriture_lignes l
   where l.ecriture_id = new.id and l.account_code = any (v_tiers)
     and ((v_sens = 'facture_achat' and l.debit = v_dette and l.credit = 0)
       or (v_sens = 'facture_vente' and l.credit = v_dette and l.debit = 0))
  having count(*) = 1;
  if v_ligne_tres is null or v_ligne_tiers is null then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  -- Les autres lignes : les retenues déclarées, la TVA due des deux côtés, l'écart de change.
  with retenues as (
    select r.compte, r.compte_de_tva,
           trim_scale(case when v_p.devise = new.devise then r.montant
                           else app.arrondi_au_pair(r.montant * v_cours, v_decimales) end)::text as montant
      from app.retenues_declarees(new.id) r
  ), attendues as (
    select r.compte || case when v_sens = 'facture_achat' then '|C|' else '|D|' end || r.montant as ligne
      from retenues r
    union all
    select r.compte_de_tva || '|D|' || r.montant from retenues r where r.compte_de_tva is not null
    union all
    select coalesce((select c from app.comptes_du_role(
                       new.tenant_id, case when v_ecart > 0 then 'PERTE_CHANGE' else 'GAIN_CHANGE' end,
                       v_p.pack_version_id, null) c), '')
           || case when v_ecart > 0 then '|D|' else '|C|' end || trim_scale(abs(v_ecart))::text
     where v_ecart <> 0
  )
  select array(select a.ligne from attendues a order by 1) into v_attendues;
  v_autres := array(
    select l.account_code || case when l.debit > 0 then '|D|' else '|C|' end
           || trim_scale(greatest(l.debit, l.credit)::numeric)::text
      from socle.ecriture_lignes l
     where l.ecriture_id = new.id and l.id not in (v_ligne_tres, v_ligne_tiers)
     order by 1);
  if v_autres is distinct from v_attendues then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  -- L'assiette déclarée tient dans la part brute éteinte, TVA due comprise ; la part brute, dans la
  -- facture. Sans code, la base d'un règlement ne porte rien.
  if (v_codes > 0 or v_p.devise = new.devise) and exists (
       select 1
         from (values (nullif(v_q ->> 'baseReglee', '')::numeric),
                      (nullif(v_q ->> 'assietteIR', '')::numeric),
                      (nullif(v_q ->> 'tvaReglee', '')::numeric)) d(assiette)
        where d.assiette is not null
          and (d.assiette < 0 or d.assiette > v_paye + v_retenues + v_tva_due)) then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;
  if v_p.devise = new.devise and v_dette > coalesce(
       (select sum(t.montant) from app.comptes_du_tiers_de_la_piece(new.piece_id, v_sens) t
         where t.account_code = any (v_tiers)), v_dette) then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;
  return null;
end
$function$;

-- --- 5. La réévaluation à la clôture -----------------------------------------------------------------

-- La dernière clôture passée d'un dossier ; nulle si sa date n'est pas connue.
create or replace function app.derniere_cloture(p_dossier uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select max(c.jour)
    from identity.fiches_fiscales f
   cross join lateral generate_series(extract(year from current_date)::integer - 1,
                                      extract(year from current_date)::integer) an
   cross join lateral (select app.cloture_de_l_exercice(p_dossier, an) as jour) c
   where f.tenant_id = p_dossier and f.valid_to is null and f.cloture_exercice is not null
     and c.jour < current_date
$$;

revoke all on function app.derniere_cloture(uuid) from public, anon;
grant execute on function app.derniere_cloture(uuid) to authenticated;

-- Ce que la dernière clôture demande à une facture en devise : rien si elle n'y était pas ouverte.
create or replace function app.reevaluation_a_la_cloture(p_piece uuid)
returns table (
  piece_id uuid, tenant_id uuid, pack_version_id uuid, sens text, cloture date,
  devise text, vers_devise text, compte_tiers text, compte_de_change text,
  montant_origine numeric, valeur_avant numeric, valeur_apres numeric,
  source text, cours_id uuid, date_du_cours date, taux numeric, unite integer,
  -- L'écriture vivante de la réévaluation, si elle est inscrite.
  ecriture_id uuid,
  -- Ce qui empêche de l'inscrire, ou de l'annuler si elle l'est : une clé du dictionnaire.
  refus text
)
language sql
stable
security definer
set search_path = ''
as $$
  with piece as (
    select c.id, c.tenant_id, app.derniere_cloture(c.tenant_id) as cloture,
           array(select app.versions_de_la_piece(c.id)) as versions
      from capture.pieces c where c.id = app.version_courante(p_piece) and app.piece_lisible(c.id)
  ),
  faits as (
    select p.*, d.pack_version_id, d.sens, d.devise, d.vers_devise, d.decimales, d.compte_tiers,
           d.origine_ouverte - d.avoirs as origine, d.valeur_ouverte - d.valeur_avoirs as valeur
      from piece p
     cross join lateral app.dette_en_devise(p.id, p.cloture, null) d
     where p.cloture is not null and d.inscrite_le <= p.cloture
  ),
  vivante as (
    select r.* from faits f
      join socle.reevaluations_de_change r on r.piece_id = any (f.versions) and r.cloture = f.cloture
       and app.ecriture_vivante(r.ecriture_id)
     limit 1
  ),
  reglements as (
    select p.paye_le <= f.cloture as avant,
           exists (select 1 from socle.ecritures e where e.paiement_id = p.id
                      and e.nature = 'reglement' and app.ecriture_vivante(e.id)) as inscrit
      from faits f
      join capture.paiements p on p.piece_id = any (f.versions) and p.annule_paiement_id is null
       and p.moyen_code <> 'non_paye'
       and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)
  ),
  regle as (
    select max(r.valeur) filter (where r.code = 'change.source') as source,
           max(r.valeur) filter (where r.code = 'change.recul_jours')::integer as recul
      from faits f cross join lateral app.regle_de_change(f.tenant_id, f.pack_version_id, f.cloture) r
  )
  select f.id, f.tenant_id, f.pack_version_id, f.sens, f.cloture, f.devise, f.vers_devise,
         coalesce(v.compte_tiers, f.compte_tiers), k.compte,
         coalesce(v.montant_origine, f.origine), coalesce(v.valeur_avant::numeric, f.valeur), a.apres,
         g.source, c.id, c.date_du_cours, c.taux, c.unite, v.ecriture_id,
         case
           when v.id is not null then
             case when exists (select 1 from reglements r where not r.avant and r.inscrit)
                    then 'refus.reevaluation.reglement_inscrit' end
           when exists (select 1 from reglements r where r.avant and not r.inscrit)
             then 'refus.reevaluation.reglements_d_abord'
           when exists (select 1 from app.avoirs_deduits(f.id) x
                         where not exists (select 1 from socle.ecritures e
                                            where e.piece_id in (select app.versions_de_la_piece(x.avoir_id))
                                              and e.nature = 'piece' and app.ecriture_vivante(e.id)))
             then 'refus.reevaluation.avoir_d_abord'
           when g.source is null then 'refus.ecriture.reglement_sans_regle_de_change'
           when c.id is null then 'refus.reevaluation.cours_a_saisir'
           when a.apres <> f.valeur and k.compte is null then 'refus.ecriture.reglement_comptes_de_change'
         end
    from faits f
   cross join regle g
    left join vivante v on true
    left join lateral (
      select x.id, x.date_du_cours, x.taux, x.unite from parametrage.cours_de_change x
       where x.id = v.cours_id
      union all
      select x.id, x.date_du_cours, x.taux, x.unite
        from app.cours_applicable(f.tenant_id, f.devise, f.vers_devise, f.cloture, g.source, g.recul) x
       where v.id is null) c on true
   cross join lateral (
     select coalesce(v.valeur_apres::numeric,
                     app.arrondi_au_pair(f.origine * c.taux / c.unite, f.decimales)) as apres) a
    left join lateral (
      select min(x) as compte
        from app.comptes_du_role(
               f.tenant_id,
               case when (a.apres > f.valeur) = (f.sens = 'facture_achat') then 'PERTE_CHANGE'
                    else 'GAIN_CHANGE' end, f.pack_version_id, null) x
      having count(*) = 1) k on true
   where v.id is not null
      or (f.origine > 0
          -- Un règlement postérieur déjà inscrit a porté tout l'écart : rien ne reste à dire.
          and not exists (select 1 from reglements r where not r.avant and r.inscrit)
          -- La clôture au même cours ne change rien.
          and a.apres is distinct from f.valeur)
$$;

comment on function app.reevaluation_a_la_cloture(uuid) is
  'La réévaluation que la dernière clôture demande à une facture en devise encore ouverte (NC 15 '
  '§ 11), ou celle qui est inscrite. Aucune ligne quand rien n''est à dire.';

revoke all on function app.reevaluation_a_la_cloture(uuid) from public, anon;
grant execute on function app.reevaluation_a_la_cloture(uuid) to authenticated;

-- Les factures d'un dossier qui attendent leur réévaluation.
-- Sans date de clôture sur la fiche fiscale, `cloture` est nulle : la dette ouverte est nommée, et
-- l'écran demande la date. Se taire laisserait croire que rien n'est à réévaluer.
create or replace function app.reevaluations_a_faire(p_dossier uuid)
returns table (piece_id uuid, cloture date, devise text, montant_origine numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with cloture as (
    select app.derniere_cloture(p_dossier) as jour
     where p_dossier in (select app.member_orgs() union select app.engaged_orgs())
  ),
  -- Une facture convertie : son écriture porte la devise d'origine.
  factures as (
    select distinct app.version_courante(e.piece_id) as id
      from cloture c
      join socle.ecritures e on e.tenant_id = p_dossier and e.nature = 'piece'
       and e.status = 'booked' and e.reverses_id is null and e.piece_id is not null
       and (c.jour is null or e.date_ecriture <= c.jour)
     where exists (select 1 from socle.ecriture_lignes l
                    where l.tenant_id = p_dossier and l.ecriture_id = e.id
                      and l.devise_origine is not null)
  )
  select r.piece_id, r.cloture, r.devise, r.montant_origine
    from factures f cross join lateral app.reevaluation_a_la_cloture(f.id) r
   where r.ecriture_id is null
  union all
  select d.piece_id, null, d.devise, d.origine_ouverte - d.avoirs
    from cloture c
   cross join factures f
   cross join lateral app.dette_en_devise(f.id) d
   where c.jour is null and d.origine_ouverte > d.avoirs
   order by montant_origine desc, piece_id
$$;

revoke all on function app.reevaluations_a_faire(uuid) from public, anon;
grant execute on function app.reevaluations_a_faire(uuid) to authenticated;

-- Tant qu'une réévaluation vit, ce dont elle part ne bouge plus : la facture, et ce qui était réglé à
-- la clôture. Un règlement postérieur part d'elle : elle ne s'annule pas sous lui.
create or replace function app.une_reevaluation_tient_sa_facture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_defaite socle.ecritures%rowtype;
  v_paye_le date;
begin
  if new.status <> 'booked' or (tg_op = 'UPDATE' and old.status = 'booked') then
    return new;
  end if;
  if new.reverses_id is not null then
    select * into v_defaite from socle.ecritures where id = new.reverses_id;
    if exists (select 1 from socle.reevaluations_de_change r
                join capture.paiements p
                  on p.piece_id in (select app.versions_de_la_piece(r.piece_id)) and p.paye_le > r.cloture
                join socle.ecritures e on e.paiement_id = p.id and e.nature = 'reglement'
                 and app.ecriture_vivante(e.id)
               where r.ecriture_id = new.reverses_id) then
      raise exception 'refus.reevaluation.reglement_inscrit' using errcode = 'check_violation';
    end if;
  else
    v_defaite := new;
  end if;
  if v_defaite.piece_id is null then
    return new;
  end if;
  if v_defaite.nature = 'reglement' then
    select p.paye_le into v_paye_le from capture.paiements p where p.id = v_defaite.paiement_id;
  end if;
  if exists (select 1 from socle.reevaluations_de_change r
              where r.piece_id in (select app.versions_de_la_piece(v_defaite.piece_id))
                and app.ecriture_vivante(r.ecriture_id)
                and (v_defaite.nature = 'piece' or v_paye_le <= r.cloture)) then
    raise exception 'refus.reevaluation.annuler_d_abord' using errcode = 'check_violation';
  end if;
  return new;
end
$function$;

revoke all on function app.une_reevaluation_tient_sa_facture() from public, anon, authenticated;

create trigger une_reevaluation_tient_sa_facture
  before insert or update of status on socle.ecritures
  for each row execute function app.une_reevaluation_tient_sa_facture();

create or replace function public.reevaluation_constater(p_piece uuid, p_cloture date, p_valeur numeric)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  r        record;
  v_piece  capture.pieces%rowtype;
  v_ecr    uuid;
  v_ecart  numeric;
  v_monte  boolean;
  v_nom    text;
begin
  select * into v_piece from capture.pieces where id = app.version_courante(p_piece) for update;
  if v_piece.id is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.peut_superviser(v_piece.tenant_id) then
    raise exception 'refus.supervision.reservee' using errcode = '42501', hint = 'supervision.role';
  end if;
  select * into r from app.reevaluation_a_la_cloture(v_piece.id);
  -- Redemander rend la même écriture.
  if r.ecriture_id is not null and r.cloture = p_cloture then
    return r.ecriture_id;
  end if;
  if r.refus is not null then
    raise exception '%', r.refus using errcode = 'check_violation';
  end if;
  -- Ce que l'écran a montré n'est plus ce que la base calcule : un cours, un règlement ont changé.
  if r.piece_id is null or r.cloture is distinct from p_cloture
     or r.valeur_apres is distinct from p_valeur then
    raise exception 'refus.reevaluation.a_relire' using errcode = 'check_violation';
  end if;

  v_ecart := r.valeur_apres - r.valeur_avant;
  -- Au débit du tiers : une créance qui monte, ou une dette qui baisse.
  v_monte := (v_ecart > 0) = (r.sens = 'facture_vente');
  select a.libelle into v_nom from ref.account_roles a
   where a.code = case when v_monte then 'GAIN_CHANGE' else 'PERTE_CHANGE' end;

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture, devise, libelle,
                               pack_version_id, status)
  values (r.tenant_id, v_piece.entity_id, v_piece.vis,
          app.journal_du_role('change.reevaluation', r.pack_version_id), r.cloture, r.vers_devise,
          'Réévaluation à la clôture · ' || trim_scale(r.montant_origine)::text || ' ' || r.devise,
          r.pack_version_id, 'proposee')
  returning id into v_ecr;
  insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code, libelle, debit, credit)
  values (r.tenant_id, v_ecr, 1, case when v_monte then r.compte_tiers else r.compte_de_change end,
          v_nom, abs(v_ecart), 0),
         (r.tenant_id, v_ecr, 2, case when v_monte then r.compte_de_change else r.compte_tiers end,
          v_nom, 0, abs(v_ecart));
  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  insert into socle.reevaluations_de_change
    (tenant_id, piece_id, cloture, devise, montant_origine, cours_id, compte_tiers,
     valeur_avant, valeur_apres, ecriture_id)
  values (r.tenant_id, r.piece_id, r.cloture, r.devise, r.montant_origine, r.cours_id, r.compte_tiers,
          r.valeur_avant, r.valeur_apres, v_ecr);
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               pack_version_id, payload)
  values (r.tenant_id, auth.uid(), 'change.reevaluation_constatee', 'socle', 'ecritures', v_ecr,
          r.pack_version_id,
          jsonb_build_object('piece_id', r.piece_id, 'cloture', r.cloture, 'cours_id', r.cours_id,
                             'avant', r.valeur_avant, 'apres', r.valeur_apres));
  return v_ecr;
end
$function$;

alter function public.reevaluation_constater(uuid, date, numeric) owner to portier;
revoke all on function public.reevaluation_constater(uuid, date, numeric) from public, anon;
grant execute on function public.reevaluation_constater(uuid, date, numeric) to authenticated;

-- Annuler inscrit l'écriture inverse au jour de la clôture : l'exercice qu'elle concerne est le même.
-- Une clôture plus récente est passée : cet exercice est clos, et la réévaluation y reste.
create or replace function public.reevaluation_annuler(p_piece uuid, p_cloture date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_piece capture.pieces%rowtype;
  v_ecr   socle.ecritures%rowtype;
  v_rev   uuid;
begin
  select * into v_piece from capture.pieces where id = app.version_courante(p_piece) for update;
  if v_piece.id is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.peut_superviser(v_piece.tenant_id) then
    raise exception 'refus.supervision.reservee' using errcode = '42501', hint = 'supervision.role';
  end if;
  select e.* into v_ecr
    from socle.reevaluations_de_change r
    join socle.ecritures e on e.id = r.ecriture_id
   where r.piece_id in (select app.versions_de_la_piece(v_piece.id)) and r.cloture = p_cloture
     and app.ecriture_vivante(r.ecriture_id);
  if v_ecr.id is null then
    raise exception 'refus.ecriture.contre_passee' using errcode = 'check_violation';
  end if;
  if p_cloture is distinct from app.derniere_cloture(v_piece.tenant_id) then
    raise exception 'refus.reevaluation.exercice_clos' using errcode = 'check_violation';
  end if;

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture, devise, libelle,
                               pack_version_id, status, reverses_id, reversal_reason_id)
  values (v_ecr.tenant_id, v_ecr.entity_id, v_ecr.vis, v_ecr.journal, v_ecr.date_ecriture, v_ecr.devise,
          'Contre-passation — ' || v_ecr.libelle, v_ecr.pack_version_id, 'proposee', v_ecr.id,
          (select m.id from ref.rejet_motifs m where m.code = 'reevaluation_annulee'))
  returning id into v_rev;
  insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code, libelle, debit, credit)
  select l.tenant_id, v_rev, l.ordinal, l.account_code, 'Contre-passation — ' || l.libelle, l.credit, l.debit
    from socle.ecriture_lignes l where l.ecriture_id = v_ecr.id;
  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_rev;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_ecr.tenant_id, auth.uid(), 'change.reevaluation_annulee', 'socle', 'ecritures', v_rev,
          jsonb_build_object('piece_id', v_piece.id, 'cloture', p_cloture, 'original', v_ecr.id));
  return v_rev;
end
$function$;

alter function public.reevaluation_annuler(uuid, date) owner to portier;
revoke all on function public.reevaluation_annuler(uuid, date) from public, anon;
grant execute on function public.reevaluation_annuler(uuid, date) to authenticated;

-- Le geste le pose lui-même : aucun écran ne le propose.
insert into ref.rejet_motifs (code, severity, requires_note, geste, preuve, usage, active, valid_from)
values ('reevaluation_annulee', 'bloquant', false, 'repondre', 'aucune', 'contre_passation', false, date '2026-01-01')
on conflict (code) do nothing;
insert into ref.labels (ns, key, locale, value) values
  ('rejet_motif', 'reevaluation_annulee', 'fr', 'Réévaluation de clôture annulée'),
  ('rejet_motif', 'reevaluation_annulee', 'en', 'Closing revaluation cancelled'),
  ('rejet_motif', 'reevaluation_annulee', 'ar', 'إلغاء إعادة التقييم عند الختم')
on conflict (ns, key, locale) do nothing;

commit;
