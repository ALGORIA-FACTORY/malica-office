-- Le prorata d'un assujetti partiel se calcule en fin d'année, et se régularise en janvier.
--
-- La fiche porte un pourcentage provisoire, appliqué toute l'année ; rien ne disait le pourcentage
-- définitif, ni ce qu'il change. Code de la TVA, art. 9 :
--   II-1  : recettes taxées ou à l'exportation, TVA due ou non exigée comprise, sur ces mêmes
--           sommes augmentées des recettes exonérées ou hors du champ ;
--   III-1 : à la fin de l'année civile, le pourcentage se calcule sur l'année même ;
--   III-2 : la TVA d'un bien amortissable se régularise en janvier de l'année suivante quand le
--           pourcentage a varié de plus de cinq centièmes.
-- L'article ne dit rien des charges : leur écart est une pratique, la comptabilité choisit.
--
--   1. Ce qu'une recette fait au prorata, en base, et la classe que chaque code de taxe dit déjà.
--   2. Le calcul. Ce que les livres ne classent pas est nommé, jamais deviné : sans réponse de la
--      comptabilité, aucun pourcentage n'est rendu.
--   3. La confirmation : une écriture de janvier, et le prorata provisoire de l'année nouvelle.
--
-- La déclaration de janvier la compte : voir 20261231802110.
--
-- Le seuil et le mois restent ceux de ref.fiscal_parameters. REJEU (R11) : aucune horloge.

begin;

-- --- 1. Le référentiel ---------------------------------------------------------------------------

create table ref.recettes_du_prorata (
  code             text primary key check (code ~ '^[A-Z][A-Z_]*$'),
  ordre            smallint not null unique,
  au_numerateur    boolean not null,
  au_denominateur  boolean not null,
  -- La TVA n'est pas exigée, et compte quand même : la comptabilité dit à quel taux.
  tva_non_exigee   boolean not null,
  legal_reference  text not null check (length(btrim(legal_reference)) > 0),
  check (au_denominateur or not au_numerateur),
  check (au_numerateur or not tva_non_exigee)
);

comment on table ref.recettes_du_prorata is
  'Ce qu''une recette fait au prorata de déduction de la TVA (Code TVA, art. 9-II-1).';

alter table ref.recettes_du_prorata enable row level security;
alter table ref.recettes_du_prorata force row level security;
revoke all on table ref.recettes_du_prorata from public, anon;
grant select on table ref.recettes_du_prorata to authenticated;
create policy ref_recettes_du_prorata_sel on ref.recettes_du_prorata
  for select to authenticated using (true);

insert into ref.recettes_du_prorata
  (code, ordre, au_numerateur, au_denominateur, tva_non_exigee, legal_reference)
values
  ('TAXEE', 1, true, true, false, 'Code TVA, art. 9-II-1'),
  ('EXPORT', 2, true, true, true, 'Code TVA, art. 9-II-1'),
  ('EXONEREE', 3, false, true, false, 'Code TVA, art. 9-II-1'),
  ('HORS_CHAMP', 4, false, true, false, 'Code TVA, art. 9-II-1'),
  ('AUCUNE', 5, false, false, false, 'Code TVA, art. 9-II-1');

insert into ref.labels (ns, key, locale, value) values
  ('recette_du_prorata', 'TAXEE', 'fr', 'Soumise à la TVA'),
  ('recette_du_prorata', 'TAXEE', 'en', 'Subject to VAT'),
  ('recette_du_prorata', 'TAXEE', 'ar', 'خاضعة للأداء'),
  ('recette_du_prorata', 'EXPORT', 'fr', 'Exportation, suspension de TVA ou transport aérien international'),
  ('recette_du_prorata', 'EXPORT', 'en', 'Export, VAT suspension or international air transport'),
  ('recette_du_prorata', 'EXPORT', 'ar', 'تصدير أو توقيف العمل بالأداء أو نقل جوي دولي'),
  ('recette_du_prorata', 'EXONEREE', 'fr', 'Exonérée de TVA'),
  ('recette_du_prorata', 'EXONEREE', 'en', 'VAT exempt'),
  ('recette_du_prorata', 'EXONEREE', 'ar', 'معفاة من الأداء'),
  ('recette_du_prorata', 'HORS_CHAMP', 'fr', 'Hors du champ de la TVA'),
  ('recette_du_prorata', 'HORS_CHAMP', 'en', 'Outside the scope of VAT'),
  ('recette_du_prorata', 'HORS_CHAMP', 'ar', 'خارج ميدان تطبيق الأداء'),
  ('recette_du_prorata', 'AUCUNE', 'fr', 'N''est pas une recette'),
  ('recette_du_prorata', 'AUCUNE', 'en', 'Not a receipt'),
  ('recette_du_prorata', 'AUCUNE', 'ar', 'ليست مقبوضا');

alter table ref.tva_rates
  add column recette text references ref.recettes_du_prorata (code);
create index tva_rates_recette_fk_idx on ref.tva_rates (recette);
comment on column ref.tva_rates.recette is
  'La recette que ce code dit, pour le prorata ; nulle : la comptabilité la dit.';
update ref.tva_rates set recette = 'TAXEE' where sens <> 'achat' and rate > 0;
update ref.tva_rates set recette = 'EXPORT' where code = 'EXPORT';
update ref.tva_rates set recette = 'EXONEREE' where code = 'EXO';

insert into ref.journaux_du_role (pack_version_id, role_code, journal_code, justification)
select j.pack_version_id, 'tva.prorata', j.journal_code,
       'Régularisation annuelle du prorata de déduction (Code TVA, art. 9-III) : opération diverse.'
  from ref.journaux_du_role j
 where j.role_code = 'change.reevaluation';

-- Le geste le pose lui-même : aucun écran ne le propose.
insert into ref.rejet_motifs (code, severity, requires_note, geste, preuve, usage, active, valid_from)
values ('prorata_annule', 'bloquant', false, 'repondre', 'aucune', 'contre_passation', false,
        date '2026-01-01');
insert into ref.labels (ns, key, locale, value) values
  ('rejet_motif', 'prorata_annule', 'fr', 'Régularisation du prorata annulée'),
  ('rejet_motif', 'prorata_annule', 'en', 'Pro rata adjustment cancelled'),
  ('rejet_motif', 'prorata_annule', 'ar', 'إلغاء تسوية نسبة الطرح');

-- --- 2. Ce que la comptabilité a confirmé ----------------------------------------------------------

create table schedule.proratas_de_l_annee (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references identity.organizations (id) on delete cascade,
  annee       smallint not null,
  prorata     numeric(5,2) not null check (prorata between 0 and 100),
  -- Ce qui a été dit des recettes que les livres ne classent pas, et tout le calcul confirmé.
  reponses    jsonb not null check (jsonb_typeof(reponses) = 'object'),
  calcul      jsonb not null check (jsonb_typeof(calcul) = 'object'),
  -- La régularisation inscrite ; nulle : rien à régulariser.
  ecriture_id uuid references socle.ecritures (id) on delete cascade,
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index proratas_de_l_annee_tenant_idx on schedule.proratas_de_l_annee (tenant_id, annee, created_at);
create unique index proratas_de_l_annee_ecriture_idx on schedule.proratas_de_l_annee (ecriture_id);

comment on table schedule.proratas_de_l_annee is
  'Le prorata définitif d''une année, confirmé par la comptabilité (Code TVA, art. 9-III). Le '
  'dernier fait foi tant que son écriture vit ; rien ne se réécrit.';

alter table schedule.proratas_de_l_annee enable row level security;
alter table schedule.proratas_de_l_annee force row level security;
revoke all on table schedule.proratas_de_l_annee from public, anon;
grant select on table schedule.proratas_de_l_annee to authenticated;
grant insert on table schedule.proratas_de_l_annee to portier;
create policy proratas_de_l_annee_sel on schedule.proratas_de_l_annee for select to authenticated
  using (tenant_id in (select app.mes_dossiers_sans_cabinet())
         or tenant_id in (select app.engaged_orgs()));
create policy proratas_de_l_annee_ins on schedule.proratas_de_l_annee for insert to authenticated
  with check (created_by = (select auth.uid()) and app.peut_superviser(tenant_id));
create policy service_hors_perimetre on schedule.proratas_de_l_annee as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger proratas_de_l_annee_ne_se_reecrivent_pas
  before update or delete on schedule.proratas_de_l_annee
  for each row execute function app.deny_mutation();
create trigger service_hors_perimetre before insert or update or delete
  on schedule.proratas_de_l_annee
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus before insert or update or delete
  on schedule.proratas_de_l_annee
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- Le prorata d'une année tel que la comptabilité l'a confirmé, tant que son écriture vit.
create function app.prorata_confirme(p_tenant uuid, p_annee integer)
returns setof schedule.proratas_de_l_annee
language sql
stable
security definer
set search_path = ''
as $$
  select d.*
    from (select x.* from schedule.proratas_de_l_annee x
           where x.tenant_id = p_tenant and x.annee = p_annee
             and (p_tenant in (select app.mes_dossiers_sans_cabinet())
                  or p_tenant in (select app.engaged_orgs()))
           order by x.created_at desc limit 1) d
   where d.ecriture_id is null or app.ecriture_vivante(d.ecriture_id)
$$;
comment on function app.prorata_confirme(uuid, integer) is
  'Le prorata définitif d''une année, confirmé et toujours en vigueur ; aucune ligne : à confirmer.';
revoke all on function app.prorata_confirme(uuid, integer) from public, anon;
grant execute on function app.prorata_confirme(uuid, integer) to authenticated;

-- Une régularisation ne se compte pas comme un achat de son année.
create function app.est_une_regularisation_du_prorata(p_ecriture uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from schedule.proratas_de_l_annee x where x.ecriture_id = p_ecriture)
$$;
revoke all on function app.est_une_regularisation_du_prorata(uuid) from public, anon, authenticated;

-- --- 3. Le calcul ----------------------------------------------------------------------------------

-- Les écritures vivantes d'une année, une ligne par ligne, avec ce que chacune fait à la TVA.
create function app.lignes_de_l_annee_de_tva(p_tenant uuid, p_annee integer)
returns table (ecriture_id uuid, ordinal smallint, account_code text, tax_code text,
               montant numeric, genre text, immobilisation boolean, prorata numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_tenant not in (select app.engaged_orgs())
     and p_tenant not in (select app.mes_dossiers_sans_cabinet()) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;
  return query
  with e as materialized (
    select x.id, x.date_ecriture, x.pack_version_id,
           (select f.prorata_tva from identity.fiches_fiscales f
             where f.tenant_id = p_tenant and f.regime_tva = 'partiel'
               and f.valid_from <= x.date_ecriture
               and (f.valid_to is null or f.valid_to > x.date_ecriture)) as prorata
      from socle.ecritures x
     where x.tenant_id = p_tenant and x.status = 'booked'
       and x.date_ecriture >= make_date(p_annee, 1, 1)
       and x.date_ecriture < make_date(p_annee + 1, 1, 1)
       and app.ecriture_vivante(x.id)
       and not app.est_une_regularisation_du_prorata(x.id)
  ),
  packs as materialized (select distinct e.pack_version_id as pack from e),
  roles as materialized (
    select k.pack, r.genre, r.immobilisation, c.compte
      from packs k
      cross join (values ('TVA_COLLECTEE', 'collectee', false), ('TVA_DEDUCTIBLE', 'deductible', false),
                         ('TVA_DEDUCTIBLE_AUTRES_BIENS', 'deductible', false),
                         ('TVA_DEDUCTIBLE_IMMOBILISATIONS', 'deductible', true),
                         ('TVA_A_PAYER', 'liquidation', false),
                         ('TVA_CREDIT_A_REPORTER', 'liquidation', false),
                         ('TVA_A_REGULARISER', 'autre', false), ('TVA_RETENUE_SUBIE', 'autre', false),
                         ('TVA_RETENUE_OPEREE', 'autre', false)) r(role, genre, immobilisation)
      cross join lateral app.comptes_du_role(p_tenant, r.role, k.pack, null) c(compte)
     where c.compte is not null
  ),
  brutes as materialized (
    select l.ecriture_id, l.ordinal, l.account_code, l.tax_code,
           l.debit::numeric - l.credit::numeric as solde, e.pack_version_id as pack, e.prorata
      from e join socle.ecriture_lignes l on l.ecriture_id = e.id
  ),
  -- Ce qu'un compte est, au jour où l'année se régularise.
  comptes as materialized (
    select c.pack, c.account_code, coalesce(r.genre,
             case when n.immobilisation then 'achat'
                  when n.nature = 'base' and k.nature = 'charge' then 'achat'
                  when n.nature = 'base' and k.nature = 'produit' then 'recette'
                  else 'autre' end) as genre,
           case when r.genre is null then n.immobilisation else r.immobilisation end as immobilisation
      from (select distinct b.pack, b.account_code from brutes b) c
      -- Le compte le plus précis l'emporte : un crédit à reporter n'est pas une TVA déductible.
      left join lateral (
        select x.genre, x.immobilisation from roles x
         where x.pack = c.pack and c.account_code like x.compte || '%'
         order by length(x.compte) desc, x.genre limit 1) r on true
      cross join lateral app.nature_des_comptes(
        app.cabinet_du_parametrage(p_tenant), p_tenant, c.pack,
        (select min(a.document_kind) from ref.account_mappings a
           join ref.role_bindings b on b.pack_version_id = a.pack_version_id
            and b.account_code = a.vat_account and b.role_code = 'TVA_DEDUCTIBLE'
          where a.pack_version_id = c.pack), make_date(p_annee + 1, 1, 1),
        array[c.account_code]) n
      left join lateral (
        select x.nature from ref.account_classes x
         where x.pack_version_id = c.pack and c.account_code like x.prefix || '%'
           and x.valid_from <= make_date(p_annee + 1, 1, 1)
           and (x.valid_to is null or x.valid_to >= make_date(p_annee + 1, 1, 1))
         order by length(x.prefix) desc limit 1) k on true
  ),
  rangees as materialized (
    select b.*, c.genre, c.immobilisation
      from brutes b join comptes c on c.pack = b.pack and c.account_code = b.account_code
  ),
  -- Liquider ou payer une déclaration déplace une TVA déjà comptée.
  liquidations as (select distinct r.ecriture_id from rangees r where r.genre = 'liquidation')
  select r.ecriture_id, r.ordinal, r.account_code,
         -- Une ligne sans taux suit le seul de son écriture ; plusieurs : personne ne le devine.
         coalesce(r.tax_code,
           (select min(o.tax_code) from rangees o
             where o.ecriture_id = r.ecriture_id and o.tax_code is not null
               and o.genre in ('recette', 'collectee') = r.genre in ('recette', 'collectee')
               and o.genre in ('recette', 'collectee', 'achat', 'deductible')
            having count(distinct o.tax_code) = 1)),
         case when r.genre in ('recette', 'collectee') then -r.solde else r.solde end,
         r.genre, r.immobilisation, r.prorata
    from rangees r
   where r.genre in ('recette', 'collectee', 'achat', 'deductible')
     and r.ecriture_id not in (select x.ecriture_id from liquidations x);
end
$$;
comment on function app.lignes_de_l_annee_de_tva(uuid, integer) is
  'Les recettes, les achats et la TVA inscrits d''une année, au taux de leur écriture, avec le '
  'prorata provisoire de la fiche à leur date.';
revoke all on function app.lignes_de_l_annee_de_tva(uuid, integer) from public, anon;
grant execute on function app.lignes_de_l_annee_de_tva(uuid, integer) to authenticated;

-- Le calcul entier, tel que l'écran le montre et que la confirmation le refait.
create function app.prorata_de_l_annee(p_tenant uuid, p_annee integer, p_reponses jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_reponses jsonb := coalesce(p_reponses, '{}'::jsonb);
  v_societe  record;
  v_mois     integer;
  v_seuil    numeric;
  v_janvier  date;
  v_pack     uuid;
  v_recettes jsonb;
  v_num      numeric;
  v_den      numeric;
  v_a_dire   integer;
  v_prorata  numeric;
  v_achats   jsonb;
  v_a_part   jsonb;
begin
  -- La même règle que le prorata confirmé : qui tient les livres de cette société.
  if not (p_tenant in (select app.mes_dossiers_sans_cabinet())
          or p_tenant in (select app.engaged_orgs())) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;
  if jsonb_typeof(v_reponses) <> 'object' then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  select o.jurisdiction, o.currency, d.exposant::integer as exposant into v_societe
    from identity.organizations o join ref.devises d on d.code = o.currency
   where o.id = p_tenant;
  -- La règle est celle du jour où l'année se régularise.
  select max(p.valeur_num) filter (where p.code = 'prorata_regularisation_date')::integer,
         max(p.valeur_num) filter (where p.code = 'prorata_regularisation_seuil')
    into v_mois, v_seuil
    from ref.fiscal_parameters p
   where p.jurisdiction = v_societe.jurisdiction and p.confiance = 'confirme'
     and p.valid_from <= make_date(p_annee + 1, 1, 1)
     and (p.valid_to is null or p.valid_to > make_date(p_annee + 1, 1, 1));
  if v_mois is null or v_seuil is null then
    raise exception '%', app.refus_avec_valeurs(
      'refus.referentiel.incomplet', 'manque', 'prorata_regularisation') using errcode = '22023';
  end if;
  v_janvier := make_date(p_annee + 1, v_mois, 1);
  v_pack := app.pack_du_dossier(p_tenant, v_janvier);

  -- Les recettes, par code de taxe ; sans code, par compte.
  with l as materialized (
    select x.* from app.lignes_de_l_annee_de_tva(p_tenant, p_annee) x
     where x.genre in ('recette', 'collectee')
  ),
  g as (
    select l.tax_code as code, case when l.tax_code is null then l.account_code end as compte,
           sum(l.montant) filter (where l.genre = 'recette') as ht,
           sum(l.montant) filter (where l.genre = 'collectee') as tva
      from l
     -- Une TVA collectée sans produit n'est pas une recette.
     where exists (select 1 from l r where r.ecriture_id = l.ecriture_id and r.genre = 'recette')
     group by 1, 2
  ),
  c as (
    select g.code, g.compte, coalesce(g.ht, 0) as ht, coalesce(g.tva, 0) as tva,
           case when g.code is not null then 'code:' || g.code else 'compte:' || g.compte end as cle,
           t.recette as dite
      from g
      left join ref.tva_rates t on t.pack_version_id = v_pack and t.code = g.code
       and t.valid_from <= v_janvier and (t.valid_to is null or t.valid_to >= v_janvier)
     where coalesce(g.ht, 0) <> 0 or coalesce(g.tva, 0) <> 0
  ),
  r as (
    -- Le code dit la recette ; la comptabilité répond pour les autres, et pour le taux d'une vente
    -- sans TVA exigée.
    select c.*, coalesce(q.code, d.code) as recette,
           coalesce(q.au_numerateur, d.au_numerateur) as au_numerateur,
           coalesce(q.au_denominateur, d.au_denominateur) as au_denominateur,
           coalesce(q.tva_non_exigee, d.tva_non_exigee) as tva_non_exigee,
           d.code is null or d.tva_non_exigee as demandee,
           x.code as taux_code, x.rate as taux
      from c
      left join ref.recettes_du_prorata d on d.code = c.dite
      left join ref.recettes_du_prorata q on (d.code is null or d.tva_non_exigee)
       and q.code = v_reponses -> c.cle ->> 'recette'
      left join ref.tva_rates x on x.pack_version_id = v_pack and x.rate > 0
       and x.code = v_reponses -> c.cle ->> 'taux'
       and x.valid_from <= v_janvier and (x.valid_to is null or x.valid_to >= v_janvier)
  ),
  s as (
    select r.*, r.recette is null or (r.tva_non_exigee and r.taux is null) as a_dire,
           case when r.tva_non_exigee
                then app.arrondi_au_pair(r.ht * r.taux, v_societe.exposant) else 0 end as ajoutee
      from r
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'cle', s.cle, 'code', s.code, 'compte', s.compte,
           'libelle', case when s.code is null
                           then (select a.label from ref.accounts a
                                  where a.pack_version_id = v_pack and s.compte like a.account_code || '%'
                                  order by length(a.account_code) desc limit 1) end,
           'ht', round(s.ht, v_societe.exposant)::text, 'tva', round(s.tva, v_societe.exposant)::text,
           'demandee', s.demandee, 'aDire', s.a_dire, 'recette', s.recette,
           'taux', case when s.tva_non_exigee then s.taux_code end,
           'tvaNonExigee', case when s.tva_non_exigee
                                then round(s.ajoutee, v_societe.exposant)::text end,
           'numerateur', case when not s.a_dire then
             round(case when s.au_numerateur then s.ht + s.tva + s.ajoutee else 0 end,
                   v_societe.exposant)::text end,
           'denominateur', case when not s.a_dire then
             round(case when s.au_denominateur then s.ht + s.tva + s.ajoutee else 0 end,
                   v_societe.exposant)::text end)
           order by s.demandee, s.code nulls last, s.compte), '[]'::jsonb),
         coalesce(sum(s.ht + s.tva + s.ajoutee) filter (where s.au_numerateur), 0),
         coalesce(sum(s.ht + s.tva + s.ajoutee) filter (where s.au_denominateur), 0),
         count(*) filter (where s.a_dire)
    into v_recettes, v_num, v_den, v_a_dire
    from s;

  if v_a_dire = 0 and v_den > 0 and v_num >= 0 then
    v_prorata := round(100 * v_num / v_den, 2);
  end if;

  -- La TVA des achats d'une période au prorata : déduite, et gardée au coût pour la part qui ne l'est
  -- pas. Le bien amortissable suit une règle, la charge une autre.
  with l as materialized (
    select x.* from app.lignes_de_l_annee_de_tva(p_tenant, p_annee) x
     where x.genre in ('achat', 'deductible') and x.prorata is not null
  ),
  faits as materialized (
    select f.ecriture_id, f.ordinal, f.code_lu
      from app.tva_au_cout_des_ecritures(array(select distinct l.ecriture_id from l)) f
      join ref.motifs_de_tva_non_deductible m on m.code = f.motif and m.part_du_prorata
  ),
  au_cout as (
    select l.ecriture_id, l.prorata, f.code_lu as code, l.immobilisation,
           sum(l.montant) as deduite_non
      from l join faits f on f.ecriture_id = l.ecriture_id and f.ordinal = l.ordinal
     group by 1, 2, 3, 4
  ),
  -- Le poids de chaque nature dans une TVA déduite d'un bloc : sa base au même taux.
  bases as (
    select l.ecriture_id, l.tax_code as code, sum(l.montant) as base,
           sum(l.montant) filter (where l.immobilisation) as immobilisee
      from l
     where l.genre = 'achat'
       and not exists (select 1 from faits f where f.ecriture_id = l.ecriture_id
                                               and f.ordinal = l.ordinal)
     group by 1, 2
  ),
  deduite as (
    select l.ecriture_id, l.prorata, l.tax_code as code, sum(l.montant) as montant,
           sum(l.montant) filter (where l.immobilisation) as au_compte_des_biens
      from l where l.genre = 'deductible'
     group by 1, 2, 3
  ),
  partagee as (
    select d.*, case
             when d.au_compte_des_biens is not null then d.au_compte_des_biens
             when coalesce(b.immobilisee, 0) = 0 then 0
             when b.immobilisee = b.base then d.montant
             else app.arrondi_au_pair(d.montant * b.immobilisee / b.base, v_societe.exposant)
           end as des_biens
      from deduite d
      left join bases b on b.ecriture_id = d.ecriture_id and b.code is not distinct from d.code
  ),
  parts as (
    select a.ecriture_id, a.prorata, a.code, a.immobilisation, 0::numeric as deduite,
           a.deduite_non as au_cout
      from au_cout a
    union all
    select p.ecriture_id, p.prorata, p.code, x.immobilisation, x.montant, 0
      from partagee p
      cross join lateral (values (true, p.des_biens), (false, p.montant - p.des_biens))
        x(immobilisation, montant)
     where x.montant <> 0
  ),
  -- Hors du prorata : une TVA déduite en entier quand la fiche en déduit moins, ou sans taux.
  triees as (
    select p.*,
           case when p.code is null then 'sans_taux'
                when p.prorata < 100
                 and not exists (select 1 from au_cout a where a.ecriture_id = p.ecriture_id)
                  then 'en_entier' end as a_part
      from parts p
  ),
  cumul as (
    select t.immobilisation, t.prorata, t.code, sum(t.deduite) as deduite,
           sum(t.deduite + t.au_cout) as supportee
      from triees t where t.a_part is null
     group by 1, 2, 3
    having sum(t.deduite + t.au_cout) <> 0
  ),
  regles as (
    select c.*, d.due, d.due - c.deduite as ecart,
           -- Une charge n'a pas de seuil ; un bien ne bouge qu'au-delà des cinq centièmes.
           not c.immobilisation or abs(v_prorata - c.prorata) > v_seuil * 100 as regularisable
      from cumul c
      cross join lateral (
        select case when v_prorata is null then null
                    when v_prorata = c.prorata then c.deduite
                    else app.arrondi_au_pair(c.supportee * v_prorata / 100, v_societe.exposant)
               end as due) d
  )
  select coalesce((select jsonb_agg(jsonb_build_object(
             'biens', r.immobilisation, 'provisoire', r.prorata::text, 'code', r.code,
             'supportee', round(r.supportee, v_societe.exposant)::text,
             'deduite', round(r.deduite, v_societe.exposant)::text,
             'due', round(r.due, v_societe.exposant)::text,
             'ecart', round(r.ecart, v_societe.exposant)::text,
             'regularisable', case when v_prorata is not null then r.regularisable end)
             order by r.immobilisation desc, r.prorata, r.code) from regles r), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object(
             'raison', t.a_part, 'ecritures', t.n, 'tva', round(t.tva, v_societe.exposant)::text)
             order by t.a_part)
             from (select y.a_part, count(distinct y.ecriture_id) as n, sum(y.deduite) as tva
                     from triees y where y.a_part is not null group by y.a_part) t), '[]'::jsonb)
    into v_achats, v_a_part;

  return jsonb_build_object(
    'annee', p_annee, 'devise', v_societe.currency, 'decimales', v_societe.exposant,
    'provisoires', coalesce((
      select jsonb_agg(f.prorata_tva::text order by f.valid_from)
        from identity.fiches_fiscales f
       where f.tenant_id = p_tenant and f.regime_tva = 'partiel' and f.prorata_tva is not null
         and f.valid_from < make_date(p_annee + 1, 1, 1)
         and (f.valid_to is null or f.valid_to > make_date(p_annee, 1, 1))), '[]'::jsonb),
    'recettes', v_recettes,
    'aDire', v_a_dire,
    'numerateur', case when v_a_dire = 0 then round(v_num, v_societe.exposant)::text end,
    'denominateur', case when v_a_dire = 0 then round(v_den, v_societe.exposant)::text end,
    'prorata', v_prorata::text,
    'seuil', trim_scale(v_seuil * 100)::text,
    'achats', v_achats,
    'aPart', v_a_part,
    'ventesNonInscrites', (
      select count(*) from public.pieces_v p
       cross join lateral app.tva_piece(p.id) v
       where p.tenant_id = p_tenant and p.remplacee_par is null and p.archivee_le is null
         and p.created_at >= make_date(p_annee, 1, 1)
         and v.vente and extract(year from v.jour) = p_annee
         and not exists (select 1 from socle.ecritures w
                          where w.piece_id = p.id and w.nature = 'piece'
                            and app.ecriture_vivante(w.id))),
    'regularisation', v_janvier);
end
$$;
comment on function app.prorata_de_l_annee(uuid, integer, jsonb) is
  'Le prorata définitif d''une année civile et ce qu''il change (Code TVA, art. 9-II et 9-III). Les '
  'réponses classent les recettes que les livres ne disent pas ; sans elles, aucun pourcentage.';
revoke all on function app.prorata_de_l_annee(uuid, integer, jsonb) from public, anon;
grant execute on function app.prorata_de_l_annee(uuid, integer, jsonb) to authenticated;

-- Les lignes de la régularisation. Un complément se déduit, un excédent se reverse ; la contrepartie
-- va au compte des taxes non récupérables, qu'aucune ligne de coût ne peut plus recevoir.
create function app.ecriture_du_prorata(p_tenant uuid, p_calcul jsonb, p_charges boolean,
                                        p_biens boolean)
returns table (ordinal smallint, compte text, code text, biens boolean, debit numeric, credit numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_pack uuid;
begin
  if not (p_tenant in (select app.mes_dossiers_sans_cabinet())
          or p_tenant in (select app.engaged_orgs())) then
    return;
  end if;
  v_pack := app.pack_du_dossier(p_tenant, (p_calcul ->> 'regularisation')::date);
  return query
  with a as (
    select (x ->> 'biens')::boolean as biens, x ->> 'code' as code, sum((x ->> 'ecart')::numeric) as ecart
      from jsonb_array_elements(p_calcul -> 'achats') x
     where (x ->> 'regularisable')::boolean
       and case when (x ->> 'biens')::boolean then p_biens else p_charges end
     group by 1, 2
    having sum((x ->> 'ecart')::numeric) <> 0
  ),
  l as (
    select a.biens, 1 as rang, a.code, a.ecart as solde,
           app.compte_du_role(p_tenant, case when a.biens then 'TVA_DEDUCTIBLE_IMMOBILISATIONS'
                                             else 'TVA_DEDUCTIBLE_AUTRES_BIENS' end, v_pack) as compte
      from a
    union all
    select a.biens, 2, null, -sum(a.ecart),
           app.compte_du_role(p_tenant, 'TVA_NON_RECUPERABLE_CHARGE', v_pack)
      from a group by a.biens having sum(a.ecart) <> 0
  )
  select (row_number() over (order by l.biens desc, l.rang, l.code))::smallint, l.compte, l.code,
         l.biens, greatest(l.solde, 0), greatest(-l.solde, 0)
    from l;
end
$$;
comment on function app.ecriture_du_prorata(uuid, jsonb, boolean, boolean) is
  'L''écriture de régularisation que donne un calcul du prorata, pour les charges, les biens '
  'amortissables, ou les deux.';
revoke all on function app.ecriture_du_prorata(uuid, jsonb, boolean, boolean) from public, anon;
grant execute on function app.ecriture_du_prorata(uuid, jsonb, boolean, boolean) to authenticated;

-- --- 4. Les gestes de la comptabilité ----------------------------------------------------------------

create function public.prorata_confirmer(
  p_tenant uuid, p_annee integer, p_reponses jsonb,
  p_prorata numeric, p_ecarts jsonb, p_charges boolean, p_biens boolean, p_reporter boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_calcul  jsonb;
  v_janvier date;
  v_jour    date;
  v_pack    uuid;
  v_nom     text := 'Régularisation du prorata de TVA ' || p_annee::text;
  v_ecr     uuid;
  v_id      uuid;
  v_fiche   identity.fiches_fiscales%rowtype;
begin
  if not app.peut_superviser(p_tenant) then
    raise exception 'refus.supervision.reservee' using errcode = '42501', hint = 'supervision.role';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tva.prorata:' || p_tenant::text, 0));
  if exists (select 1 from app.prorata_confirme(p_tenant, p_annee) c where c.ecriture_id is not null) then
    raise exception 'refus.prorata.deja' using errcode = 'unique_violation';
  end if;
  v_calcul := app.prorata_de_l_annee(p_tenant, p_annee, p_reponses);
  v_janvier := (v_calcul ->> 'regularisation')::date;
  v_jour := public.jour_du_dossier(p_tenant);
  if v_jour < v_janvier then
    raise exception '%', app.refus_avec_valeurs('refus.prorata.trop_tot',
      'date', to_char(v_janvier, 'DD/MM/YYYY')) using errcode = '22023';
  end if;
  if v_calcul ->> 'prorata' is null then
    raise exception 'refus.prorata.a_dire' using errcode = '22023';
  end if;
  -- Ce que l'écran a montré n'est plus ce que la base calcule.
  if (v_calcul ->> 'prorata')::numeric is distinct from p_prorata
     or p_ecarts is distinct from v_calcul -> 'achats' then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;

  v_pack := app.pack_du_dossier(p_tenant, v_janvier);
  if exists (select 1 from app.ecriture_du_prorata(p_tenant, v_calcul, p_charges, p_biens)) then
    insert into socle.ecritures (tenant_id, vis, journal, date_ecriture, devise, libelle,
                                 pack_version_id, status)
    values (p_tenant, 'partage', app.journal_du_role('tva.prorata', v_pack),
            least((v_janvier + interval '1 month - 1 day')::date, v_jour), v_calcul ->> 'devise',
            v_nom, v_pack, 'proposee')
    returning id into v_ecr;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code, libelle,
                                       debit, credit, tax_code)
    select p_tenant, v_ecr, l.ordinal, l.compte,
           v_nom || case when l.biens then ' — biens amortissables' else ' — charges' end,
           l.debit, l.credit, l.code
      from app.ecriture_du_prorata(p_tenant, v_calcul, p_charges, p_biens) l;
  end if;
  insert into schedule.proratas_de_l_annee (tenant_id, annee, prorata, reponses, calcul, ecriture_id)
  values (p_tenant, p_annee, p_prorata, coalesce(p_reponses, '{}'::jsonb), v_calcul, v_ecr)
  returning id into v_id;
  -- Après la régularisation : inscrite, l'écriture est déjà reconnue comme telle.
  if v_ecr is not null then
    update socle.ecritures
       set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
     where id = v_ecr;
  end if;

  -- Le prorata définitif est le provisoire de l'année nouvelle ; la fiche garde ses versions.
  if p_reporter then
    select * into v_fiche from identity.fiches_fiscales f
     where f.tenant_id = p_tenant and f.valid_to is null
     order by f.valid_from desc limit 1;
    if v_fiche.regime_tva is distinct from 'partiel' then
      raise exception 'refus.fiche.prorata_sans_partiel' using errcode = '22023';
    end if;
    if v_fiche.prorata_tva is distinct from p_prorata then
      perform public.fiche_fiscale_etablir(
        p_tenant, jsonb_build_object('prorata_tva', p_prorata), 'saisie', null,
        greatest(make_date(p_annee + 1, 1, 1), v_fiche.valid_from));
    end if;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               pack_version_id, payload)
  values (p_tenant, auth.uid(), 'tva.prorata_confirme', 'schedule', 'proratas_de_l_annee', v_id,
          v_pack, jsonb_build_object('annee', p_annee, 'prorata', p_prorata, 'ecriture_id', v_ecr,
                                     'charges', p_charges, 'biens', p_biens,
                                     'reporte', p_reporter));
  return v_id;
end
$$;
alter function public.prorata_confirmer(uuid, integer, jsonb, numeric, jsonb, boolean, boolean, boolean)
  owner to portier;
revoke all on function public.prorata_confirmer(uuid, integer, jsonb, numeric, jsonb, boolean, boolean, boolean)
  from public, anon;
grant execute on function public.prorata_confirmer(uuid, integer, jsonb, numeric, jsonb, boolean, boolean, boolean)
  to authenticated;

create function public.prorata_annuler(p_tenant uuid, p_annee integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ecr uuid;
begin
  select c.ecriture_id into v_ecr from app.prorata_confirme(p_tenant, p_annee) c;
  if v_ecr is null then
    raise exception 'refus.ecriture.contre_passee' using errcode = 'check_violation';
  end if;
  return public.socle_ecriture_contre_passer(
    v_ecr, (select m.id from ref.rejet_motifs m where m.code = 'prorata_annule'));
end
$$;
alter function public.prorata_annuler(uuid, integer) owner to portier;
revoke all on function public.prorata_annuler(uuid, integer) from public, anon;
grant execute on function public.prorata_annuler(uuid, integer) to authenticated;

commit;
