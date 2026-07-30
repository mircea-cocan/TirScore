import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';

/** Sonde de santé : utile au service systemd et au diagnostic depuis un téléphone. */
export async function routesSante(app: FastifyInstance): Promise<void> {
  app.get('/sante', async () => {
    const ligne = app.db.get<{ ok: number }>(sql`select 1 as ok`);
    return {
      statut: ligne?.ok === 1 ? 'ok' : 'degrade',
      horodatage: new Date().toISOString(),
    };
  });
}
