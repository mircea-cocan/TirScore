import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { env } from '../env.js';
import { ouvrirBase } from './client.js';

/**
 * Applique les migrations versionnées produites par Drizzle Kit (§3).
 * Idempotent : les migrations déjà appliquées sont ignorées.
 */

// Les migrations vivent dans `@tirscore/noyau` : l'application autonome, qui crée sa base dans le
// navigateur, en a besoin autant que le serveur. Le chemin vaut depuis `src/db` comme depuis
// `dist/db`, tous deux à deux niveaux sous `packages/server`.
const dossierMigrations = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../noyau/drizzle',
);

export function appliquerMigrations(fichier = env.DATABASE_FILE): void {
  const { sqlite, db } = ouvrirBase(fichier);
  try {
    migrate(db, { migrationsFolder: dossierMigrations });
  } finally {
    sqlite.close();
  }
}

// Exécution directe : `npm run db:migrate`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  appliquerMigrations();
  console.log(`Migrations appliquées sur ${env.DATABASE_FILE}`);
}
