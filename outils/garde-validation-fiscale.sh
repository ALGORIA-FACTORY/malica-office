#!/usr/bin/env bash
# La garde de la validation fiscale (15 décembre 2026).
#
# Une règle fiscale que le moteur applique sans validation d'un expert-comptable tunisien porte
# le marqueur `@TODO: VALIDATION_FISCALE_REQUISE` (au 15 décembre 2026 : Base TVA = HT net +
# FODEC, `packages/sudoku/src/lignes.rs` et `modele.rs`). La PR qui bascule une passe d'ombre
# du moteur dans l'actif (étiquette `bascule-moteur`) ne passe pas tant qu'un marqueur reste.
#
#   outils/garde-validation-fiscale.sh            liste les marqueurs, code 0
#   outils/garde-validation-fiscale.sh --bloquer  code 1 s'il en reste un
set -euo pipefail
cd "$(dirname "$0")/.."
marqueurs=$(grep -rn "@TODO: VALIDATION_FISCALE_REQUISE" packages/ apps/ db/ --include=*.rs --include=*.ts --include=*.sql || true)
if [ -z "$marqueurs" ]; then
  echo "aucune règle fiscale en attente de validation"
  exit 0
fi
echo "règles fiscales en attente de validation par un expert-comptable tunisien :"
echo "$marqueurs"
if [ "${1:-}" = "--bloquer" ]; then
  echo "bascule refusée : chaque marqueur se retire avec la référence du texte, sa date et la signature" >&2
  exit 1
fi
