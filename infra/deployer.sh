#!/usr/bin/env bash
# Déployer une version sur ce serveur.
#
#   deployer.sh --deposer <version>   l'entrée standard porte un paquet git
#   deployer.sh <version>             l'entrée standard porte, ou non, un jeton
#   deployer.sh --journal <réf>[,…]   relit les pannes citées, en lecture seule
#   deployer.sh --lectures <jours>    relit les lectures échouées, en lecture seule
#   deployer.sh --corpus <geste>      etat, charger ou « encoder <plafond> » (payant)
#   deployer.sh --remise-a-zero <confirmation>
#                                     remet le PILOTE à zéro (voir remise_a_zero)
#
# ================================================== LE SERVEUR NE DÉTIENT RIEN
#
# 12 octobre 2026. Le dépôt est passé sous l'organisation ALGORIA-FACTORY et le
# déploiement s'est arrêté net, pour une raison qui n'était pas celle qu'on
# croyait : l'organisation INTERDIT les clés de déploiement. La clé du serveur
# n'était ni expirée ni mal transférée — elle était interdite par une règle. Et
# ses identifiants de registre, un jeton personnel posé en clair dans un
# fichier, ne pouvaient plus lire les images devenues celles de l'organisation.
#
# Le déménagement fut l'occasion, pas la cause. Un serveur qui va CHERCHER son
# code et ses images a besoin d'un accès permanent au dépôt entier et au
# registre — exactement ce qu'une organisation raisonnable refuse, et
# exactement ce qu'on ne veut pas laisser sur une machine exposée.
#
# Le sens est donc inversé : la CI, qui vient de compiler, DÉPOSE le code
# (`--deposer`, un paquet git sur l'entrée standard) et prête un jeton de
# registre le temps d'un `pull` (l'entrée standard de `deployer`). Le serveur
# ne garde ni clé GitHub, ni jeton.
#
# Les images portent la même étiquette que le dépôt : la CI (images.yml) les
# publie, ce script les tire. Ce qu'il fait, dans l'ordre : le dépôt sur la
# version, .env qui la retient, les images, un dump de la base (le service
# `avant-migration`), les migrations (le service `migrer`, qui l'attend, et dont
# l'API et le site attendent la fin), puis la sonde profonde
# par l'origine publique. Une sonde rouge est un déploiement raté : les
# journaux s'affichent et le code de sortie le dit.
#
# Revenir en arrière est le même geste avec la version d'avant SEULEMENT si les
# migrations jouées depuis n'ont rien retiré de ce qu'elle appelle. Sinon, la
# base d'avant revient d'abord — ce qui a été saisi depuis reste dans la base
# mise de côté (malica_avant_<horodatage>), et ne suit pas :
#
#   docker compose stop api web
#   docker compose run --rm sauvegarde restaurer.sh lister
#   docker compose run --rm -e REMPLACER=oui sauvegarde \
#     restaurer.sh remplacer avant-migration-<horodatage>-<état>.dump
#   puis déployer la version d'avant
#
# Lancé par la CI à travers porte-ssh.sh, ou à la main par l'utilisateur
# malica. Un seul déploiement à la fois.
set -euo pipefail

# `MALICA_RACINE` ne sert qu'aux épreuves (infra/porte-ssh.test.mjs), comme
# `DEPLOYEUR` dans la porte : sshd ne transmet pas l'environnement du client
# (ni `PermitUserEnvironment`, ni `AcceptEnv` au-delà de LANG et LC_*).
RACINE="${MALICA_RACINE:-/srv/malica}"
DEPOT=$RACINE/depot
ENV=$RACINE/.env

# La phrase que la remise à zéro exige, tapée à l'identique. Elle vit en trois
# endroits — deployer.yml, porte-ssh.sh, ici — parce que chacun la contrôle
# avant le suivant ; une épreuve (porte-ssh.test.mjs) exige qu'ils l'écrivent
# pareil.
CONFIRMATION_REMISE_A_ZERO=EFFACER-LE-PILOTE
# 22 décembre 2026 : le staging se remet à zéro lui aussi (le dirigeant veut
# une base « similaire au pilote »), avec SA phrase. Une phrase par serveur :
# celle du pilote n'efface jamais le staging, ni l'inverse.
CONFIRMATION_REMISE_A_ZERO_STAGING=EFFACER-LE-STAGING

# Une valeur du .env du serveur ; la dernière ligne l'emporte, comme pour compose.
valeur_env() {
  sed -n "s/^$1=//p" "$ENV" 2>/dev/null | tail -1
}

# Un seul geste à la fois sur ce serveur : déployer ou remettre à zéro.
verrouiller() {
  exec 9>"$RACINE/.deployer.verrou"
  flock -n 9 || {
    echo "un déploiement est déjà en cours" >&2
    exit 3
  }
}

exiger_env() {
  [ -f "$ENV" ] || {
    echo "$ENV absent : cp $DEPOT/infra/env.exemple $ENV, puis renseigner" >&2
    exit 2
  }
}

compose() {
  # Les profils actifs, lus dans le FICHIER d'environnement du serveur.
  #
  # Le second lecteur (`ocr`) est derriere un profil : present dans la
  # composition, demarre seulement si on le demande. Une ligne
  # `COMPOSE_PROFILES=ocr` dans le .env du serveur l'allume ; la retirer
  # l'eteint. Une seule ligne a changer le jour ou il faut rendre la main a
  # la machine.
  #
  # Lu dans le fichier, et non dans l'environnement : `--env-file` sert les
  # CONTENEURS, pas le shell qui lance compose. La premiere ecriture s'y est
  # trompee, et le profil n'aurait jamais ete vu.
  local profils
  profils="$(sed -n 's/^COMPOSE_PROFILES=//p' "$ENV" 2>/dev/null | tail -1 | tr -d '"'"'"'"'"'"'"'"'")"
  COMPOSE_PROFILES="$profils"     docker compose --project-directory "$DEPOT/infra" --env-file "$ENV" "$@"
}

# Importer le code que la CI envoie sur l'entrée standard.
#
# Le paquet est un « bundle » git : il porte les objets et la référence HEAD du
# commit à déployer. On l'écrit dans un fichier temporaire — git refuse de lire
# un bundle sur un tuyau, il lui faut pouvoir revenir en arrière dedans — puis
# on le range sous `refs/depose/<version>`, là où le déploiement va le
# chercher. Le fichier part dans tous les cas, succès ou échec.
deposer() {
  local version="${1:?usage : deployer.sh --deposer <version>}"
  [[ "$version" =~ ^[A-Za-z0-9._/-]+$ ]] || {
    echo "version invalide : $version" >&2
    exit 2
  }

  # Le fichier est confié au ménage unique posé en bas du script, et non à un
  # `trap` local : deux `trap … EXIT` ne cohabitent pas, le second remplace le
  # premier sans un mot — et celui qui tombait ici emportait l'effacement de la
  # copie du script.
  local paquet
  paquet=$(mktemp "$RACINE/.depose.XXXXXX.bundle")
  PAQUET_RECU="$paquet"
  cat >"$paquet"

  [ -s "$paquet" ] || {
    echo "KO : aucun paquet reçu sur l'entrée standard" >&2
    exit 2
  }
  # `-C` : sshd demarre dans le dossier personnel, et `git bundle verify`
  # exige d etre DANS un depot — « need a repository to verify a bundle ».
  # Le premier essai reel du nouveau chemin est tombe exactement la.
  git -C "$DEPOT" bundle verify "$paquet" >/dev/null 2>&1 || {
    echo "KO : le paquet reçu n'est pas un bundle git lisible" >&2
    exit 2
  }

  # ======================================= POURQUOI « refs/depose » ET NON « origin »
  #
  # Première écriture : `refs/remotes/origin/<version>`. Cet espace APPARTIENT
  # à un dépôt distant nommé `origin` — et le 12 octobre 2026, en retirant de
  # ce serveur le dépôt distant devenu inutile (il n'a plus de clé pour le
  # joindre), `git remote remove origin` a effacé la référence déposée avec
  # lui. Le déploiement suivant aurait dit « cette version n'a pas été
  # déposée » sur un serveur qui l'avait reçue dix minutes plus tôt.
  #
  # Une référence qui ne vient d'aucun dépôt distant ne se range pas dans
  # l'espace d'un dépôt distant. Celle-ci a le sien, que rien ne nettoie.
  git -C "$DEPOT" fetch --quiet "$paquet" "HEAD:refs/depose/$version"
  echo "▶ déposé  $(git -C "$DEPOT" log -1 --format='%h %s' "refs/depose/$version")"
}

# Un dump de la base, les migrations (le service `migrer`, dont l'API et le site
# attendent la fin), puis les services. Commun au déploiement et à la remise à zéro.
demarrer() {
  echo "▶ dump de la base, migrations, puis les services"
  if ! compose up -d --remove-orphans; then
    echo "KO : le démarrage a échoué — journal du dump et de migrer :" >&2
    compose logs --tail 80 avant-migration migrer >&2 || true
    exit 1
  fi
}

# La sonde profonde, par l'origine publique. Rouge après 90 s : les journaux
# s'affichent et le script meurt.
sonder() {
  local version="$1"
  echo "▶ sonde"
  local domaine
  domaine=$(valeur_env DOMAINE)
  local i
  for i in $(seq 1 45); do
    if curl -fsS --max-time 5 "https://$domaine/sante/profonde" >/dev/null 2>&1; then
      echo "OK  $version sert https://$domaine"
      curl -sS --max-time 5 "https://$domaine/sante/profonde"
      echo
      # Les en-têtes du Caddyfile sont-ils servis ? Le dire, sans bloquer.
      if curl -sSI --max-time 5 "https://$domaine/" | grep -qi '^content-security-policy:'; then
        echo "OK  en-têtes de sécurité servis"
      else
        echo "ATTENTION : Content-Security-Policy absente — Caddy sert-il le Caddyfile du dépôt ?" >&2
      fi
      faire_de_la_place
      return 0
    fi
    sleep 2
  done

  echo "KO : https://$domaine/sante/profonde ne répond pas en 200 après 90 s" >&2
  compose ps >&2
  compose logs --tail 40 api web caddy >&2 || true
  exit 1
}

# ============================================== LE DISQUE NE SE REMPLIT PLUS
#
# 22 décembre 2026. Le staging s'est arrêté net : « No space left on device »,
# avant même que ce script ait pu se recopier. Chaque déploiement laissait
# derrière lui les images de la version d'avant (`prune -f` n'emporte que les
# images sans étiquette), le cache de construction et une référence déposée de
# plus. Après une sonde verte, on garde donc les images d'une semaine et les
# cinq dernières versions déposées, et l'on dit ce qui reste. Le disque
# au-delà de 85 % est signalé, jamais bloquant : revenir en arrière reste
# possible, les images se retirent de GHCR.
faire_de_la_place() {
  docker image prune -af --filter "until=168h" >/dev/null 2>&1 || true
  docker builder prune -af --filter "until=168h" >/dev/null 2>&1 || true
  local anciennes
  anciennes=$(git -C "$DEPOT" for-each-ref --sort=-creatordate --format='%(refname)' refs/depose 2>/dev/null | tail -n +6 || true)
  if [ -n "$anciennes" ]; then
    printf '%s\n' "$anciennes" | xargs -r -n1 git -C "$DEPOT" update-ref -d
    git -C "$DEPOT" gc --quiet --prune=now 2>/dev/null || true
  fi
  local occupe
  occupe=$(df -P "$RACINE" 2>/dev/null | awk 'NR==2 {gsub("%","",$5); print $5}' || true)
  echo "▶ disque : ${occupe}% occupé"
  if [ "${occupe:-0}" -ge 85 ]; then
    echo "ATTENTION : disque à ${occupe}% — le prochain déploiement pourrait manquer de place" >&2
  fi
}

principal() {
  local version="${1:?usage : deployer.sh <version>}"
  [[ "$version" =~ ^[A-Za-z0-9._/-]+$ ]] || {
    echo "version invalide : $version" >&2
    exit 2
  }
  exiger_env
  verrouiller

  echo "▶ dépôt → $version"
  # Aucun appel à GitHub : le code a été DÉPOSÉ juste avant (`--deposer`), et
  # le serveur n'a aucune clé pour aller le chercher. Si la référence manque,
  # on le dit au lieu de déployer la version d'avant en silence.
  git -C "$DEPOT" rev-parse --verify --quiet "refs/depose/$version" >/dev/null || {
    echo "KO : « $version » n'a pas été déposée sur ce serveur." >&2
    echo "     La CI envoie le code par « deposer $version » avant de déployer ;" >&2
    echo "     à la main : git bundle create p.bundle HEAD puis" >&2
    echo "     ssh malica@… \"deposer $version\" < p.bundle" >&2
    exit 2
  }
  git -C "$DEPOT" checkout --quiet --detach "refs/depose/$version"
  echo "  $(git -C "$DEPOT" log -1 --format='%h %s')"

  # L'étiquette d'image est la version. Retenue dans .env : un `up` ultérieur,
  # un redémarrage de la machine, repartent de la même.
  if grep -q '^VERSION=' "$ENV"; then
    sed -i -E "s|^VERSION=.*|VERSION=$version|" "$ENV"
  else
    echo "VERSION=$version" >>"$ENV"
  fi

  echo "▶ images"
  # Le jeton du registre arrive sur l'entrée standard et ne touche jamais le
  # disque : `docker login` le lit sur un tuyau, et on se déconnecte juste
  # après. Rien à voler sur cette machine entre deux déploiements.
  #
  # Son absence n'est pas une erreur : un déploiement local, sur des images
  # déjà présentes, n'a personne à qui demander.
  # L'identité du registre arrive sur l'entrée standard, en DEUX lignes : le
  # nom, puis le jeton.
  #
  # ============================== POURQUOI LE NOM VOYAGE AVEC LE JETON
  #
  # Première écriture : seul le jeton arrivait, et le nom valait
  # « x-access-token » — la convention de git sur HTTPS, qui n'est pas celle
  # d'un registre. GHCR a accepté la connexion et délivré une autorisation
  # VIDE : le `login` réussissait, le `pull` répondait « unauthorized », et
  # rien dans les deux ne disait pourquoi.
  #
  # Le nom doit être celui du porteur du jeton — `github.actor` pour la CI —
  # et il change d'un appelant à l'autre : une personne, le robot des actions
  # planifiées. Le mettre dans `.env` du serveur l'aurait figé sur un seul
  # appelant, et aurait redonné à la machine une identité à garder. Il voyage
  # donc avec le jeton, et disparaît avec lui.
  local utilisateur="" jeton=""
  if [ ! -t 0 ]; then
    read -r utilisateur || true
    read -r jeton || true
    # ========================================= LES SECRETS D'APPLICATION
    #
    # 20 octobre 2026. Les lignes suivantes, s'il y en a, portent des secrets
    # que l'API attend dans .env et que personne ne pouvait poser à la main
    # sans accès au serveur — la clé Brevo d'abord. Ils viennent des secrets
    # GitHub de l'environnement, voyagent sur l'entrée standard comme le jeton,
    # et seuls les noms de la liste passent. Une valeur vide ne touche à rien.
    # 15 novembre 2026 : les clés des modèles rejoignent la liste — le pilote
    # sur Google Cloud n'a jamais eu de .env rempli à la main, et ces clés ne
    # passent ni par un poste ni par une conversation.
    local ligne nom valeur
    while IFS= read -r ligne || [ -n "$ligne" ]; do
      nom="${ligne%%=*}"
      valeur="${ligne#*=}"
      # 16 novembre 2026 : l'adresse publique rejoint la liste. Le pilote
      # servait sous son adresse technique (sslip.io), et les liens de ses
      # courriels y menaient ; elle se règle désormais depuis les variables
      # de l'environnement GitHub, sans connexion au serveur.
      case "$nom" in
      # 16 novembre 2026 : les comptes marchands du paiement en ligne.
      BREVO_API_KEY | ANTHROPIC_API_KEY | DEEPSEEK_API_KEY | QWEN_API_KEY) ;;
      CLICTOPAY_UTILISATEUR | CLICTOPAY_MOT_DE_PASSE | FLOUCI_CLE_PUBLIQUE | FLOUCI_CLE_PRIVEE) ;;
      # 23 novembre 2026 : le simulateur de paiement, « oui » sur le staging seul.
      PAIEMENT_SIMULATEUR)
        [[ "$valeur" == "oui" || "$valeur" == "non" ]] || {
          echo "KO : PAIEMENT_SIMULATEUR vaut oui ou non, ignoré" >&2
          continue
        }
        ;;
      # 5 décembre 2026 : l'identifiant public du client Google (« Continuer avec Google »).
      GOOGLE_CLIENT_ID)
        [ -z "$valeur" ] || [[ "$valeur" =~ ^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$ ]] || {
          echo "KO : GOOGLE_CLIENT_ID n'est pas un identifiant de client Google, ignoré" >&2
          continue
        }
        ;;
      # 22 décembre 2026 : le numéro du projet Google Cloud lié à Play Integrity.
      PLAY_INTEGRITE_PROJET)
        [ -z "$valeur" ] || [[ "$valeur" =~ ^[0-9]{1,20}$ ]] || {
          echo "KO : PLAY_INTEGRITE_PROJET n'est pas un numéro de projet, ignoré" >&2
          continue
        }
        ;;
      # 29 décembre 2026 : le projet Google Cloud qui porte les avis du téléphone.
      FIREBASE_PROJET)
        [ -z "$valeur" ] || [[ "$valeur" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || {
          echo "KO : FIREBASE_PROJET n'est pas un identifiant de projet, ignoré" >&2
          continue
        }
        ;;
      DOMAINE | DOMAINE_ALIAS)
        [ -z "$valeur" ] || [[ "$valeur" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || {
          echo "KO : $nom n'est pas un nom d'hôte, ignoré" >&2
          continue
        }
        ;;
      # 9 décembre 2026 : l'environnement GitHub qui a déployé ce serveur.
      # C'est par lui que `remise_a_zero` sait qu'elle tourne sur le pilote :
      # la clé SSH et l'hôte de l'environnement « production » ne mènent qu'à
      # la production, qui reçoit donc « production ».
      MALICA_ENVIRONNEMENT)
        [[ "$valeur" =~ ^(staging|pilote|production)$ ]] || {
          echo "KO : MALICA_ENVIRONNEMENT vaut staging, pilote ou production, ignoré" >&2
          continue
        }
        ;;
      *) continue ;;
      esac
      [ -n "$valeur" ] || continue
      # 23 novembre 2026 (audit, M3) : un secret refusé ARRÊTE le déploiement.
      # L'ignorer laissait partir une version dont l'adaptateur de paiement
      # restait fermé sans que personne ne le voie. Le jeu admis couvre le
      # base64 (`+`, `/`, `=`) ; `|`, `&` et `\` restent exclus : ils
      # casseraient la substitution `sed` ci-dessous.
      [[ "$valeur" =~ ^[A-Za-z0-9._+/=-]+$ ]] || {
        echo "KO : $nom porte des caractères inattendus : déploiement arrêté" >&2
        exit 3
      }
      if grep -q "^$nom=" "$ENV"; then
        sed -i -E "s|^$nom=.*|$nom=$valeur|" "$ENV"
      else
        printf '%s=%s\n' "$nom" "$valeur" >>"$ENV"
      fi
      echo "  secret $nom posé dans .env"
    done
  fi
  if [ -n "$jeton" ]; then
    local registre
    registre=$(valeur_env REGISTRE | cut -d/ -f1)
    registre=${registre:-ghcr.io}
    [ -n "$utilisateur" ] || {
      echo "KO : un jeton de registre est arrivé sans son nom de porteur." >&2
      echo "     L'entrée standard attend deux lignes : le nom, puis le jeton." >&2
      exit 2
    }
    printf '%s' "$jeton" |
      docker login "$registre" -u "$utilisateur" --password-stdin >/dev/null
    jeton=""
    # Le ménage est posé UNE fois, en bas du fichier, sur EXIT. Ici on dit
    # seulement de quoi se déconnecter : deux `trap … EXIT` dans un même script
    # ne cohabitent pas — le second remplace le premier, en silence, et c'est
    # ainsi qu'on perd soit la déconnexion, soit l'effacement de la copie.
    REGISTRE_CONNECTE="$registre"
  fi
  compose pull --quiet

  # `up` remplace les conteneurs de l'API et du site AVANT d'attendre le dump : s'il échouait là, plus
  # rien ne serait servi. Un premier dump, seul, dit d'abord si la mise à jour peut commencer.
  echo "▶ dump de la base, avant de toucher aux services"
  if ! compose run --rm -T avant-migration; then
    echo "KO : la base n'a pas pu être gardée — rien n'a migré, la version en service reste servie." >&2
    exit 1
  fi

  demarrer

  # Le Caddyfile est MONTÉ, pas copié dans une image : `up -d` ne recrée pas
  # Caddy quand seul son contenu change, et Caddy garde l'ancien en mémoire.
  # Campagne du 21 octobre 2026 (ANO-027) : la CSP et X-Frame-Options étaient
  # au dépôt depuis 0.2.50, et absentes du staging. On recharge, sans coupure ;
  # un Caddyfile invalide est refusé par Caddy, qui garde l'ancien.
  echo "▶ Caddy relit son Caddyfile"
  if ! compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
    echo "KO : Caddy refuse le Caddyfile du dépôt — l'ancien reste servi." >&2
    exit 1
  fi

  sonder "$version"

  # La version est en ligne : un corpus vide ou à moitié encodé se dit, sans
  # faire échouer un déploiement réussi.
  echo "▶ corpus légal"
  corpus etat || echo "KO : l'état du corpus légal n'a pas pu être lu." >&2
}

# Relire, en lecture seule, les pannes qu'un écran a citées par leur référence.
#
# L'écran dit « Une erreur est survenue. (réf. 28AE8D15) » ; la ligne du
# journal porte « [ref 28AE8D15] … » en tête de son message. La transaction est
# en lecture seule (PGOPTIONS) : une faute dans cette requête ne peut rien
# écrire.
#
# La sortie part dans le journal d'une action GitHub, et le dépôt est PUBLIC.
# On n'y met donc que le technique : l'heure, l'endroit du code, la version, la
# plateforme, le message et la pile d'appels — l'un et l'autre avec courriels
# et longues suites de chiffres masqués : une pile JavaScript commence par le
# message de l'erreur, elle le répète tel quel. Jamais le dossier ni la personne.
journal() {
  local refs="${1:?usage : deployer.sh --journal <réf>[,<réf>…]}"
  [[ "$refs" =~ ^[0-9A-F]{8}(,[0-9A-F]{8}){0,19}$ ]] || {
    echo "références invalides : $refs" >&2
    exit 2
  }
  local motif
  motif="^\\[ref (${refs//,/|})\\] "
  compose exec -T -e PGOPTIONS='-c default_transaction_read_only=on' postgres \
    psql -X -q -U postgres -d malica -v ON_ERROR_STOP=1 -P pager=off -x -c "
      select to_char(at at time zone 'Africa/Tunis', 'YYYY-MM-DD HH24:MI:SS') as heure,
             ou, version, plateforme,
             left(regexp_replace(regexp_replace(message,
               '[^[:space:]@]+@[^[:space:]@]+', '«courriel»', 'g'),
               '[0-9]{6,}', '«nombre»', 'g'), 1200) as message,
             left(regexp_replace(regexp_replace(coalesce(pile, ''),
               '[^[:space:]@]+@[^[:space:]@]+', '«courriel»', 'g'),
               '[0-9]{6,}', '«nombre»', 'g'), 4000) as pile
        from audit.journal_client
       where message ~ '$motif'
       order by at"
}

# Relire, en lecture seule, les lectures de pièces qui ont échoué récemment.
#
# 21 novembre 2026 : une note d'honoraires dite « illisible » au pilote se
# lisait parfaitement hors de lui ; la cause est le motif du travail échoué
# (`fabrique.travail_faits`), que seul le pilote garde. Mêmes règles que
# `journal` : transaction en lecture seule, sortie technique seulement, motif
# masqué (courriels, longues suites de chiffres), ni dossier ni personne — la
# pièce n'est nommée que par son identifiant.
lectures() {
  local jours="${1:?usage : deployer.sh --lectures <jours>}"
  [[ "$jours" =~ ^[1-7]$ ]] || {
    echo "nombre de jours invalide : $jours" >&2
    exit 2
  }
  compose exec -T -e PGOPTIONS='-c default_transaction_read_only=on' postgres \
    psql -X -q -U postgres -d malica -v ON_ERROR_STOP=1 -P pager=off -x -c "
      select to_char(f.inscrit_le at time zone 'Africa/Tunis', 'YYYY-MM-DD HH24:MI:SS') as heure,
             t.piece_id as piece, f.nature as fait, f.tentative,
             left(regexp_replace(regexp_replace(f.motif,
               '[^[:space:]@]+@[^[:space:]@]+', '«courriel»', 'g'),
               '[0-9]{6,}', '«nombre»', 'g'), 1500) as motif
        from fabrique.travail_faits f
        join fabrique.travaux t on t.tenant_id = f.tenant_id and t.id = f.travail_id
       where f.nature not in ('pris', 'termine')
         and f.inscrit_le > now() - interval '$jours days'
       order by f.inscrit_le desc
       limit 60"
}

# Le corpus légal : le compter, le charger, l'encoder.
#
# Un serveur neuf, ou remis à zéro, a un corpus VIDE : le droit n'est pas dans
# les migrations mais dans l'archive du dépôt, et ses empreintes se paient. Le
# déploiement ne faisait ni l'un ni l'autre et ne le disait pas : le conseil
# n'avait alors rien à citer.
#
#   etat               lecture seule : ce que la base porte, ce qui manque, le coût
#   charger            l'archive, dans une base sans corpus (refus sinon)
#   encoder <plafond>  l'appel PAYANT, arrêté au plafond (devise du tarif) ;
#                      reprenable : une relance ne repaie rien
#   etalonner          lecture seule : le seuil de pertinence que mesure l'encodeur
#                      en vigueur, à régler ensuite dans la tour
corpus() {
  local geste="${1:?usage : deployer.sh --corpus etat|charger|encoder <plafond>|etalonner}"
  [[ "$geste" =~ ^(etat|charger|etalonner|encoder\ [1-9][0-9]?)$ ]] || {
    echo "geste inconnu sur le corpus : $geste" >&2
    exit 2
  }
  exiger_env
  case "$geste" in
  etat)
    # La transaction est en lecture seule, comme pour `journal`.
    compose run --rm --no-deps -T -e PGOPTIONS='-c default_transaction_read_only=on' migrer \
      node --experimental-strip-types db/corpus/vectoriser.mjs --etat
    ;;
  charger)
    verrouiller
    # L'archive n'est pas dans l'image : elle est lue dans le dépôt déposé.
    compose run --rm --no-deps -T -v "$DEPOT/docs/Base de connaissance:/srv/docs/Base de connaissance:ro" \
      migrer node db/corpus/charger-depuis-l-archive.mjs
    ;;
  etalonner)
    # Dix-sept questions encodées, une fraction de centime ; la base reste en lecture seule.
    compose run --rm --no-deps -T -e PGOPTIONS='-c default_transaction_read_only=on' migrer \
      node --experimental-strip-types db/corpus/etalonner.mjs
    ;;
  *)
    verrouiller
    # Aucune clé : l'encodeur s'appelle avec le jeton de la machine.
    compose run --rm --no-deps -T migrer \
      node --experimental-strip-types db/corpus/vectoriser.mjs --plafond "${geste#encoder }"
    ;;
  esac
}

# Remettre le PILOTE (ou le staging, avec sa propre phrase) à zéro : une base
# vide comme neuve, comptes compris.
#
# 9 décembre 2026, décision du dirigeant : tout le pilote repart de rien. Il
# n'existait aucun outil pour le faire, et le serveur n'est joignable que par
# deployer.yml et cette porte. Ce que fait ce geste, dans l'ordre, et rien
# d'autre :
#
#   1. refuse hors du pilote — le .env doit porter MALICA_ENVIRONNEMENT=pilote,
#      posé par deployer.yml à chaque déploiement du pilote (voir principal) ;
#   2. un pg_dump dans le dossier des sauvegardes (sauvegarder.sh, mode
#      `avant-remise-a-zero`) : un nom que la rotation ne touche jamais, et
#      que la sauvegarde suivante emporte hors site avec le reste du dossier ;
#   3. arrête l'API — la fabrique (la file `fabrique.travaux`) tourne dans
#      son processus — et le site ;
#   4. supprime la base et la recrée vide, puis rejoue db/migrer.mjs par le
#      même service `migrer` que le déploiement ;
#   5. vide les pièces téléversées (et les photos de profil) et la file
#      d'attente du journal : sans quoi des traces d'avant seraient rejouées
#      dans la base neuve ;
#   6. relance les services et vérifie la sonde profonde.
#
# Ce qu'il GARDE : le .env (secrets, domaine, OCR), les certificats de Caddy,
# les images, les sauvegardes locales et hors site. L'instantané du disque de
# la machine est pris AVANT, par deployer.yml, et c'est le vrai filet : ce
# script ne le voit pas.
#
# La confirmation est revérifiée ici, comme la porte l'a fait : ce script se
# lance aussi à la main.
remise_a_zero() {
  local confirmation="${1:-}"
  local attendu
  if [ "$confirmation" = "$CONFIRMATION_REMISE_A_ZERO" ]; then
    attendu=pilote
  elif [ "$confirmation" = "$CONFIRMATION_REMISE_A_ZERO_STAGING" ]; then
    attendu=staging
  else
    echo "refusé : la remise à zéro exige la confirmation exacte" >&2
    exit 2
  fi
  exiger_env
  local environnement
  environnement=$(valeur_env MALICA_ENVIRONNEMENT)
  [ "$environnement" = "$attendu" ] || {
    echo "refusé : ce serveur n'est pas le $attendu (MALICA_ENVIRONNEMENT=${environnement:-absent} dans $ENV)." >&2
    echo "     Rien n'est effacé. Sur le $attendu, la valeur est posée par deployer.yml ;" >&2
    echo "     si elle manque, redéployer le $attendu (deux fois si la version d'avant" >&2
    echo "     ne connaissait pas MALICA_ENVIRONNEMENT : c'est elle qui lit l'entrée)." >&2
    exit 4
  }
  verrouiller

  echo "▶ remise à zéro du $attendu ($(valeur_env DOMAINE)), version $(valeur_env VERSION)"

  echo "▶ sauvegarde de la base avant effacement"
  compose exec -T sauvegarde sauvegarder.sh avant-remise-a-zero

  # La base neuve reprendra l'encodage et la collation de celle qu'elle
  # remplace : une base qui trierait autrement ne serait plus le même pilote.
  # Lus AVANT tout arrêt : si la lecture échoue, rien n'a encore bougé.
  local reglages
  reglages=$(compose exec -T postgres psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
    "select format('encoding %L lc_collate %L lc_ctype %L', pg_encoding_to_char(encoding), datcollate, datctype)
       from pg_database where datname = 'malica'")
  [ -n "$reglages" ] || {
    echo "KO : la base malica est introuvable — rien n'est supprimé." >&2
    exit 1
  }

  echo "▶ arrêt de l'API (et de sa fabrique) et du site"
  compose stop api web

  echo "▶ base supprimée, puis recréée vide"
  compose exec -T postgres psql -X -q -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "drop database malica with (force)" \
    -c "create database malica template template0 $reglages"

  echo "▶ pièces téléversées et file d'attente du journal vidées"
  # Par le conteneur de l'API : les fichiers sont à SON uid (provisionner.sh),
  # et l'utilisateur malica ne peut pas les effacer. Les dossiers montés
  # restent, avec leurs droits ; seul leur contenu part.
  compose run --rm --no-deps -T --entrypoint sh api -c \
    'find /pieces /journal -mindepth 1 -delete && test -z "$(find /pieces /journal -mindepth 1 -print -quit)"'

  echo "▶ migrations sur la base neuve"
  if ! compose run --rm -T migrer; then
    echo "KO : les migrations ont échoué sur la base neuve." >&2
    exit 1
  fi

  demarrer
  sonder "$(valeur_env VERSION)"

  echo "▶ comptes dans la base neuve : $(compose exec -T postgres psql -X -qAt -U postgres -d malica -c 'select count(*) from auth.users')"
  echo "OK  $attendu remis à zéro"
}

# ================================== LE SCRIPT NE SE LIT PAS PENDANT QU'IL CHANGE
#
# `deployer` fait un `git checkout` du dépôt — et ce script EST dans le dépôt.
# Bash lit un script par morceaux, au fil de l'exécution : réécrire le fichier
# sous ses pieds lui fait reprendre la lecture à un décalage devenu faux, et il
# exécute une ligne coupée en deux. Le symptôme serait une erreur de syntaxe
# surgie au milieu d'un déploiement qui marchait la veille, sur une machine où
# le fichier est juste.
#
# Rien ne l'a encore déclenché : il faut que la version déployée modifie ce
# fichier, ce qui est arrivé deux fois aujourd'hui sans dégât — l'amorçage à la
# main avait mis le script à jour AVANT que la CI ne le lance.
#
# On se recopie donc hors du dépôt, une fois, et on se relance depuis la copie.
# `MALICA_DEPLOYEUR_FIGE` coupe la récursion.
if [ -z "${MALICA_DEPLOYEUR_FIGE:-}" ] && [ "${0#"$DEPOT"}" != "$0" ]; then
  copie=$(mktemp "$RACINE/.deployeur.XXXXXX.sh")
  cp "$0" "$copie"
  chmod +x "$copie"
  # La copie s'efface elle-même : un `trap` ici ne courrait pas, `exec`
  # remplace le processus.
  MALICA_DEPLOYEUR_FIGE=1 MALICA_DEPLOYEUR_COPIE="$copie" exec "$copie" "$@"
fi

# ======================================================= UN SEUL MÉNAGE, SUR EXIT
#
# Deux `trap … EXIT` dans un même script ne cohabitent pas : le second remplace
# le premier, sans un mot. Tout ce qui doit partir à la fin part donc d'ici.
#
# Et sur EXIT, pas sur RETURN : ce script meurt par `exit 1` dès qu'une étape
# échoue, et un `trap RETURN` ne court pas sur un `exit`. Le jeton serait resté
# dans ~/.docker/config.json exactement dans le cas où cela compte — le
# déploiement raté, celui qu'on laisse en l'état pour aller voir.
menage() {
  [ -z "${REGISTRE_CONNECTE:-}" ] || docker logout "$REGISTRE_CONNECTE" >/dev/null 2>&1 || true
  [ -z "${PAQUET_RECU:-}" ] || rm -f "$PAQUET_RECU"
  [ -z "${MALICA_DEPLOYEUR_COPIE:-}" ] || rm -f "$MALICA_DEPLOYEUR_COPIE"
}
trap menage EXIT

if [ "${1:-}" = "--deposer" ]; then
  shift
  deposer "$@"
elif [ "${1:-}" = "--journal" ]; then
  shift
  journal "$@"
elif [ "${1:-}" = "--lectures" ]; then
  shift
  lectures "$@"
elif [ "${1:-}" = "--corpus" ]; then
  shift
  corpus "$@"
elif [ "${1:-}" = "--remise-a-zero" ]; then
  shift
  remise_a_zero "$@"
else
  principal "$@"
fi
exit $?
