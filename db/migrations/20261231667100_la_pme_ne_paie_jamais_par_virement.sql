-- Une société ne paie jamais par virement : en ligne seulement (décision du dirigeant, 11 décembre 2026).
--
-- ================================================================= LE DÉFAUT
--
-- Tant que le paiement en ligne est fermé, la page de paiement d'une société affichait la banque
-- d'ALGORIA et l'invitait à virer (20261231665190), et la tour inscrivait le virement reçu
-- (`plateforme.demande_regler_hors_ligne`, 20261231397800 ; famille `montee_a_regler`,
-- 20261231665020). Rejoué sur le pilote le 11 décembre 2026 (société en essai → Solo) : la société
-- voyait le RIB. Ce n'est pas le modèle : le virement est le moyen des comptabilités, qui reçoivent
-- un relevé chaque mois ; une société inscrite seule paie en ligne, et en attend l'ouverture.
--
-- ================================================================= LA RÈGLE
--
--   1. `facturation.se_regle_par_virement(objet)` : seul le relevé d'une comptabilité se règle par
--      virement (`plateforme.virement_constater`). La page de paiement d'une société ne montre donc
--      plus aucune banque.
--   2. La porte `plateforme.demande_regler_hors_ligne` disparaît : elle ne réglait que les demandes
--      d'une société (`facturation.montees_demandees`). Le prestataire hors ligne reste : les
--      virements des comptabilités (`facturation.prestataire_hors_ligne`) le lisent.
--   3. La famille `montee_a_regler` disparaît de la liste « à traiter » : une montée qui attend son
--      paiement en ligne n'appelle aucun geste de la tour.
--   4. Un dossier fermé pour impayé garde sa ligne ; sa seule porte est le délai exceptionnel
--      (`plateforme.demande_prolonger`).

-- ---------------------------------------------------------------- 1. ce qu'un virement règle
CREATE OR REPLACE FUNCTION facturation.se_regle_par_virement(p_objet text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_objet = 'releve'
$function$;

comment on function facturation.se_regle_par_virement(text) is
  'Ce qu''un virement règle : le relevé d''une comptabilité, que la tour inscrit à réception '
  '(plateforme.virement_constater). Une société paie en ligne seulement (20261231667100). Ajouter '
  'un objet suppose sa porte.';

-- ---------------------------------------------------------------- 3. la liste « à traiter »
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
$function$;

drop function plateforme.a_traiter_de_la_montee_a_regler();

-- ---------------------------------------------------------------- 4. le dossier fermé
CREATE OR REPLACE FUNCTION plateforme.a_traiter_du_dossier_ferme()
 RETURNS TABLE(famille text, objet_id uuid, societe uuid, montant numeric, devise text, depuis timestamp with time zone, cle_du_refus text, porte text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'dossier_ferme_impaye'::text, d.demande_id, facturation.societe_facturee(l.id),
         d.montant_ttc, d.devise, d.ferme_le::timestamptz,
         'refus.abonnement.dossier_ferme_impaye'::text, 'plateforme.demande_prolonger'::text
    from facturation.licences l
    cross join lateral facturation.demande_due_ouverte(l.id) d
   where l.statut <> 'resiliee' and d.ferme_le <= (select plateforme.jour_de_la_plateforme())
$function$;

-- ---------------------------------------------------------------- 2. la porte retirée
drop function plateforme.demande_regler_hors_ligne(uuid, numeric, date, text, text);
