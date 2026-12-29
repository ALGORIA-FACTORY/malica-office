-- La TVA non déductible a son code, son motif et sa place dans la déclaration.
--
-- Aucun code ne disait « cette TVA ne se déduit pas » : un ticket de carburant ne s'inscrivait
-- qu'avec le code « exonéré », et sa base gonflait la ligne de la TVA déductible.
--
--   1. Deux codes de taxe réservés aux achats : la TVA payée et non déduite (elle est au coût), et
--      le fournisseur qui n'en facture pas. `sens` dit le côté qui les porte, `motif_requis` qu'une
--      personne doit dire pourquoi. Aucune pièce ne les imprime : une lecture ne les choisit jamais.
--   2. Les motifs, liste fermée (Code de la TVA, art. 9, 10 et 18).
--   3. L'usage d'un véhicule : une voiture de tourisme ne déduit pas, un utilitaire déduit. Le
--      cabinet répond ; sans réponse, la TVA reste au coût.
--   4. Les « Autres indications » de la déclaration : trois lignes d'information, hors TVA.
--   5. Le modèle d'un achat de services : sa TVA non récupérable rejoint la charge, comme celle d'un
--      achat de biens. Le compte 6652 reste à une TVA qu'aucun coût ne peut recevoir.
--
-- REJEU (R11) : dates en littéral, aucune horloge.

begin;

-- --- 1. Les codes --------------------------------------------------------------------------------

alter table ref.tva_rates
  add column sens text not null default 'tous' check (sens in ('tous', 'achat', 'vente')),
  add column motif_requis boolean not null default false;

comment on column ref.tva_rates.sens is
  'Le côté qui peut porter ce code. Un code réservé à un côté dit un traitement comptable : aucune '
  'pièce ne l''imprime, une lecture ne le choisit jamais.';
comment on column ref.tva_rates.motif_requis is
  'Ce code couvre une TVA payée et non déduite : l''écriture dit pourquoi '
  '(ref.motifs_de_tva_non_deductible).';

insert into ref.tva_rates
  (pack_version_id, code, label, rate, valid_from, legal_reference, sens, motif_requis)
select p.id, v.code, v.label, 0, date '2026-01-01', v.reference, 'achat', v.motif_requis
  from ref.jurisdiction_packs p
 cross join (values
   ('TVAND', 'TVA non déductible (comprise dans le coût)', 'Code TVA, art. 9-I-2, 10 et 18', true),
   ('SANSTVA', 'Fournisseur ne facturant pas de TVA', 'Code TVA, art. 1 et 2', false)
 ) as v(code, label, reference, motif_requis)
 where p.jurisdiction = 'TN';

insert into ref.labels (ns, key, locale, value) values
  ('tva_rate', 'TVAND', 'fr', 'TVA non déductible (comprise dans le coût)'),
  ('tva_rate', 'TVAND', 'en', 'Non-deductible VAT (included in cost)'),
  ('tva_rate', 'TVAND', 'ar', 'أداء غير قابل للطرح (مدمج في الكلفة)'),
  ('tva_rate', 'SANSTVA', 'fr', 'Fournisseur ne facturant pas de TVA'),
  ('tva_rate', 'SANSTVA', 'en', 'Supplier not charging VAT'),
  ('tva_rate', 'SANSTVA', 'ar', 'مزود لا يوظف الأداء');

create or replace view public.ref_tva_rates_v with (security_invoker = true) as
  select id, pack_version_id, code, label, rate, valid_from, valid_to, legal_reference,
         sens, motif_requis
    from ref.tva_rates;

-- --- 2. Les motifs --------------------------------------------------------------------------------

create table ref.motifs_de_tva_non_deductible (
  code            text primary key check (code ~ '^[A-Z][A-Z0-9_]*$'),
  ordre           smallint not null unique,
  -- La part qu'un assujetti partiel ne déduit pas : la ligne entière est une taxe.
  part_du_prorata boolean not null,
  -- Les types de pièce qui n'ouvrent jamais de déduction : ce motif leur est proposé d'office.
  types_de_piece  text[] not null,
  legal_reference text not null check (length(btrim(legal_reference)) > 0)
);

comment on table ref.motifs_de_tva_non_deductible is
  'Pourquoi une TVA payée ne se déduit pas : la liste fermée que l''écriture consigne.';

alter table ref.motifs_de_tva_non_deductible enable row level security;
alter table ref.motifs_de_tva_non_deductible force row level security;
revoke all on table ref.motifs_de_tva_non_deductible from public, anon;
grant select on table ref.motifs_de_tva_non_deductible to authenticated;
create policy ref_motifs_de_tva_non_deductible_sel on ref.motifs_de_tva_non_deductible
  for select to authenticated using (true);

insert into ref.motifs_de_tva_non_deductible
  (code, ordre, part_du_prorata, types_de_piece, legal_reference)
values
  ('PIECE_NON_CONFORME', 1, false, '{ticket_caisse,recu_de_paiement}',
   'Code TVA, art. 9-I-2 a et 18-II'),
  ('VOITURE_TOURISME', 2, false, '{}', 'Code TVA, art. 10-1'),
  ('FORFAITAIRE', 3, false, '{}', 'Code TVA, art. 10-2'),
  ('REGIME_PRIVILEGIE', 4, false, '{}', 'Code TVA, art. 10-4'),
  ('HORS_EXPLOITATION', 5, false, '{}', 'Code TVA, art. 9-I'),
  ('PRORATA', 6, true, '{}', 'Code TVA, art. 9-II');

insert into ref.labels (ns, key, locale, value) values
  ('motif_tva_non_deductible', 'PIECE_NON_CONFORME', 'fr', 'Ticket, reçu ou facture incomplète'),
  ('motif_tva_non_deductible', 'PIECE_NON_CONFORME', 'en', 'Receipt or incomplete invoice'),
  ('motif_tva_non_deductible', 'PIECE_NON_CONFORME', 'ar', 'تذكرة أو وصل أو فاتورة منقوصة'),
  ('motif_tva_non_deductible', 'VOITURE_TOURISME', 'fr', 'Voiture de tourisme'),
  ('motif_tva_non_deductible', 'VOITURE_TOURISME', 'en', 'Passenger car'),
  ('motif_tva_non_deductible', 'VOITURE_TOURISME', 'ar', 'سيارة سياحية'),
  ('motif_tva_non_deductible', 'FORFAITAIRE', 'fr', 'Fournisseur au régime forfaitaire'),
  ('motif_tva_non_deductible', 'FORFAITAIRE', 'en', 'Supplier under the flat-rate scheme'),
  ('motif_tva_non_deductible', 'FORFAITAIRE', 'ar', 'مزود خاضع للنظام التقديري'),
  ('motif_tva_non_deductible', 'REGIME_PRIVILEGIE', 'fr', 'Payé dans un État à régime fiscal privilégié'),
  ('motif_tva_non_deductible', 'REGIME_PRIVILEGIE', 'en', 'Paid to a State with a privileged tax regime'),
  ('motif_tva_non_deductible', 'REGIME_PRIVILEGIE', 'ar', 'مدفوع إلى دولة ذات نظام جبائي تفاضلي'),
  ('motif_tva_non_deductible', 'HORS_EXPLOITATION', 'fr', 'Dépense hors de l''activité taxable'),
  ('motif_tva_non_deductible', 'HORS_EXPLOITATION', 'en', 'Expense outside the taxable activity'),
  ('motif_tva_non_deductible', 'HORS_EXPLOITATION', 'ar', 'مصروف خارج النشاط الخاضع للأداء'),
  ('motif_tva_non_deductible', 'PRORATA', 'fr', 'Part non déductible du prorata'),
  ('motif_tva_non_deductible', 'PRORATA', 'en', 'Non-deductible pro rata share'),
  ('motif_tva_non_deductible', 'PRORATA', 'ar', 'الجزء غير القابل للطرح حسب نسبة الطرح'),
  ('motif_tva_non_deductible_aide', 'PIECE_NON_CONFORME', 'fr',
   'Demandez une facture au nom de la société pour déduire la TVA.'),
  ('motif_tva_non_deductible_aide', 'PIECE_NON_CONFORME', 'en',
   'Ask for an invoice in the company''s name to deduct the VAT.'),
  ('motif_tva_non_deductible_aide', 'PIECE_NON_CONFORME', 'ar',
   'اطلب فاتورة باسم الشركة لطرح الأداء.');

-- Le motif de chaque ligne se consigne avec l'écriture, et dit la part qui est une taxe.
insert into ref.faits_consignables (action, object_schema, object_table, garde, sort_order)
values ('ecriture.tva_non_deductible', 'socle', 'ecritures', 'redacteur', 40);

-- --- 3. L'usage d'un véhicule ---------------------------------------------------------------------

create table ref.usages_du_vehicule (
  code            text primary key check (code ~ '^[a-z_]+$'),
  ordre           smallint not null unique,
  -- Pourquoi la TVA ne se déduit pas ; nul : elle se déduit.
  motif           text references ref.motifs_de_tva_non_deductible (code),
  -- L'usage retenu tant que personne n'a répondu.
  par_defaut      boolean not null,
  legal_reference text not null check (length(btrim(legal_reference)) > 0)
);
create unique index usages_du_vehicule_un_defaut on ref.usages_du_vehicule (par_defaut)
  where par_defaut;
create index usages_du_vehicule_motif_fk_idx on ref.usages_du_vehicule (motif);

comment on table ref.usages_du_vehicule is
  'À quoi sert le véhicule d''un achat, et si sa TVA se déduit.';

alter table ref.usages_du_vehicule enable row level security;
alter table ref.usages_du_vehicule force row level security;
revoke all on table ref.usages_du_vehicule from public, anon;
grant select on table ref.usages_du_vehicule to authenticated, portier;
create policy ref_usages_du_vehicule_sel on ref.usages_du_vehicule
  for select to authenticated using (true);

insert into ref.usages_du_vehicule (code, ordre, motif, par_defaut, legal_reference) values
  ('utilitaire', 1, null, false, 'Code TVA, art. 9-I et 10-1'),
  ('tourisme', 2, 'VOITURE_TOURISME', true, 'Code TVA, art. 10-1'),
  ('objet_de_l_exploitation', 3, null, false, 'Code TVA, art. 10-1');

insert into ref.labels (ns, key, locale, value) values
  ('usage_du_vehicule', 'utilitaire', 'fr', 'Utilitaire'),
  ('usage_du_vehicule', 'utilitaire', 'en', 'Commercial vehicle'),
  ('usage_du_vehicule', 'utilitaire', 'ar', 'سيارة نفعية'),
  ('usage_du_vehicule', 'tourisme', 'fr', 'Voiture de tourisme'),
  ('usage_du_vehicule', 'tourisme', 'en', 'Passenger car'),
  ('usage_du_vehicule', 'tourisme', 'ar', 'سيارة سياحية'),
  ('usage_du_vehicule', 'objet_de_l_exploitation', 'fr', 'Objet de l''activité (loueur, taxi)'),
  ('usage_du_vehicule', 'objet_de_l_exploitation', 'en', 'The business itself (rental, taxi)'),
  ('usage_du_vehicule', 'objet_de_l_exploitation', 'ar', 'موضوع النشاط (كراء السيارات، التاكسي)');

-- La réponse est une précision de la pièce, en ajout seul : la plus récente fait foi.
create policy capture_precisions_ins_usage_du_vehicule on capture.precisions
  for insert to authenticated
  with check (champ = 'usage_du_vehicule' and decided_by = (select auth.uid())
              and app.supervise_le_dossier(tenant_id) and app.piece_lisible(piece_id));

create function public.usage_du_vehicule_dire(p_piece uuid, p_usage text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_piece   uuid := app.version_courante(p_piece);
  v_dossier uuid;
  v_id      uuid;
begin
  if not exists (select 1 from ref.usages_du_vehicule u where u.code = p_usage) then
    raise exception 'refus.vehicule.saisie' using errcode = '22023';
  end if;
  select p.tenant_id into v_dossier
    from capture.pieces p where p.id = v_piece and app.piece_lisible(p.id);
  if v_dossier is null or not app.supervise_le_dossier(v_dossier) then
    raise exception 'refus.vehicule.droits' using errcode = '42501';
  end if;
  insert into capture.precisions (tenant_id, piece_id, champ, valeur)
  values (v_dossier, v_piece, 'usage_du_vehicule', p_usage)
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  values (v_dossier, auth.uid(), 'piece.precisee', 'capture', 'precisions', v_id,
          jsonb_build_object('piece_id', v_piece, 'champ', 'usage_du_vehicule', 'valeur', p_usage,
                             'par_le_cabinet', true));
  return v_id;
end
$$;

alter function public.usage_du_vehicule_dire(uuid, text) owner to portier;
revoke all on function public.usage_du_vehicule_dire(uuid, text) from public, anon;
grant execute on function public.usage_du_vehicule_dire(uuid, text) to authenticated;

-- --- 4. Les autres indications de la déclaration ---------------------------------------------------

alter table ref.tva_declaration_lignes add column tax_code text;
alter table ref.tva_declaration_lignes drop constraint tva_declaration_lignes_sens_check;
alter table ref.tva_declaration_lignes
  add constraint tva_declaration_lignes_sens_check
  check (sens in ('collectee', 'deductible', 'information'));
-- Une ligne d'information reçoit un code de taxe d'achat ; une ligne de TVA, une nature.
alter table ref.tva_declaration_lignes
  add constraint tva_declaration_lignes_code_de_taxe_check
  check ((sens = 'information') = (tax_code is not null) and (tax_code is null or nature is null));
drop index ref.tva_declaration_lignes_une_par_nature;
create unique index tva_declaration_lignes_une_par_nature on ref.tva_declaration_lignes
  (pack_version_id, sens, coalesce(nature, ''), coalesce(tax_code, ''), valid_from);

comment on column ref.tva_declaration_lignes.tax_code is
  'Le code de taxe dont une ligne d''information reçoit les achats, hors TVA ; nul pour une ligne '
  'de TVA.';

insert into ref.tva_declaration_lignes
  (pack_version_id, code, sens, nature, tax_code, ordinal, label, reference, incertain, valid_from)
select p.id, v.code, 'information', null, v.tax_code, v.ordinal, v.label,
       'Imprimé de la déclaration mensuelle 2026, « Autres indications » (إرشادات أخرى).', false,
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('ACHATS_SANS_DROIT_A_DEDUCTION', 'TVAND', 40,
    'Achats soumis à la TVA sans droit à déduction, hors TVA'),
   ('ACHATS_AUPRES_DE_NON_ASSUJETTIS', 'SANSTVA', 50, 'Achats auprès de non-assujettis'),
   ('ACHATS_EXONERES', 'EXO', 60, 'Achats exonérés de TVA')
 ) as v(code, tax_code, ordinal, label)
 where p.jurisdiction = 'TN';

insert into ref.labels (ns, key, locale, value) values
  ('tva_declaration_ligne', 'ACHATS_SANS_DROIT_A_DEDUCTION', 'fr',
   'Achats soumis à la TVA sans droit à déduction, hors TVA'),
  ('tva_declaration_ligne', 'ACHATS_SANS_DROIT_A_DEDUCTION', 'en',
   'Purchases with VAT but no right to deduct, before VAT'),
  ('tva_declaration_ligne', 'ACHATS_SANS_DROIT_A_DEDUCTION', 'ar',
   'شراءات خاضعة للأداء لا تخوّل حق الطرح، دون أداء'),
  ('tva_declaration_ligne', 'ACHATS_AUPRES_DE_NON_ASSUJETTIS', 'fr', 'Achats auprès de non-assujettis'),
  ('tva_declaration_ligne', 'ACHATS_AUPRES_DE_NON_ASSUJETTIS', 'en',
   'Purchases from suppliers not liable for VAT'),
  ('tva_declaration_ligne', 'ACHATS_AUPRES_DE_NON_ASSUJETTIS', 'ar', 'شراءات من غير الخاضعين للأداء'),
  ('tva_declaration_ligne', 'ACHATS_EXONERES', 'fr', 'Achats exonérés de TVA'),
  ('tva_declaration_ligne', 'ACHATS_EXONERES', 'en', 'VAT-exempt purchases'),
  ('tva_declaration_ligne', 'ACHATS_EXONERES', 'ar', 'شراءات معفاة من الأداء');

-- --- 5. Le modèle d'un achat de services -----------------------------------------------------------

delete from ref.entry_template_lines
 where template_code = 'ACHAT_TVA_NON_RECUPERABLE_SERVICE'
   and role_code = 'TVA_NON_RECUPERABLE_CHARGE';
update ref.entry_template_lines
   set grandeur = 'montant_ht + tva_nd',
       note = 'Le compte de la nature de la ligne ; la TVA non déductible rejoint ce coût.'
 where template_code = 'ACHAT_TVA_NON_RECUPERABLE_SERVICE'
   and role_code = 'ACHAT_SERVICES_EXTERIEURS';
update ref.entry_template_lines
   set ordre = 2
 where template_code = 'ACHAT_TVA_NON_RECUPERABLE_SERVICE'
   and role_code = 'FOURNISSEUR_COLLECTIF';

commit;
