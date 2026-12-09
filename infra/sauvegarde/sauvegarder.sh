#!/usr/bin/env bash
# Sauvegarder — ce que crond lance.
#
#   sauvegarder.sh            un dump de la base, puis dumps et pièces hors site
#   sauvegarder.sh elaguer    la rétention : 24 h / 14 j / 8 sem / 12 mois, puis le nettoyage
#   sauvegarder.sh verifier   restic check, un dixième des données relu
#   sauvegarder.sh avant-remise-a-zero
#                             un dump de la base, gardé à part : la rotation ne
#                             le supprime jamais (infra/deployer.sh, remise_a_zero)
#
# Le dépôt restic est chiffré par RESTIC_PASSWORD et vit sur la Storage Box
# (SFTP, port 23, la clé montée dans /root/.ssh). Deux dumps restent sur le
# volume local pour une restauration rapide ; tout le reste est hors site.
#
# Quand SAUVEGARDE_SIGNAL_URL est renseignée, chaque sauvegarde réussie
# l'appelle : la surveillance alerte sur le SILENCE, pas sur un message
# d'erreur qui pourrait ne jamais partir.
set -euo pipefail

DUMPS=/sauvegardes
PIECES=/pieces
ARGS_SFTP="-i /root/.ssh/id_ed25519 -p 23 -o BatchMode=yes -o StrictHostKeyChecking=accept-new"

r() { restic -o "sftp.args=$ARGS_SFTP" "$@"; }
maintenant() { date +%Y-%m-%dT%H:%M:%S; }

horodatage() { date +%Y%m%d-%H%M%S; }

# Un dump complet, écrit sous un nom provisoire puis renommé : un dump coupé
# en route ne porte jamais le nom d'un dump valide.
dumper() {
  local dump="$1"
  echo "[$(maintenant)] dump → $dump"
  pg_dump -h "${PGHOST:-postgres}" -U "${PGUSER:-postgres}" -d "${PGDATABASE:-malica}" -Fc --no-owner -f "$dump.tmp"
  mv "$dump.tmp" "$dump"
}

sauvegarder() {
  local dump
  dump="$DUMPS/malica-$(horodatage).dump"
  dumper "$dump"
  ls -1t "$DUMPS"/malica-*.dump | tail -n +3 | xargs -r rm -f

  echo "[$(maintenant)] hors site"
  r snapshots >/dev/null 2>&1 || r init
  r backup --quiet --tag base "$DUMPS"
  r backup --quiet --tag pieces "$PIECES"
  echo "[$(maintenant)] ok : $(du -h "$dump" | cut -f1) de base, $(du -sh "$PIECES" | cut -f1) de pièces"

  if [ -n "${SAUVEGARDE_SIGNAL_URL:-}" ]; then
    curl -fsS --max-time 10 "$SAUVEGARDE_SIGNAL_URL" >/dev/null || echo "[$(maintenant)] le signal n'est pas parti"
  fi
}

# 9 décembre 2026 : la base du pilote avant sa remise à zéro. Le nom ne
# commence PAS par « malica- » : la rotation ci-dessus, qui ne garde que les
# deux derniers « malica-*.dump », ne le voit pas, et restaurer.sh ne le
# prendra jamais pour le dernier dump. Il part hors site avec le dossier à la
# sauvegarde suivante. Relu par pg_restore avant de rendre la main : la remise
# à zéro ne continue que sur un dump lisible.
avant_remise_a_zero() {
  local dump
  dump="$DUMPS/avant-remise-a-zero-$(horodatage).dump"
  dumper "$dump"
  pg_restore --list "$dump" >/dev/null
  echo "[$(maintenant)] ok : $(du -h "$dump" | cut -f1), gardé dans $dump"
}

elaguer() {
  echo "[$(maintenant)] rétention"
  r forget --quiet --keep-hourly 24 --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
  echo "[$(maintenant)] ok"
}

verifier() {
  echo "[$(maintenant)] vérification du dépôt"
  r check --read-data-subset=10%
  echo "[$(maintenant)] ok"
}

case "${1:-sauvegarder}" in
sauvegarder) sauvegarder ;;
elaguer) elaguer ;;
verifier) verifier ;;
avant-remise-a-zero) avant_remise_a_zero ;;
*)
  echo "usage : sauvegarder.sh [sauvegarder|elaguer|verifier|avant-remise-a-zero]" >&2
  exit 2
  ;;
esac
