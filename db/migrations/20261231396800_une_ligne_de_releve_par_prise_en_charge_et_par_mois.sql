-- Une ligne de relevé par prise en charge et par mois civil (lot P4, R6, D4, C50).
--
-- `lignes_a_facturer_cabinet` coupait la ligne d'un client à chaque changement de PRIX du mois, y compris
-- quand c'était la société qui changeait d'offre (une descente, une montée) et que la comptabilité gardait
-- la sienne : deux lignes pour une seule prise en charge. La référence attend une ligne par prise en
-- charge et par mois civil, coupée seulement quand l'offre de la COMPTABILITÉ change (« Passage X → Y »,
-- une ligne par offre, C50). Le montant est la somme jour par jour de la part des jours servis ; la
-- ligne porte la fenêtre de la prise en charge dans le mois, même si un arrêt de service (D2) en a
-- retiré des jours : le montant les exclut, la fenêtre ne bouge pas. Un arrêt refermé par une reprise
-- (suspension manuelle) coupe toujours la ligne : un jour non servi ne se facture jamais.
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
  -- Un îlot : des segments qui se suivent sans jour d'écart, sous la même offre de la comptabilité,
  -- dans la même prise en charge (un accès). Le prix du jour peut bouger (la société change d'offre) sans
  -- couper la ligne ; seule l'offre de la comptabilité, donc un autre accès, en ouvre une autre.
  marques as (
    select s.*,
           case when lag(s.acces_id) over w = s.acces_id
                 and (lag(s.seg_au_exclu) over w = s.seg_du
                      -- Un arrêt que la réactivation referme (fermeture faute de passage, D2) ne
                      -- coupe pas la ligne ; un arrêt que la reprise referme la coupe.
                      or exists (select 1 from facturation.service_de_licence x
                                  where x.licence_id = s.licence_id and x.le = s.seg_du
                                    and x.cause = 'reactivation'))
                then 0 else 1 end as nouveau
      from segments s
     where s.seg_du < s.seg_au_exclu
    window w as (partition by s.licence_id, s.tenant_id order by s.seg_du)
  ),
  ilots as (
    select x.*, sum(x.nouveau) over (partition by x.licence_id, x.tenant_id order by x.seg_du) as ilot
      from marques x
  ),
  -- Une ligne par îlot et par mois civil : la part jour par jour des jours servis. Un arrêt de service
  -- au milieu du mois coupe la ligne (les jours non servis ne sont jamais facturés) ; le premier îlot de
  -- la prise en charge remonte au début de sa fenêtre dans le mois et le dernier la prolonge jusqu'à sa
  -- fin, même si un arrêt (D2, fermeture à la frontière manquée) a retiré des jours en bout de mois : le
  -- montant les exclut, la fenêtre ne bouge pas.
  bruts as (
    select i.licence_id, i.tenant_id, i.acces_id, i.ilot,
           (array_agg(i.reference order by i.seg_du desc))[1] as reference,
           min(i.part_offre_code)                             as offre,
           min(i.seg_du)                                      as du,
           max(i.seg_au_exclu)                                as au_exclu,
           max(i.mois_du)                                     as mois_du,
           max(i.mois_au)                                     as mois_au,
           max(i.effet_du)                                    as effet_du,
           max(i.effet_au)                                    as effet_au,
           sum(i.seg_au_exclu - i.seg_du)::int                as jours,
           max(i.jours_du_mois)::int                          as jours_du_mois,
           round(sum(i.part_ht * (i.seg_au_exclu - i.seg_du) / i.jours_du_mois), 3) as ht
      from ilots i
     group by i.licence_id, i.tenant_id, i.acces_id, i.ilot
  ),
  lignes as (
    select b.licence_id, b.tenant_id, b.reference, b.offre, b.jours, b.jours_du_mois, b.ht,
           case when b.du = min(b.du) over (partition by b.licence_id, b.tenant_id, b.acces_id)
                then least(b.du, greatest(b.mois_du, b.effet_du)) else b.du end as du,
           case when b.au_exclu = max(b.au_exclu) over (partition by b.licence_id, b.tenant_id, b.acces_id)
                then greatest(b.au_exclu, least(b.mois_au, coalesce(b.effet_au, b.mois_au)))
                else b.au_exclu end as au_exclu
      from bruts b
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
