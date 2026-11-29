-- Les refus se disent dans leur ordre : le jour de la plateforme ne se lit qu'avec un émetteur.
--
-- `forfait_demander` et `annuel_souscrire` lisaient le fuseau de la plateforme dans leur DECLARE, avant
-- tout refus : sans émetteur désigné, ils levaient `refus.referentiel.manquant` au lieu du refus nommé
-- qui dit la vraie cause (`refus.forfait.paiement_indisponible`, `refus.annuel.ferme`). Le jour se lit
-- maintenant seulement quand un émetteur existe ; les refus passent avant.

CREATE OR REPLACE FUNCTION public.forfait_demander(p_offre text, p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_courant text;
  v_auto    boolean := plateforme.facturation_auto_ouverte('pme');
  v_jour    date := case when exists (select 1 from facturation.emetteurs em where em.valide_des <= (now() at time zone plateforme.fuseau_de_la_plateforme())::date)
                         then (now() at time zone plateforme.fuseau_de_la_plateforme())::date end;
  v_devis   jsonb;
  v_sim     jsonb;
  v_libelle text;
  v_programmee jsonb;
begin
  select c.offre_code into v_courant
    from facturation.forfait_courant_v c where c.licence_id = v_licence;

  -- EN ESSAI : passer à l'abonnement se paie d'abord, quelle que soit l'offre. L'essai se clôt au
  -- paiement, pas avant ; la première période commence le jour de la demande (D1).
  if facturation.essai_ouvert(v_licence) then
    if not v_auto
       or not exists (select 1 from facturation.emetteurs em where em.valide_des <= (now() at time zone plateforme.fuseau_de_la_plateforme())::date) then
      raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
    end if;
    v_devis := facturation.devis_de_periode(v_licence, 'conversion_essai', v_jour,
                                            jsonb_build_object('offre', p_offre, 'ancre', v_jour));
    if v_devis ? 'rien' then
      raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
    end if;
    return facturation.montee_demandee_ouvrir(
      v_licence, p_tenant, v_devis,
      facturation.libelle_d_abonnement(p_offre, v_jour, (v_devis -> 'periode' ->> 'au_exclu')::date - 1),
      auth.uid(), null, 0);
  end if;

  -- Une descente ne se paie pas : elle attend la fin de la période payée (CGV, art. 8, règle 3).
  if v_licence is null or v_courant is null
     or (ref.offre_a(p_offre, (now() at time zone plateforme.fuseau_de_la_plateforme())::date)).rang is null
     or (ref.offre_a(p_offre, (now() at time zone plateforme.fuseau_de_la_plateforme())::date)).rang <= (ref.offre_a(v_courant, (now() at time zone plateforme.fuseau_de_la_plateforme())::date)).rang then
    if v_licence is not null and v_courant is not null
       and (ref.offre_a(p_offre, (now() at time zone plateforme.fuseau_de_la_plateforme())::date)).rang is not null then
      v_programmee := facturation.descente_programmer(v_licence, p_offre, p_tenant);
      if v_programmee is not null then
        return jsonb_build_object('change', false, 'paiement', null, 'descente', v_programmee);
      end if;
    end if;
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', public.paiement_montee_preparer(p_tenant));
  end if;

  -- Une montée annule la descente qui attendait l'échéance : le client a changé d'avis.
  perform facturation.descente_annuler_pour(v_licence, 'montee');

  -- Rien que la société paie elle-même (sa comptabilité la prend entièrement en charge) : l'offre
  -- s'ouvre tout de suite.
  if (select m.prix_mensuel_ht from public.mes_offres(p_tenant) m where m.code = p_offre) is null then
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', null);
  end if;

  -- Aucun paiement possible : aucune montée gratuite (20261231150000), et aucune montée silencieuse.
  if not exists (select 1 from facturation.emetteurs em where em.valide_des <= (now() at time zone plateforme.fuseau_de_la_plateforme())::date) then
    raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
  end if;
  -- Le périmètre des sociétés est coupé : la montée ne se paie nulle part, elle se refuse (nommée).
  if not v_auto then
    raise exception 'refus.forfait.perimetre_coupe' using errcode = 'check_violation';
  end if;
  -- D12 : une résiliation programmée refuse la montée, qui la contredirait.
  if exists (select 1 from facturation.resiliations r
              where r.licence_id = v_licence and r.statut = 'programmee') then
    raise exception 'refus.forfait.resiliation_programmee' using errcode = 'check_violation';
  end if;

  -- Les refus du changement (la porte, l'empêchement) se disent AVANT de faire payer.
  begin
    perform public.forfait_changer(p_offre, p_tenant);
    raise exception using errcode = 'MLM01';
  exception when sqlstate 'MLM01' then
    null;
  end;

  v_devis := facturation.devis_de_periode(v_licence, 'montee', v_jour,
                                          jsonb_build_object('offre', p_offre));
  if v_devis ? 'rien' then
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', null);
  end if;
  v_libelle := 'Passage ' || initcap(v_courant) || ' → ' || initcap(p_offre)
    || ' — du ' || to_char((v_devis -> 'periode' ->> 'du')::date, 'DD/MM/YYYY')
    || ' au ' || to_char((v_devis -> 'periode' ->> 'au_exclu')::date - 1, 'DD/MM/YYYY');
  return facturation.montee_demandee_ouvrir(v_licence, p_tenant, v_devis, v_libelle, auth.uid(),
                                            null, 0);
end $function$;

CREATE OR REPLACE FUNCTION public.annuel_souscrire(p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_etat    jsonb := public.mon_annuel(p_tenant);
  v_licence uuid;
  v_devis   jsonb;
  v_res     jsonb;
  v_jour    date := case when exists (select 1 from facturation.emetteurs em where em.valide_des <= (now() at time zone plateforme.fuseau_de_la_plateforme())::date)
                         then (now() at time zone plateforme.fuseau_de_la_plateforme())::date end;
  v_offre   text;
begin
  -- T8 : la licence du titulaire, sans hasard ; titulaire de plusieurs, il dit laquelle (21000).
  v_licence := facturation.ma_licence(p_tenant);
  if v_licence is null
     or not facturation.titulaire_de(v_licence)
     or not exists (select 1 from facturation.licence_organisations lo
                     where lo.licence_id = v_licence
                       and app.has_org_role(lo.tenant_id, array['dirigeant'])) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if v_etat -> 'en_cours' <> 'null'::jsonb then
    raise exception '%', app.refus_avec_valeurs('refus.annuel.ferme', 'motif', 'deja_engage') using errcode = 'check_violation';
  end if;
  if v_etat ->> 'ferme' is not null then
    raise exception '%', app.refus_avec_valeurs('refus.annuel.ferme', 'motif', (v_etat ->> 'ferme')::text) using errcode = 'check_violation';
  end if;
  if not plateforme.facturation_auto_ouverte('pme') then
    raise exception 'refus.forfait.perimetre_coupe' using errcode = 'check_violation';
  end if;

  select c.offre_code into v_offre from facturation.forfait_courant_v c where c.licence_id = v_licence;
  v_devis := facturation.devis_de_periode(v_licence, 'annuel', v_jour,
                                          jsonb_build_object('annuel', true, 'offre', v_offre));
  if v_devis ? 'rien' then
    raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
  end if;
  v_res := facturation.montee_demandee_ouvrir(
    v_licence, p_tenant, v_devis,
    'Abonnement annuel ' || initcap(v_offre) || ' — du ' || to_char(v_jour, 'DD/MM/YYYY')
      || ' au ' || to_char((v_devis -> 'periode' ->> 'au_exclu')::date - 1, 'DD/MM/YYYY'),
    auth.uid(), null, 0);
  return jsonb_build_object('paiement', v_res -> 'paiement' ->> 'paiement_id', 'du', v_jour);
end $function$;

-- `paiement_montee_preparer` rend aussi la montée demandée et pas encore payée : préparer deux fois rend le même
-- paiement (avant, il ne rendait que ce qui était dû, et la montée en attente se perdait de vue).
CREATE OR REPLACE FUNCTION public.paiement_montee_preparer(p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_id      uuid;
begin
  -- T8 : la licence du titulaire, sans hasard ; titulaire de plusieurs, il dit laquelle.
  v_licence := facturation.ma_licence(p_tenant);
  -- La porte, nommée (`schema.test.ts`) : dirigeant d'une société de la licence, ET son propriétaire principal.
  if v_licence is null
     or not exists (select 1 from facturation.licence_organisations lo
                     where lo.licence_id = v_licence
                       and app.has_org_role(lo.tenant_id, array['dirigeant']))
     or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  -- Ce qui est dû est une demande à payer ; la facture naîtra au paiement.
  perform facturation.facturer_sur_le_champ(v_licence, null);
  select d.paiement_id into v_id from facturation.demande_due_ouverte(v_licence) d;
  if v_id is null then
    -- Une montée demandée et pas encore payée : le même paiement, jamais un second (T08 : une demande
    -- remplacée ou retirée n'est plus à payer, la vue le dit).
    select v.paiement_id into v_id
      from facturation.paiements_en_ligne_v v
     where v.licence_id = v_licence and v.objet = 'montee_demandee' and v.etat not in ('paye', 'remplace')
     order by v.cree_le desc limit 1;
  end if;
  if v_id is null then
    return null;   -- rien à payer maintenant.
  end if;
  return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id);
end $function$;

-- `periode_due` : une période neuve au jour de la reprise quand l'arrêt a enjambé l'échéance.
CREATE OR REPLACE FUNCTION facturation.periode_due(p_licence uuid, p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l       facturation.licences;
  e       facturation.periodes_effectives_v;
  f       date;
  v_delai integer := (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer;
  v_du    date;
  v_react boolean;
  c       facturation.periodes_effectives_v;
  v_t     date;
  pv      record;
  o       record;
begin
  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null or l.statut = 'resiliee'
     or not facturation.licence_servie_le(p_licence, p_jour) then
    return null;
  end if;
  -- En essai, rien n'est dû : la conversion se paie par la demande du titulaire.
  if facturation.essai_ouvert(p_licence) then
    return null;
  end if;
  select x.* into e from facturation.periodes_effectives_v x
   where x.licence_id = p_licence order by x.fin_effective desc, x.du desc limit 1;

  -- Une transmission : le nouveau titulaire paie une période neuve dès le jour de la reprise, sans rien
  -- reporter de l'ancien (décision proposée C33). La période qui court change de payeur.
  select x.* into c from facturation.periode_effective(p_licence, p_jour) x;
  if c.id is not null
     and (select f.payeur_personne from facturation.factures f where f.id = c.facture_id)
         is distinct from l.titulaire then
    select (t.le at time zone plateforme.fuseau_de_la_plateforme())::date into v_t
      from facturation.transmissions t
     where t.licence_id = p_licence and t.a = l.titulaire
     order by t.le desc limit 1;
    if v_t is not null then
      v_t := greatest(v_t, c.du);
      return jsonb_build_object('cause', 'reprise_titulaire', 'le', v_t, 'ancre', v_t);
    end if;
  end if;

  -- Une place ou une société payante de plus relance la période comme une montée (une seule règle pour
  -- la capacité) : la même offre, au prix des places et sociétés d'aujourd'hui, la valeur non utilisée
  -- déduite. Jamais tant qu'une résiliation est programmée (la montée la contredirait, D12).
  if c.id is not null
     and not exists (select 1 from facturation.resiliations r
                      where r.licence_id = p_licence and r.statut = 'programmee') then
    select x.organisations, x.sieges_occupes into pv
      from facturation.places_v x where x.licence_id = p_licence;
    select * into o from ref.offre_a(c.offre_code, c.du);
    if pv.sieges_occupes is not null
       and (greatest(0, pv.sieges_occupes - o.sieges_inclus) > greatest(0, c.places - o.sieges_inclus)
            or greatest(0, pv.organisations - o.organisations_incluses)
               > greatest(0, c.societes - o.organisations_incluses)) then
      return jsonb_build_object('cause', 'montee', 'le', p_jour, 'ancre', p_jour,
                                'offre', c.offre_code);
    end if;
  end if;

  if e.id is null then
    v_du := facturation.debut_de_la_suite(p_licence, p_jour);
    if v_du is null then
      return null;
    end if;
    -- Payée après la fermeture du dossier (le robot était à l'arrêt) : une réactivation, ancre neuve.
    -- (Le retard se compte depuis le jour où la licence existe : une naissance antidatée, reprise de
    -- l'existant, n'est pas en retard le jour où on l'inscrit.)
    if p_jour > greatest(v_du, (l.created_at at time zone plateforme.fuseau_de_la_plateforme())::date)
                + v_delai then
      return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
    end if;
    return jsonb_build_object(
      'cause', case when exists (select 1 from facturation.essais s
                                  where s.licence_id = p_licence and s.converti_le is not null)
                    then 'conversion_essai' else 'naissance' end,
      'le', v_du, 'ancre', v_du);
  end if;

  f := e.fin_effective;
  -- Une réactivation (demandée après une fermeture) repart d'une ancre neuve, au jour où elle se paie.
  v_react := exists (select 1 from facturation.service_de_licence s
                      where s.licence_id = p_licence and s.cause = 'reactivation' and s.le >= f);
  -- Un arrêt (suspension, résiliation) qui enjambe l'échéance : le jour de l'échéance n'a pas été servi, le
  -- jour de la reprise l'est et n'est couvert par rien. Une période neuve, ancrée à ce jour : aucun jour
  -- non servi n'est facturé, aucun jour n'est couvert deux fois (règle simple du 28 novembre 2026, D2).
  if p_jour >= f and not facturation.licence_servie_le(p_licence, f)
     and exists (select 1 from facturation.part_du_titulaire_le(p_licence, p_jour)) then
    return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
  end if;
  while f <= p_jour loop
    if exists (select 1 from facturation.part_du_titulaire_le(p_licence, f)) then
      if v_react or p_jour > f + v_delai then
        return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
      end if;
      return jsonb_build_object('cause', 'renouvellement', 'le', f, 'ancre', e.ancre);
    end if;
    -- Un cycle que la comptabilité paie en entier : il passe sans facture, et la frontière avance.
    f := (facturation.echeance_de(e.ancre, f)).fin;
  end loop;
  return null;
end $function$;

-- ------------------------------------------------------------ Le fuseau ne dépend pas de la session
/*
 * Le jour de la plateforme se lit au fuseau de l'émetteur en vigueur ; l'émetteur en vigueur se
 * lit à ce jour. Le cercle se referme sans `current_date` (le jour de la SESSION, T14) : on
 * parcourt les émetteurs dont la date d'effet n'est pas postérieure au plus tard des jours du
 * monde (le jour UTC + 1, aucun fuseau n'avance de plus de 24 h) et on retient le premier dont
 * la date d'effet est atteinte à SON jour. Sans émetteur, `refus.referentiel.manquant`.
 */
create or replace function plateforme.fuseau_de_la_plateforme()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_e record;
begin
  for v_e in
    select e.valide_des, coalesce(o.fuseau, c.fuseau) as fuseau
      from facturation.emetteurs e
      join identity.organizations o on o.id = e.organisation_id
      left join ref.calendrier_juridiction c on c.jurisdiction = o.jurisdiction
     where e.valide_des <= (now() at time zone 'UTC')::date + 1
     order by e.valide_des desc
  loop
    if v_e.valide_des <= (now() at time zone app.fuseau_defini(v_e.fuseau))::date then
      return v_e.fuseau;
    end if;
  end loop;
  -- Aucun émetteur, ou aucun encore en vigueur à son propre jour : on ne devine aucun fuseau.
  raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
end
$$;
