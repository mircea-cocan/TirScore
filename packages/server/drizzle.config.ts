import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'drizzle-kit';

// Même emplacement par défaut que le serveur : <racine du dépôt>/data/tirscore.sqlite
const racineProjet = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fichier = process.env.DATABASE_FILE ?? path.join(racineProjet, 'data', 'tirscore.sqlite');

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: fichier },
  strict: true,
  verbose: true,
});
