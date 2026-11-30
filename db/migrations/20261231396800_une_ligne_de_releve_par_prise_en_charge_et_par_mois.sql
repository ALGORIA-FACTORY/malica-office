-- Une ligne de relevé par prise en charge et par mois civil (lot P4, R6, D4, C50).
--
-- `lignes_a_facturer_cabinet` coupait la ligne d'un client à chaque changement de PRIX du mois, y compris
-- quand c'était la société qui changeait d'offre (une descente, une montée) et que la comptabilité gardait
-- la sienne : deux lignes pour une seule prise en charge. La référence attend une ligne par prise en
-- charge et par mois civil, coupée seulement quand l'offre de la COMPTABILITÉ change (« Passage X → Y »,
-- une ligne par offre, C50). Le montant est la somme jour par jour de la part des jours servis ; la
-- ligne porte la fenêtre de la prise en charge dans le mois, même si un arrêt de service (D2) en a
-- retiré des jours : le montant les exclut, la fenêtre ne bouge pas.
--
-- Fonction partagée avec P3 (descente d'un titulaire dont la comptabilité garde son choix) : cette version
-- remplace le correctif proposé par P3 (/tmp/p3-merge-lignes-par-mois.sql), qui fusionnait aussi les
-- changements d'offre de la comptabilité et perdait le libellé du passage.

begin;

create or replace FUNCTION facturation.lignes_a_facturer_cabinet(p_cabinet uuid, p_periode date)
 RETURNS TABLE(licence_id uuid, tenant_id uuid, organisation text, reference text, offre_code text, jours integer, jours_du_mois integer, montant_ht app.money_t, du date, au_exclu date, offre_avant text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return query
  with mois as (
    select p_periode                                     as du,
           (p_periode + interval '1 month')::date         as au_exclu,
           ((p_periode + interval '1 month')::date - p_periode)::int as jours
  ),
  segments as (
    select pv.licence_id                         as licence_id,
           a.tenant_id                           as tenant_id,
           pv.acces_reference                    as reference,
           pv.acces_id                           as acces_id,
           a.effet_du                            as effet_du,
           a.effet_au                            as effet_au,
           m.du                                  as mois_du,
           m.au_exclu                            as mois_au,
           pv.part_offre_code                    as part_offre_code,
           pv.part_ht                            as part_ht,
           m.jours                               as jours_du_mois,
           greatest(pv.du, m.du)                 as seg_du,
           least(coalesce(pv.au_exclu, m.au_exclu), m.au_exclu) as seg_au_exclu
      from facturation.payeurs_v pv
      join facturation.acces a on a.id = pv.acces_id
      cross join mois m
     where pv.payeur_type = 'cabinet'
       and pv.payeur_tenant_id = p_cabinet
       and pv.du < m.au_exclu
       and (pv.au_exclu is null or pv.au_exclu > m.du)
  ),
  -- Une ligne par prise en charge (un accès) et par mois civil : la part jour par jour des jours servis,
  -- sur la fenêtre de la prise en charge dans le mois, jours non servis compris (R6, D4, T15). Le prix du
  -- jour peut bouger (la société change d'offre) sans couper la ligne ; seule l'offre de la comptabilité,
  -- donc un autre accès, en ouvre une autre.
  lignes as (
    select s.licence_id, s.tenant_id,
           (array_agg(s.reference order by s.seg_du desc))[1] as reference,
           min(s.part_offre_code)                             as offre,
           greatest(s.mois_du, s.effet_du)                    as du,
           least(s.mois_au, coalesce(s.effet_au, s.mois_au))  as au_exclu,
           sum(s.seg_au_exclu - s.seg_du)::int                as jours,
           max(s.jours_du_mois)::int                          as jours_du_mois,
           round(sum(s.part_ht * (s.seg_au_exclu - s.seg_du) / s.jours_du_mois), 3) as ht
      from segments s
     where s.seg_du < s.seg_au_exclu
     group by s.licence_id, s.tenant_id, s.acces_id, s.mois_du, s.mois_au, s.effet_du, s.effet_au
  )
  select l.licence_id, l.tenant_id, o.name, l.reference, l.offre, l.jours, l.jours_du_mois,
         l.ht::app.money_t, l.du, l.au_exclu,
         -- Le passage : l'îlot d'avant, collé à celui-ci, portait une autre offre.
         case when lag(l.au_exclu) over w = l.du and lag(l.offre) over w <> l.offre
              then lag(l.offre) over w end
    from lignes l
    join identity.organizations o on o.id = l.tenant_id
  window w as (partition by l.licence_id, l.tenant_id order by l.du);
end
$function$;

commit;
