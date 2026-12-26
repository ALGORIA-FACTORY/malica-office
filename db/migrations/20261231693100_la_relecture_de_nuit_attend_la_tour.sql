-- La relecture de nuit : prête, éteinte, un seul geste à la tour (26 décembre 2026).
--
-- Deux interrupteurs : la tour (`plateforme.reglages_relecture_nuit`, livrée coupée) et le défaut du
-- pack, que chaque cabinet devait changer. Le défaut passe à « active » ; la tour reste coupée, donc
-- rien ne part (`app.relecture_de_nuit` rend nul). ALLUMER : la tour ouvre la passe de nuit, sans
-- livraison. Un cabinet qui a choisi « coupée » garde son choix.
--
-- Si la tour a déjà ouvert la passe, changer le défaut lancerait la dépense chez tous les cabinets :
-- rien ne change alors.
--
-- Effet une fois ouverte : une pièce mal lue rend sa première lecture tout de suite, et sa relecture
-- part la nuit suivante, au lieu de faire attendre l'écran.

update ref.socle_params s
   set value_text = 'active'
  from ref.jurisdiction_packs p
 where p.id = s.pack_version_id
   and p.jurisdiction = 'TN'
   and s.code = 'lecture.relecture_nuit'
   and not coalesce((plateforme.relecture_nuit_en_vigueur()).actif, false);
