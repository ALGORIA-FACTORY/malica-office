-- Un courriel dont le canal a échoué se reposte par une porte de la tour (lot S1b, couverture de S13).
--
-- S1 a nommé l'échec d'un canal (`notif.envois` abandonné, motif `canal_en_echec`, famille « courriel_en_echec »
-- de la tour) sans lui donner de sortie : la ligne restait à traiter pour toujours. Cette porte refait la
-- pose du courriel avec les jetons de l'événement d'origine (gardés par `notif.emettre`), par le même
-- moteur que l'émission (`notif.poster` : droit, canal ouvert, cadence, doublon), nominative, motivée,
-- une seule fois. Si la cause n'est pas réparée, `notif.poster` lève et la porte échoue sans rien écrire ;
-- si une préférence de la personne retient le courriel, la ligne neuve le dit (abandon nommé) et la porte
-- le rend : on ne force jamais un envoi que la personne a fermé.
-- _Gardé par_ apps/api/src/facturation/un-courriel-en-echec-se-reposte.test.ts.

begin;

create function plateforme.notification_reposter(p_envoi uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  e        notif.envois;
  d        record;
  v_poste  jsonb;
  v_res    jsonb := jsonb_build_object('poste', false, 'abandon', null);
  v_n      integer := 0;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('reposter:' || p_envoi::text, 0));
  select * into e from notif.envois where id = p_envoi and motif_abandon = 'canal_en_echec';
  -- Une ligne déjà suivie d'un envoi du même sujet n'est plus à reprendre (la tour ne la liste plus).
  if e.id is null
     or exists (select 1 from notif.envois n
                 where n.destinataire = e.destinataire and n.code = e.code
                   and n.sujet_cle = e.sujet_cle and n.canal = e.canal
                   and n.id <> e.id and n.motif_abandon is distinct from 'canal_en_echec'
                   and n.cree_le >= e.cree_le) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  for d in select x.gabarit from notif.diffusions x
            where x.code = e.code and x.canal = e.canal
              and x.valid_from <= current_date
              and (x.valid_to is null or x.valid_to > current_date) loop
    v_poste := notif.poster(e.destinataire, d.gabarit, e.sujet_cle, coalesce(e.donnees -> 'jetons', '{}'::jsonb),
                            e.tenant_id, e.canal, interval '24 hours');
    v_n := v_n + 1;
    v_res := jsonb_build_object('poste', (v_poste ->> 'poste')::boolean, 'abandon', v_poste ->> 'motif');
  end loop;
  if v_n = 0 then
    -- Plus aucune diffusion en vigueur pour ce canal : rien à reposter, et on le dit.
    raise exception 'refus.referentiel.gabarit_absent' using errcode = 'no_data_found';
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(e.tenant_id, plateforme.organisation_de_la_plateforme()), auth.uid(),
          'notif.courriel_reposte', 'notif', 'envois', p_envoi,
          jsonb_build_object('code', e.code, 'canal', e.canal, 'motif', v_motif) || v_res);
  return v_res;
end
$function$;
revoke all on function plateforme.notification_reposter(uuid, text) from public, anon;
grant execute on function plateforme.notification_reposter(uuid, text) to authenticated;

commit;
