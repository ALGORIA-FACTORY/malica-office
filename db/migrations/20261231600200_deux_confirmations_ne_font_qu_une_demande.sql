-- Deux confirmations simultanées ne font qu'une demande (recette B-02 du 3 décembre 2026).
--
-- Constaté : un double clic sur « Confirmer : passer à Solo » envoyait deux `forfait_demander` à 0,3 ms
-- d'écart. Chacun ne voyait pas la demande de l'autre (non encore validée) : deux `montees_demandees`,
-- deux `paiements_en_ligne`, le premier aussitôt « remplacé » — et c'était celui que l'écran ouvrait.
--
-- La règle reste celle de `facturation.montee_demandee_ouvrir` : une demande identique encore à payer
-- est rendue telle quelle, une autre la remplace (T08). Ce qui change : la fonction prend d'abord un
-- verrou de transaction PAR LICENCE. Un second appel pour la même licence attend la fin du premier,
-- puis relit (lecture validée : chaque requête de la fonction voit ce que le premier a validé) et rend
-- la même demande. Toutes les portes qui ouvrent une demande passent par cette fonction
-- (`forfait_demander`, `annuel_souscrire`, `du_a_payer`) : aucune course ne crée deux demandes.
--
-- REJEU (R11) : aucune donnée écrite ; le corps est repris de sa définition EN VIGUEUR
-- (20261231397820, pg_get_functiondef), seule la prise du verrou s'ajoute en tête.
-- _Gardé par_ apps/api/src/facturation/deux-confirmations-ne-font-qu-une-demande.test.ts.

CREATE OR REPLACE FUNCTION facturation.montee_demandee_ouvrir(p_licence uuid, p_tenant uuid, p_devis jsonb, p_libelle text, p_par uuid, p_due_depuis date, p_credit numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_le   date := (p_devis ->> 'le')::date;
  v_ttc  numeric := (p_devis ->> 'ttc')::numeric;
  v_dem  uuid;
  v_id   uuid;
begin
  -- Une demande à la fois par licence : la seconde attend la première, puis la voit (B-02).
  perform pg_advisory_xact_lock(hashtextextended('facturation.montee_demandee:' || p_licence::text, 0));

  -- Une facture a un destinataire nommé : sans nom, aucune demande ne s'ouvre (nommé, avant tout
  -- paiement), plutôt qu'un lien payé pour une facture qu'on ne saurait pas émettre.
  if not exists (select 1 from identity.profiles pr
                  where pr.user_id = (select l.titulaire from facturation.licences l where l.id = p_licence)
                    and length(btrim(coalesce(pr.display_name, ''))) > 0) then
    raise exception '%', app.refus_avec_valeurs(
      'refus.facturation.destinataire_sans_nom', 'destinataire',
      coalesce((select l.titulaire::text from facturation.licences l where l.id = p_licence), ''))
      using errcode = 'no_data_found';
  end if;

  -- La même demande, encore à payer : on la rend telle quelle.
  select p.id into v_id
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where d.licence_id = p_licence and d.le = v_le and d.devis = p_devis
     and p.montant_ttc = v_ttc - p_credit
     and d.due_depuis is not distinct from p_due_depuis
     and v.etat in ('a_payer', 'lien_cree', 'non_abouti', 'refuse')
   order by d.cree_le desc limit 1;
  if v_id is not null then
    return jsonb_build_object('change', false, 'deja', true, 'paiement',
      (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id));
  end if;

  -- Une demande qui en remplace une autre la retire (T08) : un seul lien ouvert par licence.
  perform facturation.demandes_a_retirer(p_licence, 'devis_perime');

  insert into facturation.montees_demandees
    (licence_id, par_societe, offre_code, le, demande_par, due_depuis, devis)
  values (p_licence, p_tenant, p_devis ->> 'offre', v_le, p_par, p_due_depuis, p_devis)
  returning id into v_dem;

  insert into facturation.paiements_en_ligne
    (licence_id, objet, montee_demandee_id, libelle, montant_ht, taux_tva, montant_tva, timbre,
     credit_deduit, montant_ttc, devise, cree_par)
  values
    (p_licence, 'montee_demandee', v_dem, p_libelle, (p_devis ->> 'ht')::numeric,
     (p_devis ->> 'taux')::numeric, (p_devis ->> 'tva')::numeric, (p_devis ->> 'timbre')::numeric,
     p_credit, v_ttc - p_credit, p_devis ->> 'devise', p_par)
  returning id into v_id;

  return jsonb_build_object('change', false, 'paiement',
    (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id));
end $function$;
