-- Le changement d'offre se chiffre et se paie par période (lot P1, jalon J3).
--
-- Règle 2 : une montée au milieu d'une période FAIT REPARTIR la période le jour du devis. Le client
-- paie un cycle plein de la nouvelle offre moins la valeur non utilisée de l'ancienne (une LIGNE de
-- la facture, jamais un avoir) : une facture, un timbre, aucun recouvrement, la facture précédente
-- reste intacte. `devis_de_periode` chiffre sans rien écrire ; `periode_ouvrir` écrit au paiement.
--
-- Cette migration relit sur ce calcul unique les portes `forfait_demander` et `montee_devis`, puis
-- supprime ce qu'elles remplacent : le jeu-puis-défait (`facture_jouee`, `montee_a_regler`), le
-- mécanisme « base + complément » (`facturation_du_titulaire`, `emission_du_titulaire`) et la lecture
-- du tarif déjà couvert (`tarif_couvert_le`).

begin;

-- ---------------------------------------------------------------- le devis lisible (UI, tests)
create or replace function public.montee_devis(p_offre text, p_tenant uuid default null, p_le date default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_avant   facturation.forfait_historique;
  v_ouvert  boolean := plateforme.facturation_auto_ouverte('pme');
  v_jour    date;
  v_devis   jsonb;
  v_plein   numeric;
  v_rang_a  smallint;
  v_rang_o  smallint;
begin
  -- Le jour de la PLATEFORME est celui du fuseau de l'émetteur ; sans émetteur, ALGORIA ne facture
  -- pas encore : le devis se tait au lieu d'échouer (pilote du 16 novembre 2026).
  v_jour := case when exists (select 1 from facturation.emetteurs em where em.valide_des <= current_date)
                 then (now() at time zone plateforme.fuseau_de_la_plateforme())::date
                 else current_date end;
  p_le := coalesce(p_le, v_jour);
  if v_licence is null then
    return null;   -- seul le propriétaire principal paie : il est le seul à qui on chiffre.
  end if;
  select h.* into v_avant from facturation.forfait_historique h
   where h.licence_id = v_licence and h.effet_au is null;
  v_rang_a := (ref.offre_a(v_avant.offre_code, p_le)).rang;
  v_rang_o := (ref.offre_a(p_offre, p_le)).rang;
  if v_avant.id is null or v_rang_o is null or v_rang_o <= v_rang_a then
    return null;   -- une descente ne se paie pas.
  end if;
  select m.prix_ttc into v_plein from public.mes_offres(p_tenant, p_le) m where m.code = p_offre;
  if not v_ouvert or not exists (select 1 from facturation.emetteurs em where em.valide_des <= p_le) then
    return jsonb_build_object('offre', p_offre, 'prix_plein_ttc', v_plein);
  end if;
  v_devis := facturation.devis_de_periode(
    v_licence, 'montee', p_le,
    jsonb_build_object('offre', p_offre,
                       'annuel', exists (select 1 from facturation.periode_effective(v_licence, p_le) c
                                          where c.cause = 'annuel')));
  if v_devis ? 'rien' then
    return jsonb_build_object('offre', p_offre, 'rien_a_regler', true, 'prix_plein_ttc', v_plein);
  end if;
  return jsonb_build_object(
    'offre', p_offre,
    'ecart_mensuel_ht', null,
    'rien_a_regler', false,
    'du', v_devis -> 'periode' ->> 'du',
    'au', (v_devis -> 'periode' ->> 'au_exclu')::date - 1,
    'jours_restants', (v_devis -> 'deduction' ->> 'jours_restants')::int,
    'jours_du_mois', (v_devis -> 'deduction' ->> 'jours_du_cycle')::int,
    'prix_cycle_ht', (v_devis ->> 'prix_cycle_ht')::numeric,
    'deduction_ht', (v_devis -> 'deduction' ->> 'vnu')::numeric,
    'a_regler_ht', (v_devis ->> 'ht')::numeric,
    'a_regler_tva', (v_devis ->> 'tva')::numeric,
    'timbre', (v_devis ->> 'timbre')::numeric,
    'a_regler_ttc', (v_devis ->> 'ttc')::numeric,
    'devise', v_devis ->> 'devise',
    'prix_plein_ttc', v_plein);
end $$;

-- ---------------------------------------------------------------- la porte qui fait payer
create or replace function public.forfait_demander(p_offre text, p_tenant uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_courant text;
  v_auto    boolean := plateforme.facturation_auto_ouverte('pme');
  v_jour    date := (now() at time zone plateforme.fuseau_de_la_plateforme())::date;
  v_devis   jsonb;
  v_sim     jsonb;
  v_libelle text;
  v_programmee jsonb;
  v_effective facturation.periodes_effectives_v;
begin
  select c.offre_code into v_courant
    from facturation.forfait_courant_v c where c.licence_id = v_licence;

  -- EN ESSAI : passer à l'abonnement se paie d'abord, quelle que soit l'offre. L'essai se clôt au
  -- paiement, pas avant ; la première période commence le jour de la demande (D1).
  if facturation.essai_ouvert(v_licence) then
    if not v_auto
       or not exists (select 1 from facturation.emetteurs em where em.valide_des <= current_date) then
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
     or (ref.offre_a(p_offre, current_date)).rang is null
     or (ref.offre_a(p_offre, current_date)).rang <= (ref.offre_a(v_courant, current_date)).rang then
    if v_licence is not null and v_courant is not null
       and (ref.offre_a(p_offre, current_date)).rang is not null then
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
  if not exists (select 1 from facturation.emetteurs em where em.valide_des <= current_date) then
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

  select e.* into v_effective from facturation.periode_effective(v_licence, v_jour) e;
  v_devis := facturation.devis_de_periode(
    v_licence, 'montee', v_jour,
    jsonb_build_object('offre', p_offre, 'annuel', coalesce(v_effective.cause = 'annuel', false)));
  if v_devis ? 'rien' then
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', null);
  end if;
  v_libelle := 'Passage ' || initcap(v_courant) || ' → ' || initcap(p_offre)
    || ' — du ' || to_char((v_devis -> 'periode' ->> 'du')::date, 'DD/MM/YYYY')
    || ' au ' || to_char((v_devis -> 'periode' ->> 'au_exclu')::date - 1, 'DD/MM/YYYY');
  return facturation.montee_demandee_ouvrir(v_licence, p_tenant, v_devis, v_libelle, auth.uid(),
                                            null, 0);
end $$;

-- ---------------------------------------------------------------- ce que cette migration remplace
drop function facturation.montee_a_regler(uuid, text, uuid, date);
drop function facturation.facture_jouee(uuid, text, uuid, date, boolean);
drop function facturation.facturation_du_titulaire(uuid, date, integer, uuid);
drop function facturation.emission_du_titulaire(uuid, text, date, date, date, date, numeric, boolean,
                                                text, text, date, uuid, integer);
drop function facturation.tarif_couvert_le(uuid, date);

commit;
