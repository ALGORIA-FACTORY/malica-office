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

## La règle « Base TVA = HT net + FODEC » est validée — 15 décembre 2026

La règle vient du pack (`ref.fiscal_charges`, FODEC `taxable = true`, migration
`20261019150000`). L'actif l'applique au centre depuis le 19 octobre 2026 ; le sudoku complexe
(Lot 7) l'étend aux lignes, en ombre (`lignes::base_de_tva_avec_les_taxes_annexes`).

**Validation.** L'expert-comptable du projet l'a validée le 15 décembre 2026 comme règle
stricte et définitive, avec pour références la loi n° 99-101 du 31 décembre 1999, art. 37, et
le Code de la TVA, art. 6. Le marqueur `@TODO: VALIDATION_FISCALE_REQUISE` est retiré. La garde
(`outils/garde-validation-fiscale.sh`, étiquette `bascule-moteur`) reste en place pour toute
autre règle fiscale qui porterait ce marqueur.

Reste à harmoniser : la migration `20260831120600` cite la loi n° 95-109 du 25 décembre 1995
pour le FODEC, la migration `20261019150000` la loi n° 99-101 du 31 décembre 1999 (retenue
par l'expert-comptable). Le texte d'une migration passée ne se réécrit pas ; une migration
nouvelle peut corriger la référence stockée en base si elle est affichée.

## La remise globale sans total brut imprimé — 15 décembre 2026

**Le cas.** Une remise globale lue sous son libellé (« Remise 22,500 »), sans « Total brut »
imprimé.

**Ce que fait le moteur.** Rien ne prouve la remise : la somme des lignes n'est écrite nulle
part ailleurs. Les lignes restent signalées ; le pied se prouve s'il porte son total HT sous son
libellé. Avec le total brut imprimé, l'actif prouve tout, remise comprise. Un total HT sans son
libellé reste en abstention, actif comme ombre.

**Le signal FHD (Lot 8).** Quand le sudoku complexe est allumé, que la remise n'est prouvée
ni par les lignes, ni par le bloc des totaux, ni par le sudoku complexe, et qu'aucune rangée
ne porte un repère du total brut avec un montant fort, la sortie d'ombre porte
`demande_relecture_fhd` : `{ motif: "remise_sans_total_brut", zone: [jetons] }`, les jetons des
rangées de la remise. Le moteur ne pose aucune valeur ; il signale à l'imagerie qu'un recadrage
en haute définition de cette zone pourrait faire lire le brut. L'actif ne change pas d'un
octet. Le branchement de ce signal sur la relecture de l'imagerie n'est pas fait.

**Les tests.** `la_remise_globale_lisible_face_au_sudoku_complexe.rs`
(`une_remise_sans_brut_demande_une_relecture_fhd`, `une_remise_avec_son_brut_ne_demande_rien`).
