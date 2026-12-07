#!/usr/bin/env bash
# La CI du commit est-elle verte ? Le portail commun de ce qui sort du dépôt :
# la mise à jour en vol (ota.yml) et le déploiement (deployer.yml).
#
#   infra/la-ci-est-verte.sh <sha> <minutes d'attente> <ce qui ne part pas>
#
# Attend que le workflow « CI » du commit rende son verdict, au plus le temps
# donné, puis sort 0 s'il est vert, 1 sinon. Un flux qui attendrait sans fin ne
# dit plus rien : au-delà, on refuse. La CI dure aujourd'hui près d'une heure
# (le job de l'API, 5 700 épreuves à la file) : l'attente se règle à l'appel.
#
# Exige GH_TOKEN (permission actions: read) et DEPOT (owner/depot).
set -euo pipefail

SHA=${1:?le commit}
MINUTES=${2:?les minutes d\'attente}
CONSEQUENCE=${3:?ce qui ne part pas}
: "${DEPOT:?DEPOT (owner/depot)}"

tours=$((MINUTES * 2))
for i in $(seq 1 "$tours"); do
  etat=$(gh api "repos/$DEPOT/actions/runs?head_sha=$SHA&per_page=100" \
    --jq '[.workflow_runs[] | select(.name == "CI")] | first | "\(.status):\(.conclusion // "")"' \
    2>/dev/null || echo "")
  case "$etat" in
    completed:success)
      echo "CI verte sur $SHA — autorisé."
      exit 0 ;;
    completed:*)
      echo "::error::La CI de $SHA s'est terminée en « ${etat#completed:} ». $CONSEQUENCE"
      exit 1 ;;
    "" | ":" | "null:")
      echo "($i/$tours) aucune exécution de CI pour $SHA — j'attends qu'elle démarre." ;;
    *)
      echo "($i/$tours) CI « ${etat%%:*} » — j'attends." ;;
  esac
  sleep 30
done
echo "::error::$MINUTES minutes sans verdict de la CI sur $SHA. $CONSEQUENCE"
exit 1
