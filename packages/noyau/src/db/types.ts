import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type { schema } from './schema.js';

/**
 * Type de connexion, volontairement neutre vis-à-vis du pilote.
 *
 * Le noyau tourne sur deux SQLite : `better-sqlite3` sur le Pi et `sql.js` (WASM) dans le
 * navigateur, pour l'application autonome. Les deux pilotes ne diffèrent que par le résultat d'un
 * `.run()` — `RunResult` d'un côté, `void` de l'autre — d'où le `unknown` ici : il accepte les deux
 * sans rien perdre du typage des requêtes.
 *
 * Les deux sont **synchrones**. C'est la contrainte structurante du projet : le corps d'un
 * `db.transaction()` ne doit jamais contenir d'`await`, sinon la transaction se referme avant le
 * travail (§3).
 */
export type Db = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

/** Connexion ouverte par `db.transaction()`. */
export type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Ce qui suffit pour lire : une connexion ou une transaction en cours.
 *
 * Les vérifications de cohérence sont appelées aussi bien depuis l'extérieur d'une transaction que
 * depuis son intérieur ; les typer sur `Lecteur` évite de les dédoubler.
 */
export type Lecteur = Db | Transaction;
