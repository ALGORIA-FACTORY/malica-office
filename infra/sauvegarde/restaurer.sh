#!/usr/bin/env bash
# Restaurer — la répétition mensuelle, et l'incident.
#
#   restaurer.sh lister                         les instantanés hors site
#   restaurer.sh repeter [instantané]           dans malica_restauree, à côté de la base vivante ; vérifie, mesure le temps
#   restaurer.sh remplacer <instantané>         la base vivante devient celle de l'instantané (API et site arrêtés avant)
#   restaurer.sh pieces <instantané> [dossier]  les pièces, dans /restauration/pieces par défaut
#
# À la place d'un instantané, « repeter » et « remplacer » prennent aussi le nom d'un dump gardé sur
# place (avant-migration-….dump, avant-remise-a-zero-….dump) ; « lister » les nomme.
#
# Se lance depuis le serveur, à travers compose :
#   docker compose run --rm sauvegarde restaurer.sh repeter
#
# « remplacer » ne détruit rien : la base d'avant est renommée
# malica_avant_<horodatage>, et se supprime à la main une fois l'incident
# clos. Il exige REMPLACER=oui dans l'environnement, pour qu'un doigt qui
# glisse ne suffise pas.
#
# ===================================== CE QUI DIT QU'UNE RESTAURATION SERT
#
# 9 décembre 2026, audit de lancement (MAL-02) : pg_restore tournait avec
# --no-owner --no-privileges. La base restaurée avait ses 336 tables, et
# « repeter » annonçait un succès — mais les 409 droits de l'API étaient
# perdus (toute requête authentifiée répondait 500) et les portes
# `security definer` du rôle portier passaient au superutilisateur, qui
# ignore la RLS. Compter les tables ne prouvait rien.
#
# La restauration garde donc propriétaires et droits, et le contrôle compare
# la base chargée à la SIGNATURE écrite à côté du dump (signature.sql) :
# droits, propriétaires, RLS, politiques, portes, ligne à ligne. Un instantané
# antérieur aux signatures se compare à la base vivante, et le dit. Sans
# égalité, « repeter » échoue et « remplacer » ne touche pas la base vivante.
#
# Les rôles sont globaux au serveur : pg_restore ne les crée pas. Sur un
# serveur neuf, le service migrer les pose (docker compose up migrer) avant
# la restauration.
set -euo pipefail
# Une substitution $(…) hérite de -e : un pg_restore qui tombe arrête tout.
shopt -s inherit_errexit
# shellcheck source=commun.sh
source "$(dirname "$(readlink -f "$0")")/commun.sh"

CIBLE=/restauration
DUMPS=/sauvegardes
RESTAUREE="${PGDATABASE}_restauree"

# Ramène le dump le plus récent de l'instantané, et affiche son chemin.
ramener_le_dump() {
  local instantane="${1:-latest}"
  if [[ "$instantane" =~ ^avant-(migration|remise-a-zero)-[0-9-]+\.dump$ ]]; then
    [ -f "$DUMPS/$instantane" ] || {
      echo "aucun dump $instantane sur place" >&2
      exit 1
    }
    echo "$DUMPS/$instantane"
    return 0
  fi
  rm -rf "$CIBLE/base"
  # Le résumé de restic va sur stderr : seule la sortie de cette fonction est le chemin du dump.
  r restore "$instantane" --tag base --target "$CIBLE/base" --quiet >&2
  local dump
  dump=$(find "$CIBLE/base" -name 'malica-*.dump' | sort | tail -n 1)
  [ -n "$dump" ] || {
    echo "aucun dump dans l'instantané $instantane" >&2
    exit 1
  }
  echo "$dump"
}

# Charge un dump dans une base neuve, avec ses propriétaires et ses droits.
#
# La base neuve part de template0, comme le recommande la documentation de
# pg_restore : template1 peut porter des objets ajoutés, et surtout une version
# de collation périmée. Relevé sur le pilote le 11/12/2026 : l'image
# pgvector/pgvector:pg17 est passée de glibc 2.36 à 2.41, template1 restait en
# 2.36, et « create database » refusait (« collation version mismatch ») :
# aucune restauration n'était possible. template0 n'a pas de version figée.
charger() {
  local dump="$1" base="$2"
  psql_admin -d postgres -c "drop database if exists $base with (force)"
  psql_admin -d postgres -c "create database $base template template0"
  pg_restore -d "$base" --exit-on-error "$dump" || {
    echo "pg_restore a échoué sur $dump (un rôle absent ? le service migrer les crée)" >&2
    return 1
  }
}

# Compare la signature d'une base restaurée à sa référence : celle du dump,
# ou, pour un dump qui n'en a pas, celle de la base vivante. Affiche le nombre
# d'objets comparés ; sans égalité, affiche les écarts et échoue.
verifier() {
  local dump="$1" base="$2"
  local reference="${dump%.dump}.signature" origine
  if [ -f "$reference" ]; then
    origine="la signature de $(basename "$dump")"
  elif psql_admin -d postgres -c "select 1 from pg_database where datname = '$PGDATABASE'" | grep -q 1; then
    origine="la base vivante $PGDATABASE (instantané sans signature)"
    reference="$CIBLE/reference.signature"
    signature "$PGDATABASE" >"$reference"
  else
    echo "NON VÉRIFIÉE : $(basename "$dump") n'a pas de signature, et $PGDATABASE n'existe pas pour s'y comparer" >&2
    return 1
  fi
  local obtenue="$CIBLE/$base.signature"
  signature "$base" >"$obtenue"
  if ! diff -u -L "$origine" -L "$base" "$reference" "$obtenue" >"$CIBLE/ecarts.diff"; then
    echo "NON CONFORME : $base diffère de $origine sur $(grep -c '^[-+][^-+]' "$CIBLE/ecarts.diff") ligne(s) :" >&2
    head -n 40 "$CIBLE/ecarts.diff" >&2
    echo "(écarts complets : $CIBLE/ecarts.diff)" >&2
    return 1
  fi
  echo "$(wc -l <"$obtenue") objets identiques à $origine"
}

lister() {
  echo "sur place :"
  find "$DUMPS" -maxdepth 1 -name 'avant-*.dump' 2>/dev/null | sed 's|.*/|  |' | sort
  echo "hors site :"
  r snapshots --tag base --compact
}

repeter() {
  local debut
  debut=$(date +%s)
  echo "[$(maintenant)] répétition depuis ${1:-latest}"
  local dump
  dump=$(ramener_le_dump "${1:-latest}")
  charger "$dump" "$RESTAUREE"
  local verdict
  verdict=$(verifier "$dump" "$RESTAUREE")
  local duree=$(($(date +%s) - debut))
  echo "[$(maintenant)] $RESTAUREE VÉRIFIÉE : $verdict ; restaurée en $duree s depuis $(basename "$dump")"
  echo "À consigner dans MEMOIRE-DU-PROJET.md (registre des répétitions), puis :"
  echo "  docker compose run --rm sauvegarde psql -h postgres -U postgres -c 'drop database $RESTAUREE'"
}

remplacer() {
  local instantane="${1:?usage : restaurer.sh remplacer <instantané>}"
  [ "${REMPLACER:-}" = "oui" ] || {
    echo "refusé : REMPLACER=oui manque. Arrêtez d'abord l'API et le site (docker compose stop api web)." >&2
    exit 2
  }
  local debut
  debut=$(date +%s)
  echo "[$(maintenant)] remplacement depuis $instantane"
  local dump
  dump=$(ramener_le_dump "$instantane")
  charger "$dump" "$RESTAUREE"
  # Vérifiée AVANT l'échange : une base non conforme ne remplace rien.
  local verdict
  verdict=$(verifier "$dump" "$RESTAUREE")
  echo "[$(maintenant)] $RESTAUREE VÉRIFIÉE : $verdict"
  local avant
  avant="${PGDATABASE}_avant_$(date +%Y%m%d_%H%M%S)"
  psql_admin -d postgres -c "alter database $PGDATABASE rename to $avant"
  psql_admin -d postgres -c "alter database $RESTAUREE rename to $PGDATABASE"
  echo "[$(maintenant)] $PGDATABASE remplacée en $(($(date +%s) - debut)) s ; l'ancienne est $avant. Relancez : docker compose up -d"
}

pieces() {
  local instantane="${1:?usage : restaurer.sh pieces <instantané> [dossier]}"
  local dossier="${2:-$CIBLE/pieces}"
  echo "[$(maintenant)] pièces de $instantane → $dossier"
  r restore "$instantane" --tag pieces --target "$dossier" --quiet
  echo "[$(maintenant)] ok : $(find "$dossier" -type f | wc -l) fichiers"
}

case "${1:-}" in
lister) lister ;;
repeter) repeter "${2:-latest}" ;;
remplacer) remplacer "${2:-}" ;;
pieces) pieces "${2:-}" "${3:-}" ;;
*)
  sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
  ;;
esac
