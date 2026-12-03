-- Une descente refusée se dit et se reprend (lot S1b, audit des silences S19 ; règle R8).
--
-- Cause. `descentes_dues_appliquer` écrit « refusee » (état terminal) quand l'offre empêche la descente due,
-- puis avertit le titulaire (un avis qui peut lui-même se perdre). Aucun événement d'audit, aucune porte :
-- le client croyait payer moins à l'échéance suivante, et payait l'ancienne offre.
--
-- Ce que pose cette migration :
--   1. l'audit `forfait.descente_refusee` (offre, jour, clé du refus) : le plus petit changement possible
--      dans la fonction partagée `facturation.descentes_dues_appliquer` (une insertion dans le bloc
--      d'exception, rien d'autre) ;
--   2. `plateforme.descente_reprogrammer(licence, motif)` : la descente refusée la plus récente de la
--      licence est reprise aujourd'hui, par le même chemin qui l'a refusée (une ligne « programmee » du jour,
--      appliquée aussitôt) ; si la cause persiste, la ligne neuve est « refusee » avec sa nouvelle cause et la
--      porte le rend : rien n'est caché ;
--   3. `plateforme.descente_clore(licence, motif)` : la décision signée de ne pas l'appliquer (le client
--      garde son offre) ; la ligne devient « annulee », motif en clair ;
--   4. la ligne de la tour dit sa porte (`a_traiter`, 20261231397970) et sa cause comme une clé.
-- Le lot P3 (descente, résiliation) n'est pas contredit : les deux portes n'écrivent ni facture ni avoir, ne
-- touchent pas aux dates des descentes « programmee » d'autrui que P3 recale, et ne redéfinissent aucune
-- fonction de P3.
-- _Gardé par_ apps/api/src/facturation/une-descente-refusee-se-reprend.test.ts.

begin;

CREATE OR REPLACE FUNCTION facturation.descentes_dues_appliquer(p_licence uuid, p_jour date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r        record;
  v_rendu  text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_n      integer := 0;
begin
  for r in
    select d.id, d.licence_id, d.offre_code, d.effet_le, l.titulaire,
           facturation.societe_facturee(d.licence_id) as tenant
      from facturation.descentes_programmees d
      join facturation.licences l on l.id = d.licence_id
     where d.statut = 'programmee' and d.effet_le <= p_jour
       and (p_licence is null or d.licence_id = p_licence)
     order by d.effet_le, d.id
     for update of d skip locked
  loop
    perform set_config('request.jwt.claim.sub', r.titulaire::text, true);
    begin
      perform public.forfait_changer(r.offre_code, r.tenant, r.effet_le);
      update facturation.descentes_programmees
         set statut = 'appliquee', traitee_le = now() where id = r.id;
      v_n := v_n + 1;
    exception when others then
      update facturation.descentes_programmees
         set statut = 'refusee', traitee_le = now(), motif_fin = sqlerrm where id = r.id;
      -- Le refus est un fait d'audit nommé (S19), pas seulement un avis : la tour le liste et le reprend.
      if r.tenant is not null then
        insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
        values (r.tenant, r.titulaire, 'forfait.descente_refusee', 'facturation',
                'descentes_programmees', r.id,
                jsonb_build_object('offre', r.offre_code, 'effet_le', r.effet_le,
                                   'cle', facturation.cle_du_refus(sqlerrm)));
      end if;
      -- T6 : le refus se dit au titulaire ; il croyait payer moins.
      perform notif.emettre(r.tenant, 'abonnement.descente_refusee',
        jsonb_build_object('offre', coalesce((ref.offre_a(r.offre_code, r.effet_le)).libelle, r.offre_code),
                           'le', to_char(r.effet_le, 'DD/MM/YYYY')),
        r.titulaire, 'descente:' || r.id::text, interval '24 hours');
    end;
  end loop;
  perform set_config('request.jwt.claim.sub', v_rendu, true);
  return v_n;
end
$function$;

-- La dernière descente refusée d'une licence, sans demande plus récente.
create function facturation.derniere_descente_refusee(p_licence uuid)
 returns facturation.descentes_programmees
 language sql
 stable
 security definer
 set search_path to ''
as $$
  select d.* from facturation.descentes_programmees d
   where d.licence_id = p_licence and d.statut = 'refusee'
     and not exists (select 1 from facturation.descentes_programmees n
                      where n.licence_id = d.licence_id and n.demandee_le > d.demandee_le)
   order by d.demandee_le desc, d.id desc limit 1
$$;
revoke all on function facturation.derniere_descente_refusee(uuid) from public, anon, authenticated;

create function plateforme.descente_reprogrammer(p_licence uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_refus facturation.descentes_programmees;
  v_jour  date;
  v_id    uuid;
  v_statut text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  v_refus := facturation.derniere_descente_refusee(p_licence);
  if v_refus.id is null then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  -- `clock_timestamp` : la reprise est strictement plus récente que le refus qu'elle reprend, même dans
  -- la transaction qui l'a vu naître (l'ordre des demandes se lit à `demandee_le`).
  insert into facturation.descentes_programmees (licence_id, offre_code, effet_le, demandee_par, demandee_le)
  values (p_licence, v_refus.offre_code, v_jour, v_refus.demandee_par, clock_timestamp())
  returning id into v_id;
  perform facturation.descentes_dues_appliquer(p_licence, v_jour);
  select d.statut into v_statut from facturation.descentes_programmees d where d.id = v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(facturation.societe_facturee(p_licence), plateforme.organisation_de_la_plateforme()),
          auth.uid(), 'forfait.descente_reprogrammee', 'facturation', 'descentes_programmees',
          v_refus.id,
          jsonb_build_object('offre', v_refus.offre_code, 'nouvelle', v_id, 'statut', v_statut,
                             'motif', v_motif));
  return jsonb_build_object('licence', p_licence, 'offre', v_refus.offre_code, 'statut', v_statut,
                            'descente', v_id);
end
$function$;
revoke all on function plateforme.descente_reprogrammer(uuid, text) from public, anon;
grant execute on function plateforme.descente_reprogrammer(uuid, text) to authenticated;

create function plateforme.descente_clore(p_licence uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_refus facturation.descentes_programmees;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  v_refus := facturation.derniere_descente_refusee(p_licence);
  if v_refus.id is null then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  update facturation.descentes_programmees
     set statut = 'annulee', traitee_le = coalesce(traitee_le, now()),
         motif_fin = 'Décision de la tour : ' || v_motif
   where id = v_refus.id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(facturation.societe_facturee(p_licence), plateforme.organisation_de_la_plateforme()),
          auth.uid(), 'forfait.descente_close', 'facturation', 'descentes_programmees', v_refus.id,
          jsonb_build_object('offre', v_refus.offre_code, 'motif', v_motif));
  return jsonb_build_object('licence', p_licence, 'descente', v_refus.id);
end
$function$;
revoke all on function plateforme.descente_clore(uuid, text) from public, anon;
grant execute on function plateforme.descente_clore(uuid, text) to authenticated;

commit;
