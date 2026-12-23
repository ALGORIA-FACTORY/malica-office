-- Les parties d'une facture électronique ont leurs libellés (23 décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Pilote, une facture de vente à l'export générée par El Fatoora (TEIF) : le sens de la pièce
-- et l'émetteur restaient à saisir. La facture nomme ses parties « Emetteur : » et
-- « Récepteur : » en tête, puis « FOURNISSEUR » et « CLIENT » au-dessus de leurs blocs. Le
-- client imprime « Client », un repère de `nom_client` ; aucun des libellés de l'émetteur
-- n'était un repère : le matricule du dossier, lu sous « FOURNISSEUR », n'était ancré à aucun
-- camp, et le client étranger n'a pas de matricule au format du pack. Rien ne disait le sens.
--
-- ================================================================== CE QUI CHANGE
--
--   `raison_sociale_emetteur` (grille « facture ») gagne « Fournisseur » et « Émetteur » ;
--   `nom_client` gagne « Récepteur ». Les repères se comparent sans accents ni casse.
--
-- R10 : défauts livrés, que l'expertise corrige. REJEU (R11) : aucune horloge n'écrit dans
-- `ref`.

begin;

update ref.grille_champs c
   set reperes_fr = coalesce(c.reperes_fr, '{}')
                    || array(select r from unnest(array['Fournisseur', 'Émetteur']) r
                              where not (r = any (coalesce(c.reperes_fr, '{}'))))
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'facture' and c.code = 'raison_sociale_emetteur';

update ref.grille_champs c
   set reperes_fr = coalesce(c.reperes_fr, '{}')
                    || array(select r from unnest(array['Récepteur']) r
                              where not (r = any (coalesce(c.reperes_fr, '{}'))))
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'facture' and c.code = 'nom_client';

commit;
