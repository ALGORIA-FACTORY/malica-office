-- Les frais bancaires du relevé se proposent.
--
-- Décision du dirigeant (14 décembre 2026, « pas trop d'écritures pour ne pas avoir d'erreurs ») :
-- Malica propose une écriture pour les factures, l'avoir, et les frais et agios du relevé bancaire.
-- Tout le reste est une écriture libre du comptable.
--
-- Une ligne de relevé sans vis-à-vis est un frais quand son libellé répond à un motif de
-- `ref.libelles_de_frais_bancaires`. Le motif nomme la ligne du modèle d'écriture qu'elle porte
-- (`ref.entry_templates`, FRAIS_BANCAIRES ou AGIOS_DECOUVERT) : le rôle du compte débité, et le
-- journal. Le moteur (`frais-de-ligne.ts`) marie la TVA à ses frais quand un taux du pack la
-- prouve ; sinon rien ne se propose, sauf si le régime du libellé est dit (`regime`).
--
-- Les motifs semés sont un point de départ, à relire par le cabinet : des libellés français
-- courants (frais, commissions, TVA, agios, intérêts débiteurs). Aucun régime n'est semé : la
-- TVA se prouve par les montants imprimés.
--
-- Seule la comptabilité qui tient le dossier (ou la société sans comptabilité) inscrit des frais.
-- La porte `banque_frais_inscrire` inscrit l'écriture d'UNE ligne, sans pièce, comme une
-- dotation aux amortissements : son justificatif est la ligne de relevé elle-même, que la porte
-- lettre aussitôt. Elle contrôle ce qui touche l'argent : une sortie encore ouverte, une seule
-- ligne au crédit, sur le compte comptable de ce compte bancaire, au montant de la sortie ; les
-- autres lignes au débit. L'équilibre et la période restent ceux de la base (`assert_bookable`).
--
-- REJEU (R11) : `create table if not exists`, `on conflict do nothing`, `create or replace`.

begin;

create table if not exists ref.libelles_de_frais_bancaires (
  code          text primary key,
  rang          integer not null unique,
  motif         text not null,
  template_code text not null references ref.entry_templates (code),
  grandeur      text not null,
  regime        text,
  created_at    timestamptz not null default now()
);

comment on table ref.libelles_de_frais_bancaires is
  'Les libellés de relevé qui sont des frais bancaires : le motif (expression régulière JavaScript, sans '
  'casse, sur le libellé sans accents), la ligne du modèle d''écriture qu''ils portent '
  '(template_code, grandeur) et, s''il est dit, le code de taxe des frais sans TVA prouvée. '
  'Le premier motif par rang l''emporte. Décision du dirigeant, 14 décembre 2026.';

insert into ref.libelles_de_frais_bancaires (code, rang, motif, template_code, grandeur) values
  ('tva_sur_frais', 1, '^\s*T\.?V\.?A\b', 'FRAIS_BANCAIRES', 'tva'),
  ('frais_et_commissions', 2, '^\s*(FRAIS\b|COMM?\.|COMMISSIONS?\b)', 'FRAIS_BANCAIRES', 'commission'),
  ('agios', 3, '^\s*(AGIOS|INTERETS?\s+DEBITEURS?)\b', 'AGIOS_DECOUVERT', 'agios')
on conflict (code) do nothing;

alter table ref.libelles_de_frais_bancaires enable row level security;
alter table ref.libelles_de_frais_bancaires force row level security;
revoke all on table ref.libelles_de_frais_bancaires from public, anon;
grant select on table ref.libelles_de_frais_bancaires to authenticated;
drop policy if exists ref_libelles_de_frais_bancaires_sel on ref.libelles_de_frais_bancaires;
create policy ref_libelles_de_frais_bancaires_sel on ref.libelles_de_frais_bancaires
  for select to authenticated using (true);

create or replace function public.banque_frais_inscrire(
  p_ligne uuid, p_libelle text, p_lignes jsonb, p_pack_version uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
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
  if v_tenant not in (select app.engaged_orgs_as_expert())
     and v_tenant not in (select app.mes_dossiers_sans_cabinet()) then
    raise exception 'refus.banque.frais_reserves' using errcode = '42501';
  end if;
  if v_status <> 'ouverte'
     or exists (select 1 from banque.lettrage_etat t where t.ligne_id = p_ligne and t.active) then
    raise exception 'refus.banque.ligne_deja_lettree' using errcode = 'unique_violation';
  end if;
  if v_montant >= 0 then
    raise exception 'refus.banque.frais_sur_une_sortie' using errcode = 'check_violation';
  end if;

  select t.journal_code into v_journal
    from ref.libelles_de_frais_bancaires f
    join ref.entry_templates t on t.code = f.template_code
   where f.code = p_libelle;
  if v_journal is null then
    raise exception 'refus.banque.frais_libelle' using errcode = 'check_violation';
  end if;

  -- L'argent : une seule ligne au crédit, sur le compte de la banque, au montant de la sortie ;
  -- les autres au débit, à des montants positifs.
  if jsonb_typeof(p_lignes) <> 'array'
     or (select count(*) from jsonb_array_elements(p_lignes) x
          where (x ->> 'credit')::numeric > 0) <> 1
     or not exists (select 1 from jsonb_array_elements(p_lignes) x
                     where x ->> 'account_code' = v_compte
                       and (x ->> 'credit')::numeric = -v_montant
                       and (x ->> 'debit')::numeric = 0)
     or exists (select 1 from jsonb_array_elements(p_lignes) x
                 where (x ->> 'credit')::numeric = 0
                   and ((x ->> 'debit')::numeric <= 0 or x ->> 'account_code' = v_compte)) then
    raise exception 'refus.banque.frais_lignes' using errcode = 'check_violation';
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
    values (v_tenant, v_ecr, v_i, v_l ->> 'account_code', v_label,
            (v_l ->> 'debit')::numeric, (v_l ->> 'credit')::numeric,
            nullif(v_l ->> 'tax_code', ''));
  end loop;

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  perform public.banque_lettrer(p_ligne, v_ecr, 100::smallint, 0, 0::smallint, false,
                                p_pack_version);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'banque.frais_inscrits', 'socle', 'ecritures', v_ecr,
          p_pack_version,
          jsonb_build_object('ligne_id', p_ligne, 'libelle', p_libelle));

  return jsonb_build_object('ecriture_id', v_ecr);
end
$function$;

alter function public.banque_frais_inscrire(uuid, text, jsonb, uuid) owner to portier;
revoke all on function public.banque_frais_inscrire(uuid, text, jsonb, uuid) from public, anon;
grant execute on function public.banque_frais_inscrire(uuid, text, jsonb, uuid) to authenticated;

commit;
