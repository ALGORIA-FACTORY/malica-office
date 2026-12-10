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
# Chaque dump part avec sa SIGNATURE (signature.sql) : droits, propriétaires,
# RLS, politiques de la base au moment du dump. restaurer.sh la compare à la
# base qu'il vient de charger ; c'est elle qui dit qu'une restauration SERT.
#
# Quand SAUVEGARDE_SIGNAL_URL est renseignée, chaque sauvegarde réussie
# l'appelle : la surveillance alerte sur le SILENCE, pas sur un message
# d'erreur qui pourrait ne jamais partir.
#
# Un disque trop plein tait aussi le signal : la sauvegarde est faite, mais
# au-delà de SAUVEGARDE_DISQUE_MAX % d'occupation (85 par défaut) des pièces
# ou des dumps, elle échoue sans appeler le signal. Le disque est alors vu
# par la même alerte, avant qu'une pièce de client ne soit refusée.
#
# Chaque réussite s'inscrit aussi dans la base (observabilite.sauvegarde_faite),
# aux mêmes conditions que le signal : /sante/sauvegarde répond 503 quand la
# dernière est plus vieille que l'âge admis en base. C'est ce qu'interroge une
# surveillance qui ne reçoit rien (une vérification de disponibilité).
set -euo pipefail
shopt -s inherit_errexit
# shellcheck source=commun.sh
source "$(dirname "$(readlink -f "$0")")/commun.sh"

DUMPS=/sauvegardes
PIECES=/pieces
DISQUE_MAX="${SAUVEGARDE_DISQUE_MAX:-85}"

horodatage() { date +%Y%m%d-%H%M%S; }

# Un dump complet et sa signature, écrits sous un nom provisoire puis renommés :
# un dump coupé en route ne porte jamais le nom d'un dump valide.
dumper() {
  local dump="$1"
  local sig="${dump%.dump}.signature"
  echo "[$(maintenant)] dump → $dump"
  # Le format personnalisé garde propriétaires et droits ; c'est à la
  # restauration de ne pas les jeter. La signature est prise avant et après :
  # si une migration est passée pendant le dump, elles diffèrent, et ce dump-là
  # ne part pas avec une signature qui ne serait pas la sienne.
  signature "$PGDATABASE" >"$sig.tmp"
  pg_dump -Fc -f "$dump.tmp"
  if ! signature "$PGDATABASE" | cmp -s - "$sig.tmp"; then
    rm -f "$dump.tmp" "$sig.tmp"
    echo "[$(maintenant)] le schéma a changé pendant le dump (un déploiement ?) : dump écarté, à relancer" >&2
    exit 1
  fi
  mv "$sig.tmp" "$sig"
  mv "$dump.tmp" "$dump"
}

sauvegarder() {
  local dump
  dump="$DUMPS/malica-$(horodatage).dump"
  dumper "$dump"
  # Les deux plus récents restent sur place, chacun avec sa signature
  # (l'horodatage du nom se trie comme le temps).
  find "$DUMPS" -maxdepth 1 -name 'malica-*.dump' | sort -r | tail -n +3 | while read -r ancien; do
    rm -f "$ancien" "${ancien%.dump}.signature"
  done

  echo "[$(maintenant)] hors site"
  r snapshots >/dev/null 2>&1 || r init
  r backup --quiet --tag base "$DUMPS"
  r backup --quiet --tag pieces "$PIECES"
  echo "[$(maintenant)] ok : $(du -h "$dump" | cut -f1) de base, $(du -sh "$PIECES" | cut -f1) de pièces"

  disque_sous_le_seuil
  psql_admin -c "select observabilite.sauvegarde_faite()" >/dev/null

  if [ -n "${SAUVEGARDE_SIGNAL_URL:-}" ]; then
    curl -fsS --max-time 10 "$SAUVEGARDE_SIGNAL_URL" >/dev/null || echo "[$(maintenant)] le signal n'est pas parti"
  fi
}

# L'occupation des volumes des pièces et des dumps, en pour cent ; échoue
# au-delà du seuil, avant le signal.
disque_sous_le_seuil() {
  local volume occupe
  # Un seuil illisible ne bloque pas la sauvegarde, déjà faite : il tait le signal.
  [[ "$DISQUE_MAX" =~ ^[1-9][0-9]?$ ]] || {
    echo "[$(maintenant)] SAUVEGARDE_DISQUE_MAX illisible : « $DISQUE_MAX » (un pourcentage de 1 à 99) : le signal ne part pas" >&2
    exit 1
  }
  for volume in "$PIECES" "$DUMPS"; do
    occupe=$(df -P "$volume" | awk 'NR == 2 { sub(/%/, "", $5); print $5 }')
    if [ "$occupe" -gt "$DISQUE_MAX" ]; then
      echo "[$(maintenant)] disque de $volume occupé à $occupe % (seuil $DISQUE_MAX %) : le signal ne part pas" >&2
      exit 1
    fi
  done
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
