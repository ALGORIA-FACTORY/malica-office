-- Une ligne du relevé se corrige, une entrée s'inscrit, une ligne règle plusieurs factures, et un
-- choix se retient.
--
-- Décision du dirigeant (28 décembre 2026, maquette « Rapprochement bancaire ») : la comptabilité
-- change la famille d'une ligne avant ou après l'inscription, et l'écriture suit.
--
--   1. `banque.ecritures_de_ligne` : quelle écriture vient de quelle ligne, sous quelle famille et
--      quelle opération, et laquelle elle remplace. En ajout seul. Les écritures déjà passées sont
--      reprises de la trace d'audit.
--   2. `banque.choix_retenus` : le choix qu'une personne a fait pour un libellé, dans un dossier.
--      Il se propose, il ne s'inscrit jamais seul, et il s'oublie d'un geste.
--   3. Une ligne se lettre à plusieurs écritures : un virement qui solde trois factures.
--   4. Corriger (R7) : l'écriture est délettrée et contre-passée, jamais modifiée ; la nouvelle
--      porte le lien vers celle qu'elle remplace. Une seule porte défait, dans la transaction qui
--      refait.
--   5. Un règlement passé depuis une ligne garde le compte de SA banque : avec deux banques, le
--      compte du rôle n'est pas toujours celui du relevé.
--
-- REJEU (R11) : `if not exists`, `create or replace`, `on conflict do nothing`.

begin;

-- --- 1. L'écriture d'une ligne ----------------------------------------------------------------------

create table banque.ecritures_de_ligne (
  ecriture_id          uuid primary key references socle.ecritures (id) on delete cascade,
  tenant_id            uuid not null references identity.organizations (id) on delete cascade,
  ligne_id             uuid not null references banque.releve_lignes (id) on delete cascade,
  nature_code          text not null references ref.natures_d_ecriture_bancaire (code),
  operation_code       text references ref.operations_bancaires (code),
  porteuse_ligne_id    uuid references banque.releve_lignes (id) on delete cascade,
  remplace_ecriture_id uuid references socle.ecritures (id) on delete cascade,
  created_at           timestamptz not null default clock_timestamp()
);
create index ecritures_de_ligne_tenant_idx on banque.ecritures_de_ligne (tenant_id, ligne_id);
create index ecritures_de_ligne_ligne_idx on banque.ecritures_de_ligne (ligne_id, created_at desc);
create index ecritures_de_ligne_porteuse_idx on banque.ecritures_de_ligne (porteuse_ligne_id);
create index ecritures_de_ligne_remplace_idx on banque.ecritures_de_ligne (remplace_ecriture_id);
comment on table banque.ecritures_de_ligne is
  'L''écriture inscrite depuis une ligne du relevé : sa sous-famille, son opération bancaire, la '
  'ligne des frais dont elle est la TVA (porteuse), et l''écriture contre-passée qu''elle remplace. '
  'En ajout seul (R7).';
create trigger ecritures_de_ligne_ajout_seulement before update or delete on banque.ecritures_de_ligne
  for each row execute function app.deny_mutation();
alter table banque.ecritures_de_ligne enable row level security;
alter table banque.ecritures_de_ligne force row level security;
revoke all on table banque.ecritures_de_ligne from public, anon;
grant select on table banque.ecritures_de_ligne to authenticated;
create policy ecritures_de_ligne_sel on banque.ecritures_de_ligne for select to authenticated
  using (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()));
create policy service_hors_perimetre on banque.ecritures_de_ligne as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger service_hors_perimetre before insert or update or delete on banque.ecritures_de_ligne
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on banque.ecritures_de_ligne
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- Les écritures passées avant ce jour, telles que la trace les nomme.
insert into banque.ecritures_de_ligne (ecriture_id, tenant_id, ligne_id, nature_code, created_at)
select e.id, e.tenant_id, l.id, n.code, a.at
  from audit.event_log a
  join socle.ecritures e on e.id = a.object_id
  join banque.releve_lignes l on l.id = (a.payload ->> 'ligne_id')::uuid
  join ref.natures_d_ecriture_bancaire n on n.code = a.payload ->> 'nature'
 where a.action = 'banque.ecriture_inscrite'
on conflict (ecriture_id) do nothing;

-- --- 2. Les choix retenus ---------------------------------------------------------------------------

create table banque.choix_retenus (
  tenant_id      uuid not null references identity.organizations (id) on delete cascade,
  sens           text not null references ref.sens_des_mouvements (code),
  cle            text not null check (length(btrim(cle)) > 0),
  nature_code    text not null references ref.natures_d_ecriture_bancaire (code),
  operation_code text references ref.operations_bancaires (code),
  comptes        text[] not null default '{}',
  tax_code       text,
  retenu_le      timestamptz not null default now(),
  retenu_par     uuid not null default auth.uid() references auth.users (id),
  primary key (tenant_id, sens, cle)
);
create index choix_retenus_retenu_par_idx on banque.choix_retenus (retenu_par);
comment on table banque.choix_retenus is
  'Le choix qu''une personne a retenu pour un libellé d''un dossier : sous-famille, opération, '
  'comptes des lignes dans l''ordre, code de taxe. La clé est le libellé réduit à ce qui distingue '
  '(@malica/socle, cleDuLibelle). Une proposition, jamais une écriture.';
alter table banque.choix_retenus enable row level security;
alter table banque.choix_retenus force row level security;
revoke all on table banque.choix_retenus from public, anon;
grant select on table banque.choix_retenus to authenticated;
create policy choix_retenus_sel on banque.choix_retenus for select to authenticated
  using (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()));
create policy service_hors_perimetre on banque.choix_retenus as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger service_hors_perimetre before insert or update or delete on banque.choix_retenus
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on banque.choix_retenus
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

create function app.tient_les_livres(p_tenant uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select p_tenant in (select app.engaged_orgs_as_expert())
      or p_tenant in (select app.mes_dossiers_sans_cabinet())
$function$;
comment on function app.tient_les_livres(uuid) is
  'La personne inscrit aux livres de ce dossier : la comptabilité qui le tient, ou la société qui '
  'n''en a pas confié la tenue.';
revoke all on function app.tient_les_livres(uuid) from public, anon;
grant execute on function app.tient_les_livres(uuid) to authenticated;

create function public.banque_choix_retenir(
  p_ligne uuid, p_cle text, p_nature text, p_operation text, p_comptes text[], p_taxe text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
  v_sens   text;
begin
  select l.tenant_id, case when l.montant < 0 then 'debit' else 'credit' end
    into v_tenant, v_sens from banque.releve_lignes l where l.id = p_ligne;
  if v_tenant is null then
    raise exception 'refus.introuvable.ligne_de_releve' using errcode = '42501';
  end if;
  if not app.tient_les_livres(v_tenant) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  if coalesce(btrim(p_cle), '') = '' then
    raise exception 'refus.banque.choix_trop_general' using errcode = 'check_violation';
  end if;
  insert into banque.choix_retenus (tenant_id, sens, cle, nature_code, operation_code, comptes, tax_code)
  values (v_tenant, v_sens, p_cle, p_nature, p_operation, coalesce(p_comptes, '{}'),
          nullif(p_taxe, ''))
  on conflict (tenant_id, sens, cle) do update
    set nature_code = excluded.nature_code, operation_code = excluded.operation_code,
        comptes = excluded.comptes, tax_code = excluded.tax_code,
        retenu_le = excluded.retenu_le, retenu_par = excluded.retenu_par;
end
$function$;
alter function public.banque_choix_retenir(uuid, text, text, text, text[], text) owner to portier;
revoke all on function public.banque_choix_retenir(uuid, text, text, text, text[], text) from public, anon;
grant execute on function public.banque_choix_retenir(uuid, text, text, text, text[], text) to authenticated;

create function public.banque_choix_oublier(p_tenant uuid, p_sens text, p_cle text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not app.tient_les_livres(p_tenant) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  delete from banque.choix_retenus where tenant_id = p_tenant and sens = p_sens and cle = p_cle;
end
$function$;
alter function public.banque_choix_oublier(uuid, text, text) owner to portier;
revoke all on function public.banque_choix_oublier(uuid, text, text) from public, anon;
grant execute on function public.banque_choix_oublier(uuid, text, text) to authenticated;

grant insert on table banque.ecritures_de_ligne to portier;
create policy ecritures_de_ligne_ins on banque.ecritures_de_ligne for insert to authenticated
  with check (app.tient_les_livres(tenant_id));
grant insert, update, delete on table banque.choix_retenus to portier;
create policy choix_retenus_ins on banque.choix_retenus for insert to authenticated
  with check (app.tient_les_livres(tenant_id));
create policy choix_retenus_upd on banque.choix_retenus for update to authenticated
  using (app.tient_les_livres(tenant_id)) with check (app.tient_les_livres(tenant_id));
create policy choix_retenus_del on banque.choix_retenus for delete to authenticated
  using (app.tient_les_livres(tenant_id));

-- --- 3. Une ligne, plusieurs écritures --------------------------------------------------------------

alter table banque.lettrage_etat drop constraint lettrage_etat_pkey;
alter table banque.lettrage_etat add constraint lettrage_etat_pkey primary key (ligne_id, ecriture_id);

create function app.ligne_a_lettrer(p_ligne uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from banque.releve_lignes where id = p_ligne for update;
  if v_tenant is null then
    raise exception 'refus.introuvable.ligne_de_releve' using errcode = '42501';
  end if;
  if exists (select 1 from banque.lettrage_etat t where t.ligne_id = p_ligne and t.active) then
    raise exception 'refus.banque.ligne_deja_lettree' using errcode = 'unique_violation';
  end if;
  return v_tenant;
end $function$;
comment on function app.ligne_a_lettrer(uuid) is
  'Verrouille une ligne du relevé qui n''a pas de lettrage, et rend son dossier.';

create function app.lettrage_consigner(p_tenant uuid, p_ligne uuid, p_ecriture uuid, p_score smallint, p_ecart_montant numeric, p_ecart_jours smallint,
  p_reference_exacte boolean, p_pack_version uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_seq integer;
  v_id uuid;
begin
  if not exists (select 1 from socle.ecritures e
                  where e.id = p_ecriture and e.tenant_id = p_tenant
                    and e.status = 'booked') then
    raise exception 'refus.banque.ecriture_non_lettrable'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from banque.lettrage_etat t
              where t.tenant_id = p_tenant and t.ecriture_id = p_ecriture and t.active) then
    raise exception 'refus.banque.ecriture_deja_lettree' using errcode = 'unique_violation';
  end if;

  select coalesce(max(seq), 0) + 1 into v_seq
    from banque.lettrages where ligne_id = p_ligne and ecriture_id = p_ecriture;

  insert into banque.lettrages (tenant_id, ligne_id, ecriture_id, action, seq, score,
                                ecart_montant, ecart_jours, reference_exacte,
                                pack_version_id, decided_by)
  values (p_tenant, p_ligne, p_ecriture, 'lettre', v_seq, coalesce(p_score, 0),
          coalesce(p_ecart_montant, 0), coalesce(p_ecart_jours, 0),
          coalesce(p_reference_exacte, false), p_pack_version, auth.uid())
  returning id into v_id;

  insert into banque.lettrage_etat (ligne_id, tenant_id, ecriture_id, active, score,
                                    ecart_montant, ecart_jours, reference_exacte,
                                    pack_version_id)
  values (p_ligne, p_tenant, p_ecriture, true, coalesce(p_score, 0),
          coalesce(p_ecart_montant, 0), coalesce(p_ecart_jours, 0),
          coalesce(p_reference_exacte, false), p_pack_version)
  on conflict (ligne_id, ecriture_id) do update
    set active = true,
        score = excluded.score,
        ecart_montant = excluded.ecart_montant,
        ecart_jours = excluded.ecart_jours,
        reference_exacte = excluded.reference_exacte,
        pack_version_id = excluded.pack_version_id,
        updated_at = now();

  update banque.releve_lignes
     set status = 'rapprochee', updated_at = now()
   where id = p_ligne;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (p_tenant, auth.uid(), 'banque.lettre', 'banque', 'lettrages', v_id,
          p_pack_version,
          jsonb_build_object('ligne_id', p_ligne, 'ecriture_id', p_ecriture,
                             'score', p_score, 'ecart_montant', p_ecart_montant,
                             'ecart_jours', p_ecart_jours, 'seq', v_seq));

  return jsonb_build_object('lettrage_id', v_id, 'seq', v_seq);
end $function$;
comment on function app.lettrage_consigner(uuid, uuid, uuid, smallint, numeric, smallint, boolean, uuid) is
  'Un lettrage entre une ligne et une écriture : le contrôle de l''écriture, le journal, l''état et '
  'la trace. Appelée par les portes, qui ont verrouillé la ligne (app.ligne_a_lettrer).';

create or replace function public.banque_lettrer(p_ligne uuid, p_ecriture uuid, p_score smallint, p_ecart_montant numeric, p_ecart_jours smallint,
  p_reference_exacte boolean, p_pack_version uuid)
returns jsonb
language sql
security definer
set search_path to ''
as $function$
  select app.lettrage_consigner(app.ligne_a_lettrer(p_ligne), p_ligne, p_ecriture, p_score,
                                p_ecart_montant, p_ecart_jours, p_reference_exacte, p_pack_version)
$function$;

create function public.banque_reglements_lettrer(
  p_ligne uuid, p_ecritures uuid[], p_pack_version uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant  uuid := app.ligne_a_lettrer(p_ligne);
  v_montant numeric;
  v_compte  text;
  v_at      date;
  v_ecr     record;
begin
  if not app.tient_les_livres(v_tenant) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  select l.montant, c.account_code, l.at into v_montant, v_compte, v_at
    from banque.releve_lignes l join banque.comptes c on c.id = l.compte_id where l.id = p_ligne;
  -- L'argent : les règlements font exactement la ligne, sur le compte de cette banque.
  if v_montant is distinct from (
       select sum(x.debit - x.credit)
         from socle.ecritures e join socle.ecriture_lignes x on x.ecriture_id = e.id
        where e.id = any (p_ecritures) and e.tenant_id = v_tenant and e.nature = 'reglement'
          and x.account_code = v_compte) then
    raise exception 'refus.banque.factures_montant' using errcode = 'check_violation';
  end if;
  for v_ecr in
    select e.id, (e.date_ecriture - v_at)::smallint as jours from socle.ecritures e
     where e.id = any (p_ecritures) order by e.id
  loop
    perform app.lettrage_consigner(v_tenant, p_ligne, v_ecr.id, 100::smallint, 0, v_ecr.jours, true,
                                   p_pack_version);
  end loop;
end
$function$;
alter function app.ligne_a_lettrer(uuid) owner to portier;
revoke all on function app.ligne_a_lettrer(uuid) from public, anon, authenticated;
alter function app.lettrage_consigner(uuid, uuid, uuid, smallint, numeric, smallint, boolean, uuid) owner to portier;
revoke all on function app.lettrage_consigner(uuid, uuid, uuid, smallint, numeric, smallint, boolean, uuid) from public, anon, authenticated;
alter function public.banque_reglements_lettrer(uuid, uuid[], uuid) owner to portier;
revoke all on function public.banque_reglements_lettrer(uuid, uuid[], uuid) from public, anon;
grant execute on function public.banque_reglements_lettrer(uuid, uuid[], uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.banque_delettrer(p_ligne uuid, p_motif uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_ecriture uuid;
  v_pack uuid;
  v_seq integer;
  v_id uuid;
  v_requires_note boolean;
begin
  perform 1 from banque.releve_lignes where id = p_ligne for update;
  select tenant_id into v_tenant
    from banque.lettrage_etat where ligne_id = p_ligne and active limit 1;
  if v_tenant is null then
    raise exception 'refus.banque.aucun_lettrage' using errcode = 'check_violation';
  end if;
  if p_motif is null then
    raise exception 'refus.motif.requis' using errcode = 'check_violation';
  end if;
  -- Un motif de délettrage, pas un motif de retour d'une pièce (5 novembre 2026).
  select requires_note into v_requires_note
    from ref.rejet_motifs where id = p_motif and usage = 'delettrage';
  if v_requires_note is null then
    raise exception 'refus.motif.inconnu' using errcode = 'check_violation';
  end if;
  if v_requires_note and coalesce(btrim(p_note), '') = '' then
    raise exception 'refus.motif.note_requise' using errcode = 'check_violation';
  end if;

  -- Une ligne peut solder plusieurs factures : chaque écriture se délettre.
  for v_ecriture, v_pack in
    select t.ecriture_id, t.pack_version_id from banque.lettrage_etat t
     where t.ligne_id = p_ligne and t.active order by t.ecriture_id
  loop
    select coalesce(max(seq), 0) + 1 into v_seq
      from banque.lettrages where ligne_id = p_ligne and ecriture_id = v_ecriture;

    insert into banque.lettrages (tenant_id, ligne_id, ecriture_id, action, seq,
                                  motif_id, note, pack_version_id, decided_by)
    values (v_tenant, p_ligne, v_ecriture, 'delettre', v_seq, p_motif, p_note,
            v_pack, auth.uid())
    returning id into v_id;

    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, motif_id, pack_version_id, payload)
    values (v_tenant, auth.uid(), 'banque.delettre', 'banque', 'lettrages', v_id,
            p_motif, v_pack,
            jsonb_build_object('ligne_id', p_ligne, 'ecriture_id', v_ecriture,
                               'note', p_note, 'seq', v_seq));
  end loop;

  update banque.lettrage_etat
     set active = false, updated_at = now()
   where ligne_id = p_ligne and active;

  update banque.releve_lignes
     set status = 'ouverte', updated_at = now()
   where id = p_ligne;

  return jsonb_build_object('lettrage_id', v_id, 'seq', v_seq);
end $function$;

-- --- 4. Corriger -------------------------------------------------------------------------------------

insert into ref.rejet_motifs
  (code, severity, requires_note, sort_order, active, valid_from, geste, preuve, usage) values
  ('ligne_de_releve_corrigee', 'avertissement', false, 130, false, date '2026-01-01',
   'repondre', 'aucune', 'contre_passation')
on conflict (code) do nothing;
insert into ref.labels (ns, key, locale, value) values
  ('rejet_motif', 'ligne_de_releve_corrigee', 'fr', 'Ligne de relevé corrigée'),
  ('rejet_motif', 'ligne_de_releve_corrigee', 'en', 'Statement line corrected'),
  ('rejet_motif', 'ligne_de_releve_corrigee', 'ar', 'تصحيح سطر من كشف الحساب')
on conflict (ns, key, locale) do nothing;

create function public.banque_ligne_reprendre(
  p_ligne uuid, p_motif_de_delettrage uuid, p_motif_de_contre_passation uuid)
returns uuid[]
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_l       record;
  v_lignes  uuid[] := '{}';
begin
  -- L'écriture de la ligne, et celle de la TVA inscrite avec elle.
  for v_l in
    select e.ligne_id, e.ecriture_id
      from banque.ecritures_de_ligne e
      join banque.lettrage_etat t
        on t.ligne_id = e.ligne_id and t.ecriture_id = e.ecriture_id and t.active
     where e.ligne_id = p_ligne or e.porteuse_ligne_id = p_ligne
     order by e.ligne_id
  loop
    perform public.banque_delettrer(v_l.ligne_id, p_motif_de_delettrage);
    perform public.socle_ecriture_contre_passer(v_l.ecriture_id, p_motif_de_contre_passation);
    v_lignes := v_lignes || v_l.ligne_id;
  end loop;
  if not p_ligne = any (v_lignes) then
    raise exception 'refus.banque.rien_a_corriger' using errcode = 'check_violation';
  end if;
  return v_lignes;
end
$function$;
comment on function public.banque_ligne_reprendre(uuid, uuid, uuid) is
  'Défait l''écriture inscrite depuis une ligne du relevé, et celle de sa TVA : délettrée, puis '
  'contre-passée. Rend les lignes rouvertes. Réservée comme la contre-passation.';
alter function public.banque_ligne_reprendre(uuid, uuid, uuid) owner to portier;
revoke all on function public.banque_ligne_reprendre(uuid, uuid, uuid) from public, anon;
grant execute on function public.banque_ligne_reprendre(uuid, uuid, uuid) to authenticated;

drop function public.banque_ecriture_inscrire(uuid, text, jsonb, uuid);
CREATE OR REPLACE FUNCTION public.banque_ecriture_inscrire(p_ligne uuid, p_nature text, p_lignes jsonb, p_pack_version uuid,
  p_operation text default null, p_porteuse uuid default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant  uuid;
  v_entity  uuid;
  v_vis     app.vis_t;
  v_devise  text;
  v_compte  text;
  v_at      date;
  v_label   text;
  v_montant numeric;
  v_status  text;
  v_journal text;
  v_ecr     uuid;
  v_l       jsonb;
  v_i       smallint := 0;
  v_sens    text;
  v_remplace uuid;
begin
  select l.tenant_id, c.entity_id, c.vis, c.devise, c.account_code, l.at, l.label, l.montant,
         l.status
    into v_tenant, v_entity, v_vis, v_devise, v_compte, v_at, v_label, v_montant, v_status
    from banque.releve_lignes l
    join banque.comptes c on c.id = l.compte_id
   where l.id = p_ligne
     for update of l;
  if v_tenant is null then
    raise exception 'refus.introuvable.ligne_de_releve' using errcode = '42501';
  end if;
  -- Les livres d'un dossier confié sont tenus par la comptabilité : la société n'y inscrit rien.
  if not app.tient_les_livres(v_tenant) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  if v_status <> 'ouverte'
     or exists (select 1 from banque.lettrage_etat t where t.ligne_id = p_ligne and t.active) then
    raise exception 'refus.banque.ligne_deja_lettree' using errcode = 'unique_violation';
  end if;
  v_sens := case when v_montant < 0 then 'debit' else 'credit' end;

  select coalesce(t.journal_code, n.journal_code) into v_journal
    from ref.natures_d_ecriture_bancaire n
    left join ref.entry_templates t on t.code = n.template_code
   where n.code = p_nature and coalesce(n.sens, v_sens) = v_sens;
  if v_journal is null
     or (p_operation is not null
         and not exists (select 1 from ref.operations_bancaires o
                          where o.code = p_operation and coalesce(o.sens, v_sens) = v_sens)) then
    raise exception 'refus.banque.ecriture_nature' using errcode = 'check_violation';
  end if;

  -- L'argent : une seule ligne sur le compte de la banque, au montant de la ligne du relevé, au
  -- crédit quand l'argent sort, au débit quand il entre. Les autres lignes vont où le comptable
  -- les met, chacune d'un seul côté.
  if jsonb_typeof(p_lignes) <> 'array'
     or (select count(*) from jsonb_array_elements(p_lignes) x
          where x ->> 'account_code' = v_compte) <> 1
     or not exists (select 1 from jsonb_array_elements(p_lignes) x
                     where x ->> 'account_code' = v_compte
                       and (x ->> 'debit')::numeric = greatest(v_montant, 0)
                       and (x ->> 'credit')::numeric = greatest(-v_montant, 0)) then
    raise exception 'refus.banque.ecriture_lignes' using errcode = 'check_violation';
  end if;

  -- Une correction : la dernière écriture de cette ligne est contre-passée. La nouvelle prend la
  -- date que prend une contre-passation, celle du jour quand la TVA du mois est déclarée.
  select e.ecriture_id into v_remplace
    from banque.ecritures_de_ligne e
   where e.ligne_id = p_ligne
   order by e.created_at desc, e.ecriture_id limit 1;
  if v_remplace is not null and not app.ecriture_vivante(v_remplace) then
    v_at := app.date_de_contre_passation(v_tenant, v_at);
  else
    v_remplace := null;
  end if;

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                               devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, v_journal, v_at, v_devise, v_label, p_pack_version,
          'proposee')
  returning id into v_ecr;

  for v_l in select x from jsonb_array_elements(p_lignes) x loop
    v_i := v_i + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code, libelle,
                                       debit, credit, tax_code)
    values (v_tenant, v_ecr, v_i, v_l ->> 'account_code',
            coalesce(nullif(btrim(v_l ->> 'libelle'), ''), v_label),
            (v_l ->> 'debit')::numeric, (v_l ->> 'credit')::numeric,
            nullif(v_l ->> 'tax_code', ''));
  end loop;

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  perform public.banque_lettrer(p_ligne, v_ecr, 100::smallint, 0, 0::smallint, false,
                                p_pack_version);

  insert into banque.ecritures_de_ligne (ecriture_id, tenant_id, ligne_id, nature_code,
                                         operation_code, porteuse_ligne_id, remplace_ecriture_id)
  values (v_ecr, v_tenant, p_ligne, p_nature, p_operation, p_porteuse, v_remplace);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'banque.ecriture_inscrite', 'socle', 'ecritures', v_ecr,
          p_pack_version,
          jsonb_build_object('ligne_id', p_ligne, 'nature', p_nature,
                             'operation', p_operation, 'remplace', v_remplace));

  return jsonb_build_object('ecriture_id', v_ecr);
end
$function$;
alter function public.banque_ecriture_inscrire(uuid, text, jsonb, uuid, text, uuid) owner to portier;
revoke all on function public.banque_ecriture_inscrire(uuid, text, jsonb, uuid, text, uuid) from public, anon;
grant execute on function public.banque_ecriture_inscrire(uuid, text, jsonb, uuid, text, uuid) to authenticated;

-- --- 5. Le règlement garde le compte de sa banque ---------------------------------------------------

alter table capture.paiements
  add column if not exists compte_bancaire_id uuid references banque.comptes (id);
create index if not exists paiements_compte_bancaire_id_fk_idx
  on capture.paiements (compte_bancaire_id);
comment on column capture.paiements.compte_bancaire_id is
  'Le compte bancaire où l''argent est passé, quand le règlement vient d''une ligne de relevé : son '
  'compte comptable l''emporte sur celui du rôle. Nul : le compte du moyen.';

create or replace view public.paiements_v with (security_invoker = true) as
 SELECT p.id,
    p.tenant_id,
    p.entity_id,
    p.vis,
    p.piece_id,
    p.moyen_code,
    p.pack_version_id,
    p.montant_mineur,
    p.devise,
    p.paye_le,
        CASE
            WHEN j.inscrite THEN j.piece_id
            ELSE p.justificatif_piece_id
        END AS justificatif_piece_id,
    p.created_at,
    p.reference,
    p.annule_paiement_id,
    p.annulation_motif_id,
    p.annule_paiement_id IS NOT NULL OR (EXISTS ( SELECT 1
           FROM capture.paiements a
          WHERE a.annule_paiement_id = p.id)) AS eteint,
    p.compte_bancaire_id
   FROM capture.paiements p
     LEFT JOIN LATERAL ( SELECT pj.piece_id,
            true AS inscrite
           FROM capture.paiement_justificatifs pj
          WHERE pj.paiement_id = p.id
          ORDER BY pj.created_at DESC, pj.id DESC
         LIMIT 1) j ON true;

drop function public.paiement_inscrire(uuid, text, uuid, bigint, text, date, uuid, text);
CREATE OR REPLACE FUNCTION public.paiement_inscrire(p_piece uuid, p_moyen text, p_pack uuid, p_montant_mineur bigint, p_devise text, p_paye_le date, p_justificatif uuid, p_reference text, p_compte_bancaire uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.ref_payment_means_v m
                  where m.pack_version_id = p_pack and m.code = p_moyen
                    and m.valid_from <= coalesce(p_paye_le, (select plateforme.jour_de_la_plateforme()))
                    and (m.valid_to is null or m.valid_to >= coalesce(p_paye_le, (select plateforme.jour_de_la_plateforme())))) then
    raise exception '%', app.refus_avec_valeurs('refus.paiement.moyen_inconnu', 'moyen', (p_moyen)::text)
      using errcode = '22023';
  end if;
  insert into capture.paiements (tenant_id, entity_id, vis, piece_id, moyen_code, pack_version_id,
                                 montant_mineur, devise, paye_le, justificatif_piece_id, reference,
                                 compte_bancaire_id)
  select p.tenant_id, p.entity_id, p.vis, p.id, p_moyen, p_pack, p_montant_mineur, p_devise,
         p_paye_le, p_justificatif, p_reference, p_compte_bancaire
    from public.pieces_v p
   where p.id = p_piece
     -- Le justificatif est une pièce de la même société (revue de #149).
     and (p_justificatif is null
          or exists (select 1 from public.pieces_v j
                      where j.id = p_justificatif and j.tenant_id = p.tenant_id))
     -- Le compte bancaire aussi.
     and (p_compte_bancaire is null
          or exists (select 1 from public.banque_comptes_v c
                      where c.id = p_compte_bancaire and c.tenant_id = p.tenant_id))
  returning id into v_id;
  if v_id is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  return v_id;
end
$function$;
alter function public.paiement_inscrire(uuid, text, uuid, bigint, text, date, uuid, text, uuid) owner to portier;
revoke all on function public.paiement_inscrire(uuid, text, uuid, bigint, text, date, uuid, text, uuid) from public, anon;
grant execute on function public.paiement_inscrire(uuid, text, uuid, bigint, text, date, uuid, text, uuid) to authenticated;

drop function public.paiement_corriger(uuid, uuid, text, bigint, date, text, text);
CREATE OR REPLACE FUNCTION public.paiement_corriger(p_paiement uuid, p_motif uuid, p_moyen text, p_montant bigint, p_paye_le date, p_reference text, p_devise text DEFAULT NULL::text,
  p_compte_bancaire uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ancien  capture.paiements;
  v_preuve  uuid;
  v_nouveau uuid;
begin
  select * into v_ancien from capture.paiements where id = p_paiement;
  if v_ancien.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  if v_ancien.moyen_code = 'non_paye' then
    raise exception 'refus.paiement.non_paye_ne_se_corrige_pas' using errcode = 'check_violation';
  end if;
  if not coalesce((select m.remplace from ref.paiement_motifs_annulation m where m.id = p_motif), false) then
    raise exception 'refus.paiement.motif_qui_retire' using errcode = 'check_violation';
  end if;
  select v.justificatif_piece_id into v_preuve from public.paiements_v v where v.id = p_paiement;

  -- L'ancien d'abord : le total réglé est jugé sans lui, et rien n'existe
  -- entre les deux écritures pour un autre lecteur.
  perform public.paiement_annuler(p_paiement, p_motif);

  insert into capture.paiements
    (tenant_id, entity_id, vis, piece_id, moyen_code, pack_version_id,
     montant_mineur, devise, paye_le, reference, compte_bancaire_id)
  values
    (v_ancien.tenant_id, v_ancien.entity_id, v_ancien.vis, v_ancien.piece_id, p_moyen,
     v_ancien.pack_version_id, p_montant,
     -- Sans devise dite (application d'avant), celle de l'ancien ; la règle la compare à la pièce.
     coalesce(upper(nullif(btrim(p_devise), '')), v_ancien.devise), p_paye_le, nullif(trim(p_reference), ''),
     -- Le compte de la banque : celui qu'on dit, sinon l'ancien tant que le moyen reste le même.
     coalesce((select c.id from public.banque_comptes_v c
                where c.id = p_compte_bancaire and c.tenant_id = v_ancien.tenant_id),
              case when p_moyen = v_ancien.moyen_code then v_ancien.compte_bancaire_id end))
  returning id into v_nouveau;

  if v_preuve is not null then
    insert into capture.paiement_justificatifs (tenant_id, paiement_id, piece_id, fait)
    values (v_ancien.tenant_id, p_paiement, null, 'detache'),
           (v_ancien.tenant_id, v_nouveau, v_preuve, 'rattache');
  end if;

  return v_nouveau;
end
$function$;
alter function public.paiement_corriger(uuid, uuid, text, bigint, date, text, text, uuid) owner to portier;
revoke all on function public.paiement_corriger(uuid, uuid, text, bigint, date, text, text, uuid) from public, anon;
grant execute on function public.paiement_corriger(uuid, uuid, text, bigint, date, text, text, uuid) to authenticated;

-- Une société déclare ses règlements. La comptabilité qui tient ses livres n'en inscrit que sur la
-- parole du relevé : un compte bancaire est nommé, ou l'ancien s'éteint pour le même en changeant de
-- compte (le motif que le système seul pose). Sa preuve suit.
create policy capture_paiements_ins_releve on capture.paiements for insert to authenticated
  with check ((select app.tient_les_livres(tenant_id))
              and (compte_bancaire_id is not null
                   or annulation_motif_id in (select m.id from ref.paiement_motifs_annulation m
                                               where m.pour = 'systeme' and m.remplace)));
create policy capture_paiement_justificatifs_ins_releve on capture.paiement_justificatifs
  for insert to authenticated
  with check ((select app.tient_les_livres(tenant_id))
              and exists (select 1 from capture.paiements p
                           where p.tenant_id = paiement_justificatifs.tenant_id
                             and ((p.id = paiement_id and p.compte_bancaire_id is not null)
                                  or (p.annule_paiement_id = paiement_id
                                      and p.annulation_motif_id in
                                          (select m.id from ref.paiement_motifs_annulation m
                                            where m.pour = 'systeme' and m.remplace)))));

-- Le compte nommé ne suffit pas : il vient de l'appelant. À la fin de la transaction, un règlement
-- inscrit par la comptabilité est lettré à une ligne du relevé de ce compte, et un règlement qu'elle
-- éteint est remplacé dans la même transaction. La société, elle, déclare ce qu'elle a payé.
create function app.un_reglement_de_la_comptabilite_vient_du_releve()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.tenant_id in (select app.member_orgs()) or not app.tient_les_livres(new.tenant_id) then
    return null;
  end if;
  if new.annule_paiement_id is null and exists (
       select 1
         from socle.ecritures e
         join banque.lettrage_etat t on t.ecriture_id = e.id and t.active
         join banque.releve_lignes l on l.id = t.ligne_id
        where e.paiement_id = new.id and e.tenant_id = new.tenant_id
          and l.compte_id = new.compte_bancaire_id) then
    return null;
  end if;
  if new.annule_paiement_id is not null and exists (
       select 1 from capture.paiements r
        where r.tenant_id = new.tenant_id and r.annule_paiement_id is null
          and r.compte_bancaire_id is not null and r.created_at = new.created_at
          and r.piece_id in (select app.versions_de_la_piece(new.piece_id))) then
    return null;
  end if;
  raise exception 'refus.paiement.sans_ligne_de_releve' using errcode = '42501';
end
$function$;
comment on function app.un_reglement_de_la_comptabilite_vient_du_releve() is
  'Fin de transaction : la comptabilité n''inscrit ou ne remplace un règlement que lettré à une '
  'ligne du relevé. La société garde sa déclaration.';
revoke all on function app.un_reglement_de_la_comptabilite_vient_du_releve() from public, anon, authenticated;
create constraint trigger un_reglement_de_la_comptabilite_vient_du_releve
  after insert on capture.paiements
  deferrable initially deferred
  for each row execute function app.un_reglement_de_la_comptabilite_vient_du_releve();

-- Un règlement déclaré que la banque montre sur un autre compte : il se corrige en se lettrant.
insert into ref.paiement_motifs_annulation (code, rang, valid_from, pour, remplace) values
  ('autre_compte_bancaire', 95, date '2026-01-01', 'systeme', true)
on conflict (code) do nothing;
insert into ref.labels (ns, key, locale, value) values
  ('paiement_motif_annulation', 'autre_compte_bancaire', 'fr', 'Passé sur un autre compte bancaire'),
  ('paiement_motif_annulation', 'autre_compte_bancaire', 'en', 'Went through another bank account'),
  ('paiement_motif_annulation', 'autre_compte_bancaire', 'ar', 'مرّ عبر حساب بنكي آخر')
on conflict (ns, key, locale) do nothing;

CREATE OR REPLACE FUNCTION app.un_reglement_est_ce_que_son_paiement_dit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Passé depuis une ligne de relevé : le compte de cette banque.
  v_tresorerie := case
    when v_p.compte_bancaire_id is not null
      then array(select c.account_code from banque.comptes c where c.id = v_p.compte_bancaire_id)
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

commit;
