-- La comptabilité garde les corrections de P4 après celles de S1 et S1a.
-- P4 (20261231396500, 396600, 396900) a appris trois choses à `fabrique.facturation_des_cabinets` ; S1 (397100)
-- et S1a (397830) l'ont redéfinie depuis le texte d'avant P4 et les ont perdues :
--   1. `facturation.acces_prendre_effet(p_jour)` et `facturation.dossiers_pris_en_charge_fermer(p_jour)` passent
--      d'abord, même périmètre des relevés coupé ;
--   2. un relevé manqué (T15) s'établit à la première occasion, depuis le mois qui suit le dernier relevé de la
--      comptabilité, jamais deux fois.
-- Le corps en vigueur est relu et corrigé par remplacement de texte vérifié : un texte absent arrête la migration.
begin;
do $mig$
declare
  v_def  text := pg_get_functiondef('fabrique.facturation_des_cabinets(date)'::regprocedure);
  v_nouv text;
  v_ancien constant text := $q$    select distinct pv.payeur_tenant_id as cabinet, m.periode::date as periode
      from generate_series(v_premier::timestamp, v_dernier::timestamp, interval '1 month') m(periode)
      join facturation.payeurs_v pv
        on pv.payeur_type = 'cabinet'
       and pv.du < (m.periode + interval '1 month')::date
       and (pv.au_exclu is null or pv.au_exclu > m.periode::date)
     order by 2, 1
$q$;
  v_p4 constant text := $q$    select c.cabinet, m.periode::date as periode
      from (select distinct pv.payeur_tenant_id as cabinet
              from facturation.payeurs_v pv
             where pv.payeur_type = 'cabinet') c
      cross join lateral (
        select coalesce(
                 (select (max(d.periode) + interval '1 month')::date
                    from (select x.periode from facturation.releves_cabinet x
                           where x.cabinet_id = c.cabinet
                          union all
                          select x.periode from facturation.factures x
                           where x.payeur_tenant_id = c.cabinet and x.licence_id is null
                             and x.avoir_de is null) d),
                 v_premier) as debut) w
      cross join lateral generate_series(
                   least(w.debut, v_dernier)::timestamp, v_dernier::timestamp,
                   interval '1 month') m(periode)
      join facturation.payeurs_v pv
        on pv.payeur_type = 'cabinet' and pv.payeur_tenant_id = c.cabinet
       and pv.du < (m.periode + interval '1 month')::date
       and (pv.au_exclu is null or pv.au_exclu > m.periode::date)
     group by c.cabinet, m.periode
     order by 2, 1
$q$;
begin
  v_nouv := replace(v_def, v_ancien, v_p4);
  v_nouv := replace(v_nouv, E'begin\n  if not coalesce(v_reglage.actif, false) then',
    E'begin\n  perform facturation.acces_prendre_effet(p_jour);\n  perform facturation.dossiers_pris_en_charge_fermer(p_jour);\n  if not coalesce(v_reglage.actif, false) then');
  if v_nouv = v_def or position('acces_prendre_effet' in v_nouv) = 0 or position('group by c.cabinet, m.periode' in v_nouv) = 0 then
    raise exception 'facturation_des_cabinets n''a pas la forme attendue';
  end if;
  execute v_nouv;
end
$mig$;
commit;
