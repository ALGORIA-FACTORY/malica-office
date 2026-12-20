-- L'exercice se borne à la clôture inscrite sur la fiche fiscale du dossier (audit de
-- durcissement du 16 décembre 2026, dettes R4-3 et R4-5 ; arbitrage du dirigeant : lire la
-- clôture, sans repli silencieux au 31 décembre).
--
-- Avant : `immo_dotation_constater` supposait l'exercice égal à l'année civile
-- (`make_date(p_exercice, 12, 31)`, « à venir » si l'année n'était pas commencée, date hors
-- exercice si son année différait) ; `export_exercices_lire` prenait le 31 décembre quand la
-- fiche ne disait rien.
--
-- Après :
--   * `app.cloture_de_l_exercice(dossier, N)` rend la clôture de l'exercice N (celui qui se
--     clôt en N), lue sur la fiche fiscale en vigueur ; « 02-29 » devient le dernier jour de
--     février les années communes. Sans clôture saisie : refus `refus.exercice.cloture_inconnue`.
--   * la dotation se borne à cet exercice et lit son journal au pack (20261231671300) ;
--   * l'export ne propose aucun exercice tant que la clôture n'est pas saisie.
--
-- Effet au pilote : un dossier sans clôture saisie ne peut plus constater de dotation ; il
-- faut d'abord la saisir sur sa fiche fiscale. La requête du 16 décembre (dossiers sans
-- clôture, et ceux qui ont des immobilisations) dit combien sont concernés.

begin;

create function app.cloture_de_l_exercice(p_dossier uuid, p_exercice integer)
returns date
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_cloture text;
  v_mois integer;
  v_jour integer;
  v_premier date;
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
  v_mois := split_part(v_cloture, '-', 1)::integer;
  v_jour := split_part(v_cloture, '-', 2)::integer;
  v_premier := make_date(p_exercice, v_mois, 1);
  return least(v_premier + (v_jour - 1),
               (v_premier + interval '1 month' - interval '1 day')::date);
end
$$;
comment on function app.cloture_de_l_exercice(uuid, integer) is
  'La clôture de l''exercice N (celui qui se clôt en N) du dossier, lue sur sa fiche fiscale en vigueur ; refuse si elle n''est pas saisie.';
revoke all on function app.cloture_de_l_exercice(uuid, integer) from public;
grant execute on function app.cloture_de_l_exercice(uuid, integer) to portier;

CREATE OR REPLACE FUNCTION public.immo_dotation_constater(p_asset uuid, p_exercice smallint, p_months smallint, p_dotation numeric, p_cumul numeric, p_vnc numeric, p_pack_version uuid, p_date date DEFAULT NULL::date, p_journal text DEFAULT NULL::text)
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
begin
  select a.tenant_id, a.entity_id, a.vis, a.devise, a.label,
         c.account_amort, c.account_dotation
    into v_tenant, v_entity, v_vis, v_devise, v_label, v_acc_amort, v_acc_dot
    from immo.assets a
    join ref.immo_categories c on c.id = a.category_id
   where a.id = p_asset;

  if v_tenant is null then
    raise exception 'refus.introuvable.immobilisation' using errcode = '42501';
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

  if v_debut > current_date then
    raise exception '%', app.refus_avec_valeurs('refus.immo.exercice_a_venir',
                                                'exercice', (p_exercice)::text, 'debut', v_debut::text)
      using errcode = '22023', hint = 'immo.exercice_futur';
  end if;
  if p_date is not null and (p_date < v_debut or p_date > v_cloture) then
    raise exception '%', app.refus_avec_valeurs('refus.immo.date_hors_exercice', 'exercice', (p_exercice)::text)
      using errcode = '22023', hint = 'immo.date_hors_exercice';
  end if;

  -- Jamais une date qui n'est pas arrivée : le jour du constat, borné à la clôture.
  v_date := coalesce(p_date, least(v_cloture, current_date));

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                              devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, coalesce(p_journal, app.journal_du_role('immo.dotation', p_pack_version)), v_date, v_devise,
          'Dotation aux amortissements ' || p_exercice::text || ' — ' || v_label,
          p_pack_version, 'proposee')
  returning id into v_ecr;

  insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                     libelle, debit, credit)
  values (v_tenant, v_ecr, 1, v_acc_dot, 'Dotation — ' || v_label, p_dotation, 0),
         (v_tenant, v_ecr, 2, v_acc_amort, 'Amortissements — ' || v_label, 0, p_dotation);

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul,
                              vnc, ecriture_id, pack_version_id, created_by)
  values (v_tenant, p_asset, p_exercice, p_months, p_dotation, p_cumul, p_vnc,
          v_ecr, p_pack_version, auth.uid())
  returning id into v_dot;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'immo.dotation_constatee', 'immo', 'dotations', v_dot,
          p_pack_version,
          jsonb_build_object('asset_id', p_asset, 'exercice', p_exercice,
                             'dotation', p_dotation, 'ecriture_id', v_ecr));

  return jsonb_build_object('dotation_id', v_dot, 'ecriture_id', v_ecr);
end $function$;

CREATE OR REPLACE FUNCTION public.export_exercices_lire(p_cabinet uuid, p_client uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cloture  text;
  v_mois     integer;
  v_jour     integer;
  v_premiere date;
  v_courant  integer;
  v_premier  integer;
  v_n        integer;
  v_du       date;
  v_au       date;
  v_nb       integer;
  v_res      jsonb := '[]'::jsonb;
  -- La garde est dans app.export_mandats : elle lève si le cabinet ou le
  -- dossier n'est pas accessible.
  v_mandats  uuid[] := array(select app.export_mandats(p_cabinet, p_client));
begin

  if p_client is not null then
    select f.cloture_exercice into v_cloture
      from identity.fiches_fiscales f
     where f.tenant_id = p_client and f.valid_to is null
     order by f.valid_from desc limit 1;
  end if;
  -- Sans dossier, ou sans clôture saisie sur sa fiche fiscale, il n'y a pas d'exercice à
  -- proposer : la liste est vide (l'écran garde ses mois et son trimestre). Plus de
  -- 31 décembre supposé.
  if v_cloture is null then
    return v_res;
  end if;
  v_mois := split_part(v_cloture, '-', 1)::integer;
  v_jour := split_part(v_cloture, '-', 2)::integer;

  select min(e.date_ecriture) into v_premiere
    from socle.ecritures e
   where e.status = 'booked' and e.tenant_id = any(v_mandats);

  -- La clôture de l'année N, bornée à la fin du mois (« 02-30 » n'existe pas).
  v_courant := extract(year from current_date)::integer;
  if least(make_date(v_courant, v_mois, 1) + (v_jour - 1),
           (make_date(v_courant, v_mois, 1) + interval '1 month' - interval '1 day')::date)
     < current_date then
    v_courant := v_courant + 1;
  end if;

  v_premier := v_courant;
  if v_premiere is not null then
    v_premier := extract(year from v_premiere)::integer;
    if least(make_date(v_premier, v_mois, 1) + (v_jour - 1),
             (make_date(v_premier, v_mois, 1) + interval '1 month' - interval '1 day')::date)
       < v_premiere then
      v_premier := v_premier + 1;
    end if;
  end if;

  for v_n in reverse v_courant .. v_premier loop
    v_au := least(make_date(v_n, v_mois, 1) + (v_jour - 1),
                  (make_date(v_n, v_mois, 1) + interval '1 month' - interval '1 day')::date);
    v_du := least(make_date(v_n - 1, v_mois, 1) + (v_jour - 1),
                  (make_date(v_n - 1, v_mois, 1) + interval '1 month' - interval '1 day')::date) + 1;
    select count(*) into v_nb
      from socle.ecritures e
     where e.status = 'booked' and e.tenant_id = any(v_mandats)
       and e.date_ecriture between v_du and v_au;
    if v_nb > 0 or v_n = v_courant then
      v_res := v_res || jsonb_build_object(
        'exercice', v_n,
        'du', v_du,
        'au', v_au,
        'clos', v_au < current_date,
        'clotureConnue', v_cloture is not null,
        'ecritures', v_nb);
    end if;
  end loop;
  return v_res;
end $function$;

commit;
