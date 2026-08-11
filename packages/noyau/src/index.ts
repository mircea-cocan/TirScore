/**
 * Noyau applicatif : schéma de base, accès aux données et cohérences métier.
 *
 * Ce paquet ne connaît ni Fastify, ni Node, ni le navigateur. Il reçoit une connexion SQLite
 * synchrone (`better-sqlite3` sur le Pi, `sql.js` dans l'application autonome) et ne dépend que de
 * `@tirscore/shared` pour les règles de calcul. C'est ce qui permet au même moteur de tourner des
 * deux côtés sans qu'aucune règle ne soit écrite deux fois.
 */

export * from './db/schema.js';
export * from './db/types.js';

export * from './services/erreurs.js';
export * from './services/crud.js';
export * from './services/disciplines.js';
export * from './services/engagements.js';
export * from './services/classements.js';
export * from './services/competitions.js';
export * from './services/tableau-de-bord.js';
export * from './services/impact-suppression.js';
export * from './services/import-export.js';
export * from './services/echange-competition.js';

export * from './routes/index.js';
