# Installation et déploiement

Mise en œuvre des §7 et §8 du document technique. Rien ici n'est requis pour développer : le
développement tourne intégralement sur le poste de travail (`npm run dev`, voir le
[README](../README.md)).

Trois cibles sont prévues, avec la même application et le même modèle de service :

| Cible | Script | Service | Usage visé |
|---|---|---|---|
| Raspberry Pi 5 (Raspberry Pi OS 64 bits) | [`installer.sh`](installer.sh) | systemd | Le pas de tir : le Pi est le réseau à lui seul |
| PC Linux | [`installer.sh`](installer.sh) | systemd | Une machine qui vit au club |
| PC Windows | [`installer.ps1`](installer.ps1) | tâche planifiée au démarrage | Le PC existant du club |

> Ces procédures n'ont pas encore été exécutées sur une machine de club réelle — elles sont écrites
> d'après le document technique et restent à valider lors du premier déploiement (étape 6 du
> découpage, §10). Les scripts s'arrêtent au premier problème et affichent la commande de
> diagnostic correspondante.

---

## 1. Principe

Un seul processus sert l'API, le moteur de score **et** les fichiers statiques du client : il n'y a
qu'une chose à lancer, à surveiller et à redémarrer.

```
poste de développement                machine du club
──────────────────────                ───────────────
npm run build      ── copie ──▶       <racine>/packages/server/dist    (serveur)
                                      <racine>/packages/client/dist    (client, statique)
                                      <données>/tirscore.sqlite        (base, sur SSD)
                                      <config>/certs/tirscore.local*   (certificat local)
```

Le client est **construit sur le poste de développement** : la machine cible n'a aucune étape de
build lourde à supporter. Les scripts savent tout de même construire sur place si les artefacts
sont absents — pratique pour une installation directe depuis un `git clone`, au prix de quelques
minutes sur un Pi.

Ce qui part sur la machine et rien d'autre : les trois `package.json`, `package-lock.json`, les
`dist/` de `shared`, `server` et `client`, les migrations Drizzle, et ce dossier `deploy/`. Pas de
sources, pas de tests, pas de `node_modules` — celui-ci se reconstruit sur place, seul moyen
d'obtenir le binaire natif de `better-sqlite3` correspondant à l'architecture cible. Environ 4 Mo
d'artefacts, 85 Mo une fois les dépendances d'exécution installées.

### Pourquoi `--ignore-scripts`

Les scripts installent les dépendances avec `npm ci --omit=dev --ignore-scripts`, et ce n'est pas
un détail de confort. `better-sqlite3` embarque un `binding.gyp` sans script d'installation : npm
en déduit qu'il faut compiler et synthétise un `node-gyp rebuild`. Il faudrait alors une chaîne
C++ complète sur la machine du club — Visual Studio Build Tools sous Windows, de longues minutes de
compilation sur un Pi — alors que le paquet **livre déjà ses binaires pré-construits** pour
`linux-x64`, `linux-arm64`, `win32-x64` et `win32-arm64`, chargés directement à l'exécution.

Aucune autre dépendance d'exécution du projet n'a de script d'installation : ignorer les scripts ne
retire donc rien. Sur une architecture sans binaire pré-construit, faire l'inverse — retirer
`--ignore-scripts` et installer une chaîne de compilation — reste possible.

## 2. Prérequis, communs aux trois cibles

- **Node.js 22 ou plus** (`engines` du `package.json`). Voir le [§8](#8-nodejs-22) si le paquet
  système est en retard — c'est le cas sur Raspberry Pi OS.
- **Système 64 bits.** `better-sqlite3` ne publie de binaires pré-construits que pour `linux-x64`,
  `linux-arm64`, `win32-x64` et `win32-arm64` ; en 32 bits il faudrait le compiler. Raspberry Pi OS
  **64 bits** est donc obligatoire.
- **Accès réseau pendant l'installation seulement**, le temps du `npm ci`. Ensuite la machine peut
  vivre coupée d'Internet, ce qui est le cas nominal au pas de tir.
- **Aucun compilateur** : ni `build-essential`, ni Visual Studio Build Tools, ni Python. Voir
  [§1](#pourquoi---ignore-scripts).
- **`mkcert`**, pour émettre le certificat local. Sans lui l'application fonctionne, mais en HTTP :
  la PWA ne s'installe pas et la saisie ne survit pas à une coupure réseau (§8).
- **Un nom, pas une adresse.** Les téléphones joignent toujours `https://tirscore.local`. La
  machine doit donc s'appeler `tirscore` et publier son nom en mDNS.

## 3. Installation — Raspberry Pi et PC Linux

Depuis une copie du dépôt sur la machine cible (`git clone`, `scp`, clé USB) :

```bash
sudo bash deploy/installer.sh
```

Le projet se développe sous Windows, qui n'enregistre pas le bit exécutable : d'où le `bash`
explicite. Après un `chmod +x deploy/installer.sh`, `sudo deploy/installer.sh` fonctionne aussi.

Le script enchaîne, en s'arrêtant au premier problème :

1. vérifications — droits, architecture, version de Node, emplacement de `node` ;
2. paquets système manquants : `avahi-daemon` et `libnss-mdns` (mDNS), `sqlite3` (sauvegardes) ;
3. build des artefacts s'ils sont absents ;
4. création du compte système `tirscore` et des dossiers ;
5. copie des artefacts dans `/opt/tirscore`, puis `npm ci --omit=dev` ;
6. écriture de `/etc/tirscore/tirscore.env` (conservé tel quel s'il existe déjà) ;
7. émission du certificat `tirscore.local` et publication du certificat racine ;
8. migrations de la base ;
9. installation et démarrage de l'unité systemd, ouverture du port dans `ufw` s'il est actif ;
10. appel de `/api/sante` pour vérifier que le service répond.

### Options utiles

```bash
sudo bash deploy/installer.sh --aide              # la liste complète
sudo bash deploy/installer.sh --jeu-demo          # avec le jeu de démonstration
sudo bash deploy/installer.sh --definir-nom-machine   # renomme la machine en « tirscore »
sudo bash deploy/installer.sh --port 8443         # si le port 443 est déjà pris
sudo bash deploy/installer.sh --sans-tls          # HTTP seulement (PWA hors-ligne inactive)
sudo bash deploy/installer.sh --donnees /mnt/ssd/tirscore   # base ailleurs que sur /srv
```

Emplacements par défaut :

| Quoi | Où |
|---|---|
| Artefacts | `/opt/tirscore` |
| Base SQLite | `/srv/tirscore/data/tirscore.sqlite` |
| Configuration | `/etc/tirscore/tirscore.env` |
| Certificats | `/etc/tirscore/certs/`, autorité locale dans `/etc/tirscore/mkcert/` |
| Unité systemd | `/etc/systemd/system/tirscore.service` |

Sur un Pi, **placer la base sur un SSD** (`--donnees /mnt/ssd/tirscore`) : les écritures de base de
données usent les cartes SD et finissent par les faire lâcher (§7).

### Procédure manuelle équivalente

À faire à la main si l'on préfère voir chaque étape. C'est exactement ce que fait le script.

```bash
# 1. Compte et dossiers
sudo useradd --system --home-dir /srv/tirscore --shell /usr/sbin/nologin tirscore
sudo mkdir -p /opt/tirscore /srv/tirscore/data /etc/tirscore/certs
sudo chown -R tirscore:tirscore /srv/tirscore
sudo apt update && sudo apt install -y avahi-daemon libnss-mdns sqlite3

# 2. Artefacts, depuis le poste de développement après `npm run build`
rsync -a --delete packages/shared/dist/  pi@tirscore.local:/opt/tirscore/packages/shared/dist/
rsync -a --delete packages/noyau/dist/   pi@tirscore.local:/opt/tirscore/packages/noyau/dist/
rsync -a --delete packages/server/dist/  pi@tirscore.local:/opt/tirscore/packages/server/dist/
rsync -a --delete packages/client/dist/  pi@tirscore.local:/opt/tirscore/packages/client/dist/
rsync -a packages/noyau/drizzle/         pi@tirscore.local:/opt/tirscore/packages/noyau/drizzle/
rsync -a --relative package.json package-lock.json deploy \
      packages/shared/package.json packages/noyau/package.json \
      packages/server/package.json packages/client/package.json \
      pi@tirscore.local:/opt/tirscore/

# 3. Dépendances d'exécution, sur la machine cible (--ignore-scripts : voir §1)
cd /opt/tirscore && sudo npm ci --omit=dev --ignore-scripts

# 4. Configuration
sudo tee /etc/tirscore/tirscore.env >/dev/null <<'FIN'
NODE_ENV=production
HOST=0.0.0.0
PORT=443
DATABASE_FILE=/srv/tirscore/data/tirscore.sqlite
STATIC_DIR=/opt/tirscore/packages/client/dist
TLS_KEY_FILE=/etc/tirscore/certs/tirscore.local-key.pem
TLS_CERT_FILE=/etc/tirscore/certs/tirscore.local.pem
LOG_LEVEL=info
FIN

# 5. Certificat (voir §6)
export CAROOT=/etc/tirscore/mkcert
sudo -E mkcert -install
sudo -E mkcert -cert-file /etc/tirscore/certs/tirscore.local.pem \
               -key-file  /etc/tirscore/certs/tirscore.local-key.pem tirscore.local localhost
sudo chown -R tirscore:tirscore /etc/tirscore/certs
sudo chmod 640 /etc/tirscore/certs/*-key.pem
sudo cp /etc/tirscore/mkcert/rootCA.pem /opt/tirscore/packages/client/dist/rootCA.pem

# 6. Base
sudo -u tirscore DATABASE_FILE=/srv/tirscore/data/tirscore.sqlite \
  node /opt/tirscore/packages/server/dist/db/migrate.js

# 7. Service
sudo cp /opt/tirscore/deploy/tirscore.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tirscore
systemctl status tirscore
```

Les chemins de l'unité correspondent aux emplacements par défaut : les adapter dans le fichier si
l'installation vit ailleurs. `installer.sh` fait cette substitution automatiquement.

## 4. Installation — PC Windows

Depuis une invite **PowerShell ouverte en administrateur**, à la racine d'une copie du dépôt :

```powershell
.\deploy\installer.ps1
```

Mêmes étapes que sous Linux, à trois différences près :

- **Le service est une tâche planifiée** `TirScore`, déclenchée au démarrage de la machine et
  exécutée par le compte `SYSTEM`. C'est l'équivalent Windows le plus proche d'une unité systemd
  sans rien installer de plus. Elle est configurée sans limite de durée (sinon Windows arrête la
  tâche au bout de trois jours) et se relance en cas d'arrêt anormal.
- **Le lanceur `demarrer-tirscore.cmd`, déposé à la racine d'installation, tient lieu de
  configuration** : il porte les variables d'environnement et redirige la sortie vers un journal.
  L'éditer, puis redémarrer la tâche, remplace l'édition de `tirscore.env`.
- **Le pare-feu** est ouvert pour les profils *privé* et *domaine* uniquement, jamais *public*.

```powershell
Get-Help .\deploy\installer.ps1 -Full     # description et exemples
.\deploy\installer.ps1 -JeuDemo
.\deploy\installer.ps1 -Port 8443         # si le port 443 est déjà pris (IIS…)
.\deploy\installer.ps1 -DefinirNomMachine # renomme le PC en « tirscore » (redémarrage requis)
.\deploy\installer.ps1 -Donnees D:\TirScore\data
```

Emplacements par défaut :

| Quoi | Où |
|---|---|
| Artefacts | `C:\Program Files\TirScore` |
| Base SQLite | `C:\ProgramData\TirScore\data\tirscore.sqlite` |
| Configuration | `C:\Program Files\TirScore\demarrer-tirscore.cmd` |
| Certificats | `C:\ProgramData\TirScore\certs\`, autorité locale dans `…\mkcert\` |
| Journaux | `C:\ProgramData\TirScore\logs\tirscore.log` |

Conduite du service :

```powershell
Start-ScheduledTask -TaskName TirScore
Stop-ScheduledTask  -TaskName TirScore
Get-ScheduledTaskInfo -TaskName TirScore
Get-Content 'C:\ProgramData\TirScore\logs\tirscore.log' -Wait -Tail 20
```

> La tâche planifiée relance le serveur s'il s'arrête anormalement, mais elle est moins stricte que
> `Restart=always` de systemd. Pour une machine Windows qui doit tenir toute une saison sans
> surveillance, un gestionnaire de service dédié (NSSM, WinSW) est une amélioration possible — au
> prix d'une pièce mobile de plus.

### Procédure manuelle équivalente

```powershell
# 1. Artefacts, depuis le poste de développement après « npm run build »
$racine = "$env:ProgramFiles\TirScore"
New-Item -ItemType Directory -Force $racine, "$env:ProgramData\TirScore\data",
                                    "$env:ProgramData\TirScore\certs",
                                    "$env:ProgramData\TirScore\logs" | Out-Null
# copier package.json, package-lock.json, les quatre packages\*\package.json,
# packages\*\dist, packages\noyau\drizzle et deploy dans $racine

# 2. Dépendances d'exécution (--ignore-scripts : voir §1)
Push-Location $racine ; npm ci --omit=dev --ignore-scripts ; Pop-Location

# 3. Certificat (voir §6)
$env:CAROOT = "$env:ProgramData\TirScore\mkcert"
mkcert -install
mkcert -cert-file "$env:ProgramData\TirScore\certs\tirscore.local.pem" `
       -key-file  "$env:ProgramData\TirScore\certs\tirscore.local-key.pem" tirscore.local localhost

# 4. Base
$env:DATABASE_FILE = "$env:ProgramData\TirScore\data\tirscore.sqlite"
node "$racine\packages\server\dist\db\migrate.js"

# 5. Lanceur : un .cmd qui pose les variables d'environnement puis lance node
#    (le plus simple est de laisser installer.ps1 l'écrire)

# 6. Tâche planifiée et pare-feu
Register-ScheduledTask -TaskName TirScore `
  -Action    (New-ScheduledTaskAction -Execute "$racine\demarrer-tirscore.cmd") `
  -Trigger   (New-ScheduledTaskTrigger -AtStartup) `
  -Principal (New-ScheduledTaskPrincipal -UserId SYSTEM -LogonType ServiceAccount -RunLevel Highest) `
  -Settings  (New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero))
New-NetFirewallRule -DisplayName TirScore -Direction Inbound -Action Allow `
  -Protocol TCP -LocalPort 443 -Profile Private,Domain
```

## 5. Réseau et nom de la machine

L'application n'est qu'un serveur HTTPS qui écoute un port : **la façon dont le Wi-Fi est fourni
relève de la configuration système, pas du code** (§8). Aucune adresse IP n'est codée nulle part,
ce qui permet de changer de topologie sans rien retoucher.

**Le nom compte.** Avahi publie `<nom de la machine>.local` : pour que les téléphones joignent
`https://tirscore.local`, la machine doit s'appeler `tirscore`. Les scripts le signalent et savent
le faire (`--definir-nom-machine` / `-DefinirNomMachine`).

```bash
# Linux : renommage manuel
sudo hostnamectl set-hostname tirscore
```

Sous Windows, la publication mDNS est moins régulière que sous Linux. Si `tirscore.local` ne répond
pas depuis un téléphone alors que l'adresse IP fonctionne, installer un service Bonjour, ou
déclarer le nom dans le DNS du routeur — l'application, elle, n'a pas à changer.

### Le Pi comme point d'accès

Topologie de départ prévue au §8 : le Pi diffuse son propre Wi-Fi, il est le réseau à lui seul —
autonome et transportable sur n'importe quel pas de tir.

```bash
# NetworkManager, livré avec Raspberry Pi OS Bookworm
sudo nmcli device wifi hotspot ifname wlan0 ssid TirScore password '<mot de passe>'
sudo nmcli connection modify Hotspot connection.autoconnect yes
```

Passer plus tard à un routeur dédié ne relève que de la configuration système.

> Un point d'accès sans Internet affiche « connecté, sans Internet » sur le téléphone — normal, sans
> effet sur l'application, jointe par son nom local. **Sur Android, en revanche, couper les données
> mobiles (4G/5G) avant de rejoindre ce Wi-Fi** : tant qu'elles restent actives, Android continue de
> router le trafic (et la résolution de `tirscore.local`) par le réseau mobile plutôt que par le
> Wi-Fi sans Internet, et l'application reste inaccessible même si le hotspot et Avahi fonctionnent
> correctement.

### Android ne résout pas les noms `.local` : servir le nom en DNS

Avahi ne suffit pas pour les téléphones Android. **Android n'a pas de résolveur mDNS câblé dans son
résolveur système** : une application doit passer explicitement par `NsdManager`, ce que Chrome ne
fait pas. `https://tirscore.local` échoue donc à la résolution alors qu'Avahi publie correctement —
le même nom fonctionnant depuis un PC Linux, un Mac ou un iPhone. Ce n'est pas un défaut de
configuration, c'est le comportement d'Android.

En point d'accès, la sortie est directe : le mode partagé de NetworkManager lance un **dnsmasq** qui
sert le DHCP *et* le DNS, et qui s'annonce lui-même comme serveur DNS aux clients. Lui apprendre le
nom suffit — le téléphone reçoit alors une réponse DNS unicast ordinaire, sans mDNS.

```bash
# l'adresse de l'interface partagée (10.42.0.1 par défaut)
ip -4 addr show dev wlan0

sudo mkdir -p /etc/NetworkManager/dnsmasq-shared.d
echo 'address=/tirscore.local/10.42.0.1' |
  sudo tee /etc/NetworkManager/dnsmasq-shared.d/tirscore.conf

# relancer la connexion partagée relance dnsmasq
sudo nmcli connection down Hotspot && sudo nmcli connection up Hotspot
```

Reconnecter ensuite le téléphone au Wi-Fi, pour qu'il reprenne un bail DHCP.

L'adresse écrite là n'entame pas la règle du §8 : elle vit dans la configuration réseau de la
machine, pas dans l'application, qui continue de ne connaître qu'un nom. Changer de topologie —
routeur dédié, autre plan d'adressage — ne demande que de refaire cette ligne.

Trois réglages du téléphone contournent silencieusement ce DNS, à vérifier avant de chercher plus
loin :

- **données mobiles** actives (voir l'encadré ci-dessus) ;
- **DNS privé** (*Paramètres > Réseau > DNS privé*) réglé sur un nom d'hôte : tout part en DoT et
  ignore le DHCP. À passer sur *Désactivé* ;
- **DNS sécurisé de Chrome** (`chrome://settings/security`) : même effet.

Derrière un routeur plutôt qu'en point d'accès, le principe ne change pas : déclarer le nom dans le
DNS du routeur.

## 6. Certificat local et téléphones

HTTPS conditionne toute la résilience de la saisie hors-ligne : sans contexte sécurisé, le *service
worker* de la PWA ne s'active pas, et l'application ne s'installe pas sur l'écran d'accueil. Le
certificat est émis **pour le nom**, jamais pour une IP, afin de rester valide si la topologie
réseau change (§8).

Les scripts s'en chargent, et fixent `CAROOT` dans le dossier de configuration : l'autorité locale
survit ainsi aux réinstallations. Sans cette précaution, chaque réinstallation obligerait à
repasser sur tous les téléphones.

**Sur chaque téléphone, une fois :** installer le certificat racine.

1. ouvrir `https://tirscore.local/rootCA.pem` et accepter l'avertissement du navigateur (le
   certificat racine y est publié par l'installation, aux côtés du client) ;
2. Android : *Paramètres > Sécurité > Chiffrement et identifiants > Installer un certificat > Certificat CA* ;
   iOS : installer le profil, puis *Réglages > Général > Informations > Réglages des certificats*
   pour lui accorder une confiance totale.

Sans cette étape, le navigateur refuse le certificat et la PWA ne s'installe pas.

**Installation réelle de la PWA (pas un simple raccourci) :** sur Android, « Installer l'application »
fabrique un *WebAPK* signé par les serveurs de Google, ce qui exige un accès Internet réel au moment
de l'installation — sans lui, Chrome se rabat silencieusement sur « Ajouter à l'écran d'accueil »,
un simple raccourci-signet sans mode plein écran ni cache hors-ligne complet. Sur le point d'accès du
Pi (§5), qui n'a pas d'Internet, faire cette installation une fois par téléphone **avant** l'événement,
en branchant temporairement le laptop/Pi à Internet par un autre moyen (Ethernet, seconde carte
Wi-Fi) : le hotspot NetworkManager partage alors cet accès aux téléphones connectés, qui ont ainsi
`tirscore.local` et Internet en même temps. Une fois l'app réellement installée (icône dans le tiroir
d'applications, ouverture sans barre d'adresse), l'Internet n'est plus nécessaire : le service worker
prend le relais pour les usages suivants sans connexion.

Installation de `mkcert` lui-même :

```bash
sudo apt install -y mkcert libnss3-tools   # Debian/Ubuntu récents
```

```powershell
choco install mkcert    # ou : scoop install mkcert
```

À défaut de paquet, le binaire publié par le projet mkcert convient — le poser dans le `PATH`.

## 7. Mise à jour

Recopier les sources sur la machine — ou `git pull` si c'est un clone — puis relancer le même
script : il remplace les artefacts, réinstalle les dépendances, applique les migrations et
redémarre le service. La base et la configuration ne sont pas touchées.

**Le script reconstruit de lui-même quand les sources sont plus récentes que le dernier build.**
C'est indispensable : `dist/` n'est pas suivi par git, donc un `git pull` rafraîchit les sources
sans toucher aux artefacts, et déployer ceux de la fois précédente réinstallerait l'ancienne
application sans un mot. À l'inverse, des `dist/` construits ailleurs et déposés sur la machine sont
plus récents que les sources recopiées : aucune reconstruction n'est déclenchée, et une machine sans
chaîne de compilation reste servie. `--construire` / `-Construire` force la reconstruction,
`--sans-construire` / `-SansConstruire` la refuse et se contente d'avertir.

```bash
sudo bash deploy/installer.sh          # Linux, Raspberry Pi
```

```powershell
.\deploy\installer.ps1            # Windows
```

Manuellement, après avoir recopié les `dist/` et les migrations :

```bash
sudo -u tirscore DATABASE_FILE=/srv/tirscore/data/tirscore.sqlite \
  node /opt/tirscore/packages/server/dist/db/migrate.js
sudo systemctl restart tirscore
```

Faire une sauvegarde avant toute mise à jour qui embarque une migration.

## 8. Node.js 22

Le paquet `nodejs` de Debian et de Raspberry Pi OS est souvent en retard d'une ou deux versions
majeures : `apt install nodejs` ne suffit généralement pas. Le plus simple, et le plus propre pour
un service durci (`ProtectHome=true` empêche le service de lire un Node installé dans un dossier
personnel, par `nvm` par exemple), est de poser l'archive officielle dans `/usr/local` :

```bash
VERSION=v22.20.0                 # ou toute version ≥ 22 ; voir .node-version
ARCH=arm64                       # x64 sur un PC
curl -fsSLO "https://nodejs.org/dist/$VERSION/node-$VERSION-linux-$ARCH.tar.xz"
sudo tar -xJf "node-$VERSION-linux-$ARCH.tar.xz" -C /usr/local --strip-components=1
node --version
```

Le dépôt NodeSource est une alternative acceptable. Éviter `nvm` sur la machine de service : le
runtime se retrouve dans un dossier personnel, que l'unité systemd s'interdit de lire.

Sous Windows : l'installeur de [nodejs.org](https://nodejs.org), ou
`winget install OpenJS.NodeJS.LTS`.

## 9. Sauvegarde et restauration

La base est un fichier unique : la sauvegarder revient à le copier. À faire **avant et après chaque
compétition**, sur un support externe. Les coups faisant foi, une sauvegarde régulière garantit la
reconstructibilité complète des résultats.

Ne pas copier le fichier `.sqlite` à la main pendant que le serveur tourne : en mode WAL, les
écritures récentes vivent dans le fichier `-wal` d'à côté. Passer par `.backup`, qui produit une
copie cohérente sans arrêter le service.

```bash
sudo -u tirscore sqlite3 /srv/tirscore/data/tirscore.sqlite \
  ".backup '/media/sauvegarde/tirscore-$(date +%F-%H%M).sqlite'"
```

Sous Windows, rien n'installe de client `sqlite3` en ligne de commande — contrairement à Linux, où
les scripts posent le paquet. Inutile d'en ajouter un : `better-sqlite3`, livré avec l'application,
expose la même sauvegarde en ligne et se contente de Node.js, déjà requis.

```powershell
$horodatage = Get-Date -Format 'yyyy-MM-dd-HHmm'
$base = "$env:ProgramData\TirScore\data\tirscore.sqlite"
$copie = "E:\sauvegarde\tirscore-$horodatage.sqlite"
Push-Location "$env:ProgramFiles\TirScore"
node -e "const D=require('better-sqlite3');const b=new D(process.argv[1],{readonly:true});b.backup(process.argv[2]).then(()=>{b.close();console.log('Sauvegarde : '+process.argv[2])})" "$base" "$copie"
Pop-Location
```

Le `Push-Location` n'est pas décoratif : `node -e` résout `better-sqlite3` depuis le dossier
courant, qui doit donc être la racine d'installation. À qui préfère le client en ligne de commande,
`winget install SQLite.SQLite` le fournit, et la commande devient celle de la ligne Linux ci-dessus.

Restauration : arrêter le service, remettre le fichier en place, redémarrer.

```bash
sudo systemctl stop tirscore
sudo -u tirscore cp /media/sauvegarde/tirscore-2026-08-03-1830.sqlite \
                    /srv/tirscore/data/tirscore.sqlite
sudo rm -f /srv/tirscore/data/tirscore.sqlite-wal /srv/tirscore/data/tirscore.sqlite-shm
sudo systemctl start tirscore
```

L'export des documents d'échange (JSON, référencés par nom) reste le moyen de transporter une
configuration ou une compétition d'une instance à l'autre ; il ne remplace pas la sauvegarde du
fichier, qui seule conserve les coups.

## 10. Diagnostic

| Symptôme | Où regarder |
|---|---|
| Le service ne démarre pas | `journalctl -u tirscore -n 50 --no-pager` / le journal Windows |
| « Configuration invalide » au démarrage | Une variable du fichier d'environnement hors des valeurs admises (`packages/server/src/env.ts`) |
| Le serveur répond mais l'écran est blanc | `STATIC_DIR` pointe à côté, ou `packages/client/dist` n'a pas été copié |
| Réponse en HTTP alors qu'un certificat est configuré | Les deux fichiers `TLS_*` doivent exister *et* être lisibles par le compte de service |
| Le téléphone refuse le certificat | Certificat racine non installé, ou installé sans confiance totale (iOS) |
| `tirscore.local` introuvable | Nom de la machine, `avahi-daemon` actif, port 5353/UDP ouvert. **Depuis Android, Avahi ne suffit jamais** : servir le nom par le dnsmasq du point d'accès, et vérifier données mobiles / DNS privé / DNS sécurisé de Chrome ([§5](#android-ne-résout-pas-les-noms-local--servir-le-nom-en-dns)) |
| Le nom échoue mais l'IP répond | C'est la résolution seule : voir la ligne précédente. L'inverse — ni l'un ni l'autre — relève de l'écoute, du pare-feu ou du schéma (`https` sans `TLS_*` configuré) |
| `EACCES` sur le port 443 | Sous Linux : `AmbientCapabilities=CAP_NET_BIND_SERVICE` dans l'unité, ou installer sur `--port 8443` |
| Le service tourne mais la base ne bouge pas | `DATABASE_FILE` pointe ailleurs que la base consultée |
| Une mise à jour ne change rien à l'écran | Artefacts non reconstruits : relancer avec `--construire` / `-Construire`, puis vérifier la date de `packages/client/dist/index.html` |
| `sqlite3` introuvable à la sauvegarde | Sous Windows aucun client en ligne de commande n'est installé : passer par `better-sqlite3` ([§9](#9-sauvegarde-et-restauration)) |
| `npm ci` tente de compiler `better-sqlite3` | `--ignore-scripts` a été oublié (voir [§1](#pourquoi---ignore-scripts)) |
| `Could not locate the bindings file` au démarrage | Architecture sans binaire pré-construit : refaire le `npm ci` sans `--ignore-scripts`, avec une chaîne de compilation |

Sonde de santé, depuis la machine elle-même :

```bash
curl -sk https://127.0.0.1/api/sante
```

## 11. Désinstallation

```bash
sudo bash deploy/installer.sh --desinstaller           # conserve la base et les certificats
sudo bash deploy/installer.sh --desinstaller --purger  # supprime tout, base comprise (confirmation)
```

```powershell
.\deploy\installer.ps1 -Desinstaller
.\deploy\installer.ps1 -Desinstaller -Purger
```
