#!/usr/bin/env bash
# Pose dans les téléchargements de l'émulateur le PDF que joue
# envoi-application-fermee.yaml. Le stockage partagé se monte après le
# démarrage : tant qu'il n'est pas là, Android refuse d'y écrire.
set -u
FACTURE="outils/jeu-algoria/rendus/001.pdf"
CIBLE="/sdcard/Download/facture-hors-ligne.pdf"
for _ in $(seq 1 30); do
  if adb push "$FACTURE" "$CIBLE"; then
    # Le sélecteur de fichiers ne montre que ce que l'index des médias connaît.
    adb shell content call --uri content://media --method scan_volume --arg external_primary
    exit 0
  fi
  sleep 2
done
echo "::error::Le stockage de l'émulateur n'accepte pas de fichier."
exit 1
