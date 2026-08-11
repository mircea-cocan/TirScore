# Conception — Application autonome de match

Document de conception de l'application autonome : tenir un match entier sur un appareil Android, sans serveur, puis reverser les résultats dans l'instance du club. Il complète `conception-gestion-tir.md` (les entités et les règles) et `tirscore-document-technique.md` (l'architecture retenue), et fait autorité sur ce périmètre.

---

## 1. Objet et besoin

Aujourd'hui, TirScore ne sait tirer un match que si le Raspberry Pi est allumé, sur le réseau, et joignable en `tirscore.local`. La PWA de saisie n'est autonome qu'en apparence : sa file IndexedDB (`packages/client/src/api/file-attente.ts`) ne fait que **différer** des écritures qui, toutes, attendent le serveur. Rien ne se crée, rien ne se calcule, rien ne se consulte sans lui.

Le besoin : **tenir un match entier sur un appareil Android, sans serveur**. Le créer sur place ou l'importer depuis le Pi ; saisir tous les tireurs et toutes les séries ; consulter classement et tableau de bord pendant le tir ; puis reverser l'intégralité des résultats dans l'instance du club.

Ce que cela débloque : un interclub chez un autre club, un pas de tir extérieur, une panne du Pi un dimanche matin.

### Choix structurants

| Question | Réponse retenue |
|---|---|
| Forme | PWA hors-ligne complète d'abord, emballage APK (Capacitor) ensuite si besoin |
| Appareils par match | **Un seul appareil maître** — pas de fusion multi-appareils |
| Canaux de transfert | Fichier JSON, et HTTP direct quand le Pi est joignable |
| Référentiel hors ligne | **Création complète** : tireur, club, stand, discipline, type de série |

---

## 2. Le constat qui commande le reste

L'architecture actuelle est déjà à un pas de cet objectif — vérifié, non supposé :

- **Les services ne dépendent pas de Node.** Aucune occurrence de `node:` dans `packages/server/src/services/`. Ils reçoivent tous `db` en paramètre. Seul `packages/server/src/db/client.ts` (37 lignes) importe `node:fs` et `better-sqlite3`.
- **Aucun `lastInsertRowid`** : les insertions passent toutes par `.returning()`, du SQL portable.
- **`drizzle-orm/sql-js` est disponible** : SQLite compilé en WASM, pilote **synchrone** comme `better-sqlite3`. La contrainte du §3 du document technique — pas d'`await` dans une transaction — se transpose à l'identique.
- **Les gestionnaires de routes sont minces** : ils valident avec les schémas Zod de `shared` puis délèguent aux services.
- **Le client passe par une seule fonction**, `appeler()` dans `packages/client/src/api/client.ts`. Toute la surface d'API est bâtie dessus.
- **Le format de transfert existe et est testé** : `tirscore.competition` est autoportant, référence **par nom et par licence, jamais par identifiant**, et son import possède déjà `ajouter` / `remplacer` / `apercu`.

**On n'écrit donc pas une seconde application : on fait tourner le moteur existant dans le navigateur.** Aucune règle métier n'est dupliquée. C'est la condition de survie du projet, et elle prime sur tout confort d'implémentation.

---

## 3. Architecture : une application, deux transports

```
        ┌──────────────────── packages/client (React) ────────────────────┐
        │  Écrans inchangés  →  api/client.ts  →  transport               │
        └─────────────────────────────┬───────────────────────────────────┘
                     ┌────────────────┴────────────────┐
            transport HTTP                     transport local
            (fetch → le Pi)              (routeur en mémoire → sql.js)
                     │                                  │
        ┌────────────┴──────────┐          ┌────────────┴──────────┐
        │ packages/server       │          │ SQLite WASM           │
        │ Fastify + better-sqlite3         │  (dans le navigateur) │
        └────────────┬──────────┘          └────────────┬──────────┘
                     └────────────┬─────────────────────┘
                     ┌────────────┴────────────┐
                     │   packages/noyau        │  schéma · migrations
                     │                         │  services · routes
                     └────────────┬────────────┘
                     ┌────────────┴────────────┐
                     │   packages/shared       │  domaine · scoring
                     └─────────────────────────┘
```

`appeler()` reçoit `(méthode, chemin, corps)`. En mode autonome, `fetch` est remplacé par un routeur local qui résout le même chemin sur la même table de routes. **Les méthodes du client et les écrans ne changent pas.**

---

## 4. Les cinq chantiers

### 4.1 Extraire `packages/noyau`

Déplacé depuis `packages/server`, sans réécriture : `src/db/schema.ts`, `src/services/*`, et le dossier `drizzle/` (migrations et journal).

Une seule modification de fond : élargir le type `Db`, aujourd'hui `BetterSQLite3Database<typeof schema>`, en un type neutre du cœur SQLite de Drizzle satisfait par les deux pilotes. Les services n'utilisent que `.get()`, `.all()`, `.run()`, `.returning()` et `.transaction()` — tous communs.

`packages/server` conserve `db/client.ts`, `env.ts`, `app.ts`, `migrate.ts`, `seed.ts` et les adaptateurs Fastify.

> Les migrations doivent vivre dans `noyau` : l'application autonome en a besoin pour créer sa base locale. C'est l'argument qui tranche l'emplacement.

### 4.2 Rendre les routes indépendantes du transport

Les fichiers de routes deviennent une **table déclarative** dans `packages/noyau/src/routes/` :

```ts
route('GET', '/competitions/:id/classement', {
  params: idParamSchema,
  query: classementQuerySchema,
  gestion: ({ db, params, query }) => { /* corps actuel, inchangé */ },
});
```

Deux adaptateurs la consomment :

- **Fastify** (`packages/server`) parcourt la table et enregistre chaque entrée. Le gestionnaire d'erreurs de `app.ts` ne bouge pas.
- **Routeur local** (`packages/client`) apparie le motif `/:param`, parse la chaîne de requête, appelle le gestionnaire, puis applique **la même traduction d'erreurs** : `ErreurMetier` → statut, `ZodError` → 400, `UNIQUE constraint failed` → 409.

Le client doit voir exactement les mêmes codes qu'en HTTP, sinon les écrans divergent — le 409 du changement de discipline dans `MatchDetail.tsx` en dépend directement.

### 4.3 Le moteur local (SQLite WASM)

Module `packages/client/src/local/` :

- **`base.ts`** — ouvre une base sql.js, applique les migrations de `noyau/drizzle/` dans l'ordre du journal, pose les mêmes `pragma` (`foreign_keys = ON` en particulier : sans lui la cascade ne se propage pas), rend un `db` Drizzle via `drizzle-orm/sql-js`.
- **`persistance.ts`** — sql.js vit en mémoire. Après chaque mutation, `db.export()` rend un `Uint8Array` écrit dans IndexedDB, sur deux emplacements en alternance pour qu'une écriture interrompue ne perde pas la base. Volume attendu : un match de 30 tireurs × 6 séries × 10 coups ≈ 1 800 coups, quelques centaines de kilo-octets.
- **`routeur.ts`** — le transport local du §4.2.
- **`sauvegarde.ts`** — export/import du fichier `.sqlite` brut, pour qu'un appareil puisse être vidé ou remplacé sans perdre la journée.

Le moteur tourne sur le fil principal : le plus simple à écrire et à déboguer, et les volumes le permettent. Un Web Worker reste l'échappatoire si le recalcul du tableau de bord se met à saccader — le transport est déjà asynchrone, la bascule ne changerait rien au reste.

### 4.4 Le mode, et sa visibilité

Contexte `packages/client/src/contexte/Mode.tsx`, à côté de `CompetitionActive.tsx` :

- **Mode club** — transport HTTP, comportement actuel inchangé.
- **Mode autonome** — transport local, aucune requête réseau.

Le mode est choisi explicitement, mémorisé sur l'appareil, et **jamais deviné**. Une bascule automatique sur perte de réseau serait le pire des choix : l'opérateur croirait écrire dans la base du club.

**L'affichage du mode est une exigence de sûreté, pas de confort.** La pastille d'état de `App.tsx` gagne un état `autonome`, le bandeau `.contexte-actif` annonce « Autonome — cet appareil », et une teinte de fond distincte interdit la confusion au premier coup d'œil.

### 4.5 Le transfert

**a. Fichier JSON — le socle.** Réutilise `tirscore.competition` sans le modifier. Sortant : document produit par `exporterCompetition`, téléchargé, partagé par l'intention Android. Entrant : lecture de fichier, **aperçu obligatoire**, puis import. Fonctionne sans aucun réseau commun.

Ce canal n'a demandé aucun écran nouveau : le composant `ImportExport` passe par le client d'API, donc les écrans Compétitions, Disciplines, Stands et Tireurs échangent leurs documents contre le moteur embarqué sans une ligne à changer. C'est le premier dividende du choix « une application, deux transports ».

S'y ajoute une **sauvegarde de l'appareil** (`local/sauvegarde.ts`), sous forme de fichier `.sqlite` : le document d'échange transfère les *résultats*, celle-ci protège de ce qui n'a rien à voir avec le tir — un cache vidé, un appareil perdu. Le fichier est ouvert et reconnu avant d'être adopté, et la base remplacée reste disponible comme filet.

**b. HTTP direct — le confort au club.** Écran « Appareil autonome », sous `/configuration`. Quand le Pi répond à `GET /api/sante`, un choix de compétition pousse l'archive locale vers `POST /api/competitions/import`, ou tire celle du club par `GET /api/competitions/:id/export`. En mode autonome le transport est local : ce canal (`local/transfert.ts`) s'adresse **explicitement** au serveur, sans passer par lui. C'est voulu — un transfert est un geste conscient, pas un effet de bord. La carte ne s'affiche pas si le serveur ne répond pas : proposer un bouton qui échouerait ne rendrait service à personne.

**Le QR a été écarté après coup.** Il était prévu comme pointeur — le Pi affiche un code, l'appareil le scanne et sait quoi tirer par le canal (b) — car un match de 20 tireurs à 60 coups dépasse de loin ce qu'un QR transporte de façon fiable. Mais une fois le canal (b) écrit, il liste déjà les compétitions du serveur **par leur nom** : scanner un code pour apprendre un identifiant que la liste affiche en clair ne valait ni la dépendance de génération, ni la permission caméra.

L'usage qui justifierait un QR reste celui du §6.2 du document technique : apparier un téléphone à un **poste** dans l'écran de saisie. C'est une autre fonctionnalité, et elle donnerait enfin un emploi à `GET /postes/:id/engagement-courant`, aujourd'hui exposée et appelée par aucun écran.

---

## 5. Invariants à préserver

Ils sont la raison pour laquelle ce chantier est faisable. Aucun ne doit être entamé.

1. **Jamais d'identifiant dans un transfert.** Les identifiants locaux et ceux du Pi se recouvrent sans se correspondre. Le document `tirscore.competition` référence par nom et par licence ; c'est cette règle qui rend la fusion triviale. Toute tentation d'ajouter un `id` au document doit être refusée.
2. **Les coups rentrent par la porte de la saisie.** `importerCompetition` réapplique les coups via `soumettreSerie` — validation, idempotence et recalcul compris. Le retour depuis l'appareil autonome emprunte le même chemin : les totaux sont **recalculés** par le Pi, jamais recopiés.
3. **Les coups font foi** (§5.4 du document technique). `totalCalcule` et `departConfig` restent des caches ; un doute au retour se résout par `POST /engagements/:id/recalculer`.
4. **`version` et l'idempotence restent en place** en mode autonome, même sans concurrence réelle : c'est ce qui permet à la file existante et au réimport de fonctionner sans distinction de mode.
5. **Une seule compétition active, un seul match épinglé par stand.** Les index uniques partiels sont du SQLite pur ; sql.js les applique à l'identique. Ne pas les contourner côté local.
6. **`packages/shared` reste sans base ni HTTP.** Le nouveau paquet s'appelle `noyau` précisément pour que cette règle reste intacte.

---

## 6. Ordre de livraison

Chaque étape se termine sur `npm run check` au vert et laisse l'application du club fonctionnelle.

| # | Étape | Fin attendue | État |
|---|---|---|---|
| 1 | Extraire `packages/noyau` | Le serveur tourne à l'identique, tous les tests passent | fait |
| 2 | Table de routes déclarative + adaptateur Fastify | Aucun changement de comportement observable | fait |
| 3 | Moteur local : sql.js, migrations, persistance | Un match complet rejoué en base locale donne le même classement | fait |
| 4 | Transport local, mode et affichage | Un match se crée, se saisit et se classe sans serveur | fait |
| 5 | Canal fichier, sauvegarde de l'appareil | Aller-retour Pi → appareil → Pi, classements identiques | fait |
| 6 | Canal HTTP direct | Transfert en un geste au club | fait |
| 7 | Durcissement PWA | L'application démarre avion activé, sur un Android réel | précache fait, **démarrage à vérifier sur un appareil** |
| 8 | *(optionnel)* Emballage Capacitor | Un `.apk` installable sans passer par le Pi | à décider |

Les étapes 1 et 2 ne servent pas encore l'utilisateur mais **ne sont pas négociables** : c'est ce qui empêche un second moteur d'exister.

Les suites du serveur — 175 tests — ont passé chaque étape **sans qu'une seule assertion soit modifiée**. C'était le critère : une assertion qu'il faut réécrire signale un comportement qui a bougé.

---

## 7. Risques

| Risque | Portée | Réponse |
|---|---|---|
| **Démarrage de la PWA hors ligne** : installée depuis `https://tirscore.local`, dont le nom ne se résout plus loin du club | **Le risque principal du choix PWA** : s'il n'est pas levé, le reste ne sert à rien | Le service worker intercepte la navigation, le DNS ne devrait donc plus intervenir. **À vérifier sur un Android réel dès l'étape 7**, pas à la fin. Si cela résiste, l'emballage Capacitor l'élimine définitivement |
| Certificat `mkcert` absent ou expiré sur l'appareil | Empêche l'installation initiale | Documenter l'appairage d'un nouvel appareil dans `deploy/README.md` |
| Poids du WASM sql.js à précacher | Première installation | Ajouter `wasm` aux `globPatterns` de `vite.config.ts` — sinon l'application s'installe et ne démarre pas hors ligne |
| Perte de la base locale (cache vidé, désinstallation) | Une journée de match | Double emplacement de persistance et export `.sqlite`. Recommander un export fichier à chaque pause |
| Référentiel divergent : tireur créé hors ligne existant au club sous une autre orthographe | Doublons dans la base du club | L'appariement par **licence** protège les tireurs, le cas fréquent. Clubs et stands s'apparient par nom : l'aperçu d'import doit rendre les créations visibles avant confirmation |
| Moteur local sur le fil principal | Saccades éventuelles du tableau de bord | Mesurer à l'étape 4 ; bascule en Web Worker possible sans changer le transport |

---

## 8. Vérification

**Tests automatisés**

- Étapes 1-2 : les suites serveur existantes passent **sans modification de leurs assertions**. Si une assertion doit changer, c'est qu'un comportement a bougé.
- Étape 3 : migrations appliquées, `foreign_keys` actif, cascade réelle, index uniques partiels respectés.
- Étape 4 : **test d'équivalence**, le plus important du lot. Le même scénario joué contre Fastify et contre le routeur local doit produire le même classement. C'est la seule preuve qu'il n'y a bien qu'un moteur.
- Étape 5 : aller-retour Pi → autonome → Pi, sur le modèle de `echange-competition.test.ts`.

**Manuel, sur un Android réel** — rien de ce qui suit ne se vérifie sur un poste de développement.

1. Installer la PWA au club, puis **activer le mode avion**.
2. Créer compétition, stand, discipline, match ; engager 3 tireurs dont un créé sur place.
3. Saisir toutes les séries ; vérifier tableau de bord et classement local.
4. **Fermer complètement l'application, la rouvrir** : tout doit être là.
5. Exporter le fichier JSON, revenir au club, importer avec aperçu.
6. Comparer les deux classements : ils doivent être identiques.
7. Refaire l'import une seconde fois : rien ne doit être dupliqué.

---

## 9. Points volontairement laissés hors périmètre

- **Fusion de plusieurs appareils** sur un même match : un seul appareil maître.
- **Synchronisation continue** appareil ↔ Pi : le transfert est un geste manuel et conscient.
- **Résolution de conflit à l'import** au-delà de ce que font déjà `ajouter` et `remplacer`.
- **Le QR sous toutes ses formes** : hors des capacités du format pour un match entier, et redondant avec le canal HTTP direct pour désigner une compétition (§4.5).
- **Authentification** : le réseau du club reste fermé (§1 de `conception-gestion-tir.md`).
