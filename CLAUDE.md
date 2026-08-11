# TirScore — repères pour Claude Code

## Ce qu'il faut lire d'abord

- `tirscore-document-technique.md` — architecture, pile, modèle de données, moteur de score. **Fait
  autorité** sur les choix techniques : ils ont été arrêtés, ne pas les rediscuter sans raison.
- `conception-gestion-tir.md` — entités et règles métier.

Les commentaires du code renvoient aux sections (`§5.3`, `§6.3`…). Garder cette convention.

## Invariants du domaine

- **Le coup est la seule donnée saisie.** Tout le reste se calcule. `engagement.total_calcule` et
  `depart_config` sont des caches : en cas de doute, les coups font foi et tout est reconstructible.
- **La structure de séries et de coups est générée** depuis la discipline, jamais saisie. La phase
  d'une série est un **instantané** pris à ce moment-là : redécouper une discipline ne rejoue pas
  les engagements existants.
- **La catégorie d'âge n'est jamais stockée** : elle se dérive de `annee_naissance` et de l'année de
  référence de la compétition. Le tireur ne porte que son **millésime** — l'âge sportif est une
  différence d'années, le jour et le mois ne servent à rien.
- **Un tireur n'a qu'un engagement par match**, sa discipline doit être proposée par le match, et
  son poste appartenir au stand du match.
- **Aucune adresse IP en dur** : les clients joignent le serveur par `tirscore.local`.
- **Une seule compétition active par instance**, et **un seul match épinglé par stand** : garantis
  par des index uniques partiels, pas par le code. Ne pas contourner.
- **Le match actif ne se stocke pas**, il se déduit (`choisirMatchActif`). Seule l'épingle, qui est
  l'exception, est en base.
- **Les horodatages `moment` sont locaux** (`YYYY-MM-DDTHH:mm`) : les comparer entre eux en texte,
  jamais à un ISO UTC. Passer par `horodatageLocal()`.

## Où va quoi

| Sujet | Emplacement |
|---|---|
| Règle de calcul, barème, agrégation, départage, classement | `packages/shared/src/` — jamais dans le serveur |
| Contrats d'API (Zod) | `packages/shared/src/api/contracts.ts` — partagés client/serveur |
| Schéma de base | `packages/server/src/db/schema.ts` |
| Accès base + cohérences métier | `packages/server/src/services/` |
| Routes HTTP | `packages/server/src/routes/` — fines, elles délèguent aux services |

Le moteur de score ne connaît ni la base ni HTTP : c'est ce qui le rend testable. Ne pas y importer
Drizzle ou Fastify.

## Contraintes techniques à ne pas oublier

- **`better-sqlite3` est synchrone.** Utiliser `.all()` / `.get()` / `.run()`. Le corps de
  `db.transaction()` **doit** être synchrone — y mettre un `await` casse la transaction.
- **Décimales** : les scores décimaux (finale ISSF) dérivent en flottant. Passer par
  `sommeExacte` / `arrondir` de `packages/shared/src/scoring/nombres.ts`, jamais par `+` direct.
- **Idempotence de la saisie** : `PUT /engagements/:id/series/:ordre/coups` remplace la série.
  Ne pas la transformer en ajout.
- **Concurrence optimiste** : le jeton `version` de l'engagement détecte deux saisies concurrentes.
  Toute écriture qui recalcule les totaux doit l'incrémenter.
- **Suppression en cascade partout**, coups compris. Toute nouvelle route de suppression doit
  exposer son `impact-suppression`, et l'écran correspondant doit l'afficher avant de confirmer.
- **Documents d'échange** (`packages/shared/src/api/documents.ts`) : référencer par nom, jamais par
  identifiant. Un import n'efface rien et passe toujours par un aperçu.
- **Classes CSS** : les écrans et `styles.css` doivent parler le même vocabulaire. Une classe posée
  dans un `.tsx` sans règle correspondante ne se voit pas — c'est passé inaperçu une fois.
- **Schémas de modification** : ne pas les dériver d'un `.partial()` du schéma de création quand
  celui-ci porte des `.default()` — Zod applique quand même le défaut, et un `PATCH` partiel écrase
  les champs absents. Redéclarer ces champs en `.optional()`.
- **Fichiers statiques** : laisser `@fastify/static` en `wildcard` par défaut. Avec `wildcard: false`
  il énumère le dossier au démarrage, et un nouveau build déposé sans redémarrage est servi en
  `text/html` par le repli SPA.

## Avant de livrer

```bash
npm run check   # types + tests + format
```

Toute modification du moteur de score se fait **avec un test** : c'est le point où se concentrent la
valeur et le risque du projet (§10). Reproduire des feuilles de match réelles plutôt que des cas
inventés quand c'est possible.

Après modification de `schema.ts` : `npm run db:generate` puis `npm run db:migrate`.
