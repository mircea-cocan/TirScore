#!/usr/bin/env bash
#
# Installation de TirScore sur une machine Linux — PC de club ou Raspberry Pi (§7 et §8 du document
# technique). À lancer depuis une copie du dépôt :
#
#   sudo deploy/installer.sh [options]
#
# Le script n'automatise que ce que décrit deploy/README.md : chaque étape y a son équivalent
# manuel. Il est idempotent — relancé, il met à jour les artefacts sans toucher ni à la base ni à
# la configuration déjà écrite.

set -euo pipefail

# --- Valeurs par défaut ------------------------------------------------------------------------

RACINE=/opt/tirscore
DONNEES=/srv/tirscore/data
CONFIG=/etc/tirscore
UTILISATEUR=tirscore
PORT=443
NOM=tirscore.local
CONSTRUIRE=auto # auto | oui | non
SERVICE=oui
PAQUETS=oui
TLS=oui
JEU_DEMO=non
NOM_MACHINE=non
FORCER_CONFIG=non
DESINSTALLER=non
PURGER=non

SOURCE=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

# --- Sorties -----------------------------------------------------------------------------------

journal() { printf '\033[1;34m▸\033[0m %s\n' "$*"; }
avertir() { printf '\033[1;33m!\033[0m %s\n' "$*" >&2; }
echouer() {
  printf '\033[1;31m✗\033[0m %s\n' "$*" >&2
  exit 1
}

aide() {
  cat <<'TEXTE'
Installation de TirScore (Linux, Raspberry Pi).

Usage : sudo deploy/installer.sh [options]

  --racine CHEMIN         Dossier d'installation           (défaut /opt/tirscore)
  --donnees CHEMIN        Dossier de la base SQLite        (défaut /srv/tirscore/data)
  --config CHEMIN         Dossier de configuration et de certificats (défaut /etc/tirscore)
  --utilisateur NOM       Compte système du service        (défaut tirscore)
  --port NUMERO           Port d'écoute                    (défaut 443)
  --nom NOM               Nom mDNS servi aux téléphones    (défaut tirscore.local)

  --construire            Force le build depuis les sources, même si dist/ existe
  --sans-construire       Refuse de construire : exige des artefacts déjà présents
  --sans-tls              N'émet aucun certificat (démarrage en HTTP, PWA hors-ligne inactive)
  --sans-service          N'installe pas l'unité systemd
  --sans-paquets          N'installe aucun paquet système (avahi, sqlite3)
  --jeu-demo              Insère le jeu de démonstration après les migrations
  --definir-nom-machine   Renomme la machine pour que <nom>.local soit publié en mDNS
  --forcer-config         Réécrit le fichier d'environnement même s'il existe

  --desinstaller          Retire le service et les artefacts (conserve base et configuration)
  --purger                Avec --desinstaller : supprime aussi la base, les certificats, le compte
  -h, --aide              Affiche ce message
TEXTE
}

# --- Options -----------------------------------------------------------------------------------

while [[ $# -gt 0 ]]; do
  case "$1" in
    --racine) RACINE=$2 && shift 2 ;;
    --donnees) DONNEES=$2 && shift 2 ;;
    --config) CONFIG=$2 && shift 2 ;;
    --utilisateur) UTILISATEUR=$2 && shift 2 ;;
    --port) PORT=$2 && shift 2 ;;
    --nom) NOM=$2 && shift 2 ;;
    --construire) CONSTRUIRE=oui && shift ;;
    --sans-construire) CONSTRUIRE=non && shift ;;
    --sans-tls) TLS=non && shift ;;
    --sans-service) SERVICE=non && shift ;;
    --sans-paquets) PAQUETS=non && shift ;;
    --jeu-demo) JEU_DEMO=oui && shift ;;
    --definir-nom-machine) NOM_MACHINE=oui && shift ;;
    --forcer-config) FORCER_CONFIG=oui && shift ;;
    --desinstaller) DESINSTALLER=oui && shift ;;
    --purger) PURGER=oui && shift ;;
    -h | --aide | --help)
      aide
      exit 0
      ;;
    *) echouer "Option inconnue : $1 (voir --aide)" ;;
  esac
done

BASE="$DONNEES/tirscore.sqlite"
CERTS="$CONFIG/certs"
CAROOT="$CONFIG/mkcert"
FICHIER_ENV="$CONFIG/tirscore.env"
UNITE=/etc/systemd/system/tirscore.service
# Nom court : le certificat et le service parlent du nom complet, hostnamectl du nom court.
NOM_COURT=${NOM%%.*}

[[ $(id -u) -eq 0 ]] || echouer "À lancer avec sudo : sudo deploy/installer.sh"

# Le script efface et remplace des dossiers entiers : refuser tout chemin qui ferait des dégâts.
for chemin in "$RACINE" "$DONNEES" "$CONFIG"; do
  [[ $chemin == /* ]] || echouer "Chemin non absolu : $chemin"
  [[ $(tr -cd '/' <<<"${chemin%/}" | wc -c) -ge 2 ]] ||
    echouer "Chemin trop proche de la racine, refusé : $chemin"
done

# --- Désinstallation ---------------------------------------------------------------------------

if [[ $DESINSTALLER == oui ]]; then
  journal "Arrêt du service"
  systemctl disable --now tirscore 2>/dev/null || true
  rm -f "$UNITE"
  systemctl daemon-reload 2>/dev/null || true

  journal "Suppression des artefacts ($RACINE)"
  rm -rf "$RACINE"

  if [[ $PURGER == oui ]]; then
    avertir "Purge demandée : $DONNEES (la base et tous les résultats), $CONFIG (certificats)
et le compte $UTILISATEUR vont être supprimés. Cette suppression est définitive."
    if [[ -t 0 ]]; then
      read -r -p "Confirmer en tapant « purger » : " reponse
      [[ $reponse == purger ]] || echouer "Purge annulée."
    fi
    rm -rf "$DONNEES" "$CONFIG"
    userdel "$UTILISATEUR" 2>/dev/null || true
  else
    journal "Base conservée dans $DONNEES, configuration dans $CONFIG."
  fi
  journal "Désinstallation terminée."
  exit 0
fi

# --- Vérifications préalables ------------------------------------------------------------------

[[ -f "$SOURCE/package.json" ]] || echouer "Sources introuvables : $SOURCE ne ressemble pas au dépôt TirScore."
grep -q '"name": "tirscore"' "$SOURCE/package.json" ||
  echouer "$SOURCE/package.json n'est pas celui de TirScore."

# Installer par-dessus ses propres sources reviendrait à s'effacer en cours de route, et
# `npm ci --omit=dev` y retirerait de quoi reconstruire.
[[ $SOURCE != "$RACINE" ]] ||
  echouer "Sources et destination confondues ($RACINE). Lancer le script depuis une copie séparée
du dépôt, ou choisir une autre --racine."

case "$(uname -m)" in
  x86_64 | aarch64 | arm64) ;;
  armv6l | armv7l)
    echouer "Système 32 bits détecté. better-sqlite3 ne fournit pas de binaire pré-construit pour
cette architecture : installer Raspberry Pi OS 64 bits (ARM64), comme prévu au §7."
    ;;
  *) avertir "Architecture $(uname -m) non testée : better-sqlite3 devra peut-être se compiler." ;;
esac

command -v node >/dev/null || echouer "Node.js absent. Voir deploy/README.md, § « Node.js 22 »."
MAJEURE_NODE=$(node -p 'process.versions.node.split(".")[0]')
((MAJEURE_NODE >= 22)) || echouer "Node.js $MAJEURE_NODE trop ancien : la version 22 est le minimum
(package.json, champ engines). Le paquet « nodejs » de Debian et de Raspberry Pi OS est souvent en
retard — voir deploy/README.md, § « Node.js 22 »."

CHEMIN_NODE=$(command -v node)
case "$CHEMIN_NODE" in
  /home/* | /root/*)
    avertir "node se trouve dans $CHEMIN_NODE. L'unité systemd durcit le service avec
ProtectHome=true : le compte $UTILISATEUR ne pourra pas le lire. Installer Node.js hors des
dossiers personnels (paquet système, ou /usr/local) avant d'activer le service."
    ;;
esac

command -v npm >/dev/null || echouer "npm absent (fourni avec Node.js)."

# --- Paquets système ---------------------------------------------------------------------------

if [[ $PAQUETS == oui ]] && command -v apt-get >/dev/null; then
  MANQUANTS=()
  # avahi publie <nom>.local, libnss-mdns permet à la machine elle-même de le résoudre (§8).
  command -v avahi-daemon >/dev/null || MANQUANTS+=(avahi-daemon libnss-mdns)
  # sqlite3 sert aux sauvegardes cohérentes en mode WAL.
  command -v sqlite3 >/dev/null || MANQUANTS+=(sqlite3)
  if ((${#MANQUANTS[@]} > 0)); then
    journal "Installation des paquets : ${MANQUANTS[*]}"
    apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y "${MANQUANTS[@]}"
  fi
elif [[ $PAQUETS == oui ]]; then
  avertir "apt-get absent : installer manuellement avahi (mDNS) et sqlite3 (sauvegardes)."
fi

# --- Construction des artefacts ----------------------------------------------------------------

ARTEFACT_CLIENT="$SOURCE/packages/client/dist/index.html"
ARTEFACT_SERVEUR="$SOURCE/packages/server/dist/index.js"

# Date du fichier le plus récent sous les chemins donnés, en secondes ; vide si aucun fichier.
horodatage_max() {
  find "$@" -type f -printf '%T@\n' 2>/dev/null | sort -n | tail -1
}

# Les artefacts sont-ils plus vieux que les sources dont ils sortent ?
#
# Leur seule présence ne suffit pas : à la mise à jour, « git pull » rafraîchit les sources mais pas
# dist, ignoré par git. Le build serait sauté et l'ancienne application redéployée sans un mot.
# Comparer les dates préserve l'autre usage prévu — déposer des dist construits ailleurs, plus
# récents que les sources recopiées.
#
# La date du build d'un paquet est celle de son dernier fichier produit, pas d'un point d'entrée
# choisi d'avance : « tsc -b » est incrémental et ne réécrit pas un point d'entrée inchangé.
#
# On juge paquet par paquet et l'on retient le build **le plus ancien** : un dist serveur récent
# ne doit pas couvrir un dist client resté d'une autre époque. C'est arrivé — « tsc -b » (lancé par
# npm run check) rafraîchit server/dist sans toucher au client, que seul vite construit, et
# l'interface d'août a été redéployée sur des sources de décembre. La comparaison se fait contre
# toutes les sources, et non celles du seul paquet : le client embarque le code de shared.
artefacts_perimes() {
  local produit sources paquet date
  produit=""
  for paquet in "$SOURCE"/packages/*/; do
    [[ -d $paquet/src ]] || continue
    date=$(horodatage_max "$paquet/dist")
    # Un paquet sans build alors que d'autres en ont : le build est incomplet, donc périmé.
    [[ -n $date ]] || return 0
    if [[ -z $produit ]] || awk -v d="$date" -v p="$produit" 'BEGIN { exit !(d < p) }'; then
      produit=$date
    fi
  done
  [[ -n $produit ]] || return 1
  sources=$(
    {
      horodatage_max "$SOURCE"/packages/*/src
      # Configuration à la racine de chaque paquet : package.json, tsconfig, vite.config.ts.
      find "$SOURCE/packages" -mindepth 2 -maxdepth 2 -type f -printf '%T@\n' 2>/dev/null
      find "$SOURCE" -maxdepth 1 -type f -name '*.json' -printf '%T@\n' 2>/dev/null
    } | sort -n | tail -1
  )
  [[ -n $sources ]] || return 1
  awk -v s="$sources" -v p="$produit" 'BEGIN { exit !(s > p) }'
}

# En liste « && », un test faux renverrait 1 et « set -e » arrêterait le script : d'où le if.
ARTEFACTS_PRESENTS=non
if [[ -f $ARTEFACT_CLIENT && -f $ARTEFACT_SERVEUR ]]; then ARTEFACTS_PRESENTS=oui; fi

PERIMES=non
if [[ $ARTEFACTS_PRESENTS == oui ]] && artefacts_perimes; then PERIMES=oui; fi

if [[ $CONSTRUIRE == oui || $ARTEFACTS_PRESENTS == non || $PERIMES == oui ]]; then
  if [[ $CONSTRUIRE == non ]]; then
    # L'opérateur a explicitement refusé de construire : l'avertir, pas lui barrer la route.
    [[ $ARTEFACTS_PRESENTS == oui ]] || echouer "Artefacts absents et --sans-construire demandé.
Construire sur le poste de développement (npm run build) puis recopier packages/*/dist ici."
    avertir "Artefacts plus anciens que les sources, mais --sans-construire demandé : ce sont les
artefacts déjà présents qui seront déployés."
  else
    if [[ $PERIMES == oui ]]; then
      journal "Artefacts plus anciens que les sources : reconstruction"
    fi
    # npm ne doit pas tourner en root dans un dossier appartenant à quelqu'un d'autre : il y
    # laisserait un node_modules illisible pour son propriétaire.
    PROPRIETAIRE=$(stat -c '%U' "$SOURCE")
    journal "Construction depuis les sources (utilisateur $PROPRIETAIRE) — quelques minutes sur un Pi."
    NPM_CI="npm ci --ignore-scripts --no-audit --no-fund"
    if [[ $PROPRIETAIRE == root ]]; then
      (cd "$SOURCE" && $NPM_CI && npm run build)
    else
      sudo -u "$PROPRIETAIRE" bash -lc "cd '$SOURCE' && $NPM_CI && npm run build"
    fi
  fi
fi

[[ -f $ARTEFACT_CLIENT ]] || echouer "Client non construit : $ARTEFACT_CLIENT absent."
[[ -f $ARTEFACT_SERVEUR ]] || echouer "Serveur non construit : $ARTEFACT_SERVEUR absent."

# --- Compte et dossiers ------------------------------------------------------------------------

if ! id -u "$UTILISATEUR" >/dev/null 2>&1; then
  journal "Création du compte système $UTILISATEUR"
  useradd --system --home-dir "$DONNEES" --shell /usr/sbin/nologin "$UTILISATEUR"
fi

journal "Préparation des dossiers"
mkdir -p "$RACINE" "$DONNEES" "$CERTS"
# Le service n'écrit que là : la base et ses fichiers WAL.
chown -R "$UTILISATEUR:$UTILISATEUR" "$DONNEES"

# --- Copie des artefacts -----------------------------------------------------------------------

# Ce que le Pi doit recevoir, et rien de plus : pas de sources, pas de node_modules, pas de tests.
# package-lock.json et les quatre package.json sont indispensables — `npm ci` refuse de tourner sans
# le verrou, et l'espace de travail « client » doit exister même si seul son dist sert.
ARTEFACTS=(
  package.json
  package-lock.json
  packages/shared/package.json
  packages/shared/dist
  packages/noyau/package.json
  packages/noyau/dist
  packages/noyau/drizzle
  packages/server/package.json
  packages/server/dist
  packages/client/package.json
  packages/client/dist
  deploy
  README.md
)

journal "Copie des artefacts vers $RACINE"
for artefact in "${ARTEFACTS[@]}"; do
  origine="$SOURCE/$artefact"
  [[ -e $origine ]] || echouer "Artefact manquant : $artefact"
  destination="$RACINE/$artefact"
  mkdir -p "$(dirname "$destination")"
  if [[ -d $origine ]]; then
    # Remplacement complet : un fichier retiré d'un build ne doit pas survivre au déploiement.
    rm -rf "$destination"
  fi
  cp -a "$origine" "$destination"
done

journal "Installation des dépendances de production"
# Seules les dépendances d'exécution : le Pi n'a ni à compiler ni à tester.
#
# --ignore-scripts : better-sqlite3 porte un binding.gyp sans script d'installation, ce qui pousse
# npm à synthétiser un `node-gyp rebuild` — soit une chaîne de compilation C++ complète à installer
# et de longues minutes de compilation sur un Pi. Le paquet livre pourtant ses binaires
# pré-construits (linux-x64, linux-arm64, win32-x64…), chargés directement au require. Aucune autre
# dépendance d'exécution du projet n'a de script d'installation.
(cd "$RACINE" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
chown -R root:root "$RACINE"

# --- Configuration -----------------------------------------------------------------------------

if [[ -f $FICHIER_ENV && $FORCER_CONFIG == non ]]; then
  journal "Configuration existante conservée ($FICHIER_ENV) — --forcer-config pour la réécrire."
else
  journal "Écriture de la configuration ($FICHIER_ENV)"
  cat >"$FICHIER_ENV" <<CONFIGURATION
# Configuration du service TirScore, lue par systemd (EnvironmentFile).
# Toutes les variables sont validées au démarrage — packages/server/src/env.ts.
NODE_ENV=production
HOST=0.0.0.0
PORT=$PORT
# Sur un Pi : sur SSD, jamais sur la carte SD, que les écritures usent (§7).
DATABASE_FILE=$BASE
STATIC_DIR=$RACINE/packages/client/dist
# Certificat émis pour le nom $NOM, jamais pour une IP (§8).
TLS_KEY_FILE=$CERTS/$NOM-key.pem
TLS_CERT_FILE=$CERTS/$NOM.pem
LOG_LEVEL=info
CONFIGURATION
  chmod 644 "$FICHIER_ENV"
fi

# --- Certificat local --------------------------------------------------------------------------

if [[ $TLS == oui ]]; then
  if ! command -v mkcert >/dev/null; then
    avertir "mkcert absent : aucun certificat émis, le serveur démarrera en HTTP et les fonctions
PWA hors-ligne resteront inactives (§8). Installer mkcert puis relancer ce script."
  elif [[ -f "$CERTS/$NOM.pem" && -f "$CERTS/$NOM-key.pem" ]]; then
    journal "Certificat déjà présent pour $NOM — conservé."
  else
    journal "Émission du certificat pour $NOM"
    # CAROOT fixé : l'autorité locale reste au même endroit d'une réinstallation à l'autre, sinon
    # tous les téléphones devraient réinstaller un nouveau certificat racine.
    export CAROOT
    mkdir -p "$CAROOT"
    mkcert -install || avertir "mkcert -install a échoué (magasin système) : sans effet sur
l'émission du certificat, dont seuls les téléphones ont besoin."
    mkcert -cert-file "$CERTS/$NOM.pem" -key-file "$CERTS/$NOM-key.pem" "$NOM" localhost
  fi

  if [[ -f "$CAROOT/rootCA.pem" ]]; then
    # Publié avec le client : chaque téléphone le récupère sur https://<nom>/rootCA.pem une fois
    # l'avertissement du navigateur accepté. Seul le certificat public part ; la clé reste ici.
    cp "$CAROOT/rootCA.pem" "$RACINE/packages/client/dist/rootCA.pem"
    chmod 644 "$RACINE/packages/client/dist/rootCA.pem"
  fi

  chown -R "$UTILISATEUR:$UTILISATEUR" "$CERTS"
  chmod 640 "$CERTS"/*-key.pem 2>/dev/null || true
fi

# --- Base --------------------------------------------------------------------------------------

journal "Application des migrations sur $BASE"
sudo -u "$UTILISATEUR" env DATABASE_FILE="$BASE" \
  "$CHEMIN_NODE" "$RACINE/packages/server/dist/db/migrate.js"

if [[ $JEU_DEMO == oui ]]; then
  journal "Insertion du jeu de démonstration"
  sudo -u "$UTILISATEUR" env DATABASE_FILE="$BASE" \
    "$CHEMIN_NODE" "$RACINE/packages/server/dist/db/seed.js"
fi

# --- Nom de la machine (mDNS) ------------------------------------------------------------------

# Avahi publie <nom d'hôte>.local : pour que les téléphones joignent https://$NOM, la machine doit
# porter le nom court correspondant (§8).
if [[ $(hostname) != "$NOM_COURT" ]]; then
  if [[ $NOM_MACHINE == oui ]]; then
    journal "Renommage de la machine en $NOM_COURT"
    hostnamectl set-hostname "$NOM_COURT"
    # /etc/hosts doit suivre, sinon sudo se plaint à chaque appel.
    grep -q "127.0.1.1[[:space:]]\+$NOM_COURT" /etc/hosts ||
      printf '127.0.1.1\t%s\n' "$NOM_COURT" >>/etc/hosts
  else
    avertir "La machine s'appelle « $(hostname) » : les téléphones la joindront sur
https://$(hostname).local, pas sur https://$NOM. Relancer avec --definir-nom-machine, ou passer
--nom $(hostname).local."
  fi
fi

# --- Adresse finale ------------------------------------------------------------------------------

if [[ -f "$CERTS/$NOM.pem" ]]; then SCHEMA=https; else SCHEMA=http; fi
if [[ $PORT == 443 || $PORT == 80 ]]; then SUFFIXE_PORT=; else SUFFIXE_PORT=":$PORT"; fi
ADRESSE="$SCHEMA://$NOM$SUFFIXE_PORT"

# --- Service systemd ---------------------------------------------------------------------------

if [[ $SERVICE == oui ]]; then
  journal "Installation du service systemd"
  # L'unité versionnée décrit l'installation par défaut ; on y reporte les chemins retenus.
  sed -e "s|/srv/tirscore/data|$DONNEES|g" \
    -e "s|/opt/tirscore|$RACINE|g" \
    -e "s|/etc/tirscore|$CONFIG|g" \
    -e "s|^User=tirscore$|User=$UTILISATEUR|" \
    -e "s|^Group=tirscore$|Group=$UTILISATEUR|" \
    -e "s|/usr/bin/node|$CHEMIN_NODE|" \
    "$RACINE/deploy/tirscore.service" >"$UNITE"

  systemctl daemon-reload
  systemctl enable --now tirscore
  systemctl restart tirscore

  # --- Pare-feu ---
  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
    journal "Ouverture du port $PORT (ufw)"
    ufw allow "$PORT/tcp" >/dev/null
    ufw allow 5353/udp >/dev/null # mDNS
  fi

  # --- Vérification ---
  journal "Vérification de la sonde de santé"
  sante=""
  for _ in 1 2 3 4 5; do
    sante=$(curl -sk --max-time 3 "$SCHEMA://127.0.0.1:$PORT/api/sante" || true)
    # `[[ … ]] && break` sortirait du script sous set -e au tour où la sonde ne répond pas encore.
    if [[ -n $sante ]]; then break; fi
    sleep 1
  done
  if [[ $sante == *'"ok"'* ]]; then
    journal "Service en marche : $sante"
  else
    avertir "Sonde de santé sans réponse. Diagnostic : journalctl -u tirscore -n 50 --no-pager"
  fi
fi

# --- Résumé ------------------------------------------------------------------------------------

cat <<RESUME

  TirScore installé.

  Adresse          $ADRESSE
  Artefacts        $RACINE
  Base             $BASE
  Configuration    $FICHIER_ENV
  Journaux         journalctl -u tirscore -f
  Sauvegarde       voir deploy/README.md, § « Sauvegarde »
RESUME

if [[ -f "$CAROOT/rootCA.pem" ]]; then
  cat <<CA

  Reste à faire, une fois par téléphone : installer le certificat racine. Il se télécharge sur
  $ADRESSE/rootCA.pem (accepter l'avertissement du navigateur), ou se copie depuis
  $CAROOT/rootCA.pem. Sans lui, la PWA ne s'installe pas et la saisie hors-ligne
  reste inactive (§8).
CA
fi

if [[ $SCHEMA == http ]]; then
  cat <<HTTP

  Attention : aucun certificat, le serveur écoute en HTTP. L'application fonctionne, mais la PWA
  ne s'installe pas et la saisie ne survit pas à une coupure réseau (§8).
HTTP
fi

echo
