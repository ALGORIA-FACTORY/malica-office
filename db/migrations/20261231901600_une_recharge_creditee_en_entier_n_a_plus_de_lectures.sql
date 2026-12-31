-- Une recharge vaut ce que vaut sa facture : créditée en entier, elle n'a plus de lectures à donner.
-- Celles déjà faites restent faites. Un avoir partiel, geste commercial, ne lui retire rien.

begin;

create or replace view facturation.recharges_v with (security_invoker = true) as
 SELECT r.id AS recharge_id,
    r.licence_id,
    r.recharge_code,
    r.lectures,
    r.prix_ht,
    r.achetee_le,
    NULLIF(r.expire_le, 'infinity'::date) AS expire_le,
    r.origine,
    (r.lectures - COALESCE(u.n, 0::bigint))::integer AS restantes,
    NOT ech.expiree AND COALESCE(o.recharges_permises, false) AND pay.payee AND NOT av.annulee AS utilisable,
    NOT ech.expiree AND NOT COALESCE(o.recharges_permises, false) AND NOT av.annulee AS gelee,
    ech.expiree,
    pay.payee,
    rt.recharge_id IS NOT NULL AS retiree,
    av.annulee
   FROM facturation.recharges r
     LEFT JOIN facturation.recharges_retirees rt ON rt.recharge_id = r.id
     LEFT JOIN LATERAL ( SELECT count(*) AS n
           FROM facturation.lectures l
          WHERE l.recharge_id = r.id) u ON true
     LEFT JOIN LATERAL ( SELECT r.expire_le < CURRENT_DATE AND (ref.recharge_a(r.recharge_code, CURRENT_DATE)).validite_mois IS NOT NULL AS expiree) ech ON true
     -- Annulée : la facture qui la porte est créditée en entier. Un avoir partiel lui laisse ses lectures.
     LEFT JOIN LATERAL ( SELECT (EXISTS ( SELECT 1
                   FROM facturation.facture_recharges fr
                     JOIN facturation.factures f ON f.id = fr.facture_id
                  WHERE fr.recharge_id = r.id AND NOT facturation.facture_vivante(f.id))) AS annulee) av ON true
     -- Payée : par son propre paiement, par un règlement qui la porte, ou (sans paiement en ligne) par
     -- une facture payée.
     LEFT JOIN LATERAL ( SELECT rt.recharge_id IS NULL AND (r.prix_ht::numeric <= 0::numeric OR (EXISTS ( SELECT 1
                   FROM facturation.paiements_en_ligne p
                     JOIN facturation.paiement_evenements e ON e.paiement_id = p.id AND e.etat = 'paye'::text
                     JOIN facturation.prestataires_paiement pp ON pp.code = e.prestataire AND pp.fait_entrer_argent
                  WHERE p.recharge_id = r.id)) OR (EXISTS ( SELECT 1
                   FROM facturation.paiements_en_ligne p
                     JOIN facturation.reglement_membres m ON m.membre_id = p.id
                     JOIN facturation.reglements_regles g ON g.reglement_id = m.reglement_id
                  WHERE p.recharge_id = r.id)) OR NOT (EXISTS ( SELECT 1
                   FROM facturation.paiements_en_ligne p
                  WHERE p.recharge_id = r.id)) AND (EXISTS ( SELECT 1
                   FROM facturation.facture_recharges fr
                     JOIN facturation.encours_v ev ON ev.facture_id = fr.facture_id
                  WHERE fr.recharge_id = r.id AND ev.etat = 'payee'::text))) AS payee) pay ON true
     LEFT JOIN facturation.forfait_courant_v h ON h.licence_id = r.licence_id
     LEFT JOIN LATERAL ref.offre_a(h.offre_code, h.offre_depuis) o(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses) ON true;

commit;
