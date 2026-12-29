-- Le plan d'amortissement, dans la base.
--
-- `computeAmortissement` et `sortieDuPlan` (packages/socle/src/engines/immo/amortissement.ts) le
-- calculent pour l'écran ; les portes le recalculent ici, sur les livres, et refusent un montant
-- qui n'est pas le leur. Une épreuve compare les deux au millime (`les-deux-plans-disent-le-meme-
-- chiffre.test.ts`) : l'un ne se change pas sans l'autre.
--
-- Une dépréciation ouvre, le mois suivant, un nouveau plan : la valeur qui reste, répartie sur les
-- mois qui restent (NC 05, §62 et §70). L'exercice garde une seule dotation, faite de l'ancienne
-- part et de la nouvelle.
begin;

-- Le Socle calcule à quarante chiffres significatifs (`domain/decimal.ts`), arrondis au pair. Une
-- annuité tombée sur la moitié d'un millime se départage là : la base compte donc de même.
create function app.a_quarante_chiffres(p_x numeric)
returns numeric
language sql
immutable
set search_path to ''
as $$
  select case when p_x = 0 then 0 else (
    select (trunc(v) + case when v - trunc(v) > 0.5
                              or (v - trunc(v) = 0.5 and mod(trunc(v), 2) = 1)
                            then 1 else 0 end) * ('1e-' || e)::numeric
      from (select e, p_x * ('1e' || e)::numeric as v
              from (select 39 - floor(log(p_x))::integer as e) d) s) end
$$;
comment on function app.a_quarante_chiffres(numeric) is
  'Un nombre positif arrondi au pair à quarante chiffres significatifs, la précision des calculs du Socle.';
revoke all on function app.a_quarante_chiffres(numeric) from public;
grant execute on function app.a_quarante_chiffres(numeric) to portier;

create function app.plan_d_amortissement_au(
  p_asset uuid, p_au date, p_sans_depreciation boolean default false)
returns table (exercice smallint, mois smallint, dotation numeric, cumul numeric)
language plpgsql
stable
set search_path to ''
as $$
declare
  c_precis constant numeric := 1::numeric(120, 60);
  a record;
  d record;
  v_evenements cursor for
    select x.at, x.mouvement::numeric as mouvement
      from immo.depreciations x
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
begin
  select x.valeur_brute::numeric as brute, x.valeur_residuelle::numeric as residuelle,
         x.duree_annees::integer as duree, x.coefficient::numeric as coefficient,
         x.method = 'degressif' as degressif, x.mise_en_service, v.exposant::integer as exposant
    into a
    from immo.assets x
    join ref.devises v on v.code = x.devise
   where x.id = p_asset;
  if not found or p_au < a.mise_en_service then
    return;
  end if;

  v_debut := extract(year from a.mise_en_service)::integer * 12
             + extract(month from a.mise_en_service)::integer - 1;
  v_fin := v_debut + a.duree * 12;
  v_au := extract(year from p_au)::integer * 12 + extract(month from p_au)::integer;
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
        v_apres := greatest(extract(year from d.at)::integer * 12 + extract(month from d.at)::integer,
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
$$;
comment on function app.plan_d_amortissement_au(uuid, date, boolean) is
  'Le plan d''un bien exercice par exercice jusqu''à une date, dépréciations inscrites comprises ; le dernier exercice s''arrête au mois de la date, inclus. Sans dépréciation : le plan d''origine, qui plafonne une reprise. Même calcul que le moteur du Socle.';
revoke all on function app.plan_d_amortissement_au(uuid, date, boolean) from public;
grant execute on function app.plan_d_amortissement_au(uuid, date, boolean) to portier;

-- Ce que les livres portent doit être ce que le plan demande, exercice par exercice, avant qu'un
-- geste ne s'appuie dessus : un exercice non doté se dit, un exercice doté sur un ancien plan aussi.
create function app.exiger_les_dotations_du_plan(p_asset uuid, p_au date)
returns void
language plpgsql
stable
set search_path to ''
as $$
declare
  v_annee integer := extract(year from p_au);
  v_dues numeric;
  v_inscrites numeric;
  v_manque boolean;
  v_depuis date;
begin
  select coalesce(sum(p.dotation), 0), coalesce(sum(d.dotation), 0),
         coalesce(bool_or(p.dotation > 0 and d.asset_id is null), false)
    into v_dues, v_inscrites, v_manque
    from app.plan_d_amortissement_au(p_asset, p_au) p
    left join immo.dotations d on d.asset_id = p_asset and d.exercice = p.exercice
   where p.exercice < v_annee;
  if v_manque then
    raise exception 'refus.immo.sortie.dotations_manquantes' using errcode = '22023';
  end if;
  if v_dues <> v_inscrites
     or exists (select 1 from immo.dotations d
                 where d.asset_id = p_asset and d.exercice < v_annee
                   and not exists (select 1 from app.plan_d_amortissement_au(p_asset, p_au) p
                                    where p.exercice = d.exercice)) then
    select max(x.at) into v_depuis from immo.depreciations x where x.asset_id = p_asset;
    raise exception '%', app.refus_avec_valeurs('refus.immo.plan_non_recalcule', 'date',
      to_char(v_depuis, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
end
$$;
comment on function app.exiger_les_dotations_du_plan(uuid, date) is
  'Refuse un geste quand les exercices antérieurs à cette date ne sont pas dotés, ou le sont sur un plan qu''une dépréciation a changé.';
revoke all on function app.exiger_les_dotations_du_plan(uuid, date) from public;
grant execute on function app.exiger_les_dotations_du_plan(uuid, date) to portier;

commit;
