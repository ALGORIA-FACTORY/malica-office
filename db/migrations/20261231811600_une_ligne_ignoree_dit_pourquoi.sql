-- Une ligne ignorée dit pourquoi, et un règlement passé en banque ne s'annule pas à moitié.
--
-- Ignorer une ligne demande un motif, gardé sur la ligne et au journal d'audit ; elle reste au relevé.
-- La société qui annule un règlement que la comptabilité a rapproché de la banque se voit répondre
-- quoi faire : la facture ne redevient pas payable tant que le relevé la dit payée.
--
-- REJEU (R11) : `add column if not exists`, `on conflict do nothing`, `create or replace`.

begin;

-- --- 1. Les motifs pour ignorer une ligne ------------------------------------------------------------

alter table ref.rejet_motifs drop constraint if exists rejet_motifs_usage_check;
alter table ref.rejet_motifs add constraint rejet_motifs_usage_check
  check (usage in ('retour', 'delettrage', 'contre_passation', 'ligne_ignoree'));

insert into ref.rejet_motifs (code, severity, requires_note, sort_order, active, valid_from,
                              geste, preuve, usage)
values ('ligne_deja_au_releve', 'avertissement', false, 300, true, date '2026-01-01',
        'repondre', 'aucune', 'ligne_ignoree'),
       ('operation_annulee_par_la_banque', 'avertissement', false, 310, true, date '2026-01-01',
        'repondre', 'aucune', 'ligne_ignoree'),
       ('autre_motif_pour_ignorer', 'avertissement', true, 320, true, date '2026-01-01',
        'repondre', 'aucune', 'ligne_ignoree')
on conflict (code) do nothing;

insert into ref.labels (ns, key, locale, value) values
  ('rejet_motif', 'ligne_deja_au_releve', 'fr', 'Cette opération est déjà sur une autre ligne'),
  ('rejet_motif', 'ligne_deja_au_releve', 'en', 'This transaction is already on another line'),
  ('rejet_motif', 'ligne_deja_au_releve', 'ar', 'هذه العملية موجودة في سطر آخر'),
  ('rejet_motif', 'operation_annulee_par_la_banque', 'fr', 'La banque a annulé cette opération'),
  ('rejet_motif', 'operation_annulee_par_la_banque', 'en', 'The bank cancelled this transaction'),
  ('rejet_motif', 'operation_annulee_par_la_banque', 'ar', 'ألغى البنك هذه العملية'),
  ('rejet_motif', 'autre_motif_pour_ignorer', 'fr', 'Autre motif (à préciser)'),
  ('rejet_motif', 'autre_motif_pour_ignorer', 'en', 'Other reason (to be specified)'),
  ('rejet_motif', 'autre_motif_pour_ignorer', 'ar', 'سبب آخر (يجب تحديده)')
on conflict (ns, key, locale) do nothing;

-- --- 2. La ligne garde son motif ---------------------------------------------------------------------

alter table banque.releve_lignes add column if not exists motif_id uuid references ref.rejet_motifs (id);
alter table banque.releve_lignes add column if not exists note text;
create index if not exists releve_lignes_motif_id_fk_idx on banque.releve_lignes (motif_id);
comment on column banque.releve_lignes.motif_id is
  'Pourquoi la ligne est ignorée. Vide pour une ligne ignorée avant que le motif soit demandé.';
comment on column banque.releve_lignes.note is 'Ce que la personne a ajouté au motif.';

create or replace view public.banque_lignes_v with (security_invoker = true) as
  select id, tenant_id, compte_id, at, label, montant, reference, import_batch, idempotency_key,
         status, created_at, updated_at, motif_id, note
    from banque.releve_lignes;

drop function if exists public.banque_ligne_classer(uuid, text);
create or replace function public.banque_ligne_classer(p_ligne uuid, p_status text,
  p_motif uuid default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_ligne record;
  v_requires_note boolean;
  v_note text := nullif(btrim(p_note), '');
begin
  if p_status is null or p_status not in ('ouverte', 'ignoree') then
    raise exception 'refus.banque.statut_par_le_lettrage' using errcode = '22023';
  end if;
  select l.tenant_id, l.status, l.motif_id, l.note into v_ligne
    from banque.releve_lignes l where l.id = p_ligne for update;
  if v_ligne.tenant_id is null then
    raise exception 'refus.introuvable.ligne_de_releve' using errcode = '42501';
  end if;
  -- La société d'un dossier confié n'écarte pas une opération que sa comptabilité doit expliquer.
  if not (app.tient_les_livres(v_ligne.tenant_id)
          or v_ligne.tenant_id in (select app.engaged_orgs())) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  if exists (select 1 from banque.lettrage_etat t where t.ligne_id = p_ligne and t.active) then
    raise exception 'refus.banque.ligne_deja_lettree' using errcode = 'unique_violation';
  end if;
  if p_status = 'ignoree' then
    if p_motif is null then
      raise exception 'refus.motif.requis' using errcode = 'check_violation';
    end if;
    select m.requires_note into v_requires_note from ref.rejet_motifs m
     where m.id = p_motif and m.usage = 'ligne_ignoree' and m.active;
    if v_requires_note is null then
      raise exception 'refus.motif.inconnu' using errcode = 'check_violation';
    end if;
    if v_requires_note and v_note is null then
      raise exception 'refus.motif.note_requise' using errcode = 'check_violation';
    end if;
  end if;
  update banque.releve_lignes
     set status = p_status, updated_at = now(),
         motif_id = case when p_status = 'ignoree' then p_motif end,
         note = case when p_status = 'ignoree' then v_note end
   where id = p_ligne;
  if not found then
    raise exception 'refus.introuvable.ligne_de_releve' using errcode = '42501';
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, motif_id, payload)
  values (v_ligne.tenant_id, auth.uid(),
          case when p_status = 'ignoree' then 'banque.ligne_ignoree' else 'banque.ligne_rouverte' end,
          'banque', 'releve_lignes', p_ligne, coalesce(p_motif, v_ligne.motif_id),
          jsonb_build_object('ligne_id', p_ligne, 'avant', v_ligne.status, 'apres', p_status,
                             'note', coalesce(v_note, v_ligne.note)));
end
$function$;
comment on function public.banque_ligne_classer(uuid, text, uuid, text) is
  'Ignore une ligne du relevé, avec son motif, ou la remet à traiter. Chaque geste est à l''audit.';
alter function public.banque_ligne_classer(uuid, text, uuid, text) owner to portier;
revoke all on function public.banque_ligne_classer(uuid, text, uuid, text) from public, anon;
grant execute on function public.banque_ligne_classer(uuid, text, uuid, text) to authenticated;

-- --- 3. Reprendre l'écriture d'une ligne -------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.ecriture_de_ligne_defaire(p_ecriture uuid, p_motif uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_paiement uuid;
begin
  if not app.peut_superviser((select e.tenant_id from socle.ecritures e where e.id = p_ecriture)) then
    raise exception 'refus.banque.reprise_reservee' using errcode = '42501';
  end if;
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

-- --- 4. Annuler un règlement que la banque dit passé -------------------------------------------------

CREATE OR REPLACE FUNCTION app.annulation_contre_passe_le_reglement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_original socle.ecritures%rowtype;
 v_reversal uuid;
begin
 if new.annule_paiement_id is null then return new; end if;
 if not exists (select 1 from capture.paiements p where p.id = new.annule_paiement_id
                  and p.tenant_id = new.tenant_id and p.piece_id = new.piece_id
                  and p.devise = new.devise and p.montant_mineur is not distinct from new.montant_mineur
                  and p.annule_paiement_id is null) then
   raise exception 'refus.ecriture.annulation_du_reglement' using errcode = '22023';
 end if;
 perform 1 from capture.pieces where id = new.piece_id for update;
 for v_original in
   select e.* from socle.ecritures e
    where e.paiement_id = new.annule_paiement_id and e.nature = 'reglement'
      and app.ecriture_vivante(e.id)
      -- La contre-passation de la comptabilité n'est pas lisible par la société : elle compte ici.
      and app.ecriture_non_contre_passee(e.id)
 loop
   -- Une comptabilité tient le dossier : la contre-passation attendrait son geste, et la facture
   -- serait de nouveau à payer alors que la banque dit l'argent passé. Le lettrage se défait d'abord.
   if exists (select 1 from banque.lettrage_etat t
               where t.ecriture_id = v_original.id and t.active)
      and exists (select 1 from identity.engagements g
                   where g.pme_org_id = new.tenant_id
                     and app.engagement_en_vigueur(g.status, g.starts_on, g.ends_on)) then
     raise exception 'refus.paiement.passe_en_banque' using errcode = 'check_violation';
   end if;
   insert into socle.ecritures
     (tenant_id, entity_id, piece_id, vis, journal, date_ecriture, devise, libelle,
      pack_version_id, status, reverses_id, nature, paiement_id, reversal_reason_id)
   values (v_original.tenant_id, v_original.entity_id, v_original.piece_id,
           v_original.vis, v_original.journal, public.jour_du_dossier(new.tenant_id), v_original.devise,
           'Annulation du règlement — ' || v_original.libelle, v_original.pack_version_id,
           'proposee', v_original.id, 'reglement', new.annule_paiement_id,
           (select id from ref.rejet_motifs where code = 'reglement_annule'))
   returning id into v_reversal;
   insert into socle.ecriture_lignes
     (tenant_id, ecriture_id, ordinal, account_code, libelle, debit, credit, tax_code)
   select tenant_id, v_reversal, ordinal, account_code,
          'Annulation — ' || libelle, credit, debit, tax_code
     from socle.ecriture_lignes where ecriture_id = v_original.id;
   -- Revue du 24 octobre 2026 (décision de Wissem Barouni) : quand une
   -- comptabilité tient le dossier, c'est son expert qui inscrit. La
   -- contre-passation reste PROPOSÉE dans sa file ; la PME ne touche pas au
   -- grand livre qu'elle a confié. Une PME autonome tient seule ses comptes :
   -- elle inscrit, par le même chemin que toute écriture.
   if not exists (select 1 from identity.engagements g
                   where g.pme_org_id = new.tenant_id and app.engagement_en_vigueur(g.status, g.starts_on, g.ends_on)) then
     perform public.socle_ecriture_book(v_reversal);
   else
     -- La file du cabinet l'apprend : l'annulation attend son geste.
     perform notif.emettre(new.tenant_id, 'ecriture.proposed', jsonb_build_object('piece_id', new.piece_id, 'ecriture_id', v_reversal,
                                'motif', 'reglement_annule'));
   end if;
   insert into audit.event_log
     (tenant_id, actor, action, object_schema, object_table, object_id, payload)
   values (new.tenant_id, auth.uid(), 'reglement.contre_passe', 'socle', 'ecritures',
           v_reversal, jsonb_build_object('original', v_original.id,
             'paiement', new.annule_paiement_id, 'motif', new.annulation_motif_id));
 end loop;
 return new;
end $function$;

commit;
