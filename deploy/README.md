# Déploiement sur Raspberry Pi 5

Mise en œuvre des §7 et §8 du document technique. Rien ici n'est requis pour développer : le
développement tourne intégralement sur le poste de travail.

> Ces étapes n'ont pas encore été exécutées sur un Pi réel — elles sont écrites d'après le document
> technique et restent à valider lors du premier déploiement (étape 6 du découpage, §10).

## 1. Principe

Le client est **construit sur le poste de développement** ; seuls les artefacts partent sur le Pi,
qui n'a aucune étape de build lourde à supporter. Un seul processus sert l'API et les fichiers
statiques : il n'y a qu'une chose à lancer.

```
poste de dev                          Raspberry Pi 5
─────────────                         ──────────────
npm run build      ── rsync ──▶       /opt/tirscore/packages/server/dist   (serveur)
                                      /opt/tirscore/packages/client/dist   (client, statique)
                                      /srv/tirscore/data/tirscore.sqlite   (base, sur SSD)
```

## 2. Préparation du Pi

Raspberry Pi OS 64 bits (ARM64). Node.js s'installe nativement ; `better-sqlite3` fournit un binaire
pré-construit pour `linux-arm64`, donc aucune compilation n'est nécessaire.

```bash
sudo apt update && sudo apt install -y nodejs npm avahi-daemon
sudo useradd --system --home /srv/tirscore --shell /usr/sbin/nologin tirscore
sudo mkdir -p /opt/tirscore /srv/tirscore/data /etc/tirscore/certs
sudo chown -R tirscore:tirscore /srv/tirscore
```

`avahi-daemon` fournit le mDNS : c'est lui qui rend le serveur joignable sur `tirscore.local`,
que le Pi diffuse son propre Wi-Fi ou qu'il soit derrière un routeur.

## 3. Déploiement des artefacts

Depuis le poste de développement, après `npm run build` :

```bash
rsync -av --delete packages/server/dist/    pi@tirscore.local:/opt/tirscore/packages/server/dist/
rsync -av --delete packages/client/dist/    pi@tirscore.local:/opt/tirscore/packages/client/dist/
rsync -av          packages/server/drizzle/ pi@tirscore.local:/opt/tirscore/packages/server/drizzle/
rsync -av          package.json packages/server/package.json packages/shared/ \
                   pi@tirscore.local:/opt/tirscore/
```

Puis, sur le Pi, installer les dépendances de production uniquement :

```bash
cd /opt/tirscore && npm ci --omit=dev
```

## 4. Certificat local (mkcert)

HTTPS conditionne toute la résilience de la saisie hors-ligne : sans contexte sécurisé, le
*service worker* de la PWA ne s'active pas. Le certificat est émis **pour le nom**, pas pour une IP,
afin de rester valide si la topologie réseau change.

```bash
mkcert -install
mkcert tirscore.local
sudo mv tirscore.local*.pem /etc/tirscore/certs/
sudo chown tirscore:tirscore /etc/tirscore/certs/*.pem
sudo chmod 640 /etc/tirscore/certs/*-key.pem
```

Le certificat racine produit par `mkcert -install` (`mkcert -CAROOT`) est à installer **une fois**
sur chaque téléphone. Sans lui, le navigateur refusera le certificat et la PWA ne s'installera pas.

## 5. Service systemd

```bash
sudo cp /opt/tirscore/deploy/tirscore.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tirscore
systemctl status tirscore
journalctl -u tirscore -f
```

Migrations à appliquer après chaque déploiement qui change le schéma :

```bash
sudo -u tirscore DATABASE_FILE=/srv/tirscore/data/tirscore.sqlite \
  node /opt/tirscore/packages/server/dist/db/migrate.js
```

## 6. Réseau

Topologie de départ : le Pi diffuse son propre Wi-Fi (point d'accès), il est le réseau à lui seul —
autonome et transportable sur n'importe quel pas de tir.

```bash
# Point d'accès via NetworkManager (livré avec Raspberry Pi OS Bookworm)
sudo nmcli device wifi hotspot ifname wlan0 ssid TirScore password '<mot de passe>'
sudo nmcli connection modify Hotspot connection.autoconnect yes
```

Passer plus tard à un routeur dédié ne relève que de la configuration système : l'application
n'encode aucune adresse IP, les clients joignent toujours `https://tirscore.local`.

> Note cosmétique : en point d'accès sans Internet, certains téléphones affichent « connecté, sans
> Internet ». Sans effet sur l'application, jointe par son nom local.

## 7. Sauvegarde

La base est un fichier unique : la sauvegarder revient à le copier. À faire avant et après chaque
compétition, sur un support externe. Les coups faisant foi, une sauvegarde régulière garantit la
reconstructibilité complète des résultats.

```bash
# Copie cohérente même serveur en marche (WAL actif)
sudo -u tirscore sqlite3 /srv/tirscore/data/tirscore.sqlite \
  ".backup '/media/sauvegarde/tirscore-$(date +%F-%H%M).sqlite'"
```
