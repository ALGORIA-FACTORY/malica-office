-- La comptabilité prend la TVA d'une pièce dans une déclaration (27 décembre 2026).
--
-- Règles arrêtées par le dirigeant sur la maquette du 27 décembre 2026 :
--   * dans la revue, une case « Prendre dans la déclaration », VIDE au départ : la comptabilité
--     la coche, rien ne la propose ;
--   * un achat ne va ni avant le mois de sa facture, ni dans une déclaration déjà déposée ;
--   * une vente due dans un mois déposé s'y prend pour une rectificative ; prise ailleurs, le choix
--     est noté au nom de la personne ;
--   * la case ne déplace que la TVA, jamais la date de l'écriture ;
--   * une pièce entrée dans une déclaration déposée n'en sort plus.
--
-- Ce que ce fichier pose :
--   1. `schedule.tva_case_ouverte` : le moment où la case s'ouvre dans cette base. Une pièce
--      inscrite avant garde le mois calculé jusque-là. Hors du référentiel : c'est l'histoire de
--      cette installation, pas une règle fiscale (R11).
--   2. `schedule.tva_choix` : les choix, en ajout seul ; le dernier vaut.
--   3. `app.jour_d_imputation_tva` suit le choix : une seule règle pour tous les écrans.
--   4. `schedule.declarations_tva` et ses pièces : les montants déposés, leur version, leur écart.
--   5. Les portes `tva_de_la_piece`, `tva_prendre`, `tva_declarer`, et la vue `declarations_tva_v`.
--      Les deux qui écrivent appartiennent au portier (R6).
--   6. Le PDF reçu relit la liste : une pièce passée ailleurs entre-temps refuse le dépôt.

begin;

-- --- 1. À partir de quand ------------------------------------------------------------------------

create table schedule.tva_case_ouverte (
  seule  boolean primary key default true check (seule),
  depuis timestamptz not null default now()
);
comment on table schedule.tva_case_ouverte is
  'Le moment où la case « Prendre dans la déclaration » s''est ouverte dans cette base, posé une '
  'fois : une pièce inscrite avant garde son mois calculé.';
insert into schedule.tva_case_ouverte default values;
create trigger tva_case_ouverte_une_fois before update or delete on schedule.tva_case_ouverte
  for each row execute function app.deny_mutation();
alter table schedule.tva_case_ouverte enable row level security;
alter table schedule.tva_case_ouverte force row level security;
revoke all on table schedule.tva_case_ouverte from public, anon, authenticated;

-- --- 2. Les choix --------------------------------------------------------------------------------

create table schedule.tva_choix (
  id         uuid primary key default gen_random_uuid(),
  rang       bigint generated always as identity,
  tenant_id  uuid not null references identity.organizations (id),
  piece_id   uuid not null references capture.pieces (id),
  mois       text check (mois ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  mois_du    text not null check (mois_du ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  par        uuid not null default auth.uid(),
  par_nom    text,
  created_at timestamptz not null default now()
);
comment on table schedule.tva_choix is
  'La déclaration où la comptabilité prend la TVA d''une pièce, en ajout seul : le dernier choix '
  'vaut. Écrit par public.tva_prendre.';
comment on column schedule.tva_choix.mois is 'Le mois déclaré ; nul : la case est décochée.';
comment on column schedule.tva_choix.mois_du is 'Le mois de la pièce au moment du choix.';
create index tva_choix_piece_idx on schedule.tva_choix (piece_id, rang desc);
create index tva_choix_tenant_idx on schedule.tva_choix (tenant_id);
create trigger tva_choix_ajout_seulement before update or delete on schedule.tva_choix
  for each row execute function app.deny_mutation();
alter table schedule.tva_choix enable row level security;
alter table schedule.tva_choix force row level security;
revoke all on table schedule.tva_choix from public, anon;
grant select on table schedule.tva_choix to authenticated;
create policy tva_choix_sel on schedule.tva_choix for select to authenticated
  using ((tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()))
         and app.piece_lisible(piece_id));
grant insert on table schedule.tva_choix to portier;
create policy tva_choix_ins on schedule.tva_choix for insert to authenticated
  with check (par = (select auth.uid()) and app.prepare_le_dossier(tenant_id));
create trigger service_hors_perimetre before insert or update or delete on schedule.tva_choix
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on schedule.tva_choix as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on schedule.tva_choix
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

create or replace function app.tva_mois_pris(p_piece uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.mois from schedule.tva_choix c where c.piece_id = p_piece order by c.rang desc limit 1
$$;
comment on function app.tva_mois_pris(uuid) is
  'Le mois où la comptabilité prend la TVA de la pièce ; nul : elle ne l''a pas prise.';
revoke all on function app.tva_mois_pris(uuid) from public, anon;
grant execute on function app.tva_mois_pris(uuid) to authenticated;

-- --- 3. Le mois de TVA suit le choix -------------------------------------------------------------

-- Le calcul d'avant, à l'identique, sous son nom : la case s'y compare.
create or replace function app.jour_de_tva_calcule(p_tenant uuid, p_piece uuid, p_jour date, p_arrivee date, p_regle text)
 RETURNS TABLE(exigibilite text, jour date, reserve text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $$
declare
  v_mois     date := date_trunc('month', p_jour)::date;
  v_versions uuid[];
  v_premier  date;
  v_dernier  date;
  v_eteint   bigint;
  v_exigible date := p_jour;
  v_reserve  text;
  v_actuel   date;
begin
  -- Les encaissements (ou décaissements) d'un mois ANTÉRIEUR à la facture :
  -- les seuls qui avancent l'exigibilité d'un service.
  if p_regle in ('exigibilite_calculee', 'date_facture_alerte') then
    -- Les règlements de toutes les versions de la pièce. Une pièce qu'aucune
    -- reprise ne touche est sa seule version : la chaîne (`app.versions_de_la_piece`,
    -- près d'une milliseconde) ne se lit que pour une pièce reprise. Dans une
    -- variable : un argument qui porte une sous-requête empêcherait
    -- PostgreSQL de déplier `app.reglements_vivants`.
    v_versions := case when exists (select 1 from capture.remplacements r
                                     where r.piece_id = p_piece or r.remplacee_par = p_piece)
                       then array(select app.versions_de_la_piece(p_piece))
                       else array[p_piece] end;
    select min(r.paye_le), max(r.paye_le), sum(r.eteint_mineur)
      into v_premier, v_dernier, v_eteint
      from app.reglements_vivants(v_versions) r
     where r.paye_le < v_mois;
    if v_premier is not null then
      if date_trunc('month', v_premier) = date_trunc('month', v_dernier)
         and v_eteint >= capture.ttc_mineur(app.version_courante(p_piece)) then
        v_exigible := v_premier;
      else
        v_reserve := 'encaissement_partiel';
      end if;
    end if;
  end if;

  -- Un mois déclaré ne se réécrit pas : une pièce arrivée APRÈS la déclaration passe au jour de
  -- son arrivée. Arrivée le jour même ou avant, elle y a sa place et la garde.
  v_actuel := case when p_arrivee > app.tva_declaree_le(p_tenant, p_jour)
                   then p_arrivee else p_jour end;

  exigibilite := 'livraison';
  jour := v_actuel;
  reserve := null;
  return next;

  exigibilite := 'encaissement';
  if p_regle = 'exigibilite_calculee' then
    jour := case when v_exigible = p_jour then v_actuel
                 when p_arrivee > app.tva_declaree_le(p_tenant, v_exigible) then p_arrivee
                 else v_exigible end;
    reserve := v_reserve;
  else
    jour := v_actuel;
    reserve := case when p_regle = 'date_facture_alerte' and v_premier is not null
                    then 'exigibilite_anterieure' end;
  end if;
  return next;

  -- Indécidable : la date de la facture ; une réserve seulement quand la
  -- nature changerait le mois (un encaissement antérieur existe).
  exigibilite := null;
  jour := v_actuel;
  reserve := case when v_premier is null then null
                  when p_regle = 'exigibilite_calculee' then 'nature_indecidable'
                  when p_regle = 'date_facture_alerte' then 'exigibilite_anterieure' end;
  return next;
end
$$;
revoke all on function app.jour_de_tva_calcule(uuid, uuid, date, date, text) from public, anon;
grant execute on function app.jour_de_tva_calcule(uuid, uuid, date, date, text) to authenticated;

create or replace function app.jour_d_imputation_tva(
  p_tenant uuid, p_piece uuid, p_jour date, p_arrivee date, p_regle text)
returns table (exigibilite text, jour date, reserve text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_pris text := app.tva_mois_pris(p_piece);
begin
  if v_pris is null then
    return query select * from app.jour_de_tva_calcule(p_tenant, p_piece, p_jour, p_arrivee, p_regle);
    return;
  end if;
  -- La comptabilité a choisi la déclaration : son choix l'emporte, quelle que soit la nature.
  return query
    select h.exigibilite,
           case when to_char(p_jour, 'YYYY-MM') = v_pris then p_jour
                else to_date(v_pris || '-01', 'YYYY-MM-DD') end,
           null::text
      from (values ('livraison'), ('encaissement'), (null::text)) h(exigibilite);
end
$$;

-- --- 4. Le registre des déclarations -------------------------------------------------------------

create table schedule.declarations_tva (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references identity.organizations (id),
  echeance_id       uuid not null references schedule.echeances (id),
  depot_id          uuid not null unique references collab.documents_deposes (id),
  collectee         numeric not null,
  deductible        numeric not null,
  credit_anterieur  numeric not null check (credit_anterieur >= 0),
  calcul_collectee  numeric not null,
  calcul_deductible numeric not null,
  calcul_credit     numeric,
  motif             text check (length(motif) <= 300),
  deposee_le        date not null,
  par               uuid not null default auth.uid(),
  par_nom           text,
  created_at        timestamptz not null default now(),
  -- Un montant déposé qui s'écarte du calcul s'explique.
  check (motif is not null
         or (collectee = calcul_collectee and deductible = calcul_deductible
             and credit_anterieur = coalesce(calcul_credit, credit_anterieur)))
);
comment on table schedule.declarations_tva is
  'Les montants de TVA déposés, une ligne par dépôt, en ajout seul ; ils comptent quand le PDF est '
  'reçu (`collab.depots_recus`). Écrit par public.tva_declarer.';
comment on column schedule.declarations_tva.calcul_credit is
  'Le crédit reporté par la déclaration précédente ; nul : Malica ne la connaît pas.';
create index declarations_tva_echeance_idx on schedule.declarations_tva (echeance_id);
create index declarations_tva_tenant_idx on schedule.declarations_tva (tenant_id);

create table schedule.declarations_tva_pieces (
  declaration_id uuid not null references schedule.declarations_tva (id),
  piece_id       uuid not null references capture.pieces (id),
  tenant_id      uuid not null references identity.organizations (id),
  primary key (declaration_id, piece_id)
);
comment on table schedule.declarations_tva_pieces is
  'Les pièces d''une déclaration, figées à son dépôt. Écrit par public.tva_declarer.';
create index declarations_tva_pieces_piece_idx on schedule.declarations_tva_pieces (piece_id);
create index declarations_tva_pieces_tenant_idx on schedule.declarations_tva_pieces (tenant_id);

do $$
declare v_table text;
begin
  foreach v_table in array array['declarations_tva', 'declarations_tva_pieces'] loop
    execute format('create trigger %I before update or delete on schedule.%I
                      for each row execute function app.deny_mutation()',
                   v_table || '_ajout_seulement', v_table);
    execute format('alter table schedule.%I enable row level security', v_table);
    execute format('alter table schedule.%I force row level security', v_table);
    execute format('revoke all on table schedule.%I from public, anon', v_table);
    execute format('grant select on table schedule.%I to authenticated', v_table);
    execute format('create policy %I on schedule.%I for select to authenticated
                      using (tenant_id in (select app.member_orgs())
                             or tenant_id in (select app.engaged_orgs()))',
                   v_table || '_sel', v_table);
    execute format('create trigger service_hors_perimetre before insert or update or delete
                      on schedule.%I for each statement
                      execute function app.service_hors_perimetre()', v_table);
    execute format('create policy service_hors_perimetre on schedule.%I as restrictive
                      for select to authenticated using ((select app.service()) is null)', v_table);
    execute format('create trigger une_societe_archivee_ne_s_ecrit_plus
                      before insert or update or delete on schedule.%I
                      for each row execute function app.une_societe_archivee_ne_s_ecrit_plus()',
                   v_table);
    execute format('grant insert on table schedule.%I to portier', v_table);
    execute format('create policy %I on schedule.%I for insert to authenticated
                      with check (app.prepare_le_dossier(tenant_id))',
                   v_table || '_ins', v_table);
  end loop;
end
$$;

-- Le crédit que la dernière déclaration reçue d'un mois reporte ; nul : aucune.
create or replace function app.tva_credit_reporte(p_tenant uuid, p_mois text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, d.deductible + d.credit_anterieur - d.collectee)
    from schedule.declarations_tva d
    join schedule.echeances e on e.id = d.echeance_id
    join collab.depots_recus r on r.depot_id = d.depot_id
   where d.tenant_id = p_tenant and e.period = p_mois
     and (p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs()))
   order by r.recu_le desc, d.created_at desc
   limit 1
$$;
revoke all on function app.tva_credit_reporte(uuid, text) from public, anon;
grant execute on function app.tva_credit_reporte(uuid, text) to authenticated;

create view public.declarations_tva_v with (security_invoker = true) as
select d.id, d.tenant_id, d.echeance_id, e.period, e.due_date, p.piece_id,
       (row_number() over (partition by d.echeance_id order by r.recu_le, d.created_at))::int
         as version,
       r.recu_le = max(r.recu_le) over (partition by d.echeance_id) as derniere,
       d.collectee, d.deductible, d.credit_anterieur,
       greatest(0, d.collectee - d.deductible - d.credit_anterieur) as a_payer,
       greatest(0, d.deductible + d.credit_anterieur - d.collectee) as credit_reporte,
       d.motif, d.deposee_le, d.par_nom
  from schedule.declarations_tva d
  join schedule.echeances e on e.id = d.echeance_id
  join collab.depots_recus r on r.depot_id = d.depot_id
  join collab.documents_deposes p on p.id = d.depot_id;
comment on view public.declarations_tva_v is
  'Les déclarations de TVA dont le PDF est reçu, version par version.';
revoke all on public.declarations_tva_v from public, anon;
grant select on public.declarations_tva_v to authenticated;

-- --- 5. Les règles et les portes -----------------------------------------------------------------

-- Le moment à partir duquel les pièces d'une société attendent leur case ; nul : elle n'en a pas.
create or replace function app.tva_a_prendre_des(p_tenant uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select c.depuis
    from schedule.tva_case_ouverte c
   where exists (select 1
                   from identity.organizations s
                   join ref.fiscal_obligations o on o.jurisdiction = s.jurisdiction
                    and o.exige_assujettissement_tva and o.document_type is not null
                   join schedule.echeances e on e.tenant_id = s.id and e.kind = o.code
                  where s.id = p_tenant)
$$;
revoke all on function app.tva_a_prendre_des(uuid) from public, anon;
grant execute on function app.tva_a_prendre_des(uuid) to authenticated;

-- Les mois de TVA d'une société : leur échéance, et s'ils sont déclarés.
create or replace function app.tva_mois_de_la_societe(p_tenant uuid)
returns table (mois text, echeance date, declaree boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select e.period, min(e.due_date),
         bool_or(e.fait_le is not null
                 or exists (select 1 from schedule.declarations_tva d
                              join collab.depots_recus r on r.depot_id = d.depot_id
                             where d.echeance_id = e.id))
    from schedule.echeances e
    join identity.organizations s on s.id = e.tenant_id
   where e.tenant_id = p_tenant and e.period ~ '^\d{4}-\d{2}$'
     and exists (select 1 from ref.fiscal_obligations o
                  where o.jurisdiction = s.jurisdiction and o.code = e.kind
                    and o.exige_assujettissement_tva)
   group by e.period
$$;
revoke all on function app.tva_mois_de_la_societe(uuid) from public, anon;
grant execute on function app.tva_mois_de_la_societe(uuid) to portier;

-- Le mois de la déclaration reçue où la pièce est figée ; nul : elle est libre.
create or replace function app.tva_piece_figee(p_piece uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select e.period
    from schedule.declarations_tva_pieces x
    join schedule.declarations_tva d on d.id = x.declaration_id
    join schedule.echeances e on e.id = d.echeance_id
    join collab.depots_recus r on r.depot_id = d.depot_id
   where x.piece_id = p_piece
   order by r.recu_le desc
   limit 1
$$;
revoke all on function app.tva_piece_figee(uuid) from public, anon;
grant execute on function app.tva_piece_figee(uuid) to portier;

-- La pièce vue par la TVA : sa société, son jour, son sens. Aucune ligne : elle n'en porte pas.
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
             p.document_kind = 'facture_vente'
               or exists (select 1 from capture.avoirs_rattaches a
                            join capture.pieces f on f.id = a.facture_piece_id
                           where a.piece_id = p.id and f.document_kind = 'facture_vente') as vente
        from capture.pieces p
        join ref.document_types t on t.code = p.document_kind
       where p.id = p_piece and p.vis = 'partage' and t.issue = 'proposee' and not t.hors_tva
    ) v
$$;
revoke all on function app.tva_piece(uuid) from public, anon;
grant execute on function app.tva_piece(uuid) to portier;

create or replace function app.tva_inscrite_avant_la_case(p_piece uuid, p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from socle.ecritures e
                  where e.piece_id = p_piece and e.nature = 'piece' and app.ecriture_vivante(e.id)
                    and e.booked_at < app.tva_a_prendre_des(p_tenant))
$$;
revoke all on function app.tva_inscrite_avant_la_case(uuid, uuid) from public, anon;

create or replace function public.tva_de_la_piece(p_piece uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v        record;
  c        schedule.tva_choix;
  v_mois   text;
  v_figee  text := app.tva_piece_figee(p_piece);
  v_mois_l jsonb;
  v_defaut text;
begin
  if not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  select * into v from app.tva_piece(p_piece);
  if v.tenant_id is null or app.tva_a_prendre_des(v.tenant_id) is null then
    return null;
  end if;
  v_mois := to_char(v.jour, 'YYYY-MM');
  select * into c from schedule.tva_choix x where x.piece_id = p_piece order by x.rang desc limit 1;
  -- Inscrite avant que la case existe : le mois calculé vaut, rien à cocher.
  if c.id is null and v_figee is null and app.tva_inscrite_avant_la_case(p_piece, v.tenant_id) then
    return null;
  end if;

  with possibles as (
    select m.*, row_number() over (partition by m.declaree order by m.mois desc) as recent
      from app.tva_mois_de_la_societe(v.tenant_id) m
     where m.mois >= to_char(v.premier, 'YYYY-MM')
       and m.mois <= greatest(v_mois,
                              to_char((select plateforme.jour_de_la_plateforme()), 'YYYY-MM'))
  ), offerts as (
    -- Le mois de la pièce, celui déjà choisi, et les deux derniers encore à déclarer.
    select mois, echeance, declaree from possibles
     where mois in (v_mois, to_char(v.premier, 'YYYY-MM'), c.mois, v_figee) or (not declaree and recent <= 2)
  )
  select jsonb_agg(jsonb_build_object('mois', mois, 'echeance', echeance, 'declaree', declaree)
                   order by mois),
         -- L'échéance décide d'un achat ; une vente reste dans son mois.
         case when v.vente then max(mois) filter (where mois = v_mois)
              else coalesce(min(mois) filter (where not declaree and echeance >= v.arrivee),
                            max(mois) filter (where not declaree)) end
    into v_mois_l, v_defaut
    from offerts;

  return jsonb_build_object(
    'pris', c.mois, 'parNom', case when c.mois is not null then c.par_nom end,
    'prisLe', case when c.mois is not null then c.created_at end,
    'figee', v_figee, 'vente', v.vente, 'moisDeLaPiece', v_mois,
    'encaisseeAvant', to_char(v.premier, 'YYYY-MM') < v_mois,
    'mois', coalesce(v_mois_l, '[]'::jsonb), 'defaut', v_defaut);
end
$$;
comment on function public.tva_de_la_piece(uuid) is
  'La case « Prendre dans la déclaration » d''une pièce : son choix et les mois possibles ; nul : '
  'la pièce ou la société n''en a pas.';
revoke all on function public.tva_de_la_piece(uuid) from public, anon;
grant execute on function public.tva_de_la_piece(uuid) to authenticated;

create or replace function public.tva_prendre(p_piece uuid, p_mois text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v       record;
  m       record;
  v_mois  text;
begin
  select * into v from app.tva_piece(p_piece);
  if v.tenant_id is null or not app.prepare_le_dossier(v.tenant_id)
     or app.tva_a_prendre_des(v.tenant_id) is null then
    raise exception 'refus.tva.reserve' using errcode = '42501';
  end if;
  -- Un dépôt fige la liste : un choix ne se glisse pas pendant qu'il s'inscrit.
  perform pg_advisory_xact_lock(hashtextextended('tva:' || v.tenant_id::text, 0));
  if app.tva_piece_figee(p_piece) is not null then
    raise exception 'refus.tva.piece_declaree' using errcode = 'check_violation';
  end if;
  v_mois := to_char(v.jour, 'YYYY-MM');
  if p_mois is not null then
    select * into m from app.tva_mois_de_la_societe(v.tenant_id) x where x.mois = p_mois;
    if m.mois is null
       or p_mois > greatest(v_mois,
                            to_char((select plateforme.jour_de_la_plateforme()), 'YYYY-MM')) then
      raise exception 'refus.tva.mois' using errcode = 'check_violation';
    end if;
    if p_mois < to_char(v.premier, 'YYYY-MM') then
      raise exception 'refus.tva.avant_la_facture' using errcode = 'check_violation';
    end if;
    -- Une vente due dans un mois déposé s'y prend : une rectificative la déclarera.
    if m.declaree and not (v.vente and p_mois <= v_mois) then
      raise exception 'refus.tva.mois_declare' using errcode = 'check_violation';
    end if;
  end if;
  if exists (select 1 from schedule.tva_choix c where c.piece_id = p_piece)
     and app.tva_mois_pris(p_piece) is not distinct from p_mois then
    return;
  end if;
  insert into schedule.tva_choix (tenant_id, piece_id, mois, mois_du, par_nom)
  values (v.tenant_id, p_piece, p_mois, v_mois, app.nom_au_moment(auth.uid()));
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v.tenant_id, auth.uid(), case when p_mois is null then 'tva.retiree' else 'tva.prise' end,
          'capture', 'pieces', p_piece,
          jsonb_build_object('mois', p_mois, 'mois_du', v_mois, 'vente', v.vente));
end
$$;
comment on function public.tva_prendre(uuid, text) is
  'La comptabilité prend la TVA d''une pièce dans la déclaration d''un mois ; mois nul : elle la retire.';
revoke all on function public.tva_prendre(uuid, text) from public, anon;
grant execute on function public.tva_prendre(uuid, text) to authenticated;
alter function public.tva_prendre(uuid, text) owner to portier;

-- Parmi ces pièces inscrites, celles qui entrent dans la déclaration du mois : prises par la
-- comptabilité, ou inscrites avant que la case existe. Un achat dont la date a dépassé le mois
-- choisi attend un nouveau choix ; une pièce déjà déclarée ailleurs n'y entre pas.
create or replace function app.tva_pieces_prises(p_tenant uuid, p_mois text, p_pieces uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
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
$$;
revoke all on function app.tva_pieces_prises(uuid, text, uuid[]) from public, anon;
grant execute on function app.tva_pieces_prises(uuid, text, uuid[]) to authenticated;

-- Les pièces inscrites, jusqu'à la fin du mois dit, dont la TVA n'est prise nulle part.
create or replace function app.tva_a_cocher(p_tenant uuid, p_mois text)
returns table (piece_id uuid, libelle text, jour date, montant numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select e.piece_id, e.libelle, e.date_ecriture,
         (select sum(l.debit) from socle.ecriture_lignes l where l.ecriture_id = e.id)
    from socle.ecritures e
   where e.tenant_id = p_tenant
     and (p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs()))
     and e.nature = 'piece' and app.ecriture_vivante(e.id)
     and e.date_ecriture < to_date(p_mois || '-01', 'YYYY-MM-DD') + interval '1 month'
     and exists (select 1 from app.tva_piece(e.piece_id))
     and exists (select 1 from socle.ecriture_lignes l
                  where l.ecriture_id = e.id and l.tax_code is not null)
     and case when exists (select 1 from schedule.tva_choix c where c.piece_id = e.piece_id)
              then app.tva_mois_pris(e.piece_id) is null
                   or (app.tva_mois_pris(e.piece_id) < to_char(e.date_ecriture, 'YYYY-MM'))
              else e.booked_at >= app.tva_a_prendre_des(p_tenant) end
   order by e.date_ecriture, e.piece_id
$$;
revoke all on function app.tva_a_cocher(uuid, text) from public, anon;
grant execute on function app.tva_a_cocher(uuid, text) to authenticated;

create or replace function public.tva_declarer(
  p_piece uuid, p_montants jsonb, p_calcul jsonb, p_pieces uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d        collab.documents_deposes;
  e        schedule.echeances;
  v_exp    int;
  v_id     uuid;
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
              where coalesce(p_montants ->> k.c, '') !~ '^-?\d{1,15}(\.\d{1,6})?$') then
    raise exception 'refus.tva.montants' using errcode = 'check_violation';
  end if;
  v_m := array[(p_montants ->> 'collectee')::numeric, (p_montants ->> 'deductible')::numeric,
               (p_montants ->> 'credit')::numeric];
  if v_m[3] < 0 or exists (select 1 from unnest(v_m) x(n) where x.n <> round(x.n, v_exp)) then
    raise exception 'refus.tva.montants' using errcode = 'check_violation';
  end if;
  if length(v_motif) > 300 or v_motif is null
     and (v_m[1] <> (p_calcul ->> 'collectee')::numeric
          or v_m[2] <> (p_calcul ->> 'deductible')::numeric
          or v_m[3] <> coalesce((p_calcul ->> 'credit')::numeric, v_m[3])) then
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
    calcul_collectee, calcul_deductible, calcul_credit, motif, deposee_le, par_nom)
  values (d.tenant_id, e.id, d.id, v_m[1], v_m[2], v_m[3],
          (p_calcul ->> 'collectee')::numeric, (p_calcul ->> 'deductible')::numeric,
          (p_calcul ->> 'credit')::numeric, v_motif, v_jour, app.nom_au_moment(auth.uid()))
  returning id into v_id;
  insert into schedule.declarations_tva_pieces (declaration_id, piece_id, tenant_id)
  select distinct v_id, x, d.tenant_id from unnest(p_pieces) x;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (d.tenant_id, auth.uid(), 'tva.declaree', 'schedule', 'declarations_tva', v_id,
          jsonb_build_object('periode', e.period, 'montants', p_montants, 'calcul', p_calcul,
                             'pieces', cardinality(p_pieces)));
end
$$;
comment on function public.tva_declarer(uuid, jsonb, jsonb, uuid[]) is
  'Inscrit les montants de TVA d''un dépôt et fige ses pièces, dans la transaction du dépôt.';
revoke all on function public.tva_declarer(uuid, jsonb, jsonb, uuid[]) from public, anon;
grant execute on function public.tva_declarer(uuid, jsonb, jsonb, uuid[]) to authenticated;
alter function public.tva_declarer(uuid, jsonb, jsonb, uuid[]) owner to portier;

-- --- 6. Le PDF reçu relit la liste ---------------------------------------------------------------

-- Entre les montants inscrits et le PDF, la liste n'est pas encore figée : une pièce a pu passer
-- dans une autre déclaration. Un dépôt abandonné ne bloque ainsi personne, et la même TVA n'est
-- jamais déclarée deux fois.
create or replace function app.tva_la_liste_tient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
     <> (select count(*) from app.tva_pieces_prises(new.tenant_id, v_mois, v_pieces)) then
    raise exception 'refus.tva.liste' using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function app.tva_la_liste_tient() from public, anon;
create trigger la_liste_de_tva_tient before insert on collab.depots_recus
  for each row execute function app.tva_la_liste_tient();

-- Ce qu'une déclaration de TVA déposée laisse à revoir ; nul : rien.
--   * `rectificative` : une vente a été prise dans ce mois après son dépôt ;
--   * `credit` : le mois d'avant a été rectifié, le crédit repris n'est plus celui qu'il reporte.
create or replace function app.tva_a_revoir(p_echeance uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with derniere as (
    select e.tenant_id, e.period, d.credit_anterieur, d.calcul_credit, r.recu_le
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
    ) then 'rectificative'
    when v.recu_le is not null
     and app.tva_credit_reporte(v.tenant_id,
           to_char(to_date(v.period || '-01', 'YYYY-MM-DD') - interval '1 month', 'YYYY-MM'))
         <> coalesce(v.calcul_credit, v.credit_anterieur)
      then 'credit'
  end
  from derniere v
$$;
revoke all on function app.tva_a_revoir(uuid) from public, anon;
grant execute on function app.tva_a_revoir(uuid) to authenticated;

create or replace view public.echeances_v with (security_invoker = true) as
 SELECT e.id,
    e.tenant_id,
    e.entity_id,
    e.kind,
    e.label,
    e.period,
    e.due_date,
    e.pack_version_id,
    e.status,
    e.created_at,
    e.updated_at,
    e.fait_le,
    e.fait_par,
    COALESCE(fo.echeance_regle, op.regle) AS echeance_regle,
    fo.texte_source,
    fo.article,
    COALESCE(fo.periodicite, op.periodicite) AS periodicite,
    COALESCE(e.date_legale, e.due_date) AS date_legale,
    e.date_origine,
    e.report_motif,
    e.report_source,
    ( SELECT d.piece_id
           FROM collab.documents_deposes d
             JOIN collab.depots_recus r ON r.depot_id = d.id
          WHERE d.id IN ( SELECT x.id
                            FROM collab.documents_deposes x
                           WHERE x.echeance_id = e.id
                          UNION ALL
                          SELECT a.depot_id
                            FROM collab.depots_autres_echeances a
                           WHERE a.echeance_id = e.id)
          ORDER BY r.recu_le DESC
         LIMIT 1) AS depot_piece_id,
    fo.document_type,
    fo.grille_code,
       coalesce(fo.exige_assujettissement_tva, false) as est_tva,
       case when fo.exige_assujettissement_tva and e.status = 'fait'
            then app.tva_a_revoir(e.id) end as tva_a_revoir
   FROM schedule.echeances e
     JOIN identity.organizations o ON o.id = e.tenant_id
     LEFT JOIN ref.fiscal_obligations fo ON fo.jurisdiction = o.jurisdiction AND fo.code = e.kind AND fo.valid_from <= COALESCE(e.date_legale, e.due_date) AND (fo.valid_to IS NULL OR fo.valid_to > COALESCE(e.date_legale, e.due_date))
     LEFT JOIN collab.obligations_propres op ON e.kind ~~ 'CAB:%'::text AND op.id::text = substr(e.kind, 5);

commit;
