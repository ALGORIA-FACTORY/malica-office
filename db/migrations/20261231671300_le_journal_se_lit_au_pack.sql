-- Le journal d'une écriture d'immobilisation ou de stock se lit au pack (audit de durcissement
-- du 16 décembre 2026, dettes R4-1 et R4-2 ; arbitrage du dirigeant le même jour).
--
-- Jusqu'ici, `immo_sortir` écrivait 'OD' et 'VEN' en dur, et les quatre portes de constat
-- (`immo_dotation_constater`, `immo_depreciation_constater`, `stocks_inventaire_constater`,
-- `stocks_depreciation_constater`) prenaient `p_journal DEFAULT 'OD'` : l'API ne passe jamais
-- ce paramètre, le journal était donc toujours 'OD', quel que soit le pack.
--
-- Désormais :
--   * `ref.journaux_du_role` dit, pour chaque version de pack, quel journal porte chaque
--     opération (même forme que `ref.role_bindings` pour les comptes) ;
--   * `app.journal_du_role(rôle, pack)` le lit, et REFUSE s'il manque : aucun repli ;
--   * `p_journal` reste dans la signature des quatre portes, comme surcharge explicite :
--     son défaut passe à NULL, et NULL veut dire « le journal du pack ».
--
-- La dotation (`immo_dotation_constater`) change aussi sa clôture : elle est réécrite dans
-- 20261231671400, qui la fait lire son journal par la même fonction.
--
-- Les valeurs de départ reprennent exactement ce que le code écrivait (OD, et VEN pour le
-- prix d'une cession) : aucune écriture ne change de journal par cette migration.

begin;

create table ref.journaux_du_role (
  pack_version_id uuid not null references ref.jurisdiction_packs(id),
  role_code       text not null check (role_code ~ '^[a-z]+(\.[a-z_]+)+$'),
  journal_code    text not null references ref.journals(code),
  justification   text not null check (length(btrim(justification)) > 0),
  primary key (pack_version_id, role_code)
);
create index journaux_du_role_journal_code_fk_idx on ref.journaux_du_role (journal_code);

comment on table ref.journaux_du_role is
  'Le journal de chaque opération que la base écrit elle-même (dotation, dépréciation, sortie d''immobilisation, inventaire et dépréciation de stock), par version de pack. Lu par app.journal_du_role, qui refuse s''il manque.';

alter table ref.journaux_du_role enable row level security;
alter table ref.journaux_du_role force row level security;
create policy ref_journaux_du_role_sel on ref.journaux_du_role
  for select to authenticated using (true);
grant select on ref.journaux_du_role to authenticated;

insert into ref.journaux_du_role (pack_version_id, role_code, journal_code, justification)
select p.id, v.role_code, v.journal_code, v.justification
  from ref.jurisdiction_packs p
 cross join (values
   ('immo.dotation',            'OD',
    'Dotation aux amortissements : opération d''inventaire, sans tiers (modèle IMMO_AMORTISSEMENT).'),
   ('immo.depreciation',        'OD',
    'Dépréciation d''une immobilisation et sa reprise (modèles IMMO_DEPRECIATION, IMMO_REPRISE_DEPRECIATION).'),
   ('immo.sortie',              'OD',
    'Sortie de l''actif, par cession ou mise au rebut (modèles IMMO_CESSION_SORTIE, IMMO_REBUT).'),
   ('immo.cession_prix',        'VEN',
    'Prix de cession d''une immobilisation, facturé au cessionnaire (modèle IMMO_CESSION_PRIX).'),
   ('stocks.inventaire',        'OD',
    'Variation de stock constatée à l''inventaire intermittent (modèles STOCK_VARIATION_*).'),
   ('stocks.depreciation',      'OD',
    'Dépréciation d''un stock et sa reprise (modèles STOCK_DEPRECIATION, STOCK_REPRISE_DEPRECIATION).')
 ) as v (role_code, journal_code, justification);

create function app.journal_du_role(p_role text, p_pack uuid)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_journal text;
begin
  select j.journal_code into v_journal
    from ref.journaux_du_role j
   where j.pack_version_id = p_pack and j.role_code = p_role;
  if v_journal is null then
    raise exception '%', app.refus_avec_valeurs('refus.journal.role_absent', 'role', p_role)
      using errcode = '22023', hint = 'journal.role_absent';
  end if;
  return v_journal;
end
$$;
comment on function app.journal_du_role(text, uuid) is
  'Le journal que le pack donne à une opération ; refuse s''il manque (aucun repli sur un journal écrit en dur).';
revoke all on function app.journal_du_role(text, uuid) from public;
grant execute on function app.journal_du_role(text, uuid) to portier;


-- Les quatre portes qui écrivent elles-mêmes leur journal le lisent au pack. Corps repris
-- à l'identique, seul le journal change (et le défaut de p_journal, de 'OD' à NULL).

CREATE OR REPLACE FUNCTION public.immo_sortir(p_asset uuid, p_motif text, p_at date, p_exercice smallint, p_mois smallint, p_dotation numeric, p_cumul numeric, p_prix_ht numeric, p_tva numeric, p_pack_version uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a record;
  v_dotees numeric;
  v_dote_exercice numeric;
  v_ecart numeric;
  v_deja_dote boolean;
  v_deprec numeric;
  v_vnc numeric;
  v_resultat numeric;
  v_ecr uuid;
  v_ecr_prix uuid;
  v_dot uuid;
  v_sortie uuid;
  v_ordinal smallint := 0;
  v_charge text;
  v_produit text;
  v_debiteur text;
  v_tva text;
begin
  if p_motif is null or p_motif not in ('cede', 'rebute') or p_at is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if coalesce(p_prix_ht, 0) < 0 or coalesce(p_tva, 0) < 0 or coalesce(p_dotation, 0) < 0 then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_motif = 'rebute' and (coalesce(p_prix_ht, 0) <> 0 or coalesce(p_tva, 0) <> 0) then
    raise exception 'refus.immo.sortie.prix_au_rebut' using errcode = '22023';
  end if;
  if p_exercice <> extract(year from p_at)::smallint then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;

  -- Le bien, que l'appelant voit, verrouillé : deux sorties simultanées
  -- liraient le même état.
  if not exists (select 1 from public.immo_assets_v v where v.id = p_asset) then
    raise exception 'refus.introuvable' using errcode = '42501';
  end if;
  select x.id, x.tenant_id, x.entity_id, x.vis, x.devise, x.label, x.status,
         x.valeur_brute, x.mise_en_service,
         c.account_immo, c.account_amort, c.account_dotation, c.account_deprec
    into a
    from immo.assets x
    join ref.immo_categories c on c.id = x.category_id
   where x.id = p_asset
     for update of x;

  if a.status <> 'en_service' then
    raise exception 'refus.immo.sortie.deja_sortie' using errcode = '22023';
  end if;
  if p_at < a.mise_en_service then
    raise exception 'refus.immo.sortie.avant_mise_en_service' using errcode = '22023';
  end if;

  -- Les dotations inscrites ; celle de l'exercice de sortie, si elle l'est
  -- déjà (une dotation annuelle posée avant la sortie), se reprend par
  -- l'écart — une écriture nouvelle (R7), jamais une réécriture.
  select coalesce(sum(d.dotation), 0),
         coalesce(sum(d.dotation) filter (where d.exercice = p_exercice), 0),
         bool_or(d.exercice = p_exercice)
    into v_dotees, v_dote_exercice, v_deja_dote
    from immo.dotations d
   where d.asset_id = p_asset;
  v_ecart := coalesce(p_dotation, 0) - v_dote_exercice;
  -- Le cumul du plan à la sortie, du Socle, est celui des livres : sinon un
  -- exercice antérieur n'a pas été doté.
  if v_dotees - v_dote_exercice + coalesce(p_dotation, 0) <> p_cumul then
    raise exception 'refus.immo.sortie.dotations_manquantes' using errcode = '22023';
  end if;

  select coalesce(sum(d.mouvement), 0) into v_deprec
    from immo.depreciations d where d.asset_id = p_asset;

  v_vnc := a.valeur_brute - p_cumul - v_deprec;
  if v_vnc < 0 then
    raise exception 'refus.immo.sortie.dotations_manquantes' using errcode = '22023';
  end if;
  v_resultat := coalesce(p_prix_ht, 0) - v_vnc;

  v_charge := app.compte_du_role(a.tenant_id, 'CHARGE_CESSION_IMMO', p_pack_version);

  -- L'écriture de sortie : la dotation de l'exercice, puis la sortie de l'actif.
  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                               devise, libelle, pack_version_id, status)
  values (a.tenant_id, a.entity_id, a.vis, app.journal_du_role('immo.sortie', p_pack_version), p_at, a.devise,
          case p_motif when 'cede' then 'Cession — sortie de l''actif — '
                       else 'Mise au rebut — ' end || a.label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  -- La dotation de l'exercice de sortie, ou l'écart avec celle déjà inscrite.
  if v_ecart > 0 then
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, 1, a.account_dotation,
            'Dotation de l''exercice de sortie — ' || a.label, v_ecart, 0),
           (a.tenant_id, v_ecr, 2, a.account_amort,
            'Amortissements — ' || a.label, 0, v_ecart);
    v_ordinal := 2;
  elsif v_ecart < 0 then
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, 1, a.account_amort,
            'Amortissements au-delà de la sortie — ' || a.label, -v_ecart, 0),
           (a.tenant_id, v_ecr, 2, a.account_dotation,
            'Dotation reprise au-delà de la sortie — ' || a.label, 0, -v_ecart);
    v_ordinal := 2;
  end if;
  if p_cumul > 0 then
    v_ordinal := v_ordinal + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, v_ordinal, a.account_amort,
            'Amortissements cumulés — ' || a.label, p_cumul, 0);
  end if;
  if v_deprec > 0 then
    v_ordinal := v_ordinal + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, v_ordinal, a.account_deprec,
            'Dépréciation cumulée — ' || a.label, v_deprec, 0);
  end if;
  if v_vnc > 0 then
    v_ordinal := v_ordinal + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, v_ordinal, v_charge,
            'Valeur nette comptable — ' || a.label, v_vnc, 0);
  end if;
  v_ordinal := v_ordinal + 1;
  insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                     libelle, debit, credit)
  values (a.tenant_id, v_ecr, v_ordinal, a.account_immo,
          'Valeur brute — ' || a.label, 0, a.valeur_brute);

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  -- La dotation de sortie se garde au registre quand l'exercice n'en avait
  -- pas ; sinon la ligne annuelle reste (R7), et l'écart est à l'écriture.
  if coalesce(p_dotation, 0) > 0 and not coalesce(v_deja_dote, false) then
    insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul,
                                vnc, ecriture_id, pack_version_id, created_by)
    values (a.tenant_id, p_asset, p_exercice, p_mois, p_dotation, p_cumul,
            a.valeur_brute - p_cumul, v_ecr, p_pack_version, auth.uid())
    returning id into v_dot;
  end if;

  -- Le prix de cession : le débiteur, le produit, la TVA saisie.
  if p_motif = 'cede' and coalesce(p_prix_ht, 0) > 0 then
    v_produit := app.compte_du_role(a.tenant_id, 'PRODUIT_CESSION_IMMO', p_pack_version);
    v_debiteur := app.compte_du_role(a.tenant_id, 'DIVERS_DEBITEURS_CREDITEURS', p_pack_version);
    insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                                 devise, libelle, pack_version_id, status)
    values (a.tenant_id, a.entity_id, a.vis, app.journal_du_role('immo.cession_prix', p_pack_version), p_at, a.devise,
            'Cession — prix de vente — ' || a.label, p_pack_version, 'proposee')
    returning id into v_ecr_prix;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr_prix, 1, v_debiteur, 'Prix de cession — ' || a.label,
            p_prix_ht + coalesce(p_tva, 0), 0),
           (a.tenant_id, v_ecr_prix, 2, v_produit, 'Produit de cession — ' || a.label,
            0, p_prix_ht);
    if coalesce(p_tva, 0) > 0 then
      v_tva := app.compte_du_role(a.tenant_id, 'TVA_COLLECTEE', p_pack_version);
      insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                         libelle, debit, credit)
      values (a.tenant_id, v_ecr_prix, 3, v_tva, 'TVA sur cession — ' || a.label, 0, p_tva);
    end if;
    update socle.ecritures
       set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
     where id = v_ecr_prix;
  end if;

  insert into immo.cessions (tenant_id, asset_id, at, prix, vnc, resultat, ecriture_id,
                             ecriture_prix_id, motif, created_by)
  values (a.tenant_id, p_asset, p_at, coalesce(p_prix_ht, 0), v_vnc, v_resultat, v_ecr,
          v_ecr_prix, p_motif, auth.uid())
  returning id into v_sortie;

  update immo.assets set status = p_motif where id = p_asset;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (a.tenant_id, auth.uid(), 'immo.sortie', 'immo', 'cessions', v_sortie, p_pack_version,
          jsonb_build_object('asset_id', p_asset, 'motif', p_motif, 'vnc', v_vnc,
                             'resultat', v_resultat, 'dotation', coalesce(p_dotation, 0),
                             'ecart_de_dotation', v_ecart,
                             'ecriture_id', v_ecr, 'ecriture_prix_id', v_ecr_prix));

  return jsonb_build_object('sortie_id', v_sortie, 'ecriture_id', v_ecr,
                            'ecriture_prix_id', v_ecr_prix, 'dotation_id', v_dot,
                            'vnc', v_vnc, 'resultat', v_resultat);
end
$function$;

CREATE OR REPLACE FUNCTION public.immo_depreciation_constater(p_asset uuid, p_at date, p_vnc numeric, p_valeur_recouvrable numeric, p_mouvement numeric, p_cumul numeric, p_pack_version uuid, p_note text DEFAULT NULL::text, p_journal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_entity uuid;
  v_vis app.vis_t;
  v_devise text;
  v_label text;
  v_acc_deprec text;
  v_acc_dot text;
  v_acc_rep text;
  v_abs numeric;
  v_ecr uuid;
  v_dep uuid;
begin
  select a.tenant_id, a.entity_id, a.vis, a.devise, a.label,
         c.account_deprec, c.account_deprec_dotation, c.account_deprec_reprise
    into v_tenant, v_entity, v_vis, v_devise, v_label,
         v_acc_deprec, v_acc_dot, v_acc_rep
    from immo.assets a
    join ref.immo_categories c on c.id = a.category_id
   where a.id = p_asset;

  if v_tenant is null then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
  end if;
  if coalesce(p_mouvement, 0) = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;

  v_abs := abs(p_mouvement);

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('immo.depreciation', p_pack_version)), p_at, v_devise,
          case when p_mouvement > 0 then 'Dépréciation — ' else 'Reprise de dépréciation — ' end
            || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  if p_mouvement > 0 then
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (v_tenant, v_ecr, 1, v_acc_dot, 'Dotation dépréciation — ' || v_label, v_abs, 0),
           (v_tenant, v_ecr, 2, v_acc_deprec, 'Dépréciation — ' || v_label, 0, v_abs);
  else
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (v_tenant, v_ecr, 1, v_acc_deprec, 'Dépréciation — ' || v_label, v_abs, 0),
           (v_tenant, v_ecr, 2, v_acc_rep, 'Reprise dépréciation — ' || v_label, 0, v_abs);
  end if;

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  insert into immo.depreciations (tenant_id, asset_id, at, vnc, valeur_recouvrable,
                                  mouvement, cumul, note, ecriture_id, created_by)
  values (v_tenant, p_asset, p_at, p_vnc, p_valeur_recouvrable, p_mouvement, p_cumul,
          p_note, v_ecr, auth.uid())
  returning id into v_dep;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'immo.depreciation_constatee', 'immo', 'depreciations',
          v_dep, p_pack_version,
          jsonb_build_object('asset_id', p_asset, 'at', p_at, 'mouvement', p_mouvement,
                             'ecriture_id', v_ecr, 'note', p_note));

  return jsonb_build_object('depreciation_id', v_dep, 'ecriture_id', v_ecr);
end $function$;

CREATE OR REPLACE FUNCTION public.stocks_inventaire_constater(p_item uuid, p_period text, p_initial numeric, p_final numeric, p_variation numeric, p_pack_version uuid, p_date date, p_journal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_entity uuid;
  v_vis app.vis_t;
  v_devise text;
  v_label text;
  v_acc_stock text;
  v_acc_var text;
  v_abs numeric;
  v_ecr uuid;
  v_inv uuid;
begin
  select i.tenant_id, i.entity_id, i.vis, i.devise, i.designation,
         coalesce(c.account_stock, i.account_stock),
         coalesce(c.account_variation, i.account_variation)
    into v_tenant, v_entity, v_vis, v_devise, v_label, v_acc_stock, v_acc_var
    from stocks.items i
    left join ref.stock_categories c on c.id = i.category_id
   where i.id = p_item;

  if v_tenant is null then
    raise exception 'refus.introuvable.article' using errcode = '42501';
  end if;
  if coalesce(p_variation, 0) = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;
  if exists (select 1 from stocks.inventaires s
              where s.tenant_id = v_tenant and s.item_id = p_item and s.period = p_period) then
    raise exception 'refus.stocks.inventaire_deja' using errcode = 'unique_violation';
  end if;

  v_abs := abs(p_variation);

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('stocks.inventaire', p_pack_version)), p_date, v_devise,
          'Variation de stock ' || p_period || ' — ' || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  if p_variation > 0 then
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (v_tenant, v_ecr, 1, v_acc_stock, 'Stock final — ' || v_label, v_abs, 0),
           (v_tenant, v_ecr, 2, v_acc_var, 'Variation de stock — ' || v_label, 0, v_abs);
  else
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (v_tenant, v_ecr, 1, v_acc_var, 'Variation de stock — ' || v_label, v_abs, 0),
           (v_tenant, v_ecr, 2, v_acc_stock, 'Stock initial — ' || v_label, 0, v_abs);
  end if;

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  insert into stocks.inventaires (tenant_id, item_id, period, initial, final, variation,
                                  ecriture_id, pack_version_id, created_by)
  values (v_tenant, p_item, p_period, p_initial, p_final, p_variation,
          v_ecr, p_pack_version, auth.uid())
  returning id into v_inv;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'stock.inventaire_constate', 'stocks', 'inventaires', v_inv,
          p_pack_version,
          jsonb_build_object('item_id', p_item, 'period', p_period,
                             'variation', p_variation, 'ecriture_id', v_ecr));

  return jsonb_build_object('inventaire_id', v_inv, 'ecriture_id', v_ecr);
end $function$;

CREATE OR REPLACE FUNCTION public.stocks_depreciation_constater(p_item uuid, p_at date, p_valeur_stock numeric, p_valeur_nette numeric, p_mouvement numeric, p_cumul numeric, p_pack_version uuid, p_note text DEFAULT NULL::text, p_journal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_entity uuid;
  v_vis app.vis_t;
  v_devise text;
  v_label text;
  v_acc_prov text;
  v_acc_dot text;
  v_acc_rep text;
  v_abs numeric;
  v_ecr uuid;
  v_dep uuid;
begin
  select i.tenant_id, i.entity_id, i.vis, i.devise, i.designation,
         c.account_provision, c.account_provision_dotation, c.account_provision_reprise
    into v_tenant, v_entity, v_vis, v_devise, v_label, v_acc_prov, v_acc_dot, v_acc_rep
    from stocks.items i
    join ref.stock_categories c on c.id = i.category_id
   where i.id = p_item;

  if v_tenant is null then
    raise exception 'refus.stocks.article_sans_categorie'
      using errcode = '42501';
  end if;
  if coalesce(p_mouvement, 0) = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;

  v_abs := abs(p_mouvement);

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('stocks.depreciation', p_pack_version)), p_at, v_devise,
          case when p_mouvement > 0 then 'Dépréciation de stock — '
               else 'Reprise de dépréciation de stock — ' end || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  if p_mouvement > 0 then
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (v_tenant, v_ecr, 1, v_acc_dot, 'Dotation provision stock — ' || v_label, v_abs, 0),
           (v_tenant, v_ecr, 2, v_acc_prov, 'Provision stock — ' || v_label, 0, v_abs);
  else
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (v_tenant, v_ecr, 1, v_acc_prov, 'Provision stock — ' || v_label, v_abs, 0),
           (v_tenant, v_ecr, 2, v_acc_rep, 'Reprise provision stock — ' || v_label, 0, v_abs);
  end if;

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  insert into stocks.depreciations (tenant_id, item_id, at, valeur_stock, valeur_nette,
                                    mouvement, cumul, note, ecriture_id, pack_version_id,
                                    created_by)
  values (v_tenant, p_item, p_at, p_valeur_stock, p_valeur_nette, p_mouvement, p_cumul,
          p_note, v_ecr, p_pack_version, auth.uid())
  returning id into v_dep;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'stock.depreciation_constatee', 'stocks', 'depreciations',
          v_dep, p_pack_version,
          jsonb_build_object('item_id', p_item, 'at', p_at, 'mouvement', p_mouvement,
                             'ecriture_id', v_ecr));

  return jsonb_build_object('depreciation_id', v_dep, 'ecriture_id', v_ecr);
end $function$;

commit;
