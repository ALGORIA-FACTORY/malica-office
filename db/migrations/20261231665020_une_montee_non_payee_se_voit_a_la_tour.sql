-- Une montée demandée et pas encore payée se voit dans la liste « à traiter » de la tour (MAL-20,
-- audit du 9 décembre 2026).
--
-- ================================================================= LE DÉFAUT
--
-- Tant que le paiement en ligne est fermé, la page de paiement dit au client de virer, et la tour
-- inscrit le virement reçu par `plateforme.demande_regler_hors_ligne`. Mais la liste « à traiter »
-- ne montrait une demande que DUE et déjà en retard (`dossier_ferme_impaye`) : une montée demandée
-- par le titulaire (pendant l'essai, par exemple) ne se voyait nulle part, et le virement qui la
-- règle n'avait pas de ligne où s'inscrire.
--
-- ================================================================= LA RÈGLE
--
--   - Famille `montee_a_regler` : chaque demande dont le paiement attend un règlement (à payer,
--     non abouti, refusé), sur une licence non résiliée. Une demande remplacée ou retirée est
--     « remplacée » dans `facturation.paiements_en_ligne_v` : elle ne se liste pas.
--   - Ce qu'un prestataire tient encore ne s'y liste pas, pour qu'aucun virement ne s'inscrive
--     par-dessus un argent peut-être reçu : un lien ouvert (`lien_cree`), un lien expiré que
--     personne n'a constaté (la vue le dit `non_abouti`, mais le prestataire a pu encaisser : il
--     reste dans sa famille `lien_non_constate`, `fabrique.paiements_a_reconcilier`), un paiement
--     reçu dont l'effet a échoué (`paiement_a_regulariser`).
--   - Sa porte : `plateforme.demande_regler_hors_ligne`, la même que le dossier fermé.
--   - Un dossier déjà fermé pour impayé reste dans SA famille : il ne se liste pas deux fois.

create function plateforme.a_traiter_de_la_montee_a_regler()
 returns table(famille text, objet_id uuid, societe uuid, montant numeric, devise text,
               depuis timestamp with time zone, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'montee_a_regler'::text, d.id, facturation.societe_facturee(d.licence_id),
         p.montant_ttc::numeric, p.devise, d.cree_le, null::text,
         'plateforme.demande_regler_hors_ligne'::text
    from facturation.montees_demandees d
    join facturation.licences l on l.id = d.licence_id
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where l.statut <> 'resiliee'
     and v.etat in ('a_payer', 'non_abouti', 'refuse')
     and not exists (select 1 from facturation.paiements_a_regulariser_ouverts_v r
                      where r.paiement_id = p.id)
     and not exists (select 1 from fabrique.paiements_a_reconcilier() c
                      where c.paiement_id = p.id)
     and not exists (select 1 from plateforme.a_traiter_du_dossier_ferme() f
                      where f.objet_id = d.id)
$function$;
revoke all on function plateforme.a_traiter_de_la_montee_a_regler() from public, anon, authenticated;

comment on function plateforme.a_traiter_de_la_montee_a_regler() is
  'Famille montee_a_regler de la liste « à traiter » : une montée demandée dont le paiement attend, '
  'que la tour règle à réception d''un virement (plateforme.demande_regler_hors_ligne). Un dossier '
  'déjà fermé pour impayé reste dans sa famille (20261231665020).';

-- ---------------------------------------------------------------- la suite de la liste
CREATE OR REPLACE FUNCTION plateforme.a_traiter_suite()
 RETURNS TABLE(famille text, objet_id uuid, societe uuid, montant numeric, devise text, depuis timestamp with time zone, cle_du_refus text, porte text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select * from plateforme.a_traiter_du_dossier_ferme()
  union all
  select * from plateforme.a_traiter_du_releve_partiel()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_societe()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_titulaire()
  union all
  select * from plateforme.a_traiter_de_l_echeance_hors_fenetre()
  union all
  select * from plateforme.a_traiter_du_perimetre_coupe()
  union all
  select * from plateforme.a_traiter_du_courriel_transactionnel()
  union all
  select * from plateforme.a_traiter_de_la_notification_inconnue()
  union all
  select * from plateforme.a_traiter_de_la_societe_sans_licence()
  union all
  select * from plateforme.a_traiter_des_licences_sans_societe_servie()
  union all
  select * from plateforme.a_traiter_de_la_montee_a_regler()
$function$;
