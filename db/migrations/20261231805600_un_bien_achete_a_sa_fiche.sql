-- Un bien acheté a sa fiche ; un lot, la sienne si la comptabilité le choisit.
--
-- NC 05, § 11 : des biens de faible valeur individuelle se regroupent, et se jugent alors sur leur
-- valeur globale. Vingt chaises sous le seuil : par défaut chacune a sa fiche, et s'amortit comme un
-- bien de faible valeur ; la comptabilité peut préférer une seule fiche, à la valeur du lot,
-- amortie sur la durée de sa catégorie. Des éléments qui ne servent qu'ensemble font un seul bien :
-- jamais une fiche chacun.
--
-- La fiche prend sa valeur dans l'écriture, jamais ailleurs : les fiches font le compte
-- d'immobilisation, au millime près.

begin;

-- --- 1. Le choix se retient avec la nature -----------------------------------------------------------

alter table capture.familles_choisies add column en_lot boolean not null default false;
comment on column capture.familles_choisies.en_lot is
  'Des biens identiques inscrits sous une seule fiche, à la valeur du lot ; faux : une fiche par bien.';

drop function public.natures_de_l_achat(uuid);
CREATE OR REPLACE FUNCTION public.natures_de_l_achat(p_piece uuid)
 RETURNS TABLE(ordinal smallint, designation text, total_ht numeric, pack_version_id uuid, famille_code text, source text, origine text, nature_libre text, pour_le_fournisseur boolean, bien jsonb, motif text, en_lot boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with lignes as (
    select a.ordinal, a.designation, a.total_ht, a.pack_version_id, a.famille_code, a.bien
      from public.piece_articles_v a where a.piece_id = p_piece
    union all
    select 0::smallint, null, null, app.pack_de_la_piece(p_piece), null, null
     where not exists (select 1 from public.piece_articles_v a where a.piece_id = p_piece)),
  jour as (select app.jour_de_la_nature(p_piece) as j)
  select l.ordinal, l.designation, l.total_ht, l.pack_version_id,
         coalesce(c.famille_code, n.famille_code, h.famille_code, r.code),
         case when c.famille_code is not null then 'personne'
              when n.famille_code is not null then 'regle'
              when h.famille_code is not null then 'habitude'
              else 'repli' end,
         c.origine, c.nature_libre, coalesce(c.pour_le_fournisseur, false), l.bien, c.motif,
         coalesce(c.en_lot, false)
    from lignes l
    cross join jour
    cross join lateral (select app.famille_de_repli(l.pack_version_id, jour.j) as code) r
    left join lateral (
      select fc.famille_code, fc.origine, fc.nature_libre, fc.pour_le_fournisseur, fc.motif,
             fc.en_lot
        from capture.familles_choisies fc
       where fc.piece_id = p_piece and fc.ordinal in (0, l.ordinal)
       order by fc.decided_at desc limit 1) d on true
    -- Un choix défait (la famille de repli, sans un mot) ne retient plus rien.
    left join lateral (
      select d.famille_code, d.origine, d.nature_libre, d.pour_le_fournisseur, d.motif, d.en_lot
       where d.famille_code is distinct from r.code or d.nature_libre is not null) c on true
    -- Pour un bien, ce qu'une personne a retenu pour ce fournisseur passe avant ce que sa valeur
    -- propose ; pour le reste, l'habitude ne parle que si aucune règle ne reconnaît la ligne.
    left join lateral (
      select x.code as famille_code
        from (select app.nature_du_fournisseur(p_piece, l.designation, true) as code
               where c.famille_code is null
                 and (l.bien is not null or coalesce(l.famille_code, r.code) is not distinct from r.code)) x
       -- Au-dessus du seuil, la charge exige son motif à chaque fois : elle ne s'hérite pas.
       where not (coalesce((l.bien ->> 'auDessus')::boolean, false)
                  and exists (select 1 from ref.charge_familles f
                               where f.pack_version_id = l.pack_version_id and f.code = x.code
                                 and f.nature_d_un_bien = 'charge'))) h on true
    left join lateral (
      select l.famille_code
       where l.famille_code is distinct from r.code and h.famille_code is null) n on true
   order by l.ordinal
$function$;
revoke all on function public.natures_de_l_achat(uuid) from public, anon;
grant execute on function public.natures_de_l_achat(uuid) to authenticated;

drop function public.charge_classer(uuid, integer, text, text, boolean, text);
CREATE OR REPLACE FUNCTION public.charge_classer(p_piece uuid, p_ordinal integer, p_famille text, p_libre text DEFAULT NULL::text, p_pour_le_fournisseur boolean DEFAULT false, p_motif text DEFAULT NULL::text, p_en_lot boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant  uuid;
  v_vis     app.vis_t;
  v_cabinet boolean;
  v_libre   text := nullif(btrim(regexp_replace(coalesce(p_libre, ''), '\s+', ' ', 'g')), '');
  v_motif   text := nullif(btrim(regexp_replace(coalesce(p_motif, ''), '\s+', ' ', 'g')), '');
  v_famille text := p_famille;
  v_charge  boolean;
  v_repli   boolean;
  v_actif   boolean;
  v_jour    date;
  v_id      uuid;
begin
  select p.tenant_id, p.vis into v_tenant, v_vis
    from capture.pieces p where p.id = p_piece for update;
  if v_tenant is null or not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = 'insufficient_privilege';
  end if;
  v_cabinet := app.prepare_le_dossier(v_tenant) and v_vis = 'partage'::app.vis_t;
  if not v_cabinet and v_tenant not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.piece' using errcode = 'insufficient_privilege';
  end if;
  if app.ecriture_prise_en_charge_lue(p_piece) is not null then
    raise exception 'refus.charge.deja_comptabilisee' using errcode = 'check_violation';
  end if;
  -- La société indique ; ce que la comptabilité a choisi ne se défait que par elle. Un choix
  -- pour toute la pièce (ordinal 0) toucherait chaque article : aucun ne doit être choisi.
  if not v_cabinet and app.livres_tenus_par_le_cabinet(v_tenant)
     and exists (
       select 1
         from (select p_ordinal as ordinal
               union
               select c.ordinal from capture.familles_choisies c
                where c.piece_id = p_piece and p_ordinal = 0) o
         cross join lateral (
           select c.origine, c.famille_code, c.nature_libre from capture.familles_choisies c
            where c.piece_id = p_piece and c.ordinal in (0, o.ordinal)
            order by c.decided_at desc limit 1) d
        where d.origine = 'cabinet'
          and not app.choix_defait(app.pack_de_la_piece(p_piece), d.famille_code, d.nature_libre)
     ) then
    raise exception 'refus.charge.classee_par_le_cabinet' using errcode = 'insufficient_privilege';
  end if;
  if p_ordinal is null or p_ordinal < 0
     or (p_ordinal > 0 and not exists (select 1 from capture.piece_articles a
                                        where a.piece_id = p_piece and a.ordinal = p_ordinal)) then
    raise exception 'refus.charge.ligne_inconnue' using errcode = 'check_violation';
  end if;
  if v_libre is not null and length(v_libre) not between 2 and 80 then
    raise exception 'refus.charge.nature_illisible' using errcode = 'check_violation';
  end if;

  v_jour := app.jour_de_la_nature(p_piece);
  if v_libre is not null then
    v_famille := app.famille_de_repli(app.pack_de_la_piece(p_piece), v_jour);
  end if;
  select f.is_fallback, coalesce(f.nature_d_un_bien = 'charge', false), f.bien is not null
    into v_repli, v_charge, v_actif
    from ref.charge_familles f
   where f.pack_version_id = app.pack_de_la_piece(p_piece)
     and f.code = v_famille
     and f.valid_from <= v_jour and (f.valid_to is null or f.valid_to > v_jour)
   limit 1;
  if v_repli is null then
    raise exception '%', app.refus_avec_valeurs('refus.charge.famille_inconnue', 'famille',
                                                coalesce(p_famille, ''))
      using errcode = 'check_violation';
  end if;

  if v_motif is not null and length(v_motif) not between 5 and 300 then
    raise exception 'refus.charge.motif_illisible' using errcode = 'check_violation';
  end if;
  -- Un bien au-dessus du seuil passe en charge avec un motif écrit, jamais sans.
  if v_charge and v_libre is null and v_motif is null and exists (
       select 1 from capture.piece_articles a
        where a.piece_id = p_piece and p_ordinal in (0, a.ordinal)
          and coalesce((app.bien_du_jugement(p_piece, a.designation) ->> 'auDessus')::boolean,
                       false)) then
    raise exception 'refus.charge.motif_exige' using errcode = 'check_violation';
  end if;

  insert into capture.familles_choisies
    (tenant_id, piece_id, ordinal, famille_code, origine, nature_libre, pour_le_fournisseur, motif,
     en_lot)
  values (v_tenant, p_piece, p_ordinal, v_famille,
          case when v_cabinet then 'cabinet' else 'societe' end, v_libre,
          v_cabinet and not v_repli and coalesce(p_pour_le_fournisseur, false),
          case when v_charge then v_motif end,
          v_actif and v_libre is null and coalesce(p_en_lot, false))
  returning id into v_id;
  return v_id;
end
$function$;
revoke all on function public.charge_classer(uuid, integer, text, text, boolean, text, boolean)
  from public, anon;
grant execute on function public.charge_classer(uuid, integer, text, text, boolean, text, boolean)
  to authenticated;

-- --- 2. La fiche se rattache à son achat ---------------------------------------------------------------

create table immo.biens_de_l_achat (
  asset_id   uuid primary key references immo.assets (id) on delete cascade,
  tenant_id  uuid not null references identity.organizations (id) on delete cascade,
  piece_id   uuid not null references capture.pieces (id) on delete cascade,
  -- Le premier article du bien dans la pièce, et le rang de la fiche.
  ordinal    smallint not null check (ordinal >= 0),
  rang       integer not null check (rang >= 1),
  created_at timestamptz not null default now(),
  unique (piece_id, ordinal, rang)
);
create index biens_de_l_achat_tenant_idx on immo.biens_de_l_achat (tenant_id);
comment on table immo.biens_de_l_achat is
  'Les fiches créées depuis une facture d''achat : chaque bien n''en a qu''une.';
alter table immo.biens_de_l_achat enable row level security;
alter table immo.biens_de_l_achat force row level security;
revoke all on table immo.biens_de_l_achat from public, anon;
grant select on table immo.biens_de_l_achat to authenticated;
grant insert on table immo.biens_de_l_achat to portier;
create policy biens_de_l_achat_sel on immo.biens_de_l_achat for select to authenticated
  using (exists (select 1 from immo.assets a
                  where a.id = asset_id and a.tenant_id = biens_de_l_achat.tenant_id));
create policy biens_de_l_achat_ins on immo.biens_de_l_achat for insert to authenticated
  with check (exists (select 1 from immo.assets a
                       where a.id = asset_id and a.tenant_id = biens_de_l_achat.tenant_id
                         and a.piece_id = biens_de_l_achat.piece_id));
create policy service_hors_perimetre on immo.biens_de_l_achat as restrictive for select
  to authenticated using ((select app.service()) is null);
create trigger service_hors_perimetre before insert or delete or update on immo.biens_de_l_achat
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus before insert or delete or update
  on immo.biens_de_l_achat
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- --- 3. Les fiches qu'un achat inscrit demande -----------------------------------------------------------

-- Un bien par désignation, un seul pour un ensemble vendu au complet. `valeur` est la part de
-- l'écriture ; nulle quand elle ne se partage pas : la fiche se crée alors à la main.
create function public.biens_de_l_achat(p_piece uuid)
 returns table (ordinal smallint, designation text, categorie_id uuid, nombre integer,
                valeur numeric, en_lot boolean, fiches integer)
 language sql
 stable
 set search_path to ''
as $function$
  with lignes as (
    select n.ordinal, n.designation, n.famille_code, n.en_lot, n.bien, c.categorie_id, c.compte,
           coalesce((n.bien ->> 'frais')::boolean, false) as frais,
           coalesce('e:' || (n.bien ->> 'ensemble'),
                    'd:' || lower(btrim(coalesce(n.designation, '')))) as cle,
           n.total_ht,
           case when n.bien ->> 'ensemble' is null
                  or coalesce((n.bien ->> 'principal')::boolean, false)
                then coalesce(a.quantity, 1) end as quantite
      from public.natures_de_l_achat(p_piece) n
     cross join lateral app.categorie_du_bien(p_piece, n.pack_version_id, n.famille_code, n.bien) c
      left join public.piece_articles_v a on a.piece_id = p_piece and a.ordinal = n.ordinal
  ),
  biens as (
    select min(l.ordinal) as ordinal,
           string_agg(distinct btrim(l.designation), ' + ') as designation,
           l.categorie_id, l.compte, bool_and(l.en_lot) as en_lot,
           case when sum(l.quantite) >= 1 and sum(l.quantite) = trunc(sum(l.quantite))
                then sum(l.quantite)::integer else 1 end as nombre,
           case when count(l.total_ht) = count(*) then sum(l.total_ht) end as poids
      from lignes l
     where not l.frais
     group by l.cle, l.categorie_id, l.compte
  ),
  livres as (
    select x.account_code as compte, sum(x.debit - x.credit)::numeric as montant, d.exposant
      from public.ecritures_v e
      join public.ecriture_lignes_v x on x.ecriture_id = e.id
      join ref.devises d on d.code = e.devise
     where e.id = app.ecriture_prise_en_charge_de(p_piece)
     group by x.account_code, d.exposant
  ),
  parts as (
    select b.*, v.montant, v.exposant,
           count(*) over (partition by b.compte) as sur_ce_compte,
           case when count(b.poids) over (partition by b.compte)
                       = count(*) over (partition by b.compte)
                then sum(b.poids) over (partition by b.compte) end as total,
           sum(b.poids) over (partition by b.compte order by b.ordinal) as jusqu_ici
      from biens b join livres v on v.compte = b.compte and v.montant > 0
  )
  select p.ordinal, p.designation, p.categorie_id, p.nombre,
         case when p.sur_ce_compte = 1 then p.montant
              when p.total > 0
                then round(p.montant * p.jusqu_ici / p.total, p.exposant)
                     - round(p.montant * (p.jusqu_ici - p.poids) / p.total, p.exposant) end,
         p.en_lot and p.nombre > 1,
         (select count(*)::integer from immo.biens_de_l_achat f
           where f.piece_id in (select app.versions_de_la_piece(p_piece)) and f.ordinal = p.ordinal)
    from parts p
   order by p.ordinal
$function$;
revoke all on function public.biens_de_l_achat(uuid) from public, anon;
grant execute on function public.biens_de_l_achat(uuid) to authenticated;

-- Les fiches d'un bien de l'achat : une par bien, ou une pour le lot. Leur somme est la part de
-- l'écriture ; la méthode et la durée sont celles de la catégorie.
create function public.immobiliser_l_achat(p_piece uuid, p_ordinal integer, p_mise_en_service date)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_piece  uuid := app.version_courante(p_piece);
  v_tenant uuid;
  v_devise text;
  v_exp    integer;
  b        record;
  c        ref.immo_categories;
  v_fiches integer;
  v_id     uuid;
begin
  if p_mise_en_service is null then
    raise exception 'refus.immo.mise_en_service' using errcode = '22023';
  end if;
  select p.tenant_id, o.currency, d.exposant into v_tenant, v_devise, v_exp
    from capture.pieces p
    join identity.organizations o on o.id = p.tenant_id
    join ref.devises d on d.code = o.currency
   where p.id = v_piece and app.piece_lisible(p.id);
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('biens:' || v_piece, 0));
  select * into b from public.biens_de_l_achat(v_piece) x where x.ordinal = p_ordinal;
  if not found or b.valeur is null then
    raise exception 'refus.immo.achat_sans_valeur' using errcode = 'check_violation';
  end if;
  if b.fiches > 0 then
    raise exception 'refus.immo.fiches_deja_creees' using errcode = 'check_violation';
  end if;
  select * into c from ref.immo_categories x where x.id = b.categorie_id;
  v_fiches := case when b.en_lot then 1 else b.nombre end;
  for i in 1 .. v_fiches loop
    v_id := public.immo_bien_creer(
      v_tenant, null, 'partage'::app.vis_t, v_piece, c.id,
      b.designation || case when v_fiches > 1 then ' ' || i || '/' || v_fiches
                            when b.nombre > 1 then ' × ' || b.nombre else '' end,
      p_mise_en_service,
      round(b.valeur * i / v_fiches, v_exp) - round(b.valeur * (i - 1) / v_fiches, v_exp),
      0, c.method, c.duree_annees, c.coefficient, v_devise, c.pack_version_id);
    insert into immo.biens_de_l_achat (asset_id, tenant_id, piece_id, ordinal, rang)
    values (v_id, v_tenant, v_piece, p_ordinal, i);
  end loop;
  return v_fiches;
end
$function$;
alter function public.immobiliser_l_achat(uuid, integer, date) owner to portier;
revoke all on function public.immobiliser_l_achat(uuid, integer, date) from public, anon;
grant execute on function public.immobiliser_l_achat(uuid, integer, date) to authenticated;

commit;
