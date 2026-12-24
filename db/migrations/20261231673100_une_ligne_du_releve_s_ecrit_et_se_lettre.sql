-- Une ligne du relevé s'écrit et se lettre en un geste.
--
-- Décision du dirigeant (24 décembre 2026, maquette « Banque ») : une sortie sans vis-à-vis
-- s'inscrit depuis sa ligne, quelle que soit sa nature — frais, intérêts débiteurs, échéance de
-- prêt, cotisations, impôts, salaires, virement interne, autre. Jusqu'ici, seuls les frais dont la
-- TVA se prouvait s'inscrivaient ; le reste n'offrait qu'« Ignorer ».
--
-- `ref.natures_d_ecriture_bancaire` dit ces natures : leur rang à l'écran, le modèle d'écriture qui
-- donne leurs comptes et leur journal (`ref.entry_templates`), le motif qui les reconnaît dans le
-- libellé, et le paramètre daté du pack (`ref.socle_params`) qui donne les codes de taxe offerts
-- quand le modèle porte une ligne de TVA : une loi nouvelle s'y saisit. Les frais et les
-- intérêts se reconnaissent par `ref.libelles_de_frais_bancaires`, au même modèle : leur motif est
-- nul ici. Les motifs semés sont un point de départ, à relire par la comptabilité.
--
-- Malica prépare, le comptable décide : la nature reconnue n'est qu'une présélection, une échéance
-- ne devine pas sa part d'intérêts, une commission sans ligne de TVA attend le choix de la taxe
-- (sa TVA ne se déduit pas d'office), et un impôt n'a pas de compte tant qu'on ne l'a pas choisi.
--
-- La porte `banque_ecriture_inscrire` remplace `banque_frais_inscrire` : l'écriture d'UNE ligne,
-- sans pièce (son justificatif est la ligne du relevé), lettrée aussitôt. Elle contrôle l'argent :
-- une sortie encore ouverte, une seule ligne sur le compte de la banque, au crédit, au montant de
-- la sortie. L'équilibre, le plan et la période restent ceux de la base.
--
-- REJEU (R11) : `create table if not exists`, `on conflict do nothing`, `create or replace`.

begin;

create table if not exists ref.natures_d_ecriture_bancaire (
  code          text primary key check (code ~ '^[a-z][a-z_]*$'),
  rang          integer not null unique,
  template_code text references ref.entry_templates (code),
  journal_code  text references ref.journals (code),
  motif         text,
  -- Le paramètre du pack qui dit les codes de taxe offerts, nul quand la nature n'en porte pas.
  taxe_param    text,
  created_at    timestamptz not null default now(),
  -- Le journal vient du modèle ; une nature sans modèle dit le sien.
  check ((template_code is null) <> (journal_code is null))
);

create index if not exists natures_d_ecriture_bancaire_template_idx
  on ref.natures_d_ecriture_bancaire (template_code);
create index if not exists natures_d_ecriture_bancaire_journal_idx
  on ref.natures_d_ecriture_bancaire (journal_code);

comment on table ref.natures_d_ecriture_bancaire is
  'Les natures d''écriture qu''une sortie du relevé peut recevoir : rang à l''écran, modèle d''écriture '
  '(comptes et journal), motif qui la reconnaît (expression régulière JavaScript, sans casse, sur le '
  'libellé sans accents ; nul : reconnue par ref.libelles_de_frais_bancaires, ou choisie), paramètre '
  'daté (ref.socle_params) des codes de taxe offerts. Libellés : ref.labels, espace nature_d_ecriture_bancaire. Décision du dirigeant, '
  '24 décembre 2026.';

-- Les codes offerts sur une commission, dans l'ordre de l'écran, le premier au taux normal.
insert into ref.socle_params (pack_version_id, code, value_text, legal_reference, valid_from)
select p.id, 'banque.frais.codes_de_taxe', 'TVA19,EXO',
       'Défaut livré, à confirmer par un expert-comptable : taux normal, ou exonéré quand la banque '
       'ne facture pas de TVA. Le comptable choisit sur chaque écriture.',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

insert into ref.natures_d_ecriture_bancaire
  (code, rang, template_code, journal_code, motif, taxe_param) values
  ('frais', 1, 'FRAIS_BANCAIRES', null, null, 'banque.frais.codes_de_taxe'),
  ('interets', 2, 'AGIOS_DECOUVERT', null, null, null),
  ('pret', 3, 'EMPRUNT_ECHEANCE', null,
   '\b(ECHEANCES?|REMB(OURSEMENT)?S?)\b.*\b(PRETS?|CREDITS?|EMPRUNTS?)\b', null),
  ('cotisations', 4, 'PAIE_CNSS_REGLEMENT', null, '\bC\.?N\.?S\.?S\b', null),
  ('impots', 5, null, 'BQ',
   '\b(IMPOTS?|TAXES?|T\.?C\.?L|RECETTE\s+DES\s+FINANCES|TELEDECLARATIONS?)\b', null),
  ('salaires', 6, 'PAIE_REGLEMENT', null, '\b(SALAIRES?|PAIES?)\b', null),
  ('interne', 7, 'VIREMENT_INTERNE', null, '\bVIR(EMENT)?S?\b.*\bINTERNES?\b', null),
  ('autre', 8, null, 'BQ', null, null)
on conflict (code) do nothing;

insert into ref.labels (ns, key, locale, value) values
  ('nature_d_ecriture_bancaire', 'frais', 'fr', 'Frais et commissions'),
  ('nature_d_ecriture_bancaire', 'frais', 'en', 'Fees and commissions'),
  ('nature_d_ecriture_bancaire', 'frais', 'ar', 'مصاريف وعمولات'),
  ('nature_d_ecriture_bancaire', 'interets', 'fr', 'Intérêts débiteurs'),
  ('nature_d_ecriture_bancaire', 'interets', 'en', 'Overdraft interest'),
  ('nature_d_ecriture_bancaire', 'interets', 'ar', 'فوائد مدينة'),
  ('nature_d_ecriture_bancaire', 'pret', 'fr', 'Échéance de prêt'),
  ('nature_d_ecriture_bancaire', 'pret', 'en', 'Loan instalment'),
  ('nature_d_ecriture_bancaire', 'pret', 'ar', 'قسط قرض'),
  ('nature_d_ecriture_bancaire', 'cotisations', 'fr', 'Cotisations CNSS'),
  ('nature_d_ecriture_bancaire', 'cotisations', 'en', 'CNSS contributions'),
  ('nature_d_ecriture_bancaire', 'cotisations', 'ar', 'مساهمات الضمان الاجتماعي'),
  ('nature_d_ecriture_bancaire', 'impots', 'fr', 'Impôts et taxes'),
  ('nature_d_ecriture_bancaire', 'impots', 'en', 'Taxes and duties'),
  ('nature_d_ecriture_bancaire', 'impots', 'ar', 'ضرائب ومعاليم'),
  ('nature_d_ecriture_bancaire', 'salaires', 'fr', 'Salaires'),
  ('nature_d_ecriture_bancaire', 'salaires', 'en', 'Salaries'),
  ('nature_d_ecriture_bancaire', 'salaires', 'ar', 'أجور'),
  ('nature_d_ecriture_bancaire', 'interne', 'fr', 'Virement interne'),
  ('nature_d_ecriture_bancaire', 'interne', 'en', 'Internal transfer'),
  ('nature_d_ecriture_bancaire', 'interne', 'ar', 'تحويل داخلي'),
  ('nature_d_ecriture_bancaire', 'autre', 'fr', 'Autre'),
  ('nature_d_ecriture_bancaire', 'autre', 'en', 'Other'),
  ('nature_d_ecriture_bancaire', 'autre', 'ar', 'أخرى')
on conflict (ns, key, locale) do nothing;

alter table ref.natures_d_ecriture_bancaire enable row level security;
alter table ref.natures_d_ecriture_bancaire force row level security;
revoke all on table ref.natures_d_ecriture_bancaire from public, anon;
grant select on table ref.natures_d_ecriture_bancaire to authenticated;
drop policy if exists ref_natures_d_ecriture_bancaire_sel on ref.natures_d_ecriture_bancaire;
create policy ref_natures_d_ecriture_bancaire_sel on ref.natures_d_ecriture_bancaire
  for select to authenticated using (true);

comment on column ref.libelles_de_frais_bancaires.regime is
  'Le code de taxe d''un frais sans ligne de TVA, quand la comptabilité l''a dit : il se présélectionne. '
  'Nul : le comptable choisit la taxe sur la ligne.';

create or replace function public.banque_ecriture_inscrire(
  p_ligne uuid, p_nature text, p_lignes jsonb, p_pack_version uuid)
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
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  if v_status <> 'ouverte'
     or exists (select 1 from banque.lettrage_etat t where t.ligne_id = p_ligne and t.active) then
    raise exception 'refus.banque.ligne_deja_lettree' using errcode = 'unique_violation';
  end if;
  if v_montant >= 0 then
    raise exception 'refus.banque.ecriture_sur_une_sortie' using errcode = 'check_violation';
  end if;

  select coalesce(t.journal_code, n.journal_code) into v_journal
    from ref.natures_d_ecriture_bancaire n
    left join ref.entry_templates t on t.code = n.template_code
   where n.code = p_nature;
  if v_journal is null then
    raise exception 'refus.banque.ecriture_nature' using errcode = 'check_violation';
  end if;

  -- L'argent : une seule ligne sur le compte de la banque, au crédit, au montant de la sortie. Les
  -- autres lignes vont où le comptable les met, chacune d'un seul côté.
  if jsonb_typeof(p_lignes) <> 'array'
     or (select count(*) from jsonb_array_elements(p_lignes) x
          where x ->> 'account_code' = v_compte) <> 1
     or not exists (select 1 from jsonb_array_elements(p_lignes) x
                     where x ->> 'account_code' = v_compte
                       and (x ->> 'credit')::numeric = -v_montant
                       and (x ->> 'debit')::numeric = 0) then
    raise exception 'refus.banque.ecriture_lignes' using errcode = 'check_violation';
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

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'banque.ecriture_inscrite', 'socle', 'ecritures', v_ecr,
          p_pack_version,
          jsonb_build_object('ligne_id', p_ligne, 'nature', p_nature));

  return jsonb_build_object('ecriture_id', v_ecr);
end
$function$;

alter function public.banque_ecriture_inscrire(uuid, text, jsonb, uuid) owner to portier;
revoke all on function public.banque_ecriture_inscrire(uuid, text, jsonb, uuid) from public, anon;
grant execute on function public.banque_ecriture_inscrire(uuid, text, jsonb, uuid) to authenticated;

drop function if exists public.banque_frais_inscrire(uuid, text, jsonb, uuid);

commit;
