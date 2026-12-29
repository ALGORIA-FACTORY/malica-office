-- Les portes des immobilisations refont le compte sur les livres.
--
-- Elles inscrivaient ce que l'écran leur donnait : une dotation plus grande que le bien, une perte
-- déjà constatée, une valeur nette d'un écran resté ouvert. Elles calculent désormais elles-mêmes la
-- dotation, le cumul, la valeur nette et le mouvement (`app.plan_d_amortissement_au`). Un montant
-- reçu qui n'est pas le leur se refuse (`refus.livres.calcul_perime`) : la personne a confirmé une
-- écriture, une autre ne part pas à sa place.
--
-- Règles posées : un bien sorti ne se dote ni ne se déprécie ; une dépréciation ou une sortie veut
-- les exercices antérieurs dotés et ne précède pas la dernière dépréciation ; une dépréciation ne
-- coupe pas un exercice déjà doté en entier ; elle dit son indice de perte (note) ; une reprise ne
-- dépasse ni le cumul déprécié ni la valeur nette du plan d'origine (NC 05, §66).
--
-- La mise en service se tient entre les bornes de `ref.bornes_de_saisie`, lues par
-- `app.date_saisie_bornee`.
--
-- Le bien se verrouille par un verrou consultatif, celui des stocks : `for update` demanderait le
-- droit de modifier la fiche à qui n'a que celui de constater.
--
-- Mêmes signatures, mêmes droits, même propriétaire : `create or replace`.
begin;

create or replace function public.immo_bien_creer(p_tenant uuid, p_entity uuid, p_vis app.vis_t, p_piece uuid, p_category uuid, p_label text, p_mise_en_service date, p_valeur_brute numeric, p_valeur_residuelle numeric, p_method app.amort_method_t, p_duree_annees smallint, p_coefficient numeric, p_devise text, p_pack uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  perform app.exiger_des_nombres(p_valeur_brute, p_valeur_residuelle, p_coefficient);
  if nullif(btrim(p_label), '') is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_piece is not null
     and not exists (select 1 from public.pieces_v p where p.id = p_piece and p.tenant_id = p_tenant) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  -- L'établissement est celui de la société, jamais d'une autre (revue de #149).
  if p_entity is not null and not app.entite_de(p_tenant, p_entity) then
    raise exception 'refus.saisie.etablissement' using errcode = '42501';
  end if;
  perform app.date_saisie_bornee(p_tenant, 'immo.mise_en_service', p_mise_en_service);
  insert into immo.assets (tenant_id, entity_id, vis, piece_id, category_id, label,
                           mise_en_service, valeur_brute, valeur_residuelle, method,
                           duree_annees, coefficient, devise, pack_version_id, created_by)
  values (p_tenant, p_entity, p_vis, p_piece, p_category, p_label, p_mise_en_service,
          p_valeur_brute, p_valeur_residuelle, p_method, p_duree_annees, p_coefficient,
          p_devise, p_pack, auth.uid())
  returning id into v_id;
  return v_id;
end
$function$;

create or replace function public.immo_bien_modifier(p_id uuid, p_label text, p_mise_en_service date, p_valeur_brute numeric, p_valeur_residuelle numeric, p_method app.amort_method_t, p_duree_annees smallint, p_coefficient numeric, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
begin
  perform app.exiger_des_nombres(p_valeur_brute, p_valeur_residuelle, p_coefficient);
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || p_id::text, 0));
  if nullif(btrim(p_label), '') is null or nullif(btrim(p_status), '') is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  -- Un bien sort par `immo_sortir`, avec son écriture ; la fiche ne le fait
  -- ni sortir ni revenir.
  if exists (select 1 from immo.assets x where x.id = p_id and x.status <> p_status) then
    raise exception 'refus.immo.statut_par_la_sortie' using errcode = '22023';
  end if;
  select x.tenant_id into v_tenant
    from immo.assets x where x.id = p_id and x.mise_en_service is distinct from p_mise_en_service;
  if v_tenant is not null then
    perform app.date_saisie_bornee(v_tenant, 'immo.mise_en_service', p_mise_en_service);
  end if;
  update immo.assets
     set label = p_label, mise_en_service = p_mise_en_service, valeur_brute = p_valeur_brute,
         valeur_residuelle = p_valeur_residuelle, method = p_method,
         duree_annees = p_duree_annees, coefficient = p_coefficient, status = p_status
   where id = p_id;
  if not found then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
  end if;
end
$function$;

create or replace function public.immo_dotation_constater(p_asset uuid, p_exercice smallint, p_months smallint, p_dotation numeric, p_cumul numeric, p_vnc numeric, p_pack_version uuid, p_date date DEFAULT NULL::date, p_journal text DEFAULT NULL::text)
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
  v_acc_amort text;
  v_acc_dot text;
  v_date date;
  v_ecr uuid;
  v_dot uuid;
  v_cloture date;
  v_debut date;
  v_status text;
  v_amortissable numeric;
  v_mois smallint;
  v_dotation numeric;
  v_cumul numeric;
  v_brute numeric;
begin
  perform app.exiger_des_nombres(p_dotation, p_cumul, p_vnc);
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || p_asset::text, 0));
  select a.tenant_id, a.entity_id, a.vis, a.devise, a.label,
         c.account_amort, c.account_dotation, a.status, a.valeur_brute,
         a.valeur_brute::numeric - a.valeur_residuelle::numeric
    into v_tenant, v_entity, v_vis, v_devise, v_label, v_acc_amort, v_acc_dot, v_status, v_brute,
         v_amortissable
    from immo.assets a
    join ref.immo_categories c on c.id = a.category_id
   where a.id = p_asset;

  if v_tenant is null then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
  end if;
  if v_status <> 'en_service' then
    raise exception 'refus.immo.sortie.deja_sortie' using errcode = '22023';
  end if;
  if coalesce(p_dotation, 0) <= 0 then
    raise exception 'refus.immo.dotation_positive' using errcode = 'check_violation';
  end if;
  if exists (select 1 from immo.dotations d
              where d.asset_id = p_asset and d.exercice = p_exercice) then
    raise exception 'refus.immo.dotation_deja' using errcode = 'unique_violation';
  end if;

  -- L'exercice N est celui qui se clôt en N, à la clôture de la fiche fiscale du dossier.
  -- Sans clôture saisie, la base refuse : plus de 31 décembre supposé.
  v_cloture := app.cloture_de_l_exercice(v_tenant, p_exercice);
  v_debut := app.cloture_de_l_exercice(v_tenant, p_exercice - 1) + 1;

  -- Le plan d'amortissement (computeAmortissement, Socle) découpe par année civile. Tant qu'il
  -- ne suit pas la clôture du dossier, une dotation d'exercice décalé couvrirait d'autres mois
  -- que ceux de sa date : la base refuse plutôt que de passer une écriture fausse.
  if v_debut <> date_trunc('year', v_debut)::date then
    raise exception '%', app.refus_avec_valeurs('refus.immo.exercice_decale',
                                                'exercice', (p_exercice)::text, 'debut', v_debut::text)
      using errcode = '22023', hint = 'immo.exercice_decale';
  end if;

  if v_debut > public.jour_du_dossier(v_tenant) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.exercice_a_venir',
                                                'exercice', (p_exercice)::text, 'debut', v_debut::text)
      using errcode = '22023', hint = 'immo.exercice_futur';
  end if;
  if p_date is not null and (p_date < v_debut or p_date > v_cloture) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.date_hors_exercice', 'exercice', (p_exercice)::text)
      using errcode = '22023', hint = 'immo.date_hors_exercice';
  end if;

  -- Jamais une date qui n'est pas arrivée : le jour du constat, borné à la clôture.
  v_date := coalesce(p_date, least(v_cloture, public.jour_du_dossier(v_tenant)));

  -- La dotation est celle du plan, dépréciations comprises : la base la calcule.
  select p.mois, p.dotation, p.cumul into v_mois, v_dotation, v_cumul
    from app.plan_d_amortissement_au(p_asset, v_cloture) p
   where p.exercice = p_exercice;
  if coalesce(v_dotation, 0) = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;
  if p_dotation is distinct from v_dotation or p_cumul is distinct from v_cumul
     or p_vnc is distinct from v_brute - v_cumul then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;
  -- Des dotations posées sur un ancien plan ne laissent plus la place de celle-ci.
  if v_dotation > v_amortissable
       - (select coalesce(sum(d.dotation), 0) from immo.dotations d where d.asset_id = p_asset)
       - (select coalesce(sum(x.mouvement), 0) from immo.depreciations x where x.asset_id = p_asset)
  then
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date',
      (select to_char(max(x.at), 'DD/MM/YYYY') from immo.depreciations x where x.asset_id = p_asset))
      using errcode = '22023';
  end if;

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('immo.dotation', p_pack_version)), v_date, v_devise,
          'Dotation aux amortissements ' || p_exercice::text || ' — ' || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                     libelle, debit, credit)
  values (v_tenant, v_ecr, 1, v_acc_dot, 'Dotation — ' || v_label, v_dotation, 0),
         (v_tenant, v_ecr, 2, v_acc_amort, 'Amortissements — ' || v_label, 0, v_dotation);

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul,
                              vnc, ecriture_id, pack_version_id, created_by)
  values (v_tenant, p_asset, p_exercice, v_mois, v_dotation, v_cumul, v_brute - v_cumul,
          v_ecr, p_pack_version, auth.uid())
  returning id into v_dot;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'immo.dotation_constatee', 'immo', 'dotations', v_dot,
          p_pack_version,
          jsonb_build_object('asset_id', p_asset, 'exercice', p_exercice,
                             'dotation', v_dotation, 'ecriture_id', v_ecr));

  return jsonb_build_object('dotation_id', v_dot, 'ecriture_id', v_ecr);
end $function$;

create or replace function public.immo_depreciation_constater(p_asset uuid, p_at date, p_vnc numeric, p_valeur_recouvrable numeric, p_mouvement numeric, p_cumul numeric, p_pack_version uuid, p_note text DEFAULT NULL::text, p_journal text DEFAULT NULL::text)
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
  v_status text;
  v_mise_en_service date;
  v_brute numeric;
  v_deprec numeric;
  v_derniere date;
  v_exercice integer;
  v_vnc numeric;
  v_plafond numeric;
  v_mouvement numeric;
begin
  perform app.exiger_des_nombres(p_vnc, p_valeur_recouvrable, p_mouvement, p_cumul);
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || p_asset::text, 0));
  select a.tenant_id, a.entity_id, a.vis, a.devise, a.label,
         c.account_deprec, c.account_deprec_dotation, c.account_deprec_reprise,
         a.status, a.mise_en_service, a.valeur_brute
    into v_tenant, v_entity, v_vis, v_devise, v_label,
         v_acc_deprec, v_acc_dot, v_acc_rep, v_status, v_mise_en_service, v_brute
    from immo.assets a
    join ref.immo_categories c on c.id = a.category_id
   where a.id = p_asset;

  if v_tenant is null then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
  end if;
  if v_status <> 'en_service' then
    raise exception 'refus.immo.sortie.deja_sortie' using errcode = '22023';
  end if;
  if p_at is null or p_valeur_recouvrable is null or p_valeur_recouvrable < 0 then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_at < v_mise_en_service then
    raise exception 'refus.immo.depreciation.avant_mise_en_service' using errcode = '22023';
  end if;
  select coalesce(sum(x.mouvement), 0), max(x.at) into v_deprec, v_derniere
    from immo.depreciations x where x.asset_id = p_asset;
  if p_at < v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.anterieure', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  -- Un exercice doté en entier l'est jusqu'à sa clôture : une perte datée avant changerait la
  -- dotation déjà passée.
  select max(d.exercice) into v_exercice from immo.dotations d
   where d.asset_id = p_asset and d.exercice >= extract(year from p_at);
  if v_exercice is not null and p_at < app.cloture_de_l_exercice(v_tenant, v_exercice) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.exercice_dote',
        'exercice', v_exercice::text, 'cloture', to_char(app.cloture_de_l_exercice(v_tenant, v_exercice), 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  perform app.exiger_les_dotations_du_plan(p_asset, p_at);

  -- La valeur nette du jour, amortissement de l'année compris, et ce qu'il reste à inscrire.
  select v_brute - v_deprec - coalesce(max(p.cumul), 0) into v_vnc
    from app.plan_d_amortissement_au(p_asset, p_at) p;
  select v_brute - coalesce(max(p.cumul), 0) into v_plafond
    from app.plan_d_amortissement_au(p_asset, p_at, true) p;
  v_mouvement := v_vnc - p_valeur_recouvrable;
  if v_mouvement < 0 then
    v_mouvement := -least(-v_mouvement, v_deprec, greatest(v_plafond - v_vnc, 0));
  end if;
  if v_mouvement = 0 then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
  end if;
  if p_vnc is distinct from v_vnc or p_mouvement is distinct from v_mouvement
     or p_cumul is distinct from v_deprec + v_mouvement then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'refus.immo.depreciation.sans_note' using errcode = '22023';
  end if;

  v_abs := abs(v_mouvement);

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('immo.depreciation', p_pack_version)), p_at, v_devise,
          case when v_mouvement > 0 then 'Dépréciation — ' else 'Reprise de dépréciation — ' end
            || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  if v_mouvement > 0 then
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
  values (v_tenant, p_asset, p_at, v_vnc, p_valeur_recouvrable, v_mouvement, v_deprec + v_mouvement,
          btrim(p_note), v_ecr, auth.uid())
  returning id into v_dep;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'immo.depreciation_constatee', 'immo', 'depreciations',
          v_dep, p_pack_version,
          jsonb_build_object('asset_id', p_asset, 'at', p_at, 'mouvement', v_mouvement,
                             'ecriture_id', v_ecr, 'note', p_note));

  return jsonb_build_object('depreciation_id', v_dep, 'ecriture_id', v_ecr);
end $function$;

create or replace function public.immo_sortir(p_asset uuid, p_motif text, p_at date, p_exercice smallint, p_mois smallint, p_dotation numeric, p_cumul numeric, p_prix_ht numeric, p_tva numeric, p_pack_version uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a record;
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
  v_derniere date;
  v_mois smallint;
  v_dotation numeric;
  v_cumul numeric;
begin
  perform app.exiger_des_nombres(p_dotation, p_cumul, p_prix_ht, p_tva);
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || p_asset::text, 0));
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
  select coalesce(sum(d.mouvement), 0), max(d.at) into v_deprec, v_derniere
    from immo.depreciations d where d.asset_id = p_asset;
  if p_at < v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.anterieure', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  if exists (select 1 from immo.dotations d where d.asset_id = p_asset and d.exercice > p_exercice) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.sortie.exercice_ulterieur', 'exercice',
      (select max(d.exercice)::text from immo.dotations d where d.asset_id = p_asset))
      using errcode = '22023';
  end if;

  -- Le plan à la date de sortie, dépréciations comprises : la base le calcule, les livres le
  -- portent, et l'écran en a montré les mêmes montants.
  perform app.exiger_les_dotations_du_plan(p_asset, p_at);
  select coalesce(max(p.mois) filter (where p.exercice = p_exercice), 0),
         coalesce(max(p.dotation) filter (where p.exercice = p_exercice), 0),
         coalesce(max(p.cumul), 0)
    into v_mois, v_dotation, v_cumul
    from app.plan_d_amortissement_au(p_asset, p_at) p;
  v_vnc := a.valeur_brute - v_cumul - v_deprec;
  if v_vnc < 0 then
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  if coalesce(p_dotation, 0) <> v_dotation or p_cumul is distinct from v_cumul then
    raise exception 'refus.livres.calcul_perime' using errcode = '22023';
  end if;

  -- Les dotations inscrites ; celle de l'exercice de sortie, si elle l'est
  -- déjà (une dotation annuelle posée avant la sortie), se reprend par
  -- l'écart — une écriture nouvelle (R7), jamais une réécriture.
  select coalesce(sum(d.dotation) filter (where d.exercice = p_exercice), 0),
         bool_or(d.exercice = p_exercice)
    into v_dote_exercice, v_deja_dote
    from immo.dotations d
   where d.asset_id = p_asset;
  v_ecart := v_dotation - v_dote_exercice;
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
  if v_cumul > 0 then
    v_ordinal := v_ordinal + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit)
    values (a.tenant_id, v_ecr, v_ordinal, a.account_amort,
            'Amortissements cumulés — ' || a.label, v_cumul, 0);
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
  if v_dotation > 0 and not coalesce(v_deja_dote, false) then
    insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul,
                                vnc, ecriture_id, pack_version_id, created_by)
    values (a.tenant_id, p_asset, p_exercice, v_mois, v_dotation, v_cumul,
            a.valeur_brute - v_cumul, v_ecr, p_pack_version, auth.uid())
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
                             'resultat', v_resultat, 'dotation', v_dotation,
                             'ecart_de_dotation', v_ecart,
                             'ecriture_id', v_ecr, 'ecriture_prix_id', v_ecr_prix));

  return jsonb_build_object('sortie_id', v_sortie, 'ecriture_id', v_ecr,
                            'ecriture_prix_id', v_ecr_prix, 'dotation_id', v_dot,
                            'vnc', v_vnc, 'resultat', v_resultat);
end
$function$;

commit;
