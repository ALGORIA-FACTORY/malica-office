-- La découpe multiple des jetons collés, jouée en ombre (Lot 3 du moteur, 14 décembre 2026).
--
-- Un reçu imprime parfois « 9×37,679T7% » d'un seul tenant : l'OCR rend un jeton où
-- quantité, signe, prix et taux sont collés. L'adaptateur le coupe autour des signes
-- (`operateur_produit`) et des préfixes de taux (`prefixe_taux`) du lexique des lignes, lit
-- chaque morceau avec le lecteur de montants de production, et le moteur rejoue la pièce
-- avec ces morceaux dans une passe d'OMBRE. La sortie active ne change pas : la passe rend
-- sa propre sortie dans `ombre.decoupe_multiple`, avec la trace de chaque morceau (jeton
-- d'origine, caractères lus). Rien n'est rejoué quand aucun jeton n'est collé.
--
-- L'interrupteur `lecture.ombre_decoupe_multiple` (migration 20261231669200, 0) passe à 1.
-- Passer la découpe en actif sera une autre décision, prise sur la mesure de l'ombre.

begin;

update ref.socle_params s
   set value_num = 1
  from ref.jurisdiction_packs p
 where s.pack_version_id = p.id
   and p.jurisdiction = 'TN' and p.version = '2026.1'
   and s.code = 'lecture.ombre_decoupe_multiple'
   and s.valid_from = date '2026-01-01';

commit;
