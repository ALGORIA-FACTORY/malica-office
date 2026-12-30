-- Les comptes de tiers se lettrent : la facture, ses avoirs et ses règlements portent le même code.
--
-- Décision du dirigeant (29 décembre 2026, maquette « Tiers ») : le code et la date de lettrage des
-- comptes fournisseurs et clients existent, et sortent à l'export (`EcritureLet`, `DateLet`).
--
--   1. `tiers.lettrages` : un lettrage, son code, son origine. `tiers.lettrage_lignes` : les lignes
--      du journal qu'il réunit. `tiers.delettrages` : ce qui l'a défait, et pourquoi. En ajout seul
--      (R7) : un code défait n'est jamais redonné.
--   2. La règle : un lettrage réunit des lignes d'UN compte, dont la somme est nulle au dernier
--      chiffre. Un règlement partiel ne se lettre donc pas : la facture reste ouverte.
--   3. Il se pose seul quand l'inscription d'une écriture solde une facture, et se défait seul quand
--      une écriture qu'il réunit est contre-passée. Ce qu'une personne a délettré ne se relettre pas
--      tout seul.
--   4. La personne qui tient les livres lettre le reste, et délettre avec un motif.
--   5. Les écritures déjà au journal sont reprises par la même règle.
--
-- REJEU (R11) : la reprise ne lettre que ce qui ne l'est pas.

begin;

-- --- 1. Les tables ----------------------------------------------------------------------------------

create table tiers.lettrages (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references identity.organizations (id) on delete cascade,
  account_code text not null check (length(btrim(account_code)) > 0),
  rang         integer not null check (rang > 0),
  code         text not null check (code ~ '^[A-Z]+$'),
  origine      text not null check (origine in ('automatique', 'manuel')),
  lettre_par   uuid references auth.users (id),
  created_at   timestamptz not null default clock_timestamp(),
  unique (tenant_id, account_code, rang),
  check ((origine = 'manuel') <= (lettre_par is not null))
);
create index lettrages_lettre_par_idx on tiers.lettrages (lettre_par);
comment on table tiers.lettrages is
  'Un lettrage d''un compte de tiers : son code (A, B… Z, AA…), propre au dossier et au compte, '
  'jamais redonné. En ajout seul (R7).';

create table tiers.lettrage_lignes (
  lettrage_id uuid not null references tiers.lettrages (id) on delete cascade,
  ligne_id    uuid not null references socle.ecriture_lignes (id) on delete cascade,
  tenant_id   uuid not null references identity.organizations (id) on delete cascade,
  primary key (lettrage_id, ligne_id)
);
create index lettrage_lignes_ligne_idx on tiers.lettrage_lignes (ligne_id);
create index lettrage_lignes_tenant_idx on tiers.lettrage_lignes (tenant_id);
comment on table tiers.lettrage_lignes is
  'Les lignes du journal qu''un lettrage réunit : un seul compte, une somme nulle. En ajout seul (R7).';

create table tiers.delettrages (
  lettrage_id  uuid primary key references tiers.lettrages (id) on delete cascade,
  tenant_id    uuid not null references identity.organizations (id) on delete cascade,
  origine      text not null check (origine in ('automatique', 'manuel')),
  motif_id     uuid not null references ref.rejet_motifs (id),
  note         text,
  ecriture_id  uuid references socle.ecritures (id) on delete cascade,
  delettre_par uuid references auth.users (id),
  created_at   timestamptz not null default clock_timestamp(),
  check ((origine = 'manuel') <= (delettre_par is not null)),
  check ((origine = 'automatique') = (ecriture_id is not null))
);
create index delettrages_tenant_idx on tiers.delettrages (tenant_id);
create index delettrages_motif_idx on tiers.delettrages (motif_id);
create index delettrages_ecriture_idx on tiers.delettrages (ecriture_id);
create index delettrages_delettre_par_idx on tiers.delettrages (delettre_par);
comment on table tiers.delettrages is
  'Un lettrage défait : par une personne, avec son motif, ou seul, par la contre-passation nommée. '
  'En ajout seul (R7).';

create trigger lettrages_ajout_seulement before update or delete on tiers.lettrages
  for each row execute function app.deny_mutation();
create trigger lettrage_lignes_ajout_seulement before update or delete on tiers.lettrage_lignes
  for each row execute function app.deny_mutation();
create trigger delettrages_ajout_seulement before update or delete on tiers.delettrages
  for each row execute function app.deny_mutation();

create trigger service_hors_perimetre before insert or update or delete on tiers.lettrages
  for each statement execute function app.service_hors_perimetre();
create trigger service_hors_perimetre before insert or update or delete on tiers.lettrage_lignes
  for each statement execute function app.service_hors_perimetre();
create trigger service_hors_perimetre before insert or update or delete on tiers.delettrages
  for each statement execute function app.service_hors_perimetre();

create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on tiers.lettrages
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on tiers.lettrage_lignes
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on tiers.delettrages
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

alter table tiers.lettrages enable row level security;
alter table tiers.lettrages force row level security;
alter table tiers.lettrage_lignes enable row level security;
alter table tiers.lettrage_lignes force row level security;
alter table tiers.delettrages enable row level security;
alter table tiers.delettrages force row level security;
revoke all on table tiers.lettrages, tiers.lettrage_lignes, tiers.delettrages from public, anon, authenticated;
grant select on table tiers.lettrages, tiers.lettrage_lignes, tiers.delettrages to authenticated;

-- Le lettrage est un acte des livres : le lisent ceux qui les tiennent ou les suivent.
create policy lettrages_sel on tiers.lettrages for select to authenticated
  using (tenant_id in (select app.engaged_orgs())
      or tenant_id in (select app.mes_dossiers_sans_cabinet()));
create policy lettrage_lignes_sel on tiers.lettrage_lignes for select to authenticated
  using (tenant_id in (select app.engaged_orgs())
      or tenant_id in (select app.mes_dossiers_sans_cabinet()));
create policy delettrages_sel on tiers.delettrages for select to authenticated
  using (tenant_id in (select app.engaged_orgs())
      or tenant_id in (select app.mes_dossiers_sans_cabinet()));
create policy service_hors_perimetre on tiers.lettrages as restrictive
  for select to authenticated using ((select app.service()) is null);
create policy service_hors_perimetre on tiers.lettrage_lignes as restrictive
  for select to authenticated using ((select app.service()) is null);
create policy service_hors_perimetre on tiers.delettrages as restrictive
  for select to authenticated using ((select app.service()) is null);

-- --- 2. Les règles ----------------------------------------------------------------------------------

create function app.code_de_lettrage(p_rang integer)
returns text
language sql
immutable strict
set search_path to ''
as $function$
  -- 1 → A, 26 → Z, 27 → AA : la base 26 sans zéro.
  with recursive r(reste, code) as (
    select p_rang, ''
    union all
    select (reste - 1) / 26, chr(65 + (reste - 1) % 26) || code from r where reste > 0
  )
  select code from r where reste = 0
$function$;
comment on function app.code_de_lettrage(integer) is
  'Le code d''un lettrage par son rang : A à Z, puis AA, AB…';

create function app.sens_du_compte_de_tiers(p_pack uuid, p_compte text)
returns text
language sql
stable security definer
set search_path to ''
as $function$
  -- Un compte de tiers est de la même famille (compte à deux chiffres) que la contrepartie des
  -- factures d'achat ou de vente du référentiel.
  select min(m.document_kind)
    from ref.account_mappings m
   where m.pack_version_id = p_pack
     and m.document_kind in ('facture_achat', 'facture_vente')
     and left(m.counterparty_account, 2) = left(p_compte, 2)
$function$;
comment on function app.sens_du_compte_de_tiers(uuid, text) is
  'facture_achat pour un compte de fournisseur, facture_vente pour un compte de client, null sinon : '
  'lu sur les contreparties du référentiel, aucun numéro écrit ici (R4).';

-- `app.est_un_avoir` et `app.facture_de_l_avoir` jugent la pièce que l'appelant lit. Le lettrage suit
-- une écriture, sans personne derrière : leur règle passe dans une fonction interne, qu'elles
-- appellent sous leur propre garde. Une seule règle, deux entrées.
create function app.la_piece_retranche(p_piece uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select exists (select 1 from capture.avoirs_rattaches r
                  where r.piece_id in (select app.versions_de_la_piece(p_piece)))
      or exists (select 1 from capture.pieces p
                   join ref.document_types t on t.code = p.document_kind
                  where p.id = app.version_courante(p_piece) and t.signe < 0)
      or exists (select 1
                   from (select a.controles from capture.analyses a
                          where a.piece_id = app.version_courante(p_piece)
                          order by a.created_at desc limit 1) j
                  cross join lateral jsonb_array_elements(j.controles) c
                  where c ->> 'code' = 'nature_piece' and c -> 'preuves' ->> 'avoir' = 'true')
$function$;
comment on function app.la_piece_retranche(uuid) is
  'La règle de `app.est_un_avoir`, sans juger qui la lit : réservée aux fonctions de la base.';
revoke all on function app.la_piece_retranche(uuid) from public, anon, authenticated;

create or replace function app.est_un_avoir(p_piece uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select app.piece_lisible(p_piece) and app.la_piece_retranche(p_piece)
$function$;

create function app.facture_que_l_avoir_corrige(p_avoir uuid)
returns uuid
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce(
    (select app.version_courante(r.facture_piece_id) from capture.avoirs_rattaches r
      where r.piece_id in (select app.versions_de_la_piece(p_avoir))
      order by r.decide_le desc, r.id desc limit 1),
    (select x.autre
       from (select app.version_courante(case when r.piece_id = b.id then r.piece_liee_id
                                              else r.piece_id end) as autre,
                    r.created_at, r.rang
               from capture.rattachements r
               join lateral (select v as id from app.versions_de_la_piece(p_avoir) v) b
                 on b.id in (r.piece_id, r.piece_liee_id)
              where r.fait = 'rattache') x
       join capture.pieces o on o.id = x.autre and o.archivee_le is null
        and o.document_kind in ('facture_achat', 'facture_vente')
      where not app.la_piece_retranche(x.autre)
        and (select d.fait from capture.dernier_fait_de_la_paire(p_avoir, x.autre) d) = 'rattache'
      order by x.created_at, x.rang limit 1))
$function$;
comment on function app.facture_que_l_avoir_corrige(uuid) is
  'La règle de `app.facture_de_l_avoir`, sans juger qui la lit : réservée aux fonctions de la base.';
revoke all on function app.facture_que_l_avoir_corrige(uuid) from public, anon, authenticated;

create or replace function app.facture_de_l_avoir(p_avoir uuid)
returns uuid
language sql
stable security definer
set search_path to ''
as $function$
  select app.facture_que_l_avoir_corrige(p_avoir) where app.piece_lisible(p_avoir)
$function$;

create function app.facture_du_dossier(p_piece uuid)
returns uuid
language sql
stable security definer
set search_path to ''
as $function$
  -- La facture que cet avoir corrige, sinon la pièce elle-même, dans sa version courante.
  select app.version_courante(coalesce(
    case when app.la_piece_retranche(p_piece) then app.facture_que_l_avoir_corrige(p_piece) end,
    p_piece))
$function$;
comment on function app.facture_du_dossier(uuid) is
  'La facture qui réunit une pièce, ses avoirs et ses règlements : ce que le lettrage solde ensemble.';

create function app.lettrage_en_cours(p_ligne uuid)
returns uuid
language sql
stable security definer
set search_path to ''
as $function$
  select g.lettrage_id from tiers.lettrage_lignes g
   where g.ligne_id = p_ligne
     and not exists (select 1 from tiers.delettrages d where d.lettrage_id = g.lettrage_id)
$function$;
comment on function app.lettrage_en_cours(uuid) is
  'Le lettrage que porte une ligne du journal aujourd''hui, ou null.';

create function app.lettrage_poser(p_tenant uuid, p_compte text, p_lignes uuid[], p_origine text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id     uuid;
  v_rang   integer;
  v_nombre integer;
  v_somme  numeric;
begin
  -- Un seul lettrage à la fois par compte d'un dossier : le code suit, une ligne n'en porte qu'un.
  perform pg_advisory_xact_lock(hashtextextended('tiers.lettrages:' || p_tenant || ':' || p_compte, 0));
  select count(*), sum(l.debit - l.credit) into v_nombre, v_somme
    from socle.ecriture_lignes l
    join socle.ecritures e on e.id = l.ecriture_id and e.status = 'booked'
   where l.id = any (p_lignes) and l.tenant_id = p_tenant and l.account_code = p_compte
     and app.lettrage_en_cours(l.id) is null;
  if v_nombre is distinct from cardinality(p_lignes) or v_nombre < 2 then
    raise exception 'refus.tiers.lignes_non_lettrables' using errcode = 'check_violation';
  end if;
  if v_somme <> 0 then
    raise exception 'refus.tiers.lettrage_non_solde' using errcode = 'check_violation';
  end if;

  select coalesce(max(g.rang), 0) + 1 into v_rang
    from tiers.lettrages g where g.tenant_id = p_tenant and g.account_code = p_compte;
  insert into tiers.lettrages (tenant_id, account_code, rang, code, origine, lettre_par)
  values (p_tenant, p_compte, v_rang, app.code_de_lettrage(v_rang), p_origine, auth.uid())
  returning id into v_id;
  insert into tiers.lettrage_lignes (lettrage_id, ligne_id, tenant_id)
  select v_id, x, p_tenant from unnest(p_lignes) x;
  return v_id;
end
$function$;
comment on function app.lettrage_poser(uuid, text, uuid[], text) is
  'Pose un lettrage : des lignes inscrites d''un même compte, libres, dont la somme est nulle.';

create function app.lettrer_la_facture(p_facture uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_pieces uuid[];
  v_g      record;
begin
  -- La facture, les avoirs qui s'y rattachent, et toutes leurs versions.
  select array(
    select v from app.versions_de_la_piece(p_facture) v
    union
    select v
      from (select r.piece_id from capture.avoirs_rattaches r
             where r.facture_piece_id in (select app.versions_de_la_piece(p_facture))
            union
            select case when r.piece_id = f then r.piece_liee_id else r.piece_id end
              from app.versions_de_la_piece(p_facture) f
              join capture.rattachements r on f in (r.piece_id, r.piece_liee_id)) a
     cross join lateral app.versions_de_la_piece(a.piece_id) v
     where app.facture_du_dossier(a.piece_id) = p_facture) into v_pieces;

  for v_g in
    select l.tenant_id, l.account_code, array_agg(l.id) as lignes
      from socle.ecritures e
      join socle.ecriture_lignes l on l.ecriture_id = e.id
     where e.piece_id = any (v_pieces) and e.status = 'booked'
       and app.sens_du_compte_de_tiers(e.pack_version_id, l.account_code) is not null
       and app.lettrage_en_cours(l.id) is null
       -- Ce qu'une personne a délettré attend sa décision.
       and not exists (select 1 from tiers.lettrage_lignes g
                         join tiers.delettrages d on d.lettrage_id = g.lettrage_id and d.origine = 'manuel'
                        where g.ligne_id = l.id)
     group by l.tenant_id, l.account_code
    having count(*) > 1 and sum(l.debit - l.credit) = 0
  loop
    perform app.lettrage_poser(v_g.tenant_id, v_g.account_code, v_g.lignes, 'automatique');
  end loop;
end
$function$;
comment on function app.lettrer_la_facture(uuid) is
  'Lettre ce qui se solde dans une facture : ses écritures, ses avoirs et ses règlements, compte par '
  'compte. Rien si le compte ne tombe pas à zéro.';

create function app.une_ecriture_inscrite_se_lettre()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_l record;
begin
  if new.status <> 'booked' or (tg_op = 'UPDATE' and old.status = 'booked') then
    return null;
  end if;

  if new.reverses_id is not null then
    -- Une écriture contre-passée ne solde plus rien : ses lettrages tombent, elle se lettre avec
    -- sa contre-passation.
    insert into tiers.delettrages (lettrage_id, tenant_id, origine, motif_id, ecriture_id, delettre_par)
    select distinct app.lettrage_en_cours(l.id), new.tenant_id, 'automatique', m.id, new.id, auth.uid()
      from socle.ecriture_lignes l
      join ref.rejet_motifs m on m.code = 'ecriture_contre_passee' and m.usage = 'delettrage'
     where l.ecriture_id = new.reverses_id and app.lettrage_en_cours(l.id) is not null;
    for v_l in
      select l.account_code, array_agg(l.id) as lignes
        from socle.ecriture_lignes l
       where l.ecriture_id in (new.id, new.reverses_id)
         and app.sens_du_compte_de_tiers(new.pack_version_id, l.account_code) is not null
       group by l.account_code
      having count(*) > 1 and sum(l.debit - l.credit) = 0
    loop
      perform app.lettrage_poser(new.tenant_id, v_l.account_code, v_l.lignes, 'automatique');
    end loop;
  end if;

  if new.piece_id is not null then
    perform app.lettrer_la_facture(app.facture_du_dossier(new.piece_id));
  end if;
  return null;
end
$function$;
comment on function app.une_ecriture_inscrite_se_lettre() is
  'À l''inscription d''une écriture : la facture qu''elle solde se lettre ; une contre-passation '
  'défait d''abord le lettrage de l''écriture qu''elle annule.';
-- Différé : l'écriture et ses lignes sont complètes, et le règlement est jugé avant d'être lettré.
create constraint trigger une_ecriture_inscrite_se_lettre
  after insert or update of status on socle.ecritures
  deferrable initially deferred
  for each row execute function app.une_ecriture_inscrite_se_lettre();

create function app.un_avoir_rattache_se_lettre()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform app.lettrer_la_facture(app.facture_du_dossier(new.piece_id));
  return null;
end
$function$;
comment on function app.un_avoir_rattache_se_lettre() is
  'Un avoir rattaché après son inscription peut solder sa facture.';
create constraint trigger un_avoir_rattache_se_lettre
  after insert on capture.avoirs_rattaches
  deferrable initially deferred
  for each row execute function app.un_avoir_rattache_se_lettre();
create constraint trigger un_avoir_rattache_se_lettre
  after insert on capture.rattachements
  deferrable initially deferred
  for each row execute function app.un_avoir_rattache_se_lettre();

revoke all on function app.code_de_lettrage(integer) from public, anon, authenticated;
revoke all on function app.sens_du_compte_de_tiers(uuid, text) from public, anon;
grant execute on function app.sens_du_compte_de_tiers(uuid, text) to authenticated;
revoke all on function app.facture_du_dossier(uuid) from public, anon, authenticated;
revoke all on function app.lettrage_en_cours(uuid) from public, anon, authenticated;
revoke all on function app.lettrage_poser(uuid, text, uuid[], text) from public, anon, authenticated;
revoke all on function app.lettrer_la_facture(uuid) from public, anon, authenticated;
revoke all on function app.une_ecriture_inscrite_se_lettre() from public, anon, authenticated;
revoke all on function app.un_avoir_rattache_se_lettre() from public, anon, authenticated;

-- --- 3. Les portes ----------------------------------------------------------------------------------

create function app.tiers_de_la_piece(p_piece uuid)
returns table (cle text, nom text)
language sql
stable security definer
set search_path to ''
as $function$
  -- Le client nommé par une personne ou lu sur la vente ; l'émetteur d'un achat.
  select coalesce(case when p.document_kind = 'facture_vente' then null else f.matricule end,
                  lower(btrim(n.nom))),
         n.nom
    from capture.pieces p
   cross join lateral app.fournisseur_de_la_piece(p.id) f
   cross join lateral (
     -- L'émetteur d'une vente est la société elle-même : jamais son propre client.
     select nullif(btrim(case when p.document_kind = 'facture_vente'
              then coalesce(app.client_dit(p.id),
                            (select cl.valeur from capture.champs_lus cl
                              where cl.id = app.champ_client_lu(p.id)))
              else app.emetteur_avant(p.id) end), '') as nom) n
   where p.id = p_piece
$function$;
comment on function app.tiers_de_la_piece(uuid) is
  'Le tiers d''une pièce : sa clé (matricule d''un fournisseur, sinon le nom réduit) et son nom.';
revoke all on function app.tiers_de_la_piece(uuid) from public, anon, authenticated;

create function public.tiers_lignes_lire(p_tenant uuid, p_sens text, p_lettrees integer)
returns table (
  ligne_id uuid, ecriture_id uuid, piece_id uuid, date_ecriture date, journal text, compte text,
  libelle text, debit numeric, credit numeric, tiers_cle text, tiers_nom text, partielle boolean,
  lettrage_id uuid, code text, lettre_le date, origine text, lettrees_en_tout bigint)
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  -- Le jour d'un lettrage est celui du dossier, à l'heure de qui tient ses livres.
  v_fuseau text;
  -- Mandat terminé : la fin de l'archive. Ce qui s'est passé après n'est pas à relire.
  v_clos_le timestamptz;
begin
  if p_tenant not in (select app.engaged_orgs())
     and p_tenant not in (select app.mes_dossiers_sans_cabinet()) then
    select max(a.clos_le) into v_clos_le from app.mes_archives() a where a.pme = p_tenant;
    if v_clos_le is null then
      raise exception 'refus.introuvable.dossier' using errcode = '42501';
    end if;
  end if;
  v_fuseau := app.fuseau_du_cabinet(coalesce(app.cabinet_du_parametrage(p_tenant), p_tenant));
  return query
    with lignes as (
      select l.id, e.id as ecriture, e.piece_id as piece, e.date_ecriture as jour, e.booked_at,
             e.journal as code_journal, l.account_code, e.libelle as dit,
             l.debit::numeric as d, l.credit::numeric as c,
             (select g.id from tiers.lettrages g
               where g.id = app.lettrage_en_cours(l.id)
                 and (v_clos_le is null or g.created_at <= v_clos_le)) as lettrage,
             case when e.piece_id is not null then app.facture_du_dossier(e.piece_id) end as facture
        from socle.ecritures e
        join socle.ecriture_lignes l on l.ecriture_id = e.id
       where e.tenant_id = p_tenant and e.status = 'booked'
         and case when v_clos_le is not null then app.ecriture_en_archive(e.id)
                  else e.vis = 'partage'::app.vis_t
                       or p_tenant in (select app.mes_dossiers_sans_cabinet()) end
         and app.sens_du_compte_de_tiers(e.pack_version_id, l.account_code) = p_sens
    ), rangees as (
      select x.*, count(*) filter (where x.lettrage is not null) over () as lettrees,
             dense_rank() over (partition by x.lettrage is null order by g.created_at desc, g.id) as recence,
             x.lettrage is null and x.facture is not null
               and sum(x.d) over (partition by x.lettrage, x.account_code, x.facture) > 0
               and sum(x.c) over (partition by x.lettrage, x.account_code, x.facture) > 0 as en_partie,
             g.code as lettre, g.origine as pose,
             (g.created_at at time zone v_fuseau)::date as pose_le
        from lignes x left join tiers.lettrages g on g.id = x.lettrage
    )
    select r.id, r.ecriture, r.piece, r.jour, r.code_journal, r.account_code, r.dit, r.d, r.c,
           t.cle, t.nom, r.en_partie, r.lettrage, r.lettre, r.pose_le, r.pose, r.lettrees
      from rangees r
      left join lateral app.tiers_de_la_piece(r.facture) t on true
     where r.lettrage is null or r.recence <= p_lettrees
     order by r.lettrage is not null, r.recence, t.nom nulls last, r.jour, r.booked_at, r.id;
end
$function$;
comment on function public.tiers_lignes_lire(uuid, text, integer) is
  'Les lignes des comptes de tiers d''un dossier : toutes celles qui restent ouvertes, et les '
  'derniers lettrages, avec le tiers, le code et la date.';
revoke all on function public.tiers_lignes_lire(uuid, text, integer) from public, anon;
grant execute on function public.tiers_lignes_lire(uuid, text, integer) to authenticated;

create function public.tiers_lettrer(p_tenant uuid, p_lignes uuid[])
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_compte  text;
  v_comptes integer;
  v_tiers   integer;
  v_id      uuid;
begin
  if not app.tient_les_livres(p_tenant) then
    raise exception 'refus.tiers.lettrage_reserve' using errcode = '42501';
  end if;
  select min(l.account_code), count(distinct l.account_code), count(distinct t.cle)
    into v_compte, v_comptes, v_tiers
    from socle.ecriture_lignes l
    join socle.ecritures e on e.id = l.ecriture_id
    left join lateral app.tiers_de_la_piece(app.facture_du_dossier(e.piece_id)) t on true
   where l.id = any (p_lignes) and l.tenant_id = p_tenant
     and (e.vis = 'partage'::app.vis_t or p_tenant in (select app.mes_dossiers_sans_cabinet()))
     and app.sens_du_compte_de_tiers(e.pack_version_id, l.account_code) is not null;
  if v_comptes <> 1 then
    raise exception 'refus.tiers.lignes_non_lettrables' using errcode = 'check_violation';
  end if;
  if v_tiers > 1 then
    raise exception 'refus.tiers.lettrage_entre_tiers' using errcode = 'check_violation';
  end if;
  v_id := app.lettrage_poser(p_tenant, v_compte, array(select distinct x from unnest(p_lignes) x), 'manuel');
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_tenant, auth.uid(), 'tiers.lettre', 'tiers', 'lettrages', v_id,
          jsonb_build_object('compte', v_compte, 'lignes', to_jsonb(p_lignes)));
  return v_id;
end
$function$;
comment on function public.tiers_lettrer(uuid, uuid[]) is
  'Une personne qui tient les livres lettre des lignes d''un même compte et d''un même tiers, dont la '
  'somme est nulle.';
revoke all on function public.tiers_lettrer(uuid, uuid[]) from public, anon;
grant execute on function public.tiers_lettrer(uuid, uuid[]) to authenticated;

create function public.tiers_delettrer(p_lettrage uuid, p_motif uuid, p_note text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
  v_note   boolean;
begin
  select g.tenant_id into v_tenant from tiers.lettrages g where g.id = p_lettrage for update;
  if v_tenant is null or not app.tient_les_livres(v_tenant) then
    raise exception 'refus.tiers.lettrage_reserve' using errcode = '42501';
  end if;
  if exists (select 1 from tiers.delettrages d where d.lettrage_id = p_lettrage) then
    raise exception 'refus.tiers.deja_delettre' using errcode = 'check_violation';
  end if;
  select m.requires_note into v_note from ref.rejet_motifs m where m.id = p_motif and m.usage = 'delettrage';
  if v_note is null then
    raise exception 'refus.motif.inconnu' using errcode = 'check_violation';
  end if;
  if v_note and coalesce(btrim(p_note), '') = '' then
    raise exception 'refus.motif.note_requise' using errcode = 'check_violation';
  end if;
  insert into tiers.delettrages (lettrage_id, tenant_id, origine, motif_id, note, delettre_par)
  values (p_lettrage, v_tenant, 'manuel', p_motif, nullif(btrim(p_note), ''), auth.uid());
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               motif_id, payload)
  values (v_tenant, auth.uid(), 'tiers.delettre', 'tiers', 'lettrages', p_lettrage, p_motif,
          jsonb_build_object('note', p_note));
end
$function$;
comment on function public.tiers_delettrer(uuid, uuid, text) is
  'Défait un lettrage, avec son motif. Le code n''est pas redonné, et rien ne se relettre seul.';
revoke all on function public.tiers_delettrer(uuid, uuid, text) from public, anon;
grant execute on function public.tiers_delettrer(uuid, uuid, text) to authenticated;

create function public.export_lettrages_lire(p_cabinet uuid, p_client uuid, p_du date, p_au date)
returns table (ecriture_id uuid, ordinal smallint, code text, lettre_le date)
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_mandats uuid[] := array(select app.export_mandats(p_cabinet, p_client));
  v_fuseau  text   := app.fuseau_du_cabinet(p_cabinet);
begin
  return query
    select l.ecriture_id, l.ordinal, g.code,
           (g.created_at at time zone v_fuseau)::date
      from tiers.lettrages g
      join tiers.lettrage_lignes x on x.lettrage_id = g.id
      join socle.ecriture_lignes l on l.id = x.ligne_id
      join socle.ecritures e on e.id = l.ecriture_id
     where g.tenant_id = any (v_mandats)
       and not exists (select 1 from tiers.delettrages d where d.lettrage_id = g.id)
       and e.vis = 'partage'::app.vis_t
       and e.date_ecriture between p_du and p_au;
end
$function$;
comment on function public.export_lettrages_lire(uuid, uuid, date, date) is
  'Le code et la date de lettrage des lignes exportées (EcritureLet, DateLet), sous les mêmes mandats '
  'que les écritures.';
revoke all on function public.export_lettrages_lire(uuid, uuid, date, date) from public, anon;
grant execute on function public.export_lettrages_lire(uuid, uuid, date, date) to authenticated;

-- --- 4. La reprise des écritures déjà inscrites -----------------------------------------------------

do $reprise$
declare
  v record;
begin
  -- D'abord une écriture et sa contre-passation, puis ce qui se solde par facture.
  for v in
    select l.tenant_id, l.account_code, array_agg(l.id) as lignes
      from socle.ecritures r
      join socle.ecriture_lignes l on l.ecriture_id in (r.id, r.reverses_id)
     where r.reverses_id is not null and r.status = 'booked'
       and app.sens_du_compte_de_tiers(r.pack_version_id, l.account_code) is not null
       and app.lettrage_en_cours(l.id) is null
     group by r.id, l.tenant_id, l.account_code
    having count(*) > 1 and sum(l.debit - l.credit) = 0
     order by min(r.booked_at), r.id
  loop
    perform app.lettrage_poser(v.tenant_id, v.account_code, v.lignes, 'automatique');
  end loop;
  for v in
    select f.facture
      from (select distinct on (app.facture_du_dossier(e.piece_id))
                   app.facture_du_dossier(e.piece_id) as facture, e.booked_at
              from socle.ecritures e
             where e.status = 'booked' and e.piece_id is not null
             order by app.facture_du_dossier(e.piece_id), e.booked_at) f
     order by f.booked_at, f.facture
  loop
    perform app.lettrer_la_facture(v.facture);
  end loop;
end
$reprise$;

/* Le parcours d'une pièce dit aussi ces gestes : qui, quand, sur quel objet ; jamais un montant. */
insert into observabilite.gestes (depot, methode, etape, geste, objet_type, objet_chemin, dossier_chemin) values
  ('tiers', 'lettrer', 'comptabilisation', 'tiers.lettrer', 'organisation', '{0,tenantId}', '{0,tenantId}'),
  ('tiers', 'delettrer', 'correction', 'tiers.delettrer', 'lettrage', '{0,lettrageId}', null);

commit;
