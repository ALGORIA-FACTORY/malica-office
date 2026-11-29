-- L'écran ne ferme plus la descente pendant l'année : elle prend effet à la fin de l'année.
--
-- `mes_offres` marquait toute offre plus basse « engagement_annuel » tant qu'une année courait. Or la
-- descente d'une année est programmée à la fin de l'année payée (`descente_programmer`, règle 3, cas
-- k.annuel-puis-descente) : l'écran doit la proposer. Les autres empêchements (places occupées,
-- sociétés, comptabilité) restent dits par `empechement_de_forfait`. `forfait_changer`, l'acte
-- interne, refuse toujours de baisser l'offre pendant l'année : seule la frontière l'appelle.

CREATE OR REPLACE FUNCTION public.mes_offres(p_tenant uuid DEFAULT NULL::uuid, p_le date DEFAULT CURRENT_DATE)
 RETURNS TABLE(code text, libelle text, rang smallint, prix_mensuel_ht numeric, lectures_par_organisation integer, lectures_incluses integer, sieges_inclus smallint, sieges_max smallint, organisations_incluses smallint, organisations_max smallint, courant boolean, empechement text, chiffres jsonb, prix_ttc numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_courant text;
  v_base    numeric;
begin
  select f.offre_code into v_courant
    from facturation.forfait_courant_v f where f.licence_id = v_licence;
  -- Ce que la comptabilité paie pour la société : la base dont on retranche.
  -- Le tarif figé de l'accès, celui que la comptabilité est facturée.
  select (ref.offre_a(p.offre_code, p.offre_depuis)).prix_mensuel_ht::numeric into v_base
    from facturation.prise_en_charge_de(v_licence) p;

  return query
    with grille as (
      select distinct on (o.code) o.*
        from ref.offres o
       where o.effective_from <= p_le
       order by o.code, o.effective_from desc),
    a_payer as (
      select g.*,
             case when v_base is null then g.prix_mensuel_ht::numeric
                  else nullif(greatest(g.prix_mensuel_ht::numeric - v_base, 0), 0) end as paye
        from grille g)
    select g.code, g.libelle, g.rang, g.paye,
           g.lectures_par_organisation,
           (g.lectures_par_organisation * g.organisations_incluses)::int,
           g.sieges_inclus, g.sieges_max,
           g.organisations_incluses, g.organisations_max,
           (g.code = v_courant) as courant,
           e.code,
           e.chiffres,
           case when g.paye is null then null
                else (public.prix_ttc(g.paye, p_le) ->> 'ttc')::numeric end
      from a_payer g
      cross join lateral facturation.empechement_de_forfait(v_licence, g.code, p_le) e
     order by g.rang;
end;
$function$;
