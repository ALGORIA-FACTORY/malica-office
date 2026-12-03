-- La marge brute de la retenue de TVA passe de « confirmé » à « à confirmer » (2 décembre 2026).
--
-- ================================================================== POURQUOI
--
-- `rs_tva_exclusion_marge` (20260831120600) fixe à 6 % la marge brute au plus de laquelle les produits
-- et services à prix homologués échappent à la retenue à la source de TVA (art. 19 bis du Code de la
-- TVA). Il était `confirme`. Les sources se contredisent : 6 % dans les éditions 2018, 2022 et 2023
-- du texte ; 7 % dans l'édition 2024 de l'Imprimerie Officielle, qui note « modifié par art. 43 loi
-- 2017-66 du 18/12/2017 ». Aucune lecture directe du Journal officiel ni du texte consolidé 2026 n'a
-- tranché. Un paramètre dont les sources divergent ne peut pas se dire confirmé : décision du
-- dirigeant, « passer en à confirmer ».
--
-- ================================================================== CE QUI NE CHANGE PAS
--
-- Ni la valeur (0,06 : `valeur_num`, `valeur_brute`), ni l'article, ni la citation, ni la période. Seul
-- le statut change, et il ne pilote que trois lectures :
--
--   - `ref.retenues_au_reglement` ne lit que `confirme`, mais son catalogue ne nomme pas ce paramètre :
--     aucune retenue calculée ne le lit, avant comme après ;
--   - le conseil reçoit le paramètre quel que soit son statut et y ajoute la réserve « VALEUR
--     A_CONFIRMER » (le chiffre ne se donne plus pour acquis) ;
--   - le catalogue de la tour l'affiche « À confirmer », filtrable comme les autres.
--
-- Garde : apps/api/src/la-marge-de-la-retenue-de-tva-est-a-confirmer.test.ts.
--
-- ================================================================== LEVER LA RÉSERVE
--
-- Quand le texte en vigueur est lu au Journal officiel : une migration qui remet `confirme` (avec la
-- valeur retenue, 6 % ou 7 %, et son article), et efface la note.
--
-- REJEU (R11) : la clause `confiance = 'confirme'` rend le rejeu inerte ; aucune horloge.

begin;

update ref.fiscal_parameters
   set confiance = 'a_confirmer',
       note = 'Sources contradictoires : 6 % (éditions 2018, 2022, 2023) ou 7 % (édition 2024 de '
              'l''Imprimerie Officielle, citant l''art. 43 de la loi 2017-66). À trancher au '
              'Journal officiel avant de redire « confirmé ».'
 where jurisdiction = 'TN'
   and code = 'rs_tva_exclusion_marge'
   and confiance = 'confirme';

commit;
