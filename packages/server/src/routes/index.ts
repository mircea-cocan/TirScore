import type { FastifyInstance } from 'fastify';
import { routesClassements } from './classements.js';
import { routesEngagements } from './engagements.js';
import { routesMatchs } from './matchs.js';
import { routesReferentiel } from './referentiel.js';
import { routesImportExport } from './import-export.js';
import { routesSante } from './sante.js';
import { routesTableauDeBord } from './tableau-de-bord.js';

/** Points d'accès de l'API (§6.1). */
export async function enregistrerRoutes(app: FastifyInstance): Promise<void> {
  await app.register(routesSante);
  await app.register(routesReferentiel);
  await app.register(routesMatchs);
  await app.register(routesEngagements);
  await app.register(routesClassements);
  await app.register(routesTableauDeBord);
  await app.register(routesImportExport);
}
