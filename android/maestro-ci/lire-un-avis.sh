#!/usr/bin/env bash
# Un avis posé sur l'émulateur comme le ferait le serveur : il s'affiche avec son
# titre, son texte et le portrait de Malica. Après les flux : le canal des avis
# se crée à la première ouverture de l'application.
set -u
APP="com.algoriafactory.malica.emulateur"
TITRE="Une pièce à revoir"
adb shell pm grant "$APP" android.permission.POST_NOTIFICATIONS
adb shell "am broadcast -n $APP/com.algoriafactory.malica.AvisDEssai --es code piece.retournee --es titre '$TITRE' --es corps 'Ouvrez Malica pour voir ce qui manque.' --es chemin /pme/notifications"
for _ in $(seq 1 10); do
  avis="$(adb shell dumpsys notification --noredact | tr -d '\r' | grep -A60 "NotificationRecord.*pkg=$APP" || true)"
  if grep -q "$TITRE" <<< "$avis" && grep -qE "android.largeIcon=Icon|largeIcon=Icon" <<< "$avis"; then
    echo "L'avis est affiché, avec le portrait de Malica."
    exit 0
  fi
  sleep 1
done
echo "$avis" | head -60
echo "::error::L'avis posé n'est pas affiché avec le portrait de Malica."
exit 1
