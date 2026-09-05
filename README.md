# TirScore

Gestion des résultats des matchs de tir d'un club : matchs internes récurrents avec classement
annuel par discipline, et compétitions régionales ouvertes.

La saisie se fait **coup par coup** : le coup est la seule donnée saisie — sa valeur, et sa mouche
quand la cible ne permet pas de la coder ; totaux de série, total de
match, comptage des 10 et des mouches, départage et classements sont **calculés** et entièrement
reconstructibles à partir des coups.

Documents de référence, à lire avant de coder :

- [`conception-gestion-tir.md`](conception-gestion-tir.md) — *ce que fait* l'application : entités,
  relations, règles métier.
- [`tirscore-document-technique.md`](tirscore-document-technique.md) — *comment on la construit* :
  architecture, pile, modèle de données, moteur de score, API, déploiement.

Les commentaires du code renvoient aux sections du document technique (`§5.3`, `§6.3`…).

## Démarrage rapide

Prérequis : Node.js 22 ou plus (version utilisée ici : voir [`.node-version`](.node-version)).

```bash
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

- API et client servis ensemble : <http://localhost:3000>
- Client seul, avec rechargement à chaud : <http://localhost:5173> (proxy `/api` vers le port 3000)

Le jeu de démonstration crée un club, cinq tireurs, deux stands, le catalogue des types de série,
deux compétitions et trois matchs internes déjà saisis — de quoi voir immédiatement un classement.

## Les trois parties de l'application

L'ordre suit la fréquence d'usage : on ouvre TirScore pour suivre un match, parfois pour saisir,
rarement pour régler.

| Partie | Route | Contenu |
|---|---|---|
| **Matchs** | `/matchs` | Tableau de bord par stand (classement live du match actif), liste des matchs, feuille de match, classement général |
| **Saisie** | `/saisie` | Grille des postes du stand servi par l'appareil, puis clavier de série |
| **Configuration** | `/configuration` | Compétitions, disciplines, types de série, stands & postes, clubs, tireurs |

### Compétition active

Une seule compétition est active **pour toute l'instance** : elle donne son contexte au tableau de
bord, au classement général et à la saisie. Le réglage vit en base — colonne `competition.active`,
avec un index unique partiel sur `active = 1` : c'est SQLite qui interdit d'en avoir deux, pas le
code. On la désigne depuis Configuration → Compétitions ; la bascule est confirmée, car elle
déplace l'écran de salle et tous les téléphones de saisie à la fois.

### Match actif d'un stand

Le stand existe physiquement ; le match qui s'y déroule change dans la journée. Le match actif se
**déduit**, et ne se stocke pas :

1. Un match **épinglé** l'emporte, quelle que soit l'heure — c'est le rattrapage : match reporté,
   deux vagues le même jour, préparation d'un match de l'après-midi.
2. Sinon, le plus récent du stand dont l'heure est passée, **dans la journée en cours seulement**.
   Sans cette borne, un stand inoccupé afficherait indéfiniment le match du mois dernier.

La règle est une fonction pure de
[`match-actif.ts`](packages/shared/src/domain/match-actif.ts), testable sans base. Seule l'épingle
est stockée (`match.epingle`), et elle aussi est exclusive par stand via un index unique partiel.

### Phases : sous-totaux par groupe de séries

Une discipline peut découper son enchaînement en **phases** — des groupes de séries consécutives,
« précision » puis « vitesse ». Elles donnent des sous-totaux à la saisie et dans le classement du
match. Une discipline sans phases fonctionne exactement comme avant.

Le découpage se déclare en **tranches** : `[{ nom: 'Précision', nbSeries: 3 }, { nom: 'Vitesse',
nbSeries: 3 }]`. Cette forme garantit par construction que les phases sont contiguës et couvrent
l'enchaînement en entier — ce qu'une phase déclarée série par série ne garantirait pas.

Deux choix à connaître :

- **Pas de table `phase`.** Une phase ne porte qu'un nom et un rang, et s'écrit toujours d'un bloc
  avec sa discipline : deux colonnes suffisent. Le jour où elle devra porter un temps global pour
  le hit factor (l'autre moitié du point §9), la matérialiser vaudra le coup.
- **Instantané à la création de l'engagement.** La série stocke sa phase au moment où la structure
  est générée. Redécouper une discipline ne rejoue donc pas les matchs déjà tirés — ils l'ont été
  avec ces phases-là.

### Échange de configuration par fichier JSON

Deux documents s'exportent et se réimportent, depuis Configuration → Disciplines et
Configuration → Stands :

| Document | Contenu | Écran |
|---|---|---|
| `tirscore.disciplines` | Catalogue des types de série, disciplines et leurs phases | Disciplines |
| `tirscore.stands` | Stands, distance et nombre de postes | Stands & postes |
| `tirscore.tireurs` | Clubs et tireurs | Tireurs, Clubs |
| `tirscore.competition` | Une compétition entière : matchs, engagements et **coups** | Compétitions |

Ils servent à préparer un catalogue sur un poste puis l'emporter sur le Pi, à partager des
disciplines entre clubs qui organisent la même compétition, à charger la liste des engagés d'un
interclub, et de sauvegarde lisible du paramétrage à côté de la copie du fichier SQLite.

Trois règles :

- **Référence par clé métier, jamais par identifiant.** Les `id` d'une instance n'ont aucun sens
  dans une autre. Un club, un stand, une discipline se reconnaissent à leur **nom** ; un tireur à
  sa **licence** — deux homonymes sont possibles, deux licences non.
- **Rien n'est supprimé.** Un import ajoute ou met à jour ; il ne retire jamais ce qui n'est pas
  dans le fichier. Effacer reste un geste explicite, avec son décompte.
- **Aperçu avant écriture.** L'import annonce ce qu'il ferait — créés, mis à jour, inchangés — et
  n'écrit qu'après confirmation, comme la suppression annonce sa cascade.

Un document qui se contredit lui-même — deux fois la même licence, deux stands homonymes — est
refusé avant toute écriture, plutôt que de produire des jumeaux ou d'échouer à mi-parcours.

Le mode `remplacer` met à jour les entrées existantes. Attention : **modifier le barème d'un type
de série change les scores déjà enregistrés**, puisqu'ils se recalculent depuis les coups. De même,
réimporter un stand avec moins de postes supprime les engagements qui les occupaient — l'aperçu
compte précisément ce qui serait emporté.

Les clubs et les tireurs voyagent dans **le même document** : un tireur sans son club de
rattachement n'a pas de sens. L'échange est donc proposé depuis les deux écrans, qui agissent sur
le même fichier.

### Archive d'une compétition

`tirscore.competition` est le seul document qui emporte des **résultats**. Il contient la
compétition, **tout le catalogue du club** — types de série, disciplines, stands, clubs, tireurs —
puis ses matchs, ses engagements et les coups tirés.

Il sert à archiver une saison, la reprendre sur une autre instance, transmettre les résultats d'un
interclub au club organisateur, et emporter la compétition sur l'appareil autonome. Une saison
complète pèse quelques dizaines de kilo-octets.

C'est ce dernier usage qui commande le périmètre du référentiel : il n'est **pas** réduit à ce que
la compétition emploie, sans quoi l'appareil autonome ne pourrait créer de match que sur les
disciplines déjà programmées, ni engager un licencié qui n'a encore tiré nulle part. Contrepartie
assumée : une archive transmise à un club voisin emporte aussi la liste complète des licenciés.

Deux propriétés le rendent sûr :

- **Les coups sont réappliqués par la voie de la saisie** (`soumettreSerie`), pas insérés en base
  directement. Validation, idempotence et recalcul des totaux s'appliquent donc à l'import comme à
  la saisie : rien n'entre par une porte dérobée.
- **Ce qui ne peut pas être repris est énoncé.** Un poste absent du stand, une discipline
  introuvable : l'engagement concerné est signalé dans le compte rendu et le reste de la
  compétition passe. Un import ne s'arrête pas en bloc sur un détail.

Un test vérifie ce que le document promet : exporter d'une base, importer dans une base **vierge**,
et retrouver les mêmes classements — rangs, scores et matchs retenus compris.

### Initialiser une compétition

**Initialiser** vide les matchs d'une compétition : ils disparaissent, et avec eux les engagements,
les séries et les coups. La compétition subsiste — nom, année, règle de classement, état actif — de
même que le référentiel, qui n'est pas concerné.

Le geste sert à repartir d'une feuille blanche avant de réimporter une archive. L'import n'efface
jamais rien : sans initialisation, les matchs d'une version corrigée viendraient cohabiter avec
ceux de l'ancienne au lieu de les remplacer. La séquence est donc :

```
Exporter → corriger le fichier → Initialiser → Importer
```

L'action est sur chaque compétition, dans Configuration → Compétitions, et passe par le même
décompte que les suppressions : « 4 matchs, 11 engagements, 574 coups saisis » avant de confirmer.

### Deux classements, deux moments

Celui du tableau de bord porte sur un match qui se tire et se rafraîchit toutes les 5 secondes ;
celui de `/matchs/classement` porte sur la saison entière et ne bouge qu'entre deux matchs. Les
mélanger ferait croire à un classement live qui n'en est pas un.

Le tableau de bord **recalcule les totaux depuis les coups** à chaque appel plutôt que de lire
`engagement.total_calcule` : c'est un écran de résultats, les coups font foi (§5.4). Le coût reste
maîtrisé — toutes les séries et tous les coups d'un match sont chargés en deux requêtes.

## Organisation

Monorepo en npm workspaces, tout TypeScript de bout en bout.

| Espace | Rôle |
|---|---|
| [`packages/shared`](packages/shared) | Domaine, contrats Zod et **moteur de score**. TypeScript pur, sans dépendance à la base ni à HTTP. |
| [`packages/server`](packages/server) | API Fastify, accès Drizzle/SQLite, service des fichiers statiques du client. |
| [`packages/client`](packages/client) | Vite + React, configuré en PWA : administration au navigateur, saisie au pouce sur smartphone. |
| [`deploy`](deploy) | Unité systemd et procédure de déploiement sur Raspberry Pi 5. |

Le moteur de score vit dans `shared` **par choix** : il concentre la valeur et le risque du projet
(§10), et cet isolement le rend testable sans base, sans serveur et sans réseau.

## Commandes

| Commande | Effet |
|---|---|
| `npm run dev` | Serveur et client en parallèle |
| `npm run dev:server` | Serveur seul (`tsx watch`) |
| `npm run dev:client` | Client seul (Vite) |
| `npm test` | Tests Vitest (moteur de score, classements, intégration serveur) |
| `npm run test:watch` | Tests en continu |
| `npm run typecheck` | Vérification des types des trois espaces |
| `npm run build` | Build complet : `shared` → `server` → `client` |
| `npm run check` | Types + tests + format — à passer avant de livrer |
| `npm run db:generate` | Génère une migration après modification du schéma Drizzle |
| `npm run db:migrate` | Applique les migrations |
| `npm run db:seed` | Insère le jeu de démonstration |
| `npm run db:studio` | Explorateur de base Drizzle Studio |

Sous VS Code, **F5** lance la configuration *Serveur TirScore*
([`.vscode/launch.json`](.vscode/launch.json)) : le serveur démarre avec le débogueur attaché et les
points d'arrêt tombent sur les sources TypeScript. Pas de rechargement à chaud dans ce mode — le
redémarrage se fait par *Restart* (Ctrl+Shift+F5) ; le client se lance à part avec
`npm run dev:client`.

## Modifier le schéma

Le schéma vit dans [`packages/server/src/db/schema.ts`](packages/server/src/db/schema.ts).

```bash
# 1. éditer schema.ts
npm run db:generate   # 2. produit un fichier SQL versionné dans packages/server/drizzle/
npm run db:migrate    # 3. applique la migration
```

Les migrations générées se versionnent avec le code ; le fichier `.sqlite` non.

## Ajouter une variante de scoring

Sans toucher au code : créer un **type de série** avec le bon `scoringConfig` (valeurs autorisées,
barème saisie → points, règle de mouche). Le moteur applique la stratégie correspondant à sa famille
de score — `precision`, `comptage` ou `hit_factor`.

Les cas courants sont déjà outillés dans
[`packages/shared/src/catalogue/types-serie-standards.ts`](packages/shared/src/catalogue/types-serie-standards.ts).

## Installer au club

Le développement n'a besoin de rien d'autre que `npm run dev`. Pour installer l'application sur la
machine qui vivra au club — Raspberry Pi, PC Linux ou PC Windows —, tout est dans
[`deploy/README.md`](deploy/README.md) : procédure détaillée et scripts d'installation.

```bash
sudo bash deploy/installer.sh        # Raspberry Pi, PC Linux (service systemd)
```

```powershell
.\deploy\installer.ps1          # PC Windows (tâche planifiée au démarrage)
```

Les deux scripts déposent les artefacts, installent les dépendances d'exécution, écrivent la
configuration, émettent le certificat local, appliquent les migrations et démarrent le service. Ils
sont idempotents : les relancer met à jour l'installation sans toucher à la base.

## Configuration du serveur

Toutes les variables sont optionnelles et validées au démarrage
([`packages/server/src/env.ts`](packages/server/src/env.ts)).

| Variable | Défaut | Rôle |
|---|---|---|
| `HOST` / `PORT` | `0.0.0.0` / `3000` | Écoute. Aucune adresse n'est codée en dur (§8). |
| `DATABASE_FILE` | `<dépôt>/data/tirscore.sqlite` | Fichier SQLite. Sur le Pi : à placer sur le SSD. |
| `STATIC_DIR` | `packages/client/dist` | Fichiers statiques du client ; ignoré s'il n'existe pas. |
| `TLS_KEY_FILE` / `TLS_CERT_FILE` | — | Certificat mkcert. Absents ⇒ HTTP, et donc PWA hors-ligne inactive. |
| `LOG_LEVEL` | `info` | Niveau de journalisation |
| `CORS_ORIGINS` | `http://localhost:5173` | Origines autorisées en développement |

## Choix d'outillage

- **Pas de linter.** Le critère directeur du projet est le minimum de pièces mobiles ; TypeScript en
  mode strict (`noUncheckedIndexedAccess` compris) et Prettier couvrent l'essentiel sans une
  configuration de plus à entretenir.
- **React Router côté client.** L'application d'administration a besoin d'URL adressables (une
  feuille de match, un classement filtré se partagent par lien). C'est la seule dépendance de
  confort ajoutée.
- **`better-sqlite3` est synchrone.** Les services utilisent `.all()` / `.get()` / `.run()` plutôt
  que `await` — c'est aussi ce qu'exige `db.transaction()`, dont le corps doit être synchrone.

## État d'avancement

Suivant le découpage du §10 :

| Étape | État |
|---|---|
| 1. Socle & référentiel | Schéma complet, migrations, CRUD complet (API et écrans) : clubs, tireurs, stands et postes, types de série, disciplines |
| 2. Moteur de score | Trois familles, génération de structure, départage, tests unitaires |
| 3. Compétitions & matchs | CRUD complet, plan des postes, affectation des tireurs, cohérences vérifiées |
| 4. API de saisie + PWA | API et file hors-ligne en place ; écran de saisie fonctionnel, à affiner en conditions réelles |
| 5. Classements & exports | Calcul complet (catégories, NC, départage) et consultation ; exports à faire |
| 6. Déploiement Pi & réseau | Procédure, unité systemd et scripts d'installation (Linux/Pi, Windows) écrits, non encore exécutés sur une machine de club |
| 7. Live (optionnel) | Non commencé — rafraîchissement périodique d'abord, comme prévu |

## Suppression : la cascade est totale

**Choix assumé : supprimer une entité emporte tout ce qui en dépend, coups compris.** Supprimer un
club efface ses tireurs, donc leurs engagements et leurs résultats. Rien n'est archivé, rien n'est
récupérable — seule la sauvegarde du fichier SQLite protège (voir [`deploy`](deploy)).

Deux garde-fous compensent :

- `GET /<entité>/:id/impact-suppression` compte ce que l'opération détruirait.
- L'interface interroge cette route au premier clic et affiche le décompte — « 4 tireurs,
  10 engagements, 600 coups saisis » — avant de demander confirmation.

Deux opérations sont dangereuses sans être des suppressions, et sont donc annoncées de la même
façon :

- **Réduire le nombre de postes d'un stand** supprime les engagements qui occupaient les postes
  retirés. Les postes conservés gardent leur identité.
- **Retirer une discipline d'un match** supprime les engagements qui la tiraient : aucune clé
  étrangère ne garantit cet invariant, c'est le serveur qui le maintient.

Enfin, **changer la discipline d'un engagement** régénère sa structure de séries et perd les coups.
Le serveur refuse l'opération en `409` tant qu'un coup existe ; l'interface propose alors de forcer.

## Points ouverts

Repris du §9 du document technique, à trancher au fil du développement :

- **Tranches d'âge FFTir** : la table de
  [`categories.ts`](packages/shared/src/domain/categories.ts) est un point de départ **à vérifier**
  contre le règlement en vigueur.
- **Temps du hit factor** : toujours porté par la série. Les phases existent désormais ; leur faire
  porter un temps global demanderait de les matérialiser en entité, avec sa propre colonne `temps`.
- **Barèmes détaillés** : à préciser type de série par type de série dans `scoringConfig`.
- **Classements par équipe**, **agrégation par discipline** : non prévus, le modèle reste
  compatible avec un ajout ultérieur.
