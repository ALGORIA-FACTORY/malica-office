-- Les portes des stocks refont le compte sur les livres.
--
-- Elles inscrivaient le stock de départ, la variation et la perte que l'écran leur donnait : un mois
-- ancien, ou une lecture manquée, comptait le stock deux fois. Le stock de départ est désormais le
-- stock final du dernier mois constaté, la variation et la perte à inscrire s'en déduisent, et un
-- montant reçu qui n'est pas le leur se refuse (`refus.livres.calcul_perime`).
--
-- Règles posées : les mois se constatent dans l'ordre ; l'écriture d'un mois tombe dans ce mois ; une
-- dépréciation suit la dernière ; une quantité est positive, un coût ne se saisit pas négatif.
--
-- La valeur finale (coût moyen ou premier entré) reste celle que le moteur du socle calcule sur les
-- mouvements inscrits.
--
-- Mêmes signatures, mêmes droits, même propriétaire : `create or replace`.
begin;

create or replace function public.stocks_mouvement_inscrire(p_tenant uuid, p_item uuid, p_sens app.stock_sens_t, p_at date, p_quantite numeric, p_cout_unitaire numeric, p_reference text, p_piece uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  perform app.exiger_des_nombres(p_quantite, p_cout_unitaire);
  if p_quantite <= 0 or p_cout_unitaire < 0 then
    raise exception 'refus.ecriture.montant' using errcode = '22023';
  end if;
  -- L'article est celui du dossier, et l'appelant le voit.
  if not exists (select 1 from public.stocks_items_v i where i.id = p_item and i.tenant_id = p_tenant) then
    raise exception 'refus.introuvable.article' using errcode = '42501';
  end if;
  if p_piece is not null
     and not exists (select 1 from public.pieces_v p where p.id = p_piece and p.tenant_id = p_tenant) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('stocks.item:' || p_item::text, 0));

  insert into stocks.mouvements (tenant_id, item_id, sens, at, quantite, cout_unitaire,
                                 reference, piece_id, created_by)
  values (p_tenant, p_item, p_sens, p_at, p_quantite, p_cout_unitaire,
          nullif(btrim(p_reference), ''), p_piece, auth.uid())
  returning id into v_id;

  if p_sens = 'sortie'::app.stock_sens_t and exists (
       select 1
         from (select sum(case when m.sens = 'entree'::app.stock_sens_t then m.quantite
                               else -m.quantite end)
                        over (order by m.at, (m.sens = 'entree'::app.stock_sens_t) desc,
                                       m.created_at, m.id) as solde
                 from stocks.mouvements m
                where m.tenant_id = p_tenant and m.item_id = p_item) s
        where s.solde < 0) then
    raise exception 'refus.stocks.stock_insuffisant' using errcode = '22023';
  end if;

  return v_id;
end
$function$;

create or replace function public.stocks_inventaire_constater(p_item uuid, p_period text, p_initial numeric, p_final numeric, p_variation numeric, p_pack_version uuid, p_date date, p_journal text DEFAULT NULL::text)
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
  v_derniere text;
  v_initial numeric;
  v_variation numeric;
begin
  perform app.exiger_des_nombres(p_initial, p_final, p_variation);
  perform pg_advisory_xact_lock(hashtextextended('stocks.item:' || p_item::text, 0));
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
  if p_final is null or p_date is null or coalesce(p_period, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_final < 0 then
    raise exception 'refus.ecriture.montant' using errcode = '22023';
  end if;
  if exists (select 1 from stocks.inventaires s
              where s.tenant_id = v_tenant and s.item_id = p_item and s.period = p_period) then
    raise exception 'refus.stocks.inventaire_deja' using errcode = 'unique_violation';
  end if;
  select v.period, v.final into v_derniere, v_initial
    from stocks.inventaires v
   where v.tenant_id = v_tenant and v.item_id = p_item
   order by v.period desc
   limit 1;
  if p_period < v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.stocks.periode_anterieure', 'periode', substr(v_derniere, 6, 2) || '/' || left(v_derniere, 4))
      using errcode = '22023';
  end if;
  if to_char(p_date, 'YYYY-MM') <> p_period then
    raise exception '%', app.refus_avec_valeurs('refus.stocks.date_hors_periode', 'periode', substr(p_period, 6, 2) || '/' || left(p_period, 4))
      using errcode = '22023';
  end if;

  -- Le stock de départ est celui que les livres portent : le stock final du dernier mois constaté.
  v_initial := coalesce(v_initial, 0);
  v_variation := p_final - v_initial;
  if v_variation = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;
  if p_initial is distinct from v_initial or p_variation is distinct from v_variation then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;

  v_abs := abs(v_variation);

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('stocks.inventaire', p_pack_version)), p_date, v_devise,
          'Variation de stock ' || p_period || ' — ' || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  if v_variation > 0 then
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
  values (v_tenant, p_item, p_period, v_initial, p_final, v_variation,
          v_ecr, p_pack_version, auth.uid())
  returning id into v_inv;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'stock.inventaire_constate', 'stocks', 'inventaires', v_inv,
          p_pack_version,
          jsonb_build_object('item_id', p_item, 'period', p_period,
                             'variation', v_variation, 'ecriture_id', v_ecr));

  return jsonb_build_object('inventaire_id', v_inv, 'ecriture_id', v_ecr);
end $function$;

create or replace function public.stocks_depreciation_constater(p_item uuid, p_at date, p_valeur_stock numeric, p_valeur_nette numeric, p_mouvement numeric, p_cumul numeric, p_pack_version uuid, p_note text DEFAULT NULL::text, p_journal text DEFAULT NULL::text)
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
  v_derniere date;
  v_cumul numeric;
  v_mouvement numeric;
begin
  perform app.exiger_des_nombres(p_valeur_stock, p_valeur_nette, p_mouvement, p_cumul);
  perform pg_advisory_xact_lock(hashtextextended('stocks.item:' || p_item::text, 0));
  select i.tenant_id, i.entity_id, i.vis, i.devise, i.designation,
         c.account_provision, c.account_provision_dotation, c.account_provision_reprise
    into v_tenant, v_entity, v_vis, v_devise, v_label, v_acc_prov, v_acc_dot, v_acc_rep
    from stocks.items i
    join ref.stock_categories k on k.id = i.category_id
    -- L'article garde la version de sa catégorie du jour où il est créé ; les comptes de
    -- dépréciation sont ceux de la version en vigueur.
    join ref.stock_categories c on c.pack_version_id = k.pack_version_id and c.code = k.code
     and c.valid_from <= public.jour_du_dossier(i.tenant_id)
     and (c.valid_to is null or c.valid_to >= public.jour_du_dossier(i.tenant_id))
   where i.id = p_item;

  if v_tenant is null then
    raise exception 'refus.stocks.article_sans_categorie'
      using errcode = '42501';
  end if;
  if p_at is null or p_valeur_stock is null or p_valeur_nette is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_valeur_stock < 0 or p_valeur_nette < 0 then
    raise exception 'refus.ecriture.montant' using errcode = '22023';
  end if;

  -- La perte du jour, moins ce que les livres en portent déjà.
  select coalesce(sum(d.mouvement), 0), max(d.at) into v_cumul, v_derniere
    from stocks.depreciations d where d.item_id = p_item;
  v_mouvement := greatest(p_valeur_stock - p_valeur_nette, 0) - v_cumul;
  if v_mouvement = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;
  if p_at <= v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.stocks.depreciation_anterieure', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  if p_mouvement is distinct from v_mouvement or p_cumul is distinct from v_cumul + v_mouvement then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;

  v_abs := abs(v_mouvement);

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('stocks.depreciation', p_pack_version)), p_at, v_devise,
          case when v_mouvement > 0 then 'Dépréciation de stock — '
               else 'Reprise de dépréciation de stock — ' end || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  if v_mouvement > 0 then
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
  values (v_tenant, p_item, p_at, p_valeur_stock, p_valeur_nette, v_mouvement, v_cumul + v_mouvement,
          p_note, v_ecr, p_pack_version, auth.uid())
  returning id into v_dep;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'stock.depreciation_constatee', 'stocks', 'depreciations',
          v_dep, p_pack_version,
          jsonb_build_object('item_id', p_item, 'at', p_at, 'mouvement', v_mouvement,
                             'ecriture_id', v_ecr));

  return jsonb_build_object('depreciation_id', v_dep, 'ecriture_id', v_ecr);
end $function$;

commit;
