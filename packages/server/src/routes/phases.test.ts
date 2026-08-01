import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construireApp } from '../app.js';
import { ouvrirBase, type Db } from '../db/client.js';
import { appliquerMigrations } from '../db/migrate.js';
import { semer } from '../db/seed.js';

/** Découpage d'une discipline en phases (§9) : contrat, écriture, et instantané des engagements. */

let dossier: string;
let app: FastifyInstance;
let fermerBase: () => void;

interface DisciplineRendue {
  id: number;
  nom: string;
  typesSerie: Array<{ ordre: number; phase: { nom: string; ordre: number } | null }>;
}

beforeEach(async () => {
  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-phases-'));
  const fichier = path.join(dossier, 'test.sqlite');

  appliquerMigrations(fichier);
  const base = ouvrirBase(fichier);
  fermerBase = () => base.sqlite.close();
  semer(base.db);

  app = await construireApp({ db: base.db, staticDir: null, logger: false });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  fermerBase();
  rmSync(dossier, { recursive: true, force: true });
});

describe('déclaration des phases', () => {
  it('découpe l’enchaînement en tranches consécutives', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/disciplines',
      payload: {
        nom: 'ISSF 25 m',
        typesSerieIds: [1, 1, 1, 1, 1, 1],
        phases: [
          { nom: 'Précision', nbSeries: 3 },
          { nom: 'Vitesse', nbSeries: 3 },
        ],
      },
    });

    expect(reponse.statusCode).toBe(201);
    const discipline = reponse.json() as DisciplineRendue;
    expect(discipline.typesSerie.map((t) => t.phase?.nom)).toEqual([
      'Précision',
      'Précision',
      'Précision',
      'Vitesse',
      'Vitesse',
      'Vitesse',
    ]);
    expect(discipline.typesSerie.map((t) => t.phase?.ordre)).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it('refuse un découpage qui ne couvre pas toutes les séries', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/disciplines',
      payload: {
        nom: 'Découpage bancal',
        typesSerieIds: [1, 1, 1, 1],
        phases: [{ nom: 'Précision', nbSeries: 3 }],
      },
    });

    expect(reponse.statusCode).toBe(400);
    expect(JSON.stringify(reponse.json())).toMatch(/couvrir exactement/);
  });

  it('accepte une discipline sans phases', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/disciplines',
      payload: { nom: 'Sans découpage', typesSerieIds: [1, 1] },
    });

    expect(reponse.statusCode).toBe(201);
    expect((reponse.json() as DisciplineRendue).typesSerie.every((t) => t.phase === null)).toBe(
      true,
    );
  });

  it('retire les phases quand on renvoie l’enchaînement sans elles', async () => {
    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/disciplines/1',
      payload: { typesSerieIds: [1, 1, 1] },
    });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as DisciplineRendue).typesSerie.every((t) => t.phase === null)).toBe(
      true,
    );
  });
});

describe('instantané dans les engagements', () => {
  it('porte la phase sur chaque série générée', async () => {
    const detail = (await app.inject({ method: 'GET', url: '/api/engagements/1' })).json() as {
      series: Array<{ ordre: number; phase: { nom: string } | null }>;
      phases: Array<{ nom: string; total: number }>;
    };

    expect(detail.series.map((s) => s.phase?.nom)).toEqual([
      'Première mi-temps',
      'Première mi-temps',
      'Première mi-temps',
      'Seconde mi-temps',
      'Seconde mi-temps',
      'Seconde mi-temps',
    ]);
    expect(detail.phases.map((p) => p.nom)).toEqual(['Première mi-temps', 'Seconde mi-temps']);
  });

  it('ne rejoue pas les engagements déjà créés quand la discipline est redécoupée', async () => {
    const avant = (await app.inject({ method: 'GET', url: '/api/engagements/1' })).json() as {
      phases: Array<{ nom: string }>;
    };
    expect(avant.phases).toHaveLength(2);

    await app.inject({
      method: 'PATCH',
      url: '/api/disciplines/1',
      payload: {
        typesSerieIds: [1, 1, 1, 1, 1, 1],
        phases: [{ nom: 'Tout d’un bloc', nbSeries: 6 }],
      },
    });

    // Le match a été tiré avec l'ancien découpage : l'engagement le conserve.
    const apres = (await app.inject({ method: 'GET', url: '/api/engagements/1' })).json() as {
      phases: Array<{ nom: string }>;
    };
    expect(apres.phases.map((p) => p.nom)).toEqual(['Première mi-temps', 'Seconde mi-temps']);
  });

  it('applique le nouveau découpage aux engagements créés ensuite', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/api/disciplines/1',
      payload: {
        typesSerieIds: [1, 1, 1, 1, 1, 1],
        phases: [{ nom: 'Tout d’un bloc', nbSeries: 6 }],
      },
    });

    const creation = await app.inject({
      method: 'POST',
      url: '/api/matchs/3/engagements',
      payload: { tireurId: 4, disciplineId: 1, posteId: 7, relais: null },
    });
    expect(creation.statusCode).toBe(201);
    const { id } = creation.json() as { id: number };

    const detail = (await app.inject({ method: 'GET', url: `/api/engagements/${id}` })).json() as {
      series: Array<{ phase: { nom: string } | null }>;
    };
    expect(detail.series.every((s) => s.phase?.nom === 'Tout d’un bloc')).toBe(true);
  });
});
