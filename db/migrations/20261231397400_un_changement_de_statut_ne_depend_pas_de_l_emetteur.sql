-- Un changement de statut d'une licence ne dépend pas de l'émetteur (lot S1, suite de S23).
--
-- 20261231397100 retire le repli UTC de `facturation.jour_de_la_plateforme()` : tout ce qui FACTURE
-- lève `refus.referentiel.manquant` sans émetteur. Mais l'historique du service d'une licence
-- (`le_statut_inscrit_le_service`, déclencheur d'une suspension, d'une reprise, d'une résiliation) datait
-- son ligne par cette lecture : suspendre un impayé aurait cessé de marcher sans émetteur désigné.
-- Suspendre ne doit jamais attendre la facturation : le déclencheur lit `plateforme.jour_de_la_plateforme()`,
-- la lecture tolérante déclarée (jour de la plateforme, sinon celui de la session), et rien d'autre ne change.
-- _Gardé par_ apps/api/src/facturation/un-silence-de-facturation-se-dit-et-se-rejoue.test.ts.

begin;

CREATE OR REPLACE FUNCTION facturation.le_statut_inscrit_le_service()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_le     date := coalesce(nullif(current_setting('malica.service_le', true), '')::date,
                            plateforme.jour_de_la_plateforme());
  v_servie boolean := new.statut = 'active';
  v_cause  text;
begin
  if new.statut = old.statut then
    return new;
  end if;
  v_cause := case when v_servie and old.statut = 'resiliee' then 'reactivation'
                  when v_servie then 'reprise'
                  when new.statut = 'suspendue' then 'suspension'
                  else 'resiliation' end;
  -- Déjà dit par l'événement daté que la porte a posé (une résiliation à effet).
  if facturation.licence_servie_le(new.id, v_le) is not distinct from v_servie
     and exists (select 1 from facturation.service_de_licence x
                  where x.licence_id = new.id and x.le <= v_le) then
    return new;
  end if;
  if v_servie and not exists (select 1 from facturation.service_de_licence x
                               where x.licence_id = new.id) then
    return new;   -- jamais arrêtée : rien à reprendre.
  end if;
  insert into facturation.service_de_licence (licence_id, le, servie, cause)
  values (new.id, v_le, v_servie, v_cause);
  return new;
end
$function$;

commit;
