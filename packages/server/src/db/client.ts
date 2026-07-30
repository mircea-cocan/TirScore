import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database, { type Database as BaseSqlite } from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { env } from '../env.js';
import { schema } from './schema.js';

export type Db = BetterSQLite3Database<typeof schema>;

export interface Base {
  /** Connexion brute, à fermer explicitement à l'arrêt. */
  sqlite: BaseSqlite;
  db: Db;
}

/**
 * Connexion SQLite.
 *
 * Mode WAL (§3) : plusieurs lecteurs et un rédacteur cohabitent sans blocage perceptible, ce qui
 * correspond exactement au profil d'écriture de la saisie série par série depuis plusieurs
 * téléphones.
 */

export function ouvrirBase(fichier: string = env.DATABASE_FILE): Base {
  mkdirSync(path.dirname(fichier), { recursive: true });

  const sqlite = new Database(fichier);
  sqlite.pragma('journal_mode = WAL');
  // Compromis durabilité/latence recommandé avec WAL.
  sqlite.pragma('synchronous = NORMAL');
  // SQLite n'applique les clés étrangères que si on le demande, connexion par connexion.
  sqlite.pragma('foreign_keys = ON');
  // Laisse une écriture concurrente attendre plutôt qu'échouer immédiatement.
  sqlite.pragma('busy_timeout = 5000');

  return { sqlite, db: drizzle(sqlite, { schema }) };
}
