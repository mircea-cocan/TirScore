import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { type Db, schema } from '@tirscore/noyau';
import Database, { type Database as BaseSqlite } from 'better-sqlite3';
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3';
import { env } from '../env.js';

export type { Db };

export interface Base {
  /** Connexion brute, à fermer explicitement à l'arrêt. */
  sqlite: BaseSqlite;
  /**
   * Connexion typée sur le pilote **concret**, et non sur le `Db` neutre du noyau.
   *
   * Le migrateur de Drizzle est propre à son pilote : il réclame un `BetterSQLite3Database`.
   * Le sens qui compte est de toute façon l'autre — le type concret est accepté partout où le
   * noyau attend un `Db`, ce qui laisse les services indifférents au pilote.
   */
  db: BetterSQLite3Database<typeof schema>;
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
