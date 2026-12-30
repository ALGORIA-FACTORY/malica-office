-- Les exercices d'un bien suivent la clôture du dossier, même quand elle change.
--
-- Une société peut changer de date de clôture : l'exercice de transition dure alors moins de douze
-- mois, et deux exercices peuvent se clore la même année (code de l'IRPP et de l'IS, art. 10, II et
-- IV). Elle peut aussi clore en cours de mois. Dans les deux cas la base refusait la dotation, puis
-- la dépréciation et la vente du bien.
--
-- Un exercice doté garde désormais sa clôture ; après lui, celle de la fiche fiscale s'applique. La
-- dotation de transition porte ses seuls mois, puis le plan repart sur la nouvelle clôture. Quand la
-- clôture tombe en cours de mois, les mois se comptent d'une clôture à l'autre. Une dotation se
-- reconnaît à sa clôture, plus à l'année. Le Socle tient le même découpage (`exercicesDuBien`).
--
-- Une société dont la clôture n'a pas changé et tombe en fin de mois garde les mêmes montants.
-- Aucune donnée touchée.

begin;

-- Avant le 29 décembre 2026, une dotation ne consignait pas sa clôture : c'était le 31 décembre.
create or replace view public.immo_dotations_v with (security_invoker = true) as
 select id, tenant_id, asset_id, exercice, months, dotation, cumul, vnc, ecriture_id,
        pack_version_id, created_at, coalesce(cloture, make_date(exercice, 12, 31)) as cloture
   from immo.dotations d
  where not exists (select 1 from immo.annulations n where n.dotation_id = d.id);

create or replace view public.immo_annulations_v with (security_invoker = true) as
select n.id, n.tenant_id, n.asset_id, n.motif, n.created_at,
       case when n.cession_id is not null then 'sortie'
            when n.depreciation_id is not null then 'depreciation'
            else 'dotation' end as nature,
       coalesce(c.at, x.at) as at,
       d.exercice,
       array_remove(array[coalesce(c.ecriture_id, x.ecriture_id, d.ecriture_id), n.ecriture_id,
                          c.ecriture_prix_id, n.ecriture_prix_id], null::uuid) as ecritures,
       coalesce(d.cloture, make_date(d.exercice, 12, 31)) as cloture
  from immo.annulations n
  left join immo.dotations d on d.id = n.dotation_id
  left join immo.depreciations x on x.id = n.depreciation_id
  left join immo.cessions c on c.id = n.cession_id;

-- La clôture « MM-JJ » dans une année : au plus le dernier jour du mois.
create function app.cloture_de_l_annee(p_cloture text, p_annee integer)
 returns date
 language sql
 immutable
 set search_path to ''
as $$
  select least(make_date(p_annee, split_part(p_cloture, '-', 1)::integer, 1)
                 + (split_part(p_cloture, '-', 2)::integer - 1),
               (make_date(p_annee, split_part(p_cloture, '-', 1)::integer, 1)
                 + interval '1 month' - interval '1 day')::date)
$$;

create or replace function app.cloture_de_l_exercice(p_dossier uuid, p_exercice integer)
 returns date
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_cloture text;
begin
  select f.cloture_exercice into v_cloture
    from identity.fiches_fiscales f
   where f.tenant_id = p_dossier and f.valid_to is null
   order by f.valid_from desc
   limit 1;
  if v_cloture is null then
    raise exception 'refus.exercice.cloture_inconnue'
      using errcode = '22023', hint = 'exercice.cloture_inconnue';
  end if;
  return app.cloture_de_l_annee(v_cloture, p_exercice);
end
$function$;

-- La clôture que suit un bien après son dernier exercice doté : celle de la fiche fiscale en vigueur ;
-- pour qui ne lit pas la fiche, celle de la dernière dotation ; sinon le 31 décembre.
create function app.cloture_du_bien(p_asset uuid)
 returns text
 language sql
 stable
 set search_path to ''
as $$
  select coalesce(
    (select f.cloture_exercice
       from immo.assets a
       join identity.fiches_fiscales f on f.tenant_id = a.tenant_id and f.valid_to is null
      where a.id = p_asset
      order by f.valid_from desc limit 1),
    (select to_char(max(d.cloture), 'MM-DD')
       from public.immo_dotations_v d where d.asset_id = p_asset),
    '12-31')
$$;

-- Le rang du mois entamé à cette date, dans un exercice : les mois comptés depuis l'an zéro, d'une
-- clôture à l'autre. Un exercice clos en fin de mois compte des mois civils.
create function app.rang_du_jour(p_de integer, p_cloture date, p_jour date)
 returns integer
 language sql
 immutable
 set search_path to ''
as $$
  select greatest(p_de,
    extract(year from p_jour)::integer * 12 + extract(month from p_jour)::integer - 1
    + case when extract(month from p_cloture + 1) = extract(month from p_cloture)
                and to_char(p_cloture, 'MM-DD') <> '02-28'
                and extract(day from p_jour) > extract(day from p_cloture) then 1 else 0 end)
$$;

-- Les exercices d'un bien, de sa mise en service à la date demandée, et leurs mois [de, a[.
create function app.exercices_du_bien(p_asset uuid, p_jusqu_au date)
 returns table(exercice smallint, debut date, cloture date, de integer, a integer)
 language plpgsql
 stable
 set search_path to ''
as $function$
declare
  v_mise_en_service date;
  v_fiche text := app.cloture_du_bien(p_asset);
  v_clotures date[] := '{}';
  v_sautees date[];
  v_dotee date;
  v_suivie text;
  v_premiere text;
  v_avant date;
  v_jour date;
  v_annee integer;
begin
  select x.mise_en_service into v_mise_en_service from immo.assets x where x.id = p_asset;
  if not found then
    return;
  end if;

  for v_dotee in select d.cloture from public.immo_dotations_v d
                  where d.asset_id = p_asset order by d.cloture loop
    -- Un exercice sauté entre deux dotations garde sa place.
    v_sautees := '{}';
    -- Le dernier jour du mois le reste, 29 février compris.
    v_suivie := case when extract(month from v_dotee + 1) <> extract(month from v_dotee)
                     then to_char(v_dotee, 'MM') || '-31' else to_char(v_dotee, 'MM-DD') end;
    v_premiere := coalesce(v_premiere, v_suivie);
    v_annee := extract(year from v_dotee)::integer - 1;
    loop
      v_jour := app.cloture_de_l_annee(v_suivie, v_annee);
      exit when v_jour < v_mise_en_service or v_jour <= v_avant;
      v_sautees := v_jour || v_sautees;
      v_annee := v_annee - 1;
    end loop;
    v_clotures := v_clotures || v_sautees || v_dotee;
    v_avant := v_dotee;
  end loop;

  -- Puis la clôture de la fiche : la première après le dernier exercice doté ferme la transition.
  v_annee := extract(year from coalesce(v_avant, v_mise_en_service))::integer;
  while v_avant is null or v_avant < p_jusqu_au loop
    v_jour := app.cloture_de_l_annee(v_fiche, v_annee);
    if v_jour >= v_mise_en_service and (v_avant is null or v_jour > v_avant) then
      v_clotures := v_clotures || v_jour;
      v_avant := v_jour;
    end if;
    v_annee := v_annee + 1;
  end loop;

  v_avant := null;
  foreach v_jour in array v_clotures loop
    exercice := extract(year from v_jour);
    debut := coalesce(v_avant, app.cloture_de_l_annee(coalesce(v_premiere, v_fiche), exercice - 1)) + 1;
    cloture := v_jour;
    de := coalesce(a, extract(year from v_jour)::integer * 12 + extract(month from v_jour)::integer - 12);
    a := extract(year from v_jour)::integer * 12 + extract(month from v_jour)::integer;
    return next;
    exit when v_jour >= p_jusqu_au;
    v_avant := v_jour;
  end loop;
end
$function$;

-- Le même plan que le moteur du Socle (`computeAmortissement`), découpé par ces exercices.
drop function app.plan_d_amortissement_au(uuid, date, boolean);
create function app.plan_d_amortissement_au(p_asset uuid, p_au date, p_sans_depreciation boolean DEFAULT false)
 RETURNS TABLE(exercice smallint, cloture date, mois smallint, dotation numeric, cumul numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  c_precis constant numeric := 1::numeric(120, 60);
  a record;
  d record;
  e record;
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
    select x.exercice, x.cloture into exercice, cloture
      from app.exercices_du_bien(p_asset, a.mise_en_service) x order by x.cloture limit 1;
    mois := 12;
    dotation := a.brute - a.residuelle;
    cumul := dotation;
    return next;
    return;
  end if;

  select app.rang_du_jour(x.de, x.cloture, a.mise_en_service) into v_debut
    from app.exercices_du_bien(p_asset, p_au) x order by x.cloture limit 1;
  select app.rang_du_jour(x.de, x.cloture, p_au) + 1 into v_au
    from app.exercices_du_bien(p_asset, p_au) x order by x.cloture desc limit 1;
  v_fin := v_debut + a.duree * 12;
  s_debut := v_debut;
  s_base := a.brute - a.residuelle;

  open v_evenements;
  fetch v_evenements into d;
  v_reste_un := found;

  for e in select x.* from app.exercices_du_bien(p_asset, p_au) x order by x.cloture loop
    exit when e.de >= v_fin;
    v_fin_exercice := least(v_fin, e.a);
    v_de := greatest(v_debut, e.de);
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
              app.a_quarante_chiffres(c_precis / greatest(1, (v_fin - v_de) / 12)));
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
      if v_reste_un and d.at <= e.cloture then
        v_apres := greatest(app.rang_du_jour(e.de, e.cloture, d.at) + 1, v_debut);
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
    exercice := e.exercice;
    cloture := e.cloture;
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
  -- La clôture de l'exercice qui contient la date : les exercices d'avant sont dotés.
  v_cloture date := (select max(x.cloture) from app.exercices_du_bien(p_asset, p_au) x);
  v_dues numeric;
  v_inscrites numeric;
  v_manque boolean;
  v_depuis date;
begin
  select coalesce(sum(p.dotation), 0), coalesce(sum(d.dotation), 0),
         coalesce(bool_or(p.dotation > 0 and d.asset_id is null), false)
    into v_dues, v_inscrites, v_manque
    from app.plan_d_amortissement_au(p_asset, p_au) p
    left join public.immo_dotations_v d on d.asset_id = p_asset and d.cloture = p.cloture
   where p.cloture < v_cloture;
  if v_manque then
    raise exception 'refus.immo.sortie.dotations_manquantes' using errcode = '22023';
  end if;
  if v_dues <> v_inscrites
     or exists (select 1 from public.immo_dotations_v d
                 where d.asset_id = p_asset and d.cloture < v_cloture
                   and not exists (select 1 from app.plan_d_amortissement_au(p_asset, p_au) p
                                    where p.cloture = d.cloture)) then
    select max(x.at) into v_depuis from public.immo_depreciations_v x where x.asset_id = p_asset;
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date',
      to_char(v_depuis, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
end
$function$;

create or replace function immo.un_seul_constat_vivant()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('immo.asset:' || new.asset_id::text, 0));
  if tg_table_name = 'dotations' then
    -- Une dotation se reconnaît à la clôture de son exercice : elle la consigne toujours.
    if new.cloture is null then
      raise exception 'refus.saisie.incomplete' using errcode = '22023';
    end if;
    if exists (select 1 from public.immo_dotations_v d
                where d.asset_id = new.asset_id and d.cloture = new.cloture) then
      raise exception 'refus.immo.dotation_deja' using errcode = 'unique_violation';
    end if;
  elsif exists (select 1 from public.immo_cessions_v c where c.asset_id = new.asset_id) then
    raise exception 'refus.immo.sortie.deja_sortie' using errcode = 'unique_violation';
  end if;
  return new;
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

  -- L'exercice N est celui qui se clôt en N. Quand la clôture change, deux peuvent se clore la même
  -- année : la dotation est celle de l'exercice que la date désigne, sinon du premier sans dotation.
  -- Sans clôture saisie sur la fiche fiscale, la base refuse : plus de 31 décembre supposé.
  select x.debut, x.cloture into v_debut, v_cloture
    from app.exercices_du_bien(p_asset,
           greatest(app.cloture_de_l_exercice(v_tenant, p_exercice), p_date)) x
   where x.exercice = p_exercice
     and not exists (select 1 from public.immo_dotations_v d
                      where d.asset_id = p_asset and d.cloture = x.cloture)
   order by coalesce(p_date between x.debut and x.cloture, false) desc, x.cloture limit 1;
  if v_cloture is null and exists (select 1 from public.immo_dotations_v d
                                    where d.asset_id = p_asset and d.exercice = p_exercice) then
    raise exception 'refus.immo.dotation_deja' using errcode = 'unique_violation';
  end if;
  if v_cloture is null then
    raise exception 'refus.immo.rien_a_constater' using errcode = 'check_violation';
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
   where p.cloture = v_cloture;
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
  v_dote date;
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
  select max(d.cloture) into v_dote from public.immo_dotations_v d where d.asset_id = p_asset;
  if p_at < v_dote then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.exercice_dote',
        'exercice', extract(year from v_dote)::text, 'cloture', to_char(v_dote, 'DD/MM/YYYY'))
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
  v_exercice smallint;
  v_cloture date;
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
  select x.exercice, x.cloture into v_exercice, v_cloture
    from app.exercices_du_bien(p_asset, p_at) x order by x.cloture desc limit 1;
  if p_exercice is distinct from v_exercice then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  select coalesce(sum(d.mouvement), 0), max(d.at) into v_deprec, v_derniere
    from public.immo_depreciations_v d where d.asset_id = p_asset;
  if p_at < v_derniere then
    raise exception '%', app.refus_avec_valeurs('refus.immo.depreciation.anterieure', 'date', to_char(v_derniere, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  if exists (select 1 from public.immo_dotations_v d where d.asset_id = p_asset and d.cloture > v_cloture) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.sortie.exercice_ulterieur', 'exercice',
      (select max(d.exercice)::text from public.immo_dotations_v d where d.asset_id = p_asset))
      using errcode = '22023';
  end if;

  -- Le plan à la date de sortie, dépréciations comprises : la base le calcule, les livres le
  -- portent, et l'écran en a montré les mêmes montants.
  perform app.exiger_les_dotations_du_plan(p_asset, p_at);
  select coalesce(max(p.mois) filter (where p.cloture = v_cloture), 0),
         coalesce(max(p.dotation) filter (where p.cloture = v_cloture), 0),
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
  select coalesce(sum(d.dotation) filter (where d.cloture = v_cloture), 0),
         bool_or(d.cloture = v_cloture)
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
            v_cloture)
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

drop function app.fin_de_l_exercice_du_bien(uuid, integer);
drop function app.exercice_du_bien(uuid, date);
drop function app.mois_de_cloture_du_bien(uuid);

revoke all on function app.cloture_de_l_annee(text, integer) from public;
revoke all on function app.cloture_du_bien(uuid) from public;
revoke all on function app.rang_du_jour(integer, date, date) from public;
revoke all on function app.exercices_du_bien(uuid, date) from public;
revoke all on function app.plan_d_amortissement_au(uuid, date, boolean) from public;
grant execute on function app.cloture_du_bien(uuid) to authenticated, portier;
grant execute on function app.exercices_du_bien(uuid, date) to portier;
grant execute on function app.cloture_de_l_annee(text, integer) to portier;
grant execute on function app.rang_du_jour(integer, date, date) to portier;
grant execute on function app.plan_d_amortissement_au(uuid, date, boolean) to portier;

commit;
