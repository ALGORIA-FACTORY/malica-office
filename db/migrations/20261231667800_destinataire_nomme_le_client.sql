-- « Destinataire » nomme le client d'une pièce lue par la grille `facture` (12 décembre 2026).
--
-- Jeux du dirigeant rejoués avec la grille et le pack que la base livre (le relevé
-- `outils/relever-les-jeux-du-dirigeant.mjs`, et non plus l'instantané de la v0.2.135) : sur
-- la couche de texte du bon de livraison 50/49, le sens était PROUVÉ « vente », l'inverse de
-- la pièce. Le bloc du fournisseur (nom, adresse, MF, RC, « Tél ») est imprimé juste au-dessus
-- du bloc « Destinataire : ALGORIA FACTORY SUARL … MF : 1876543W/A/M/000 », et « Tél », plus
-- près du matricule du dossier que de celui du fournisseur, rangeait le dossier à l'émetteur
-- (grappe légale, `entete.rs`). Rien ne votait pour le client : « Destinataire » n'était le
-- repère d'aucun champ du client.
--
-- Il l'est désormais de `nom_client`, et de lui seul, dans les grilles `facture` : la grappe
-- du client se lit alors auprès du dossier, la grappe de l'émetteur ne vote plus seule, et le
-- repli de l'étiquette du client place le dossier au client. Rejoué : 50/49 sort « achat »,
-- prouvé, comme la pièce l'imprime. C'est un défaut livré (R10) : l'expertise le retire sans
-- migration.
--
-- REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

update ref.grille_champs gc
   set reperes_fr = gc.reperes_fr || array['Destinataire']
  from ref.grilles g
 where g.id = gc.grille_id and g.code = 'facture' and gc.code = 'nom_client'
   and not ('Destinataire' = any (gc.reperes_fr));

commit;
