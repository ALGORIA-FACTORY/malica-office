-- L'état de rapprochement : le solde de la banque, le solde comptable, et les opérations qui
-- expliquent l'écart.
--
-- Décision du dirigeant (29 décembre 2026, maquette « État de rapprochement »).
--
--   solde de la banque
--     + écritures du compte que la banque n'a pas encore passées
--     − lignes du relevé sans écriture (ouvertes ou ignorées : une ligne ignorée reste visible)
--     − écarts des lignes déjà rapprochées
--     + écart du solde de départ (ce que les livres disent avant le premier relevé)
--   = solde comptable. Ce qui reste est non expliqué : une ligne du relevé manque, ou le solde de
--   départ n'est pas au journal. L'état ne s'arrête qu'à zéro.
--
-- Une écriture annulée et sa contre-passation, toutes deux à la date de l'état, se compensent et ne
-- se listent pas. Une paire à cheval sur la date reste une opération en cours.
--
-- Un état arrêté se garde tel qu'il était, en ajout seul (R7).

begin;

create table banque.etats_de_rapprochement (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references identity.organizations (id) on delete cascade,
  compte_id        uuid not null references banque.comptes (id) on delete cascade,
  au               date not null,
  depart_le        date not null,
  solde_depart     numeric not null,
  solde_banque     numeric not null,
  solde_comptable  numeric not null,
  source_piece_id  uuid references capture.pieces (id) on delete set null,
  justification    text,
  detail           jsonb not null,
  arrete_par       uuid not null default auth.uid() references auth.users (id),
  created_at       timestamptz not null default clock_timestamp(),
  check (depart_le <= au)
);
create index etats_de_rapprochement_tenant_idx on banque.etats_de_rapprochement (tenant_id);
create index etats_de_rapprochement_compte_idx
  on banque.etats_de_rapprochement (compte_id, au desc, created_at desc);
create index etats_de_rapprochement_piece_idx on banque.etats_de_rapprochement (source_piece_id);
create index etats_de_rapprochement_arrete_par_idx on banque.etats_de_rapprochement (arrete_par);
comment on table banque.etats_de_rapprochement is
  'Un état de rapprochement arrêté : ses deux soldes, ses opérations, qui l''a arrêté. En ajout seul '
  '(R7) ; un état repris à la même date s''ajoute, le dernier fait foi.';
/* L'état survit au relevé qu'il cite : la pièce effacée, seule sa référence part, le reste ne bouge pas. */
create function banque.etat_de_rapprochement_ne_se_reecrit_pas()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if tg_op = 'UPDATE'
     and old.source_piece_id is not null
     and app.effacement_en_cours(old.source_piece_id)
     and new.source_piece_id is null
     and to_jsonb(new) - 'source_piece_id' = to_jsonb(old) - 'source_piece_id'
  then
    return new;
  end if;
  raise exception
    'R7 : % interdit sur %.% — une correction est une ecriture nouvelle',
    tg_op, tg_table_schema, tg_table_name
    using errcode = 'restrict_violation';
end
$function$;
revoke all on function banque.etat_de_rapprochement_ne_se_reecrit_pas() from public;
create trigger etats_de_rapprochement_ajout_seulement
  before update or delete on banque.etats_de_rapprochement
  for each row execute function banque.etat_de_rapprochement_ne_se_reecrit_pas();
create trigger service_hors_perimetre before insert or update or delete on banque.etats_de_rapprochement
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on banque.etats_de_rapprochement
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
alter table banque.etats_de_rapprochement enable row level security;
alter table banque.etats_de_rapprochement force row level security;
revoke all on table banque.etats_de_rapprochement from public, anon, authenticated;
grant select on table banque.etats_de_rapprochement to authenticated;
create policy etats_de_rapprochement_sel on banque.etats_de_rapprochement for select to authenticated
  using (tenant_id in (select app.engaged_orgs())
      or tenant_id in (select app.mes_dossiers_sans_cabinet()));
create policy service_hors_perimetre on banque.etats_de_rapprochement as restrictive
  for select to authenticated using ((select app.service()) is null);
create policy etats_de_rapprochement_ins on banque.etats_de_rapprochement for insert to authenticated
  with check (app.tient_les_livres(tenant_id) and arrete_par = (select auth.uid()));
grant insert on table banque.etats_de_rapprochement to portier;

create function public.banque_etat_lire(
  p_compte uuid, p_au date, p_depart date, p_solde_depart numeric, p_solde_banque numeric)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_c   banque.comptes%rowtype;
  v_etat jsonb;
begin
  select * into v_c from banque.comptes c where c.id = p_compte;
  if v_c.id is null
     or (v_c.tenant_id not in (select app.engaged_orgs())
         and v_c.tenant_id not in (select app.mes_dossiers_sans_cabinet())) then
    raise exception 'refus.introuvable.compte_bancaire' using errcode = '42501';
  end if;
  -- Le journal est tenu dans la devise du dossier : un solde d'une autre devise ne s'y compare pas.
  if v_c.devise is distinct from (select o.currency from identity.organizations o where o.id = v_c.tenant_id) then
    raise exception 'refus.banque.etat_devise' using errcode = 'check_violation';
  end if;
  -- Deux banques sur un même compte du plan : le journal ne dit pas laquelle.
  if exists (select 1 from banque.comptes x
              where x.tenant_id = v_c.tenant_id and x.id <> v_c.id and x.active
                and x.account_code = v_c.account_code) then
    raise exception 'refus.banque.etat_compte_partage' using errcode = 'check_violation';
  end if;

  with ecr as (
    select e.id, e.piece_id, e.reverses_id, e.date_ecriture as at, e.libelle, e.journal, e.nature,
           e.pack_version_id, sum(l.debit - l.credit)::numeric as net
      from socle.ecritures e
      join socle.ecriture_lignes l on l.ecriture_id = e.id and l.account_code = v_c.account_code
     where e.tenant_id = v_c.tenant_id and e.status = 'booked' and e.date_ecriture <= p_au
     group by e.id
  ), lig as (
    select l.id, l.at, l.label, l.montant::numeric as montant, l.status
      from banque.releve_lignes l where l.compte_id = v_c.id and l.at <= p_au
  ), paires as (
    select t.ligne_id, t.ecriture_id, e.net
      from banque.lettrage_etat t
      join lig on lig.id = t.ligne_id
      join ecr e on e.id = t.ecriture_id
     where t.active
  ), depart as (
    select coalesce(least(p_depart, (select min(at) from lig)), p_au) as le
  ), seules as (
    -- Au journal, pas encore à la banque. Une écriture annulée et sa contre-passation se compensent.
    select e.*,
           -- Avant le premier relevé, ou le jour même hors du journal d'une banque : le solde repris.
           (e.at < d.le or (e.at = d.le and not exists (
              select 1 from ref.payment_means m
               where m.pack_version_id = e.pack_version_id and m.journal_code = e.journal))) as reprise
      from ecr e cross join depart d
     where e.net <> 0
       and not exists (select 1 from paires p where p.ecriture_id = e.id)
       and not exists (select 1 from ecr r
                        where (r.reverses_id = e.id or r.id = e.reverses_id) and r.net = -e.net
                          and not exists (select 1 from paires p where p.ecriture_id = r.id))
  ), restes as (
    select l.*, l.montant - coalesce(p.net, 0) as reste, p.net is not null as appariee
      from lig l
      left join (select ligne_id, sum(net) as net from paires group by ligne_id) p on p.ligne_id = l.id
     where l.montant <> coalesce(p.net, 0)
  ), operations as (
    select 'journal' as sorte, s.at, s.libelle, s.net as effet, s.id as ecriture_id, null::uuid as ligne_id,
           s.piece_id, null::text as statut
      from seules s where not s.reprise
    union all
    select case when r.appariee then 'ecart' else 'banque' end, r.at, r.label, -r.reste, null, r.id,
           null, r.status
      from restes r
  ), sommes as (
    select coalesce((select sum(net) from ecr), 0) as comptable,
           coalesce((select sum(net) from seules where reprise), 0) as repris,
           coalesce((select sum(effet) from operations), 0) as effets,
           p_solde_banque - coalesce((select sum(montant) from lig), 0) as depart_deduit
  )
  select jsonb_build_object(
           'compte', v_c.account_code,
           'depart', (select le from depart),
           'soldeBanque', p_solde_banque::text,
           'soldeComptable', s.comptable::text,
           'soldeDepart', p_solde_depart::text,
           'departAuJournal', s.repris::text,
           -- Le solde de départ connu, son écart avec les livres s'explique ; inconnu, il ne se devine pas.
           'ecartDepart', case when p_solde_depart is null then '0' else (s.repris - p_solde_depart)::text end,
           'nonExplique', case when p_solde_depart is null then (s.repris - s.depart_deduit)::text
                               else (p_solde_depart - s.depart_deduit)::text end,
           'operations', coalesce((select jsonb_agg(to_jsonb(o) || jsonb_build_object('effet', o.effet::text)
                                                    order by o.sorte desc, o.at, o.libelle,
                                                    o.ecriture_id, o.ligne_id) from operations o), '[]'))
    into v_etat from sommes s;
  return v_etat;
end
$function$;
comment on function public.banque_etat_lire(uuid, date, date, numeric, numeric) is
  'L''état de rapprochement d''un compte à une date : les deux soldes, les opérations qui expliquent '
  'l''écart (effet signé, de la banque vers les livres), et ce qui reste non expliqué. N''écrit rien.';
alter function public.banque_etat_lire(uuid, date, date, numeric, numeric) owner to portier;
revoke all on function public.banque_etat_lire(uuid, date, date, numeric, numeric) from public, anon;
grant execute on function public.banque_etat_lire(uuid, date, date, numeric, numeric) to authenticated;

create function public.banque_etat_arreter(
  p_compte uuid, p_au date, p_depart date, p_solde_depart numeric, p_solde_banque numeric,
  p_piece uuid, p_justification text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
  v_etat   jsonb;
  v_id     uuid;
begin
  select c.tenant_id into v_tenant from banque.comptes c where c.id = p_compte;
  if v_tenant is null then
    raise exception 'refus.introuvable.compte_bancaire' using errcode = '42501';
  end if;
  if not app.tient_les_livres(v_tenant) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  if p_au is null or p_au > public.jour_du_dossier(v_tenant) then
    raise exception 'refus.banque.etat_a_venir' using errcode = 'check_violation';
  end if;
  if p_piece is not null and not exists (
       select 1 from capture.pieces p where p.id = p_piece and p.tenant_id = v_tenant) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  -- Relu ici : ce qui s'arrête est ce que les livres disent, pas ce que l'écran affichait.
  v_etat := public.banque_etat_lire(p_compte, p_au, p_depart, p_solde_depart, p_solde_banque);
  if (v_etat ->> 'nonExplique')::numeric is distinct from 0 then
    raise exception 'refus.banque.etat_non_explique' using errcode = 'check_violation';
  end if;
  if (v_etat ->> 'ecartDepart')::numeric <> 0 and coalesce(btrim(p_justification), '') = '' then
    raise exception 'refus.banque.etat_depart_a_justifier' using errcode = 'check_violation';
  end if;
  insert into banque.etats_de_rapprochement
    (tenant_id, compte_id, au, depart_le, solde_depart, solde_banque, solde_comptable,
     source_piece_id, justification, detail)
  values (v_tenant, p_compte, p_au, (v_etat ->> 'depart')::date,
          coalesce(p_solde_depart, (v_etat ->> 'departAuJournal')::numeric), p_solde_banque,
          (v_etat ->> 'soldeComptable')::numeric, p_piece, nullif(btrim(p_justification), ''), v_etat)
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, auth.uid(), 'banque.etat_arrete', 'banque', 'etats_de_rapprochement', v_id,
          jsonb_build_object('compte', p_compte, 'au', p_au, 'solde_banque', p_solde_banque,
                             'solde_comptable', v_etat -> 'soldeComptable'));
  return v_id;
end
$function$;
comment on function public.banque_etat_arreter(uuid, date, date, numeric, numeric, uuid, text) is
  'Arrête l''état de rapprochement d''un compte à une date : relu dans la transaction, refusé tant '
  'qu''un écart reste non expliqué.';
alter function public.banque_etat_arreter(uuid, date, date, numeric, numeric, uuid, text) owner to portier;
revoke all on function public.banque_etat_arreter(uuid, date, date, numeric, numeric, uuid, text) from public, anon;
grant execute on function public.banque_etat_arreter(uuid, date, date, numeric, numeric, uuid, text) to authenticated;

/* Le parcours d'une pièce dit aussi ces gestes : qui, quand, sur quel objet ; jamais un montant. */
insert into observabilite.gestes (depot, methode, etape, geste, objet_type, objet_chemin, dossier_chemin) values
  ('rapprochement', 'arreter', 'validation', 'rapprochement.arreter', 'compte_bancaire', '{0,compteId}', '{0,tenantId}');

commit;
