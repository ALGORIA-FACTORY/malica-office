#!/usr/bin/env bash
# Les flux Maestro, un par un, sur l'émulateur de android-e2e.yml.
#
# Un flux qui échoue sur une ASSERTION échoue : il n'est pas rejoué. Une
# déconnexion de l'émulateur (adb qui le perd, Maestro qui ne trouve plus
# d'appareil) donne droit à UN rejeu, après avoir attendu que l'appareil
# revienne. L'émulateur qui disparaissait en plein flux (21 octobre 2026,
# exécution 39565902966) emportait tous les flux suivants avec lui.
#
# Un flux FIGÉ n'a pas de verdict non plus : Maestro perd parfois sa liaison avec
# l'appareil et attend sans fin, avant même la première étape. « arabe » a ainsi
# tenu 36 minutes, jusqu'à la limite de la tâche, qui a emporté tous les verdicts
# (exécution 52764566698, 30 décembre 2026). Chaque flux a donc une durée limite ;
# passé ce délai il est arrêté et suit la règle de la déconnexion : UN rejeu. S'il
# avait déjà dit une assertion fausse, il échoue, sans rejeu.
#
# Quand l'émulateur ne revient pas — son processus est mort (qemu en SIGSEGV,
# exécution 42821890932, 10 novembre 2026) —, attendre ne sert à rien : la
# boucle s'arrête, et écrit dans `maestro-emulateur-perdu.txt` les flux qui
# n'ont pas rendu de verdict. android-e2e.yml relève alors l'émulateur UNE fois
# et rappelle ce script, qui ne joue que ceux-là : les verdicts déjà rendus
# (`maestro-reussis.txt`, `maestro-echecs.txt`) ne se rejouent pas.
#
#   bash android/maestro-ci/lancer-les-flux.sh
#
# Lit MALICA_EMAIL et MALICA_MOT_DE_PASSE dans l'environnement.
set -u

DECONNEXION="device 'emulator-[0-9]*' not found|Missing [0-9]+ device|Not enough devices connected|could not connect to TCP port|Unable to connect to adb daemon|device offline|no devices/emulators found|UNAVAILABLE: io exception"

# Le flux le plus long mesuré tient en 100 secondes (envoi-application-fermee) :
# trois fois ce temps, c'est un flux figé, pas un flux lent.
LIMITE_D_UN_FLUX_S="${LIMITE_D_UN_FLUX_S:-300}"
# Une commande adb rend la main aussitôt ; un appareil figé la retient sans fin.
LIMITE_ADB_S=20

appareil_pret() {
  timeout 120 adb wait-for-device || return 1
  for _ in $(seq 1 60); do
    if [ "$(timeout "$LIMITE_ADB_S" adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; then
      return 0
    fi
    sleep 2
  done
  return 1
}

retrouver_appareil() {
  appareil_pret && return 0
  echo "L'émulateur ne répond plus : adb est relancé."
  timeout "$LIMITE_ADB_S" adb kill-server || true
  timeout "$LIMITE_ADB_S" adb start-server || true
  appareil_pret
}

# Ce que l'appareil savait quand un flux a échoué : le réseau est-il validé, le
# travail de fond attend-il encore, a-t-il tourné et rendu quoi. L'écran seul ne
# le dit pas, et l'émulateur disparaît avec la machine.
etat_de_l_appareil() {
  echo "::group::${1} : l'appareil au moment de l'échec"
  timeout "$LIMITE_ADB_S" adb shell dumpsys connectivity 2>/dev/null | grep -m 5 "NetworkAgentInfo{" | cut -c1-600 || true
  timeout "$LIMITE_ADB_S" adb shell dumpsys jobscheduler "$APPLICATION" 2>/dev/null | head -80 || true
  timeout "$LIMITE_ADB_S" adb logcat -d -t 20000 2>/dev/null | grep -E "WM-|$APPLICATION" | tail -80 || true
  echo "::endgroup::"
}

# Maestro n'affiche que « Failed » quand le flux tombe avant sa première étape : la
# raison n'est que dans son rapport et dans son journal, qui partent avec la machine.
raison_de_maestro() {
  echo "::group::${1} : ce que Maestro en dit"
  grep -A 20 "<failure" "maestro-${1}.xml" 2>/dev/null | head -40 || true
  dernier=$(ls -td "$HOME"/.maestro/tests/*/ 2>/dev/null | head -1)
  if [ -n "$dernier" ]; then
    grep -vF -- "$MALICA_MOT_DE_PASSE" "${dernier}maestro.log" 2>/dev/null \
      | grep -E "ERROR|WARN|Exception|Caused by|^[[:space:]]+at " | tail -60 | cut -c1-400 || true
  fi
  echo "::endgroup::"
}

APPLICATION="com.algoriafactory.malica.emulateur"
REUSSIS="maestro-reussis.txt"
ECHECS="maestro-echecs.txt"
PERDU="maestro-emulateur-perdu.txt"
touch "$REUSSIS" "$ECHECS"
rm -f "$PERDU"

perdu=""
for flux in android/maestro/*.yaml; do
  nom=$(basename "$flux" .yaml)
  if grep -qxF "$nom" "$REUSSIS"; then
    echo "${nom} : déjà réussi avant la relève de l'émulateur."
    continue
  fi
  if grep -qxF "$nom" "$ECHECS"; then
    echo "${nom} : déjà en échec avant la relève de l'émulateur ; il n'est pas rejoué."
    continue
  fi
  # L'émulateur est perdu : ce flux n'a pas de verdict, il attend la relève.
  if [ -n "$perdu" ]; then
    echo "$nom" >> "$PERDU"
    continue
  fi
  for essai in 1 2; do
    echo "::group::${nom} (essai ${essai})"
    if ! retrouver_appareil; then
      echo "::endgroup::"
      echo "::error::${nom} : aucun émulateur joignable."
      free -m || true
      perdu="oui"
      echo "$nom" >> "$PERDU"
      break
    fi
    timeout "$LIMITE_ADB_S" adb shell cmd connectivity airplane-mode disable >/dev/null 2>&1 || true
    journal="maestro-${nom}.log"
    timeout --kill-after=15 "$LIMITE_D_UN_FLUX_S" maestro test \
      -e MALICA_EMAIL="$MALICA_EMAIL" -e MALICA_MOT_DE_PASSE="$MALICA_MOT_DE_PASSE" \
      --format junit --output "maestro-${nom}.xml" "$flux" 2>&1 | tee "$journal"
    code=${PIPESTATUS[0]}
    echo "::endgroup::"
    if [ "$code" -eq 0 ]; then
      echo "${nom} : réussi."
      echo "$nom" >> "$REUSSIS"
      break
    fi
    sans_verdict=""
    if grep -Eq "$DECONNEXION" "$journal"; then
      sans_verdict="l'émulateur s'est déconnecté"
    # 124 : arrêté à la limite ; 137 : il a fallu le tuer.
    elif { [ "$code" -eq 124 ] || [ "$code" -eq 137 ]; } && ! grep -q "Assertion is false" "$journal"; then
      sans_verdict="Maestro s'est figé plus de ${LIMITE_D_UN_FLUX_S} secondes"
      raison_de_maestro "$nom"
      etat_de_l_appareil "$nom"
    fi
    if [ -n "$sans_verdict" ]; then
      if [ "$essai" -eq 1 ]; then
        echo "::warning::${nom} : ${sans_verdict} pendant le flux ; un seul rejeu."
        free -m || true
        continue
      fi
      # Deux fois de suite : ce n'est pas un verdict sur le flux.
      echo "::error::${nom} : ${sans_verdict}, deux fois de suite."
      perdu="oui"
      echo "$nom" >> "$PERDU"
      break
    fi
    echo "::error::${nom} : échec (code ${code})."
    raison_de_maestro "$nom"
    etat_de_l_appareil "$nom"
    echo "$nom" >> "$ECHECS"
    break
  done
done

statut=0
if [ -s "$ECHECS" ]; then
  echo "Flux en échec : $(tr '\n' ' ' < "$ECHECS")"
  statut=1
fi
if [ -n "$perdu" ]; then
  echo "Émulateur perdu ; flux sans verdict : $(tr '\n' ' ' < "$PERDU")"
  statut=1
fi
[ "$statut" -eq 0 ] && echo "Tous les flux sont passés."
exit "$statut"
