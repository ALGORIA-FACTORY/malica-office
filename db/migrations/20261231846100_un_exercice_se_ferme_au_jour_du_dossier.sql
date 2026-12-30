/*
 * Un exercice se ferme au jour du dossier.
 *
 * Ces deux portes disent si un exercice est clos. Elles lisaient `current_date`, le jour de la
 * session ; un dossier peut vivre dans un autre fuseau que la plateforme. Elles lisent désormais
 * `public.jour_du_dossier`, comme le reste de la comptabilité. Rien d'autre n'y change.
 */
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
  v_auj      date;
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
  -- La clôture vient de la fiche du dossier : il est connu ici.
  v_auj := public.jour_du_dossier(p_client);
  v_mois := split_part(v_cloture, '-', 1)::integer;
  v_jour := split_part(v_cloture, '-', 2)::integer;

  select min(e.date_ecriture) into v_premiere
    from socle.ecritures e
   where e.status = 'booked' and e.tenant_id = any(v_mandats);

  -- La clôture de l'année N, bornée à la fin du mois (« 02-30 » n'existe pas).
  v_courant := extract(year from v_auj)::integer;
  if least(make_date(v_courant, v_mois, 1) + (v_jour - 1),
           (make_date(v_courant, v_mois, 1) + interval '1 month' - interval '1 day')::date)
     < v_auj then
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
        'clos', v_au < v_auj,
        'clotureConnue', v_cloture is not null,
        'ecritures', v_nb);
    end if;
  end loop;
  return v_res;
end $function$
;

CREATE OR REPLACE FUNCTION app.derniere_cloture(p_dossier uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select max(c.jour)
    from identity.fiches_fiscales f
   cross join lateral (select public.jour_du_dossier(p_dossier) as jour) j
   cross join lateral generate_series(extract(year from j.jour)::integer - 1,
                                      extract(year from j.jour)::integer) an
   cross join lateral (select case when f.cloture_exercice is not null
                                   then app.cloture_de_l_exercice(p_dossier, an) end as jour) c
   where f.tenant_id = p_dossier and f.valid_to is null
     and c.jour < j.jour
$function$
;
