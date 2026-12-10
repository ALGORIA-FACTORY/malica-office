# shellcheck shell=bash
# Ce que sauvegarder.sh et restaurer.sh partagent : le dépôt restic, la base
# et sa signature. Lu par `source`, jamais lancé seul.
#
# La base se désigne par les variables standard de PostgreSQL ; leurs défauts
# sont ceux du compose (le service postgres, sa base malica).
export PGHOST="${PGHOST:-postgres}" PGUSER="${PGUSER:-postgres}" PGDATABASE="${PGDATABASE:-malica}"

# La requête de signature (signature.sql) est posée à côté des scripts.
SIGNATURE_SQL="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/signature.sql"

ARGS_SFTP="-i /root/.ssh/id_ed25519 -p 23 -o BatchMode=yes -o StrictHostKeyChecking=accept-new"

r() { restic -o "sftp.args=$ARGS_SFTP" "$@"; }
maintenant() { date +%Y-%m-%dT%H:%M:%S; }
psql_admin() { psql -v ON_ERROR_STOP=1 -qAt "$@"; }

# La signature d'une base (signature.sql) : une ligne par objet, triée.
signature() { psql_admin -d "$1" -f "$SIGNATURE_SQL"; }
