# Le moteur de lecture : comportements assumés

Ce que le moteur du sudoku refuse de lire, volontairement, et pourquoi. Chaque entrée est un
choix « zéro fausse preuve » : la pièce part en abstention tracée, à la lecture humaine, plutôt
que d'être prouvée par une valeur que rien ne relit. Tenu à jour avec le code ; chaque entrée
nomme le test qui la fixe.

## Plusieurs taux et une taxe annexe d'assiette (FODEC) — 15 décembre 2026

**Le cas.** Une facture à plusieurs taux de TVA (7 % et 19 %) porte une taxe annexe assise sur le
total HT et entrée dans la base de TVA : le FODEC, 1 %. La base de chaque taux vaut alors la
somme de ses lignes plus sa part du FODEC, et cette part n'est pas imprimée.

**Ce que fait le moteur.**

- Les taux des lignes ne se vérifient jamais contre les bases du pied (`taux_par_base` n'est
  jamais `verifiee`). Répartir le FODEC entre les taux serait poser une valeur que la pièce
  n'imprime pas. Quand les bases lues contredisent la somme des lignes d'un taux, les taux lus
  sont retirés des lignes.
- La pièce elle-même se prouve, ou non, par les équations de son pied : total HT, FODEC = 1 % du
  HT, TVA de chaque taux, timbre, TTC, chaque valeur étant un jeton lu. À un seul taux, le
  sudoku complexe (Lot 7, en ombre) vérifie aussi Σ lignes + FODEC = la base.

**Ce que cela coûte.** Sur une telle pièce, les taux des lignes ne sont jamais rendus vérifiés.
Aucune valeur fausse n'est rendue.

**Les tests.** `packages/sudoku/tests/la_remise_globale_lisible_face_au_sudoku_complexe.rs` :
`a_plusieurs_taux_avec_fodec_les_taux_des_lignes_ne_se_verifient_pas`,
`le_fodec_sans_libelle_a_plusieurs_taux_se_prouve_en_ombre_par_le_pied`.

## La règle « Base TVA = HT net + FODEC » attend sa validation fiscale

La règle vient du pack (`ref.fiscal_charges`, FODEC `taxable = true`, référence « Code de la
TVA, art. 6-I », migration `20261019150000`). Aucun expert-comptable tunisien ne l'a validée.
L'actif l'applique au centre depuis le 19 octobre 2026 ; le sudoku complexe (Lot 7) l'étend aux
lignes, en ombre. Les deux usages portent le marqueur `@TODO: VALIDATION_FISCALE_REQUISE`
(`packages/sudoku/src/lignes.rs`, `modele.rs`). La PR qui bascule une passe d'ombre dans l'actif
(étiquette `bascule-moteur`) échoue tant qu'un marqueur reste
(`outils/garde-validation-fiscale.sh`, workflow « Garde de la validation fiscale »).

À vérifier par l'expert-comptable : deux migrations citent la loi du FODEC différemment
(`20260831120600` : loi n° 95-109 du 25 décembre 1995 ; `20261019150000` : loi n° 99-101 du
31 décembre 1999). La bonne référence est INCERTAINE.

## La remise globale sans total brut imprimé — 15 décembre 2026

**Le cas.** Une remise globale lue sous son libellé (« Remise 22,500 »), sans « Total brut »
imprimé.

**Ce que fait le moteur.** Rien ne prouve la remise : la somme des lignes n'est écrite nulle
part ailleurs. Les lignes restent signalées ; le pied se prouve s'il porte son total HT sous son
libellé. Avec le total brut imprimé, l'actif prouve tout, remise comprise. Un total HT sans son
libellé reste en abstention, actif comme ombre.

**Les tests.** `la_remise_globale_lisible_face_au_sudoku_complexe.rs`.
