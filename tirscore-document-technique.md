# TirScore — Document technique

Ce document décrit l'architecture, la pile technologique, le modèle de données et les mécanismes clés de l'application **TirScore**. Il prolonge le document de conception (`conception-gestion-tir.md`) : la conception fixe *ce que fait* l'application (entités, règles métier, familles de score) ; ce document fixe *comment on la construit*. Les choix techniques qu'il contient ont été arrêtés ensemble et servent de référence pour le développement.

---

## 1. Contexte et hypothèses

TirScore gère les résultats des matchs de tir d'**un seul club**, pour deux usages : les matchs internes récurrents (classement annuel par discipline) et les compétitions régionales ouvertes ponctuelles (TAR sur deux jours, armes anciennes) accueillant des tireurs extérieurs.

La saisie se fait **coup par coup** : le `Coup` est la seule donnée saisie ; tout le reste (totaux de série, total de match, comptage des 10 et des mouches, départage, classements) est **calculé** et reconstructible à partir des coups.

Le contexte de réalisation, qui oriente les choix techniques :

- **Développement en solo**, assisté par Claude Code. Le critère directeur est donc le **minimum de pièces mobiles** : peu de technologies, un seul langage, un déploiement simple à exploiter seul.
- **Application principale web**, plus une **application smartphone compagnon** (PWA) permettant de **saisir le score à la fin de chaque série** depuis les pas de tir. La saisie est donc **multi-postes en simultané** : plusieurs téléphones alimentent le même match en parallèle.
- **Hébergement sur un Raspberry Pi 5**, sur un **réseau local fermé** (sans Internet).

L'architecture est **client-serveur** : le Pi porte le serveur, la base de données et le moteur de score ; les clients sont les navigateurs (administration + affichage) et les téléphones (saisie).

---

## 2. Architecture générale

```mermaid
flowchart TB
    subgraph reseau["Réseau local fermé (sans Internet)"]
        subgraph pi["Raspberry Pi 5 — serveur TirScore"]
            SRV["Serveur Node + Fastify<br/>(API + fichiers statiques)"]
            MOTEUR["Moteur de score (TypeScript)"]
            DB[("SQLite — fichier unique<br/>sur SSD")]
            SRV --- MOTEUR
            SRV --- DB
        end
        ADMIN["Navigateur — Administration & classements"]
        AFF["Écran d'affichage — Classement live (optionnel)"]
        T1["📱 Smartphone poste 1 (PWA)"]
        T2["📱 Smartphone poste 2 (PWA)"]
        TN["📱 Smartphone poste N (PWA)"]
    end

    ADMIN -- "HTTPS (tirscore.local)" --> SRV
    AFF -- HTTPS --> SRV
    T1 -- HTTPS --> SRV
    T2 -- HTTPS --> SRV
    TN -- HTTPS --> SRV
```

Rôles des clients :

- **Administration (navigateur).** Gestion du référentiel (clubs, tireurs, stands/postes, catalogue des types de série, disciplines), création des compétitions et des matchs, affectation des tireurs aux postes, consultation et export des classements. Utilisée avant et après le tir, sur un écran confortable.
- **Saisie (smartphone, PWA).** Interface minimale, orientée pouce : choix du poste/tireur, saisie des coups d'une série, validation en fin de série, envoi au serveur. Un téléphone sert un poste ou en couvre plusieurs.
- **Affichage live (optionnel).** Un écran de salle montre le classement provisoire.

Le serveur est l'unique source de vérité : il stocke les coups, recalcule les totaux et fournit les classements à jour.

---

## 3. Pile technologique

Choix arrêté : **tout TypeScript, de bout en bout.** Comme le smartphone est une **PWA** (et non une application native), le client est de toute façon en JavaScript ; unifier le serveur dans le même langage supprime la double compétence et simplifie la maintenance en solo.

| Brique | Choix | Rôle / justification |
|---|---|---|
| Langage | **TypeScript** (partout) | Un seul langage serveur + web + mobile ; typage fort utile pour le moteur de score |
| Client | **Vite + React**, configuré en **PWA** | Construit en fichiers statiques ; installable sur l'écran d'accueil, cache hors-ligne |
| Serveur | **Node.js + Fastify** | API légère et rapide ; sert aussi les fichiers statiques du client → **une seule chose à lancer** |
| Base de données | **SQLite** (fichier unique) | Zéro administration, idéal sur un Pi ; sauvegarde = copie d'un fichier |
| Accès données | **Drizzle ORM** + **better-sqlite3** | Pur TypeScript, léger, pas de binaire lourd à générer ; parfait pour ARM/SQLite |
| Migrations | **Drizzle Kit** | Schéma versionné |
| Validation | **Zod** | Contrats d'entrée/sortie de l'API, cohérent avec TypeScript |
| Temps réel | **Rafraîchissement périodique** d'abord ; **WebSocket** plus tard si besoin | On n'ajoute la complexité du live que si le besoin se confirme |
| Exploitation | Service **systemd** sur le Pi | Démarrage au boot, redémarrage automatique en cas de plantage |

Note sur le build : le client Vite est **construit sur le poste de développement** ; seuls les fichiers statiques produits sont déposés sur le Pi, qui n'a donc pas à supporter d'étape de build lourde.

Note sur SQLite et la concurrence : la saisie série par série génère des écritures petites et espacées (une série = quelques coups toutes les quelques minutes par poste). En mode **WAL**, SQLite gère plusieurs lecteurs et un rédacteur sans blocage perceptible à l'échelle d'un club. Une bascule ultérieure vers PostgreSQL reste possible sans changer le modèle (Drizzle abstrait le dialecte), si un jour le volume ou la concurrence l'exigent.

---

## 4. Modèle de données

Traduction relationnelle des onze entités de la conception, implémentée avec le schéma Drizzle. L'`Engagement` reste le **pivot** : il relie le tireur, le match, la discipline et le poste, et porte le résultat calculé.

### 4.1 Schéma entité-relation

```mermaid
erDiagram
    CLUB ||--o{ TIREUR : "regroupe"
    COMPETITION ||--o{ MATCH : "contient"
    STAND ||--o{ POSTE : "compte"
    MATCH }o--|| STAND : "se déroule sur"
    MATCH }o--o{ DISCIPLINE : "propose (MATCH_DISCIPLINE)"
    DISCIPLINE }o--o{ TYPE_SERIE : "enchaîne, ordonné (DISCIPLINE_TYPE_SERIE)"
    TIREUR ||--o{ ENGAGEMENT : "participe"
    MATCH ||--o{ ENGAGEMENT : "accueille"
    DISCIPLINE ||--o{ ENGAGEMENT : "est tirée dans"
    POSTE ||--o{ ENGAGEMENT : "occupé dans"
    ENGAGEMENT ||--o{ SERIE : "produit"
    TYPE_SERIE ||--o{ SERIE : "typée par"
    SERIE ||--o{ COUP : "contient"
```

### 4.2 Tables

Clés primaires techniques `id`. Les colonnes `*_config` sont stockées en **JSON** (colonne texte SQLite) et portent le paramétrage variable (barèmes, règles), ce qui évite de coder en dur les spécificités de discipline. Zod valide la forme de ces JSON à l'entrée.

**club** — `id`, `nom`, `affiliation` (n° FFTir).

**tireur** — `id`, `licence` (unique, identifiant métier), `nom`, `prenom`, `sexe`, `annee_naissance` (millésime seul : l'âge sportif est une différence d'années, donc l'âge/la catégorie est **dérivé**, jamais figé), `club_id` → club (un tireur extérieur = simple rattachement à un autre club).

**competition** — `id`, `nom`, `type` (`interne` | `interclub`), `annee`, `classement_config` (JSON : axes de catégorie sexe/âge, fonction d'agrégation « N meilleurs matchs + opération », seuil N).

**discipline** — `id`, `nom` (ex. « TAR 830 », « ISSF 10 m »).

**type_serie** *(catalogue réutilisable — porte tout le scoring)* — `id`, `nom`, `famille_score` (`precision` | `comptage` | `hit_factor`), `cible`, `nb_coups`, `nb_coups_retenus` (NULL = tous ; sinon on garde les N meilleurs, cas TAR), `scoring_config` (JSON : valeurs de saisie autorisées, barème saisie→points, règle de mouche/centre).

**discipline_type_serie** *(enchaînement ordonné)* — `discipline_id` → discipline, `type_serie_id` → type_serie, `ordre` ; PK composite `(discipline_id, ordre)`.

**stand** — `id`, `nom`, `distance` (m).

**poste** — `id`, `stand_id` → stand, `numero`.

**match** — `id`, `competition_id` → competition, `stand_id` → stand (un match = un stand à un moment donné), `moment` (date + créneau).

**match_discipline** *(un match propose 1..N disciplines — ex. 830 et 832 côte à côte)* — `match_id` → match, `discipline_id` → discipline ; PK composite.

**engagement** *(pivot ; porte le résultat calculé)* — `id`, `tireur_id` → tireur, `match_id` → match, `discipline_id` → discipline (doit appartenir aux disciplines proposées par le match), `poste_id` → poste, `relais` (NULL, si gestion des relais), `total_calcule` (dérivé, mis en cache — voir §5.4), `depart_config` (JSON : valeurs de départage recalculées, nb de 10, mouches…) ; contrainte **UNIQUE `(tireur_id, match_id)`** : un seul engagement par tireur et par match.

**serie** — `id`, `engagement_id` → engagement, `type_serie_id` → type_serie, `ordre`, `temps` (NULL ; renseigné pour la famille `hit_factor`, voir §5.3 et §9).

**coup** *(seule donnée réellement saisie)* — `id`, `serie_id` → serie, `ordre`, `valeur` (valeur brute saisie : anneau, décimale, touché/manqué…), `mouche` (booléen — voir §5.2 : sur une cible à anneaux entiers, la mouche n'est pas dérivable de la valeur, elle est donc saisie avec le coup).

### 4.3 Cohérences à garantir (contraintes + logique applicative)

- La discipline d'un engagement fait partie des disciplines proposées par le match (`match_discipline`).
- Un tireur n'a qu'un engagement par match (contrainte d'unicité).
- La structure de séries et de coups d'un engagement est **générée** depuis la discipline (son enchaînement de types de série) — jamais saisie à la main.

---

## 5. Moteur de score

Cœur technique de l'application. Principe : **seule `coup.valeur` est saisie ; tout le reste se calcule** par remontée. Le calcul est déterministe et rejouable à partir des coups. Écrit en TypeScript pur, sans dépendance à la base, il est directement **testable unitairement**.

### 5.1 Génération de la structure

À la création d'un engagement, le moteur lit la discipline et son enchaînement ordonné de types de série (`discipline_type_serie`), crée les `serie` correspondantes et, pour chacune, les `coup` vides (selon `type_serie.nb_coups`). Il ne reste qu'à renseigner les valeurs.

### 5.2 Remontée du calcul

```
coup.valeur ──(barème du type de série)──▶ points du coup
points des coups ──(règle de série)──▶ total de série
totaux de série ──(règle du match)──▶ total de l'engagement
```

- **Total de série** : somme des points des coups ; si `nb_coups_retenus` est défini (cas TAR), on ne somme que les N meilleurs.
- **Total de l'engagement** : agrégation des séries selon la famille (§5.3).
- **Mouche / centre** : la règle vit dans `scoring_config`. Trois cas — `aucune` (la cible n'en a pas), `deduite` (la valeur code le centre : 10.9 en finale ISSF, un seuil suffit), `saisie` (la valeur ne peut pas le coder : sur C50 ou C10, un 10 mouche et un 10 ordinaire s'écrivent tous deux « 10 »). Dans ce dernier cas la mouche est **saisie avec le coup** et stockée sur lui — c'est une part de la donnée saisie, pas un cache, rien ne permettrait de la reconstruire. Les mouches se comptent, comme les 10, sur les seuls coups retenus.
- **Départage** : recalcul d'une liste ordonnée de critères (nombre de 10, de mouches/centres, dernière série…), stockée dans `engagement.depart_config` pour trier les ex æquo.

### 5.3 Les trois familles de score (stratégie)

Le moteur applique une **stratégie** choisie par `type_serie.famille_score`. Toutes partagent le même squelette (coup → série → engagement) ; seuls le calcul des points et l'agrégation changent. En TypeScript, cela se modélise proprement comme une interface `ScoringStrategy` avec trois implémentations.

- **`precision` (anneaux)** : le barème transforme la valeur en points (anneaux entiers, ou décimaux en finale). Total = somme des séries. Couvre ISSF, TAR, armes anciennes.
- **`comptage`** : barème « touché = valeur configurable, sinon 0 ». Total = somme/nombre des touchés. Couvre les plateaux.
- **`hit_factor`** : points ÷ temps ; le `temps` est porté par la `serie` (ou un groupe de séries, voir §9). Couvre le TSV.

Le paramétrage fin (valeurs autorisées, barème, règle de mouche) vit dans `type_serie.scoring_config`. Ajouter une variante « custom » = créer un type de série, **sans toucher au code**.

### 5.4 Résultats calculés

Les totaux (`engagement.total_calcule`, `depart_config`) sont **dérivés** mais mis en cache pour l'affichage et le tri. Ils sont recalculés à chaque validation de série. Règle d'or : en cas de doute, ils sont **entièrement reconstructibles** à partir des coups — les coups font foi.

### 5.5 Classements

Un classement se calcule pour un couple **(compétition, discipline)** en agrégeant, pour chaque tireur, ses engagements sur les matchs de cette compétition qui proposent cette discipline, selon `competition.classement_config` :

- **Agrégation** : N meilleurs matchs + opération (somme, moyenne…).
- **Seuil** : le même N sert de seuil minimal de participations ; en dessous, tireur **non classé** (« NC »), affiché en bas.
- **Catégories** : filtrage/regroupement par les axes actifs (sexe et/ou âge), l'âge étant dérivé de `annee_naissance` et de l'année de référence de la compétition.
- **Départage** : critères ordonnés de `depart_config`.

---

## 6. API et synchronisation

API REST (Fastify), contrats validés par Zod. Le même serveur sert les fichiers statiques du client.

### 6.1 Principaux points d'accès (indicatifs)

| Méthode | Chemin | Rôle |
|---|---|---|
| GET | `/matchs/:id` | structure du match, disciplines proposées, postes |
| GET | `/matchs/:id/engagements` | engagements du match (vue serveur/affichage) |
| GET | `/postes/:id/engagement-courant` | ce que le téléphone du poste doit saisir |
| GET | `/engagements/:id` | détail, séries, coups, totaux |
| PUT | `/engagements/:id/series/:ordre/coups` | **soumission d'une série complète** (le geste central du smartphone) |
| GET | `/competitions/:id/classement?discipline=:id` | classement calculé |

### 6.2 Saisie série par série (flux smartphone)

1. Le téléphone rejoint le réseau du club et ouvre la PWA (`https://tirscore.local`).
2. Il s'associe à un match/poste (liste, ou scan d'un QR affiché par le serveur).
3. En fin de série, l'opérateur saisit les coups et valide.
4. La série part en `PUT …/series/:ordre/coups`. Le serveur enregistre les coups et **recalcule** les totaux de l'engagement.
5. L'écran d'affichage et les autres clients récupèrent le classement à jour (rafraîchissement périodique ; WebSocket plus tard si l'on veut du live instantané).

### 6.3 Concurrence et robustesse

- **Faible contention** : chaque téléphone écrit sur son propre engagement ; les collisions sont rares.
- **Idempotence** : la soumission d'une série est idempotente sur `(engagement_id, ordre)` — renvoyer une série corrige la précédente au lieu de dupliquer. Couvre corrections et renvois après coupure réseau.
- **Concurrence optimiste** : un jeton de version par engagement détecte deux saisies concurrentes du même engagement et évite l'écrasement silencieux.
- **File locale** : la PWA conserve la série non confirmée en **IndexedDB** et la rejoue à la reconnexion (résilience utile en pas de tir).

---

## 7. Déploiement sur Raspberry Pi 5

- **Système** : Raspberry Pi OS 64 bits (ARM64) ; Node.js s'installe nativement.
- **Un seul processus** : le serveur Fastify sert l'API *et* les fichiers statiques du client — rien d'autre à orchestrer.
- **Service systemd** : le serveur démarre au boot et redémarre automatiquement en cas d'arrêt inopiné. C'est le mode robuste pour une machine qui vit au club.
- **Build hors Pi** : le client Vite est construit sur le poste de développement ; seuls les artefacts (statiques) et le code serveur sont déposés sur le Pi.
- **Stockage sur SSD** (NVMe via HAT PCIe, ou USB) recommandé plutôt que carte SD : les cartes SD s'usent avec les écritures de base de données et finissent par lâcher, tandis qu'un SSD tient la durée et va plus vite. Ce choix n'affecte pas l'architecture, seulement l'emplacement du fichier SQLite.
- **Sauvegarde** : la base étant un fichier unique, en faire une copie automatique (avant/après chaque compétition) sur un support externe. Les coups faisant foi, une sauvegarde régulière garantit la reconstructibilité complète.
- **Performance** : un Pi 5 absorbe sans peine la charge d'un club (quelques dizaines de téléphones, écritures courtes).

---

## 8. Réseau, adressage et HTTPS

La règle qui garde tout souple : **traiter le réseau comme une couche séparée de l'application.** L'appli n'est qu'un serveur HTTPS écoutant un port du Pi ; la façon dont le Wi-Fi est fourni relève de la configuration système, pas du code.

- **Topologie de départ** : le **Pi diffuse son propre Wi-Fi** (mode point d'accès). Il devient le réseau à lui seul — autonome, transportable sur n'importe quel pas de tir, sans routeur à gérer.
- **Évolution non bloquante** : passer plus tard à un **routeur/box dédié** ne relève que de la configuration de Raspberry Pi OS, sans toucher à l'application — **à condition** de ne pas coder d'adresse IP en dur.
- **Adressage par nom (mDNS/Avahi)** : les téléphones joignent toujours le serveur par un nom local stable, `https://tirscore.local`, qui fonctionne aussi bien en point d'accès que derrière un routeur. C'est la clé de la portabilité entre topologies.
- **HTTPS obligatoire pour la PWA** : les fonctions PWA (installation, cache/queue hors-ligne via *service worker*) exigent un contexte sécurisé ; en `http://` par IP, elles ne s'activent pas. On émet donc un certificat via une **autorité locale (`mkcert`)**, dont le certificat racine est installé une fois sur les téléphones. Le certificat est émis **pour le nom** `tirscore.local` (pas pour une IP) : il reste valide même si la topologie réseau change. À cadrer tôt, car ceci conditionne toute la résilience de la saisie hors-ligne.
- **Note cosmétique** : en point d'accès sans Internet, certains téléphones afficheront « connecté, sans Internet ». Sans effet sur l'application, jointe par son nom local.

---

## 9. Points ouverts (hérités de la conception, à trancher au développement)

- **Localisation du `temps` pour le hit factor** : placé ici au niveau `serie`. Si une « phase » (précision puis vitesse) doit porter un temps global, introduire un regroupement de séries. À confirmer selon les règles TSV visées.
- **Sous-totaux par « phase »** (confort d'affichage) : aujourd'hui absorbés par la suite de types de série ; à matérialiser seulement si le besoin apparaît.
- **Table exacte des tranches d'âge FFTir** : à intégrer au moment du développement (elle évolue avec les règlements) ; le calcul dérive de `annee_naissance`.
- **Classements par équipe** : non prévus ; le modèle reste compatible avec un ajout ultérieur.
- **Règle d'agrégation par discipline plutôt que par compétition** : extension possible si une compétition doit un jour mélanger deux règles.
- **Détail du barème par famille** : à préciser type de série par type de série dans `scoring_config`.

---

## 10. Découpage de développement suggéré

1. **Socle & référentiel** : schéma Drizzle + migrations, CRUD clubs/tireurs/stands/postes, catalogue des types de série, disciplines.
2. **Moteur de score** : génération de structure, calcul des trois familles, **tests unitaires exhaustifs** (le point le plus critique — reproduire des feuilles de match réelles de chaque famille).
3. **Compétitions & matchs** : création, affectation des disciplines et des postes, engagements.
4. **API de saisie + PWA smartphone** : soumission série par série, file hors-ligne (IndexedDB), appariement poste/match.
5. **Classements & exports** : calcul par (compétition, discipline), catégories, départage, exports.
6. **Déploiement Pi & réseau** : service systemd, point d'accès Wi-Fi, mDNS, certificat `mkcert`.
7. **Live (optionnel)** : passage du rafraîchissement périodique au WebSocket si le besoin d'affichage instantané se confirme.

Le moteur de score (étape 2) concentre la valeur et le risque : c'est lui qu'il faut sécuriser en premier par des tests, indépendamment du reste de la pile.
