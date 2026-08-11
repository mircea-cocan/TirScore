import { sql } from 'drizzle-orm';
import { route } from './table.js';

/** Sonde de santé : utile au service systemd et au diagnostic depuis un téléphone. */
export const routesSante = [
  route('GET', '/sante', ({ db }) => {
    const ligne = db.get<{ ok: number }>(sql`select 1 as ok`);
    return {
      statut: ligne?.ok === 1 ? 'ok' : 'degrade',
      horodatage: new Date().toISOString(),
    };
  }),
];
