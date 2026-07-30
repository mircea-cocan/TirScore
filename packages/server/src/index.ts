import { readFileSync } from 'node:fs';
import { construireApp } from './app.js';
import { ouvrirBase } from './db/client.js';
import { env, optionsTls } from './env.js';

/**
 * Point d'entrée : un seul processus pour l'API, le moteur de score et les fichiers statiques (§7).
 * Le service systemd du Pi lance exactement cette commande.
 */

/** Lecture des certificats mkcert, s'ils sont configurés et présents. */
function lireCertificats(): { key: Buffer; cert: Buffer } | null {
  const tls = optionsTls();
  if (!tls) return null;
  return { key: readFileSync(tls.key), cert: readFileSync(tls.cert) };
}

async function demarrer(): Promise<void> {
  const { sqlite, db } = ouvrirBase();
  // HTTPS est requis par la PWA (service worker, installation) — certificat émis pour le nom
  // `tirscore.local`, jamais pour une IP, afin de survivre à un changement de topologie (§8).
  const https = lireCertificats();

  const app = await construireApp({ db, https });

  if (!https) {
    app.log.warn(
      'Démarrage en HTTP : les fonctions PWA hors-ligne resteront inactives. ' +
        'Renseigner TLS_KEY_FILE et TLS_CERT_FILE (mkcert) pour un contexte sécurisé.',
    );
  }

  const fermer = async (signal: string) => {
    app.log.info(`${signal} reçu, arrêt en cours`);
    await app.close();
    sqlite.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void fermer('SIGINT'));
  process.on('SIGTERM', () => void fermer('SIGTERM'));

  await app.listen({ host: env.HOST, port: env.PORT });
  app.log.info(
    `TirScore écoute sur ${https ? 'https' : 'http'}://${env.HOST}:${env.PORT} ` +
      `(base : ${env.DATABASE_FILE})`,
  );
}

demarrer().catch((erreur) => {
  console.error('Échec du démarrage du serveur :', erreur);
  process.exit(1);
});
