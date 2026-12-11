-- Une base neuve dit ce que la tour doit encore régler, et garde l'essai décidé (11 décembre 2026).
--
-- ================================================================= LE DÉFAUT
--
-- La remise à zéro du pilote (11 décembre 2026 : base effacée, migrations rejouées) a effacé
-- toutes les décisions prises dans la tour. Seules les décisions semées par migration sont
-- revenues : l'essai est retombé à 0 jour (colonne `essai_jours`, défaut 0), et rien ne disait
-- qu'il manquait aussi l'émetteur, la banque, le prestataire de paiement en ligne et l'ouverture
-- de la facturation des sociétés. Constaté en cliquant : une société en essai ne pouvait pas
-- passer à une offre payante (`refus.forfait.paiement_indisponible`). La production démarrera
-- sur une base vide : même piège.
--
-- ================================================================= LA RÈGLE
--
--   1. L'essai de 14 jours, décidé par le dirigeant le 11 décembre 2026 (13 h 12 UTC, dans la
--      tour du pilote), est semé comme l'a été la décision du 19 octobre (20261022180000) : en
--      ajout seul, et seulement si la décision en vigueur ne donne aucun essai. Une base où la
--      tour a déjà décidé d'un essai ne reçoit rien.
--   2. Ce qui ne peut pas être semé — l'émetteur (une organisation de la base), la banque (des
--      coordonnées qui n'ont rien à faire dans un dépôt public), le prestataire (son adresse de
--      retour dépend de l'environnement) et l'ouverture de la facturation des sociétés (un geste
--      motivé de la tour) — devient une ligne de la liste « à traiter » tant qu'il manque :
--      famille `reglage_manquant_<quoi>`, identifiant tiré de la famille, sans porte propre ; l'écran mène à la section de la
--      tour qui le règle. La ligne disparaît dès que le réglage est en vigueur.
--      Une facturation des sociétés coupée après avoir été ouverte reste la famille
--      `perimetre_coupe_pme` (20261231397840) : ici, seulement « jamais ouverte ».

-- ---------------------------------------------------------------- 1. l'essai décidé
insert into plateforme.reglages_abonnement
  (report_mois, annuel_ouvert, annuel_mois_offerts, lien_valide_minutes, alerte_lectures_part,
   essai_jours, renouvellement_delai_jours, releve_blocage_jours, releve_suspension_jours,
   motif, decide_par, decide_le)
select r.report_mois, r.annuel_ouvert, r.annuel_mois_offerts, r.lien_valide_minutes,
       r.alerte_lectures_part, 14, r.renouvellement_delai_jours, r.releve_blocage_jours,
       r.releve_suspension_jours,
       'Décision du dirigeant, 11 décembre 2026 : essai gratuit de 14 jours pour toute société '
       'inscrite seule (semée par migration pour toute base neuve)',
       null, '2026-12-11 13:12:00+00'
  from (select * from plateforme.reglages_abonnement x
         order by x.decide_le desc limit 1) r
 where r.essai_jours = 0;

-- ---------------------------------------------------------------- 2. les réglages manquants
create function plateforme.a_traiter_des_reglages_manquants()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  -- Aucun objet en base ne manque d'un réglage : l'identifiant est tiré de la famille, stable d'un
  -- appel à l'autre (une ligne par réglage manquant).
  select m.famille, md5(m.famille)::uuid, null::uuid, null::numeric, null::text, null::timestamptz,
         null::text, null::text
    from (
      select 'reglage_manquant_emetteur'::text as famille
       where not exists (select 1 from facturation.emetteurs e
                          where e.valide_des <= plateforme.jour_de_la_plateforme())
      union all
      select 'reglage_manquant_banque'
       where plateforme.banque_en_vigueur() is null
      union all
      select 'reglage_manquant_paiement'
       -- Le réglage en vigueur se lit comme la page de paiement le lit (`public.paiement_reglage`).
       where not exists (select 1 from facturation.prestataires_paiement p
                          where p.code = public.paiement_reglage() ->> 'prestataire'
                            and p.ouvre_le_paiement)
      union all
      select 'reglage_manquant_facturation_pme'
       where not exists (select 1 from plateforme.reglages_facturation_auto x
                          where x.perimetre = 'pme' and x.actif)
    ) m
$function$;
revoke all on function plateforme.a_traiter_des_reglages_manquants() from public, anon, authenticated;

comment on function plateforme.a_traiter_des_reglages_manquants() is
  'Ce que la tour doit régler avant qu''une société puisse payer : émetteur, banque, prestataire '
  'de paiement en ligne, facturation des sociétés jamais ouverte. Une ligne par manque, sans '
  'porte : l''écran mène à la section qui le règle (20261231667300).';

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
  select * from plateforme.a_traiter_des_reglages_manquants()
$function$;
