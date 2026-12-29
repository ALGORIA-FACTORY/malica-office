-- Une ligne du relevé reprend toutes les écritures qu'elle a fait naître.
--
-- 1. Un règlement passé depuis une ligne laisse la même trace que toute écriture de la ligne : il se
--    corrige comme elle. Les règlements déjà passés sont repris du journal des lettrages.
-- 2. Reprendre une ligne délettre, contre-passe (R7), et éteint le règlement né d'elle : la facture
--    se rouvre. Un règlement que la société avait déclaré reste déclaré ; seule son écriture se défait.
-- 3. Délettrer un règlement né de la ligne le défait : la comptabilité ne tient un règlement que
--    lettré au relevé. Une écriture simple, elle, reste au journal.
-- 4. Répondre de nouveau à une ligne dont l'écriture vit encore, sans lettrage, défait d'abord
--    l'ancienne : l'argent ne passe qu'une fois.
-- 5. Une ligne ne reste pas « rapprochée » à une écriture annulée ailleurs : elle se rouvre.
--
-- REJEU (R11) : `create or replace`, `drop … if exists`, `on conflict do nothing`.

begin;

-- --- 1. Le motif, posé par le système seul ----------------------------------------------------------

insert into ref.paiement_motifs_annulation (code, rang, valid_from, pour, remplace) values
  ('ligne_de_releve_corrigee', 97, date '2026-01-01', 'systeme', false)
on conflict (code) do nothing;
insert into ref.labels (ns, key, locale, value) values
  ('paiement_motif_annulation', 'ligne_de_releve_corrigee', 'fr', 'Corrigé au rapprochement bancaire'),
  ('paiement_motif_annulation', 'ligne_de_releve_corrigee', 'en', 'Corrected in bank reconciliation'),
  ('paiement_motif_annulation', 'ligne_de_releve_corrigee', 'ar', 'صُحّح في المطابقة البنكية')
on conflict (ns, key, locale) do nothing;

-- La fin de transaction juge chaque règlement de la comptabilité (plus bas) ; la politique admet les
-- motifs que le système seul pose.
drop policy if exists capture_paiements_ins_releve on capture.paiements;
create policy capture_paiements_ins_releve on capture.paiements for insert to authenticated
  with check ((select app.tient_les_livres(tenant_id))
              and (compte_bancaire_id is not null
                   or annulation_motif_id in (select m.id from ref.paiement_motifs_annulation m
                                               where m.pour = 'systeme')));

-- --- 2. Un règlement né de sa ligne -----------------------------------------------------------------

create or replace function app.reglement_ne_de_sa_ligne(p_ecriture uuid)
returns boolean
language sql
stable
set search_path to ''
as $function$
  select exists (
    select 1
      from banque.ecritures_de_ligne x
      join banque.releve_lignes l on l.id = x.ligne_id
      join socle.ecritures e on e.id = x.ecriture_id and e.nature = 'reglement'
      join capture.paiements p on p.id = e.paiement_id
     where x.ecriture_id = p_ecriture
       and p.annule_paiement_id is null and p.compte_bancaire_id = l.compte_id
       -- Inscrit dans la transaction même qui l'a enregistré.
       and p.created_at = e.created_at
       -- Et pas à la place d'un règlement que la société avait déclaré sur un autre compte.
       and not exists (select 1 from capture.paiements a
                         join ref.paiement_motifs_annulation m on m.id = a.annulation_motif_id
                        where a.tenant_id = p.tenant_id and a.created_at = p.created_at
                          and m.pour = 'systeme' and m.remplace
                          and a.piece_id in (select app.versions_de_la_piece(p.piece_id))))
$function$;
comment on function app.reglement_ne_de_sa_ligne(uuid) is
  'Ce règlement a été enregistré par la ligne du relevé qui l''a inscrit ; la société ne l''avait pas '
  'déclaré.';
revoke all on function app.reglement_ne_de_sa_ligne(uuid) from public, anon;
grant execute on function app.reglement_ne_de_sa_ligne(uuid) to authenticated;

CREATE OR REPLACE FUNCTION app.un_reglement_de_la_comptabilite_vient_du_releve()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Un règlement né d'une ligne s'éteint avec son écriture, quand la ligne est reprise.
  if new.annule_paiement_id is not null
     and exists (select 1 from socle.ecritures e
                  where e.paiement_id = new.annule_paiement_id
                    and app.reglement_ne_de_sa_ligne(e.id))
     and not exists (select 1 from socle.ecritures e
                      where e.paiement_id = new.annule_paiement_id
                        and e.nature = 'reglement' and app.ecriture_vivante(e.id)) then
    return null;
  end if;
  raise exception 'refus.paiement.sans_ligne_de_releve' using errcode = '42501';
end
$function$;

-- --- 3. Défaire ce qu'une ligne a inscrit -----------------------------------------------------------

create or replace function app.ecriture_de_ligne_defaire(p_ecriture uuid, p_motif uuid default null)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_paiement uuid;
begin
  -- L'écriture d'abord : l'annulation du règlement n'a plus rien à contre-passer.
  perform public.socle_ecriture_contre_passer(p_ecriture, coalesce(p_motif,
            (select m.id from ref.rejet_motifs m where m.code = 'ligne_de_releve_corrigee')));
  select e.paiement_id into v_paiement from socle.ecritures e
   where e.id = p_ecriture and app.reglement_ne_de_sa_ligne(e.id)
     and not exists (select 1 from capture.paiements a where a.annule_paiement_id = e.paiement_id);
  if v_paiement is not null then
    perform public.paiement_annuler(v_paiement,
              (select m.id from ref.paiement_motifs_annulation m
                where m.code = 'ligne_de_releve_corrigee'));
  end if;
end
$function$;
comment on function app.ecriture_de_ligne_defaire(uuid, uuid) is
  'Contre-passe une écriture née d''une ligne du relevé, et éteint le règlement né avec elle.';

create or replace function app.ligne_de_releve_liberer(p_ligne uuid, p_motif uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
  v_ecriture uuid;
  v_ecritures uuid[] := '{}';
  v_pack uuid;
  v_seq integer;
  v_id uuid;
begin
  select tenant_id into v_tenant from banque.releve_lignes where id = p_ligne for update;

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
    v_ecritures := v_ecritures || v_ecriture;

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

  -- Un règlement inscrit depuis la ligne ne tenait que par elle : il se défait avec son lettrage, et
  -- sa facture se rouvre. Une autre écriture reste au journal, où elle se propose de nouveau.
  for v_ecriture in
    select e.ecriture_id
      from banque.ecritures_de_ligne e join socle.ecritures s on s.id = e.ecriture_id
     where e.ecriture_id = any (v_ecritures) and e.ligne_id = p_ligne and s.nature = 'reglement'
     order by e.ecriture_id
  loop
    if app.ecriture_vivante(v_ecriture) then
      perform app.ecriture_de_ligne_defaire(v_ecriture);
    end if;
  end loop;

  return jsonb_build_object('lettrage_id', v_id, 'seq', v_seq);
end
$function$;

comment on function app.ligne_de_releve_liberer(uuid, uuid, text) is
  'Délettre toutes les écritures d''une ligne et la rouvre ; un règlement né de la ligne se défait.';

CREATE OR REPLACE FUNCTION public.banque_delettrer(p_ligne uuid, p_motif uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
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

  return app.ligne_de_releve_liberer(p_ligne, p_motif, p_note);
end $function$;

create or replace function app.ecritures_de_la_ligne_defaire(
  p_ligne uuid, p_motif_de_delettrage uuid default null, p_motif_de_contre_passation uuid default null)
returns uuid[]
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_l      record;
  v_lignes uuid[] := '{}';
begin
  -- L'écriture de la ligne, et celle de la TVA inscrite avec elle. Une ligne terminée rend ce qui
  -- est lettré ; une ligne qui attend une réponse, ce qui n'est plus lettré à rien. Une écriture que
  -- tient une autre ligne ne se touche pas.
  for v_l in
    select e.ligne_id, e.ecriture_id, coalesce(t.active, false) as lettree
      from banque.ecritures_de_ligne e
      join banque.releve_lignes r on r.id = e.ligne_id
      join banque.releve_lignes p on p.id = p_ligne
      left join banque.lettrage_etat t on t.ecriture_id = e.ecriture_id and t.active
     where (e.ligne_id = p_ligne or e.porteuse_ligne_id = p_ligne)
       and app.ecriture_vivante(e.ecriture_id)
       and case when t.active then t.ligne_id = e.ligne_id and p.status = 'rapprochee'
                else r.status = 'ouverte' end
     order by e.ligne_id, e.ecriture_id
  loop
    if v_l.lettree and exists (select 1 from banque.lettrage_etat t
                                where t.ecriture_id = v_l.ecriture_id and t.active) then
      perform app.ligne_de_releve_liberer(v_l.ligne_id, coalesce(p_motif_de_delettrage,
                (select m.id from ref.rejet_motifs m where m.code = 'ecriture_contre_passee')), null);
    end if;
    -- Un règlement s'est défait avec son lettrage.
    if app.ecriture_vivante(v_l.ecriture_id) then
      perform app.ecriture_de_ligne_defaire(v_l.ecriture_id, p_motif_de_contre_passation);
    end if;
    v_lignes := v_lignes || v_l.ligne_id;
  end loop;
  return v_lignes;
end
$function$;
comment on function app.ecritures_de_la_ligne_defaire(uuid, uuid, uuid) is
  'Défait ce qu''une ligne du relevé a inscrit et qui vit encore ; rend les lignes rouvertes.';

create or replace function public.banque_ligne_reprendre(
  p_ligne uuid, p_motif_de_delettrage uuid, p_motif_de_contre_passation uuid)
returns uuid[]
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_lignes uuid[] := app.ecritures_de_la_ligne_defaire(
                       p_ligne, p_motif_de_delettrage, p_motif_de_contre_passation);
begin
  if not p_ligne = any (v_lignes) then
    raise exception 'refus.banque.rien_a_corriger' using errcode = 'check_violation';
  end if;
  return v_lignes;
end
$function$;

CREATE OR REPLACE FUNCTION public.banque_ecriture_inscrire(p_ligne uuid, p_nature text, p_lignes jsonb, p_pack_version uuid, p_operation text DEFAULT NULL::text, p_porteuse uuid DEFAULT NULL::uuid)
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
  -- Ce que la ligne avait déjà inscrit, et qu'elle ne tient plus, se défait d'abord : l'argent n'est
  -- sorti, ou entré, qu'une fois.
  perform app.ecritures_de_la_ligne_defaire(p_ligne);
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

-- --- 4. Un règlement laisse sa trace, comme toute écriture de la ligne --------------------------------

drop function if exists public.banque_reglements_lettrer(uuid, uuid[], uuid);
drop function if exists public.banque_reglements_lettrer(uuid, uuid[], uuid, text);
CREATE FUNCTION public.banque_reglements_lettrer(p_ligne uuid, p_ecritures uuid[], p_pack_version uuid, p_operation text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant  uuid := app.ligne_a_lettrer(p_ligne);
  v_montant numeric;
  v_compte  text;
  v_at      date;
  v_ecr     record;
  v_nature  text;
  v_remplace uuid;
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
  select n.code into v_nature from ref.natures_d_ecriture_bancaire n
   where n.regle_factures
     and coalesce(n.sens, case when v_montant < 0 then 'debit' else 'credit' end)
         = case when v_montant < 0 then 'debit' else 'credit' end
   order by n.rang limit 1;
  if v_nature is null
     or (p_operation is not null
         and not exists (select 1 from ref.operations_bancaires o where o.code = p_operation)) then
    raise exception 'refus.banque.ecriture_nature' using errcode = 'check_violation';
  end if;
  -- Ce que la ligne avait déjà inscrit, et qu'elle ne tient plus, se défait.
  perform app.ecritures_de_la_ligne_defaire(p_ligne);
  select e.ecriture_id into v_remplace from banque.ecritures_de_ligne e
   where e.ligne_id = p_ligne order by e.created_at desc, e.ecriture_id limit 1;
  for v_ecr in
    select e.id, (e.date_ecriture - v_at)::smallint as jours from socle.ecritures e
     where e.id = any (p_ecritures) order by e.id
  loop
    perform app.lettrage_consigner(v_tenant, p_ligne, v_ecr.id, 100::smallint, 0, v_ecr.jours, true,
                                   p_pack_version);
    -- La trace d'un règlement est celle de toute écriture de la ligne : c'est d'elle que part
    -- « Corriger ».
    insert into banque.ecritures_de_ligne (ecriture_id, tenant_id, ligne_id, nature_code,
                                           operation_code, remplace_ecriture_id)
    values (v_ecr.id, v_tenant, p_ligne, v_nature, p_operation, v_remplace);
  end loop;
end
$function$;

-- --- 5. Une écriture annulée ailleurs rend sa ligne ---------------------------------------------------

create or replace function app.une_ecriture_annulee_rend_sa_ligne()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_ligne uuid;
begin
  for v_ligne in
    select t.ligne_id from banque.lettrage_etat t
     where t.ecriture_id = new.reverses_id and t.active
  loop
    perform app.ligne_de_releve_liberer(v_ligne,
              (select m.id from ref.rejet_motifs m where m.code = 'ecriture_contre_passee'), null);
  end loop;
  return null;
end
$function$;
comment on function app.une_ecriture_annulee_rend_sa_ligne() is
  'Une contre-passation inscrite délettre la ligne du relevé qui tenait l''écriture : elle se rouvre.';
drop trigger if exists une_ecriture_annulee_rend_sa_ligne on socle.ecritures;
create trigger une_ecriture_annulee_rend_sa_ligne
  after insert or update of status on socle.ecritures
  for each row when (new.reverses_id is not null and new.status = 'booked')
  execute function app.une_ecriture_annulee_rend_sa_ligne();

do $$
declare
  f text;
begin
  foreach f in array array[
    'app.ecriture_de_ligne_defaire(uuid, uuid)',
    'app.ligne_de_releve_liberer(uuid, uuid, text)',
    'app.ecritures_de_la_ligne_defaire(uuid, uuid, uuid)',
    'app.une_ecriture_annulee_rend_sa_ligne()'] loop
    execute format('alter function %s owner to portier', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
alter function public.banque_reglements_lettrer(uuid, uuid[], uuid, text) owner to portier;
revoke all on function public.banque_reglements_lettrer(uuid, uuid[], uuid, text) from public, anon;
grant execute on function public.banque_reglements_lettrer(uuid, uuid[], uuid, text) to authenticated;

-- --- 6. Les règlements déjà passés, et les lignes tenues par une écriture annulée ---------------------

-- Un règlement passé depuis une ligne se lettre dans la transaction qui l'inscrit.
insert into banque.ecritures_de_ligne (ecriture_id, tenant_id, ligne_id, nature_code, created_at)
select distinct on (e.id) e.id, e.tenant_id, l.id, n.code, g.created_at
  from banque.lettrages g
  join socle.ecritures e on e.id = g.ecriture_id and e.nature = 'reglement'
                        and e.created_at = g.created_at
  join banque.releve_lignes l on l.id = g.ligne_id
 cross join lateral (
   select x.code from ref.natures_d_ecriture_bancaire x
    where x.regle_factures
      and coalesce(x.sens, case when l.montant < 0 then 'debit' else 'credit' end)
          = case when l.montant < 0 then 'debit' else 'credit' end
    order by x.rang limit 1) n
 where g.action = 'lettre'
 order by e.id, g.seq
on conflict (ecriture_id) do nothing;

with tenues as (
  select distinct t.ligne_id from banque.lettrage_etat t
   where t.active and not app.ecriture_vivante(t.ecriture_id)),
trace as (
  insert into banque.lettrages (tenant_id, ligne_id, ecriture_id, action, seq, motif_id, pack_version_id)
  select t.tenant_id, t.ligne_id, t.ecriture_id, 'delettre',
         (select max(g.seq) + 1 from banque.lettrages g
           where g.ligne_id = t.ligne_id and g.ecriture_id = t.ecriture_id),
         (select m.id from ref.rejet_motifs m where m.code = 'ecriture_contre_passee'),
         t.pack_version_id
    from banque.lettrage_etat t join tenues using (ligne_id)
   where t.active
  returning ligne_id),
etat as (
  update banque.lettrage_etat t set active = false
    from tenues where t.ligne_id = tenues.ligne_id and t.active)
update banque.releve_lignes l set status = 'ouverte'
  from tenues where l.id = tenues.ligne_id;

commit;
