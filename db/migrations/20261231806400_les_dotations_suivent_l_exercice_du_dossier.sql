-- Les dotations suivent l'exercice du dossier.
--
-- Le plan d'amortissement se découpait par année civile, et la base refusait toute dotation d'une
-- société qui ne clôt pas en décembre : ses amortissements ne pouvaient pas s'inscrire. Le plan se
-- découpe désormais par exercice, l'exercice N étant celui qui se clôt en N, avec le même prorata au
-- mois entamé. Le moteur du Socle tient le même calcul (`computeAmortissement`, `moisDeCloture`).
--
-- Une société qui clôt en décembre garde les mêmes montants. Chaque dotation consigne la clôture de
-- son exercice : un bien déjà doté garde le découpage de ses dotations, même si la fiche change.
-- Nulle, sur les dotations d'avant : le 31 décembre, seule clôture alors admise.
--
-- Aucune donnée touchée.

begin;

alter table immo.dotations add column cloture date;
comment on column immo.dotations.cloture is
  'Le dernier jour de l''exercice doté. Nul avant le 29 décembre 2026 : le 31 décembre.';

create or replace view public.immo_dotations_v with (security_invoker = true) as
 select id, tenant_id, asset_id, exercice, months, dotation, cumul, vnc, ecriture_id,
        pack_version_id, created_at, cloture
   from immo.dotations d
  where not exists (select 1 from immo.annulations n where n.dotation_id = d.id);

-- Le mois où se clôt l'exercice que le plan d'un bien suit : celui de sa dernière dotation, sinon
-- celui de la fiche fiscale en vigueur, sinon décembre.
create or replace function app.mois_de_cloture_du_bien(p_asset uuid)
 returns integer
 language sql
 stable
 set search_path to ''
as $$
  select coalesce(
    (select coalesce(extract(month from d.cloture), 12)
       from public.immo_dotations_v d where d.asset_id = p_asset
      order by d.exercice desc limit 1),
    (select split_part(f.cloture_exercice, '-', 1)::integer
       from immo.assets a
       join identity.fiches_fiscales f on f.tenant_id = a.tenant_id and f.valid_to is null
      where a.id = p_asset
      order by f.valid_from desc limit 1),
    12)::integer
$$;

create or replace function app.exercice_du_bien(p_asset uuid, p_date date)
 returns smallint
 language sql
 stable
 set search_path to ''
as $$
  select ((extract(year from p_date)::integer * 12 + extract(month from p_date)::integer - 1
           + 12 - app.mois_de_cloture_du_bien(p_asset)) / 12)::smallint
$$;

create or replace function app.fin_de_l_exercice_du_bien(p_asset uuid, p_exercice integer)
 returns date
 language sql
 stable
 set search_path to ''
as $$
  select (make_date(p_exercice, app.mois_de_cloture_du_bien(p_asset), 1)
          + interval '1 month' - interval '1 day')::date
$$;

revoke all on function app.mois_de_cloture_du_bien(uuid) from public;
revoke all on function app.exercice_du_bien(uuid, date) from public;
revoke all on function app.fin_de_l_exercice_du_bien(uuid, integer) from public;
grant execute on function app.mois_de_cloture_du_bien(uuid) to authenticated, portier;
grant execute on function app.exercice_du_bien(uuid, date) to portier;
grant execute on function app.fin_de_l_exercice_du_bien(uuid, integer) to portier;

create or replace function app.plan_d_amortissement_au(p_asset uuid, p_au date, p_sans_depreciation boolean DEFAULT false)
 RETURNS TABLE(exercice smallint, mois smallint, dotation numeric, cumul numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  c_precis constant numeric := 1::numeric(120, 60);
  a record;
  d record;
  v_evenements cursor for
    select x.at, x.mouvement::numeric as mouvement
      from public.immo_depreciations_v x
     where x.asset_id = p_asset and not p_sans_depreciation
     order by x.at, x.created_at, x.id;
  v_reste_un boolean;
  v_apres integer;
  v_debut integer;
  v_fin integer;
  v_au integer;
  v_annee integer;
  v_exercices integer;
  v_entiere boolean;
  v_cumul numeric := 0;
  v_cumul_rendu numeric := 0;
  v_depreciee numeric := 0;
  -- Le plan en cours : celui d'origine, puis celui que chaque dépréciation ouvre.
  s_debut integer;
  s_origine boolean := true;
  s_base numeric;
  s_dote numeric := 0;
  v_de integer;
  v_jusque integer;
  v_fin_exercice integer;
  v_due numeric;
  v_part numeric;
  v_taux numeric;
  v_mois integer;
  v_dotation numeric;
  -- Les mois qui séparent la clôture de décembre : les rangs se comptent en mois d'exercice.
  v_decalage integer := 12 - app.mois_de_cloture_du_bien(p_asset);
begin
  select x.valeur_brute::numeric as brute, x.valeur_residuelle::numeric as residuelle,
         x.duree_annees::integer as duree, x.coefficient::numeric as coefficient,
         x.method = 'degressif' as degressif, x.mise_en_service, x.amorti_en_une_fois, v.exposant::integer as exposant
    into a
    from immo.assets x
    join ref.devises v on v.code = x.devise
   where x.id = p_asset;
  if not found or p_au < a.mise_en_service then
    return;
  end if;

  -- Un bien de faible valeur : tout, l'exercice de sa mise en service, sans prorata.
  if a.amorti_en_une_fois then
    exercice := app.exercice_du_bien(p_asset, a.mise_en_service);
    mois := 12;
    dotation := a.brute - a.residuelle;
    cumul := dotation;
    return next;
    return;
  end if;

  v_debut := extract(year from a.mise_en_service)::integer * 12
             + extract(month from a.mise_en_service)::integer - 1 + v_decalage;
  v_fin := v_debut + a.duree * 12;
  v_au := extract(year from p_au)::integer * 12 + extract(month from p_au)::integer + v_decalage;
  v_entiere := v_debut % 12 = 0;
  v_exercices := a.duree + case when v_entiere then 0 else 1 end;
  s_debut := v_debut;
  s_base := a.brute - a.residuelle;

  open v_evenements;
  fetch v_evenements into d;
  v_reste_un := found;

  for v_rang in 0 .. v_exercices - 1 loop
    v_annee := v_debut / 12 + v_rang;
    exit when v_annee * 12 >= v_au;
    v_fin_exercice := least(v_fin, (v_annee + 1) * 12);
    v_de := greatest(v_debut, v_annee * 12);
    v_mois := 0;
    v_dotation := 0;
    loop
      -- La dotation du plan en cours jusqu'à la fin de l'exercice, avant tout prorata.
      if v_de >= v_fin_exercice then
        v_due := 0;
      elsif v_fin_exercice = v_fin then
        v_due := s_base - s_dote;
      else
        if s_origine then
          v_taux := app.a_quarante_chiffres(c_precis / a.duree);
          if a.degressif then
            v_taux := greatest(
              app.a_quarante_chiffres(v_taux * a.coefficient),
              app.a_quarante_chiffres(
                c_precis / greatest(1, v_exercices - v_rang - case when v_entiere then 0 else 1 end)));
          end if;
          v_due := app.a_quarante_chiffres(
                     app.a_quarante_chiffres(
                       (case when a.degressif then s_base - s_dote else s_base end) * v_taux)
                     * app.a_quarante_chiffres(c_precis * (v_fin_exercice - v_de) / 12));
        elsif a.degressif then
          v_due := (s_base - s_dote) * (v_fin_exercice - v_de) * c_precis;
          v_due := greatest(v_due * a.coefficient / (v_fin - s_debut), v_due / (v_fin - v_de));
        else
          v_due := s_base * (v_fin_exercice - v_de) * c_precis / (v_fin - s_debut);
        end if;
        v_due := least(app.arrondi_au_pair(v_due, a.exposant), s_base - s_dote);
      end if;
      v_due := greatest(v_due, 0);

      -- Cette part court jusqu'à la fin du mois de la prochaine dépréciation, ou de l'exercice.
      v_apres := null;
      if v_reste_un then
        v_apres := greatest(extract(year from d.at)::integer * 12 + extract(month from d.at)::integer
                              + v_decalage,
                            v_debut);
        if v_apres > v_fin_exercice then v_apres := null; end if;
      end if;
      v_jusque := coalesce(v_apres, v_fin_exercice);

      if v_jusque > v_de then
        v_part := case when v_jusque = v_fin_exercice then v_due
                       else app.arrondi_au_pair(
                              v_due * (v_jusque - v_de) * c_precis / (v_fin_exercice - v_de),
                              a.exposant) end;
        v_cumul := v_cumul + v_part;
        s_dote := s_dote + v_part;
        -- La date demandée coupe la part : le mois entamé compte.
        if v_au > v_de then
          v_mois := v_mois + least(v_au, v_jusque) - v_de;
          v_dotation := v_dotation
            + case when v_au >= v_jusque then v_part
                   else app.arrondi_au_pair(
                          v_part * (v_au - v_de) * c_precis / (v_jusque - v_de), a.exposant) end;
        end if;
      end if;
      exit when v_apres is null;

      v_depreciee := v_depreciee + d.mouvement;
      s_origine := false;
      s_debut := v_jusque;
      s_base := greatest(a.brute - v_cumul - v_depreciee - a.residuelle, 0);
      s_dote := 0;
      v_de := v_jusque;
      fetch v_evenements into d;
      v_reste_un := found;
    end loop;

    v_cumul_rendu := v_cumul_rendu + v_dotation;
    exercice := v_annee;
    mois := v_mois;
    dotation := v_dotation;
    cumul := v_cumul_rendu;
    return next;
    exit when s_base <= s_dote and not v_reste_un;
  end loop;
  close v_evenements;
end
$function$;

create or replace function app.exiger_les_dotations_du_plan(p_asset uuid, p_au date)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_annee integer := app.exercice_du_bien(p_asset, p_au);
  v_dues numeric;
  v_inscrites numeric;
  v_manque boolean;
  v_depuis date;
begin
  select coalesce(sum(p.dotation), 0), coalesce(sum(d.dotation), 0),
         coalesce(bool_or(p.dotation > 0 and d.asset_id is null), false)
    into v_dues, v_inscrites, v_manque
    from app.plan_d_amortissement_au(p_asset, p_au) p
    left join public.immo_dotations_v d on d.asset_id = p_asset and d.exercice = p.exercice
   where p.exercice < v_annee;
  if v_manque then
    raise exception 'refus.immo.sortie.dotations_manquantes' using errcode = '22023';
  end if;
  if v_dues <> v_inscrites
     or exists (select 1 from public.immo_dotations_v d
                 where d.asset_id = p_asset and d.exercice < v_annee
                   and not exists (select 1 from app.plan_d_amortissement_au(p_asset, p_au) p
                                    where p.exercice = d.exercice)) then
    select max(x.at) into v_depuis from public.immo_depreciations_v x where x.asset_id = p_asset;
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date',
      to_char(v_depuis, 'DD/MM/YYYY'))
      using errcode = '22023';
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
  if exists (select 1 from public.immo_dotations_v d
              where d.asset_id = p_asset and d.exercice = p_exercice) then
    raise exception 'refus.immo.dotation_deja' using errcode = 'unique_violation';
  end if;

  -- L'exercice N est celui qui se clôt en N, à la clôture de la fiche fiscale du dossier.
  -- Sans clôture saisie, la base refuse : plus de 31 décembre supposé.
  v_cloture := app.cloture_de_l_exercice(v_tenant, p_exercice);
  v_debut := app.cloture_de_l_exercice(v_tenant, p_exercice - 1) + 1;

  -- Le plan compte des mois entiers : une clôture en cours de mois couperait une mensualité.
  -- Le 28 et le 29 février sont tous deux la fin du mois.
  if date_trunc('month', v_cloture) = date_trunc('month', v_cloture + 1)
     and not (extract(month from v_cloture) = 2 and extract(day from v_cloture) = 28) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.cloture_en_cours_de_mois',
                                                'cloture', to_char(v_cloture, 'DD/MM/YYYY'))
      using errcode = '22023', hint = 'immo.cloture_en_cours_de_mois';
  end if;
  -- Un bien déjà doté garde les exercices de ses dotations : l'exercice de transition, plus court ou
  -- plus long, n'a pas de dotation au plan.
  if extract(month from v_cloture) <> app.mois_de_cloture_du_bien(p_asset) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.cloture_changee',
        'cloture', to_char(app.fin_de_l_exercice_du_bien(p_asset, p_exercice), 'DD/MM/YYYY'),
        'nouvelle', to_char(v_cloture, 'DD/MM/YYYY'))
      using errcode = '22023', hint = 'immo.cloture_changee';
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
       - (select coalesce(sum(d.dotation), 0) from public.immo_dotations_v d where d.asset_id = p_asset)
       - (select coalesce(sum(x.mouvement), 0) from public.immo_depreciations_v x where x.asset_id = p_asset)
  then
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date',
      (select to_char(max(x.at), 'DD/MM/YYYY') from public.immo_depreciations_v x where x.asset_id = p_asset))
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
                              vnc, ecriture_id, pack_version_id, created_by, cloture)
  values (v_tenant, p_asset, p_exercice, v_mois, v_dotation, v_cumul, v_brute - v_cumul,
          v_ecr, p_pack_version, auth.uid(), v_cloture)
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
    from public.immo_depreciations_v x where x.asset_id = p_asset;
  if p_at < v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.anterieure', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  -- Un exercice doté en entier l'est jusqu'à sa clôture : une perte datée avant changerait la
  -- dotation déjà passée.
  select max(d.exercice) into v_exercice from public.immo_dotations_v d
   where d.asset_id = p_asset and d.exercice >= app.exercice_du_bien(p_asset, p_at);
  if v_exercice is not null and p_at < app.fin_de_l_exercice_du_bien(p_asset, v_exercice) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.exercice_dote',
        'exercice', v_exercice::text, 'cloture', to_char(app.fin_de_l_exercice_du_bien(p_asset, v_exercice), 'DD/MM/YYYY'))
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

  -- Le bien, que l'appelant voit, verrouillé : deux sorties simultanées
  -- liraient le même état.
  if not exists (select 1 from public.immo_assets_v v where v.id = p_asset) then
    raise exception 'refus.introuvable' using errcode = '42501';
  end if;
  if p_exercice is distinct from app.exercice_du_bien(p_asset, p_at) then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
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
    from public.immo_depreciations_v d where d.asset_id = p_asset;
  if p_at < v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.anterieure', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  if exists (select 1 from public.immo_dotations_v d where d.asset_id = p_asset and d.exercice > p_exercice) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.sortie.exercice_ulterieur', 'exercice',
      (select max(d.exercice)::text from public.immo_dotations_v d where d.asset_id = p_asset))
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
    from public.immo_dotations_v d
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
                                vnc, ecriture_id, pack_version_id, created_by, cloture)
    values (a.tenant_id, p_asset, p_exercice, v_mois, v_dotation, v_cumul,
            a.valeur_brute - v_cumul, v_ecr, p_pack_version, auth.uid(),
            app.fin_de_l_exercice_du_bien(p_asset, p_exercice))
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
