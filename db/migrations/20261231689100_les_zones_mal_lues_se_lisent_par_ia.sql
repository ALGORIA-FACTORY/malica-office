-- Les zones que ni l'OCR ni sa relecture n'ont su lire se lisent par l'IA, par défaut
-- (25 décembre 2026, décision du dirigeant : « tout doit s'allumer »).
--
-- Livré coupé par 20261231665030. Seules des découpes partent, jamais la page, et seulement si
-- l'envoi d'images est permis à l'organisation (`plateforme.reglages_envoi_lecture`). Aucun plafond
-- ne bouge : `lecture.zones_ia_max` et `plateforme.reglages_zones` gardent leurs valeurs. Un cabinet
-- qui a choisi « coupée » garde son choix.

update ref.socle_params s
   set value_text = 'active',
       legal_reference = 'Défaut livré par Malica (pas une règle fiscale). Les cellules que ni la '
         'page ni le second lecteur n''ont su lire sont découpées seules et lues par le modèle de '
         'vision de la chaîne ; la lecture n''est retenue que si le calcul de la pièce la prouve. '
         'Les découpes partent chez le fournisseur du modèle : un cabinet peut couper ce réglage.'
  from ref.jurisdiction_packs p
 where p.id = s.pack_version_id
   and p.jurisdiction = 'TN'
   and s.code = 'lecture.zones_ia';
