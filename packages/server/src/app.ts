import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import statiques from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { Db } from './db/client.js';
import { env, estProduction, originesCors } from './env.js';
import { enregistrerRoutes } from './routes/index.js';
import { ErreurMetier, requeteInvalide } from './services/erreurs.js';

/**
 * Construction de l'application (§6).
 *
 * Un seul processus sert l'API *et* les fichiers statiques du client : sur le Pi, il n'y a qu'une
 * chose à lancer (§7).
 */

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
  }
}

export interface OptionsApp {
  db: Db;
  /** Dossier des fichiers statiques du client ; ignoré s'il n'existe pas encore. */
  staticDir?: string | null;
  /** Certificat local (mkcert) ; absent ⇒ écoute en HTTP. */
  https?: { key: Buffer; cert: Buffer } | null;
  /** Journalisation désactivable pour les tests. */
  logger?: boolean;
}

export async function construireApp(options: OptionsApp): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
            ...(estProduction ? {} : { transport: { target: 'pino-pretty' } }),
          },
    ...(options.https ? { https: options.https } : {}),
  });

  app.decorate('db', options.db);

  /**
   * Un corps vide annoncé en `application/json` est accepté comme « pas de corps ».
   *
   * Beaucoup de clients posent cet en-tête sur toutes leurs requêtes, y compris un DELETE sans
   * corps ; le refus par défaut de Fastify transforme alors une suppression valide en 400.
   */
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_requete, corps, termine) => {
      const texte = typeof corps === 'string' ? corps.trim() : '';
      if (texte === '') return termine(null, undefined);
      try {
        termine(null, JSON.parse(texte));
      } catch {
        termine(requeteInvalide('Corps JSON illisible'), undefined);
      }
    },
  );

  await app.register(cors, { origin: estProduction ? false : originesCors() });

  app.setErrorHandler((erreur: FastifyError | Error, requete, reponse) => {
    if (erreur instanceof ErreurMetier) {
      return reponse
        .status(erreur.statut)
        .send({ erreur: erreur.code, message: erreur.message, details: erreur.details });
    }
    if (erreur instanceof ZodError) {
      return reponse.status(400).send({
        erreur: 'requete_invalide',
        message: 'Contrat de requête non respecté',
        details: erreur.issues,
      });
    }
    // Contraintes SQLite : on les traduit plutôt que de renvoyer un 500 opaque.
    const message = erreur.message ?? '';
    if (message.includes('UNIQUE constraint failed')) {
      return reponse
        .status(409)
        .send({ erreur: 'conflit', message: 'Contrainte d’unicité violée', details: message });
    }
    if (message.includes('FOREIGN KEY constraint failed')) {
      return reponse.status(400).send({
        erreur: 'requete_invalide',
        message: 'Référence inexistante (clé étrangère)',
        details: message,
      });
    }

    const statut = 'statusCode' in erreur ? (erreur.statusCode ?? 500) : 500;

    // Une requête mal formée est une erreur de l'appelant, pas une panne : on lui rend le motif
    // exact plutôt qu'un « Erreur interne » qui ne lui apprend rien.
    if (statut >= 400 && statut < 500) {
      requete.log.warn({ err: erreur }, 'Requête rejetée');
      return reponse.status(statut).send({
        erreur: 'code' in erreur && erreur.code ? erreur.code : 'requete_invalide',
        message: erreur.message,
      });
    }

    requete.log.error({ err: erreur }, 'Erreur non gérée');
    return reponse.status(statut).send({ erreur: 'erreur_serveur', message: 'Erreur interne' });
  });

  await app.register(enregistrerRoutes, { prefix: '/api' });

  const staticDir = options.staticDir === undefined ? env.STATIC_DIR : options.staticDir;
  if (staticDir && existsSync(staticDir)) {
    // `wildcard: true` (défaut) résout le fichier à chaque requête. Avec `wildcard: false`, le
    // plugin énumère le dossier au démarrage : déposer un nouveau build sur le Pi sans redémarrer
    // le service ferait retomber les nouveaux fichiers sur le repli SPA, servis en text/html.
    await app.register(statiques, { root: path.resolve(staticDir) });

    // Repli SPA : les routes du navigateur (/tireurs, /matchs/3…) doivent rendre l'index, le
    // routage vivant côté client.
    app.setNotFoundHandler((requete, reponse) => {
      if (requete.url.startsWith('/api')) {
        return reponse
          .status(404)
          .send({ erreur: 'introuvable', message: `Route inconnue : ${requete.url}` });
      }
      // Un chemin qui porte une extension vise un fichier : le manquer est une vraie erreur, pas
      // une route applicative. Renvoyer l'index masquerait un déploiement incomplet.
      const dernierSegment = requete.url.split('?')[0]?.split('/').at(-1) ?? '';
      if (dernierSegment.includes('.')) {
        return reponse
          .status(404)
          .send({ erreur: 'introuvable', message: `Fichier absent : ${requete.url}` });
      }
      return reponse.sendFile('index.html');
    });
  } else {
    app.log.warn(
      staticDir
        ? `Client non construit (${staticDir} absent) : seule l'API est servie.`
        : "Service des fichiers statiques désactivé : seule l'API est servie.",
    );
  }

  return app;
}
