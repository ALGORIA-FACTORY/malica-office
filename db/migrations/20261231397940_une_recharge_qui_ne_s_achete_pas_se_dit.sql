-- Une recharge qui ne s'achète pas ou ne s'impute pas se dit (lot S1b, audit des silences S21 ; règle R8).
--
-- Cause. (1) `paiement_recharge_preparer` rendait `null` (« rien à payer ») sans émetteur, en disant que la
-- facture du mois porterait la recharge : faux depuis qu'aucune facture ne naît avant paiement ;
-- (2) `facture_de_recharge` rendait `null` quand la recharge était déjà facturée : un paiement pour
-- lequel aucune imputation ne naît, sans ligne ni mot ; (3) une recharge automatique « active » dont
-- le prélèvement n'existe pas (ou plus), dont l'offre n'admet plus de recharge ou dont le palier a
-- disparu ne s'achetait jamais, et personne ne le disait.
--
-- Ce que pose cette migration :
--   1. `paiement_recharge_preparer` : refus nommé `refus.recharge.paiement_indisponible` ;
--   2. `facture_de_recharge` : un paiement qui rejoue le sien rend `null` (idempotent) ; une autre facture
--      qui a déjà pris la recharge est `refus.recharge.deja_facturee`, que `une_recharge_payee_se_facture`
--      attrape déjà et range en « à régulariser » (effet « recharge », la porte du paiement reçu) ;
--   3. `facturation.recharge_automatique_inoperante(licence)` : la cause nommée (clés qui existent déjà)
--      d'une recharge automatique active qui ne peut pas s'acheter, ou `null` ; la vue
--      `recharges_automatiques_inoperantes_v` la liste pour la tour ; l'écran du titulaire la lit
--      (`maRechargeAutomatique.inoperante`). La recharge n'est pas arrêtée à sa place : c'est le choix du
--      titulaire, mais il le sait.
-- Fonctions partagées touchées, au plus petit : `facturation.facture_de_recharge` (la garde du début),
-- `public.paiement_recharge_preparer` (la branche sans émetteur).
-- _Gardé par_ apps/api/src/facturation/une-recharge-qui-ne-s-achete-pas-se-dit.test.ts.

begin;

CREATE OR REPLACE FUNCTION facturation.facture_de_recharge(p_paiement uuid, p_jour date, p_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p      facturation.paiements_en_ligne;
  r      facturation.recharges;
  c      record;
  v_id   uuid;
  v_enc  uuid;
begin
  select x.* into p from facturation.paiements_en_ligne x
   where x.id = p_paiement and x.objet = 'recharge';
  select x.* into r from facturation.recharges x where x.id = p.recharge_id;
  if r.id is null then
    raise exception 'refus.introuvable.recharge' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = r.id) then
    -- Le rejeu du même paiement : sa facture existe, rien à refaire. Une AUTRE facture qui a déjà pris
    -- la recharge, et un argent qui n'a nulle part où s'imputer : c'est un refus nommé (S21), que la
    -- constatation du paiement attrape et range à régulariser. Jamais un `null` silencieux.
    if exists (select 1 from facturation.paiement_imputations i where i.paiement_id = p.id) then
      return null;
    end if;
    raise exception 'refus.recharge.deja_facturee' using errcode = 'check_violation';
  end if;
  select * into c from facturation.consommation_v where licence_id = p.licence_id;

  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
     sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise,
     nature, couvre_du, couvre_au, inclut_la_base)
  values
    (p.licence_id, facturation.numero_de_facture(p_jour), date_trunc('month', p_jour)::date,
     p_jour, p_jour,
     (select h.offre_code from facturation.forfait_courant_v h where h.licence_id = p.licence_id),
     coalesce(c.organisations, 0), greatest(0, coalesce(c.sieges_occupes - c.sieges_inclus, 0)),
     p.montant_ht, p.taux_tva, p.montant_tva, p.timbre, p.montant_ttc, p.devise,
     'recharge', p_jour, p_jour + 1, false)
  returning id into v_id;

  insert into facturation.facture_lignes
    (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
  values (v_id, 1, facturation.libelle_de_recharge(r.lectures, r.origine, r.achetee_le),
          1, p.montant_ht, p.montant_ht);
  insert into facturation.facture_recharges (facture_id, recharge_id) values (v_id, r.id);

  insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le)
  values (v_id, p.montant_ttc, facturation.moyen_encaissement_du_paiement(p.id), p_reference,
          p_jour)
  returning id into v_enc;
  insert into facturation.paiement_imputations (paiement_id, encaissement_id)
  values (p.id, v_enc);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  select lo.tenant_id, r.achetee_par, 'facture.emise', 'facturation', 'factures', v_id,
         jsonb_build_object('nature', 'recharge', 'ttc', p.montant_ttc, 'par', 'paiement')
    from (select facturation.societe_facturee(p.licence_id) as tenant_id) lo;
  perform facturation.avertir_de_la_facture(v_id);
  return v_id;
end
$function$;
CREATE OR REPLACE FUNCTION public.paiement_recharge_preparer(p_recharge uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r     record;
  v_ttc jsonb;
  v_id  uuid;
begin
  select x.* into r from facturation.recharges x where x.id = p_recharge;
  if r.id is null
     or not exists (select 1 from facturation.licence_organisations lo
                     where lo.licence_id = r.licence_id
                       and app.has_org_role(lo.tenant_id, array['dirigeant']))
     or not facturation.titulaire_de(r.licence_id) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if r.prix_ht <= 0 then
    return null;   -- offerte par la plateforme : rien à payer.
  end if;
  if not exists (select 1 from facturation.emetteurs e where e.valide_des <= r.achetee_le) then
    -- Pas d'émetteur : aucune facture ne naît avant paiement (D7), « la facture du mois portera la
    -- recharge » est faux. Le refus est nommé ; rien n'est offert en silence.
    raise exception 'refus.recharge.paiement_indisponible' using errcode = 'check_violation';
  end if;

  select p.id into v_id from facturation.paiements_en_ligne p where p.recharge_id = r.id;
  if v_id is null then
    v_ttc := public.prix_ttc(r.prix_ht, r.achetee_le);
    insert into facturation.paiements_en_ligne
      (licence_id, objet, recharge_id, libelle, montant_ht, taux_tva, montant_tva, timbre,
       montant_ttc, devise, cree_par)
    values
      (r.licence_id, 'recharge', r.id,
       facturation.libelle_de_recharge(r.lectures, r.origine, r.achetee_le),
       r.prix_ht, (v_ttc ->> 'taux')::numeric, (v_ttc ->> 'tva')::numeric,
       (v_ttc ->> 'timbre')::numeric, (v_ttc ->> 'ttc')::numeric, v_ttc ->> 'devise', auth.uid())
    returning id into v_id;
  end if;

  return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id);
end
$function$;

create function facturation.recharge_automatique_inoperante(p_licence uuid)
 returns text
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_reglage record;
  v_permis  boolean;
begin
  select * into v_reglage
    from facturation.recharge_automatique a
   where a.licence_id = p_licence
   order by a.decide_le desc, a.id desc
   limit 1;
  if v_reglage.id is null or not v_reglage.active then
    return null;
  end if;
  if not facturation.debit_automatique_ouvert() then
    return 'refus.recharge.automatique_sans_debit';
  end if;
  select o.recharges_permises into v_permis
    from facturation.forfait_courant_v h
    cross join lateral ref.offre_a(h.offre_code, h.offre_depuis) o
   where h.licence_id = p_licence;
  if not coalesce(v_permis, false) then
    return 'refus.recharge.offre_sans_recharge';
  end if;
  if (ref.recharge_a(v_reglage.recharge_code, current_date)).code is null then
    return 'refus.recharge.palier_inconnu';
  end if;
  return null;
end
$function$;
revoke all on function facturation.recharge_automatique_inoperante(uuid) from public, anon, authenticated;
grant execute on function facturation.recharge_automatique_inoperante(uuid) to authenticated;

create view facturation.recharges_automatiques_inoperantes_v with (security_invoker = true) as
  select x.licence_id, facturation.societe_facturee(x.licence_id) as societe, x.decide_le as depuis,
         x.cle
    from (select distinct on (a.licence_id) a.licence_id, a.decide_le,
                 facturation.recharge_automatique_inoperante(a.licence_id) as cle
            from facturation.recharge_automatique a
           order by a.licence_id, a.decide_le desc, a.id desc) x
   where x.cle is not null;
revoke all on facturation.recharges_automatiques_inoperantes_v from public, anon, authenticated;

commit;
