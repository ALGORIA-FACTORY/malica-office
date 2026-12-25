-- La relecture de nuit s'allume (25 décembre 2026, décision du dirigeant : « tout doit s'allumer »).
--
-- Deux interrupteurs : celui de la tour (`plateforme.reglages_relecture_nuit`) et le défaut du pack.
-- La fenêtre et tous les plafonds en vigueur sont repris tels quels. Un cabinet qui a choisi
-- « coupée » garde son choix. Pour couper : la tour, sans déploiement.
--
-- Effet pour la personne : une pièce mal lue rend sa première lecture tout de suite, et sa relecture
-- part la nuit suivante, au lieu de faire attendre l'écran.

insert into plateforme.reglages_relecture_nuit
  (actif, fenetre_debut, fenetre_fin, plafond_usd_24h_plateforme, plafond_usd_24h_dossier,
   relectures_max_24h_dossier, part_max_plafond_mensuel, alerte_retard_nuits, motif)
select true, r.fenetre_debut, r.fenetre_fin, r.plafond_usd_24h_plateforme,
       r.plafond_usd_24h_dossier, r.relectures_max_24h_dossier, r.part_max_plafond_mensuel,
       r.alerte_retard_nuits,
       'Allumée sur décision du dirigeant du 25 décembre 2026, plafonds inchangés.'
  from plateforme.relecture_nuit_en_vigueur() r
 where not r.actif;

update ref.socle_params s
   set value_text = 'active'
  from ref.jurisdiction_packs p
 where p.id = s.pack_version_id
   and p.jurisdiction = 'TN'
   and s.code = 'lecture.relecture_nuit';
