import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Configuration du serveur, validée au démarrage.
 *
 * Aucune adresse IP n'est codée en dur (§8) : le serveur écoute un port, et la façon dont le
 * réseau est fourni (point d'accès du Pi, routeur dédié) relève de la configuration système.
 */

/**
 * Racine du dépôt, déduite de l'emplacement du module — identique en source (`src/env.ts`) et en
 * build (`dist/env.js`), et indépendante du répertoire courant du shell.
 */
export const racineProjet = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** 0.0.0.0 : joignable depuis les téléphones du réseau local. */
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Chemin du fichier SQLite. Sur le Pi : à placer sur le SSD (§7). */
  DATABASE_FILE: z.string().default(path.join(racineProjet, 'data', 'tirscore.sqlite')),
  /** Dossier des fichiers statiques du client, construits hors Pi (§7). */
  STATIC_DIR: z.string().default(path.join(racineProjet, 'packages', 'client', 'dist')),
  /**
   * Certificat local (mkcert) émis pour le nom `tirscore.local`, requis par la PWA (§8).
   * Absents ⇒ le serveur démarre en HTTP, suffisant pour le développement.
   */
  TLS_KEY_FILE: z.string().optional(),
  TLS_CERT_FILE: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Origines autorisées en développement (le client Vite tourne sur un autre port). */
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
});

export type Env = z.infer<typeof envSchema>;

function chargerEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const resultat = envSchema.safeParse(source);
  if (!resultat.success) {
    const details = resultat.error.issues
      .map((issue) => `  - ${issue.path.join('.')} : ${issue.message}`)
      .join('\n');
    throw new Error(`Configuration invalide :\n${details}`);
  }
  return resultat.data;
}

export const env = chargerEnv();

export const estProduction = env.NODE_ENV === 'production';

/** Le TLS n'est activé que si les deux fichiers existent réellement. */
export function optionsTls(): { key: string; cert: string } | null {
  const { TLS_KEY_FILE, TLS_CERT_FILE } = env;
  if (!TLS_KEY_FILE || !TLS_CERT_FILE) return null;
  if (!existsSync(TLS_KEY_FILE) || !existsSync(TLS_CERT_FILE)) return null;
  return { key: TLS_KEY_FILE, cert: TLS_CERT_FILE };
}

export function originesCors(): string[] {
  return env.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}
