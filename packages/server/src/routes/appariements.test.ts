import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construireApp } from '../app.js';
import { ouvrirBase } from '../db/client.js';
import { appliquerMigrations } from '../db/migrate.js';
import { semer } from '../db/seed.js';

/**
 * Séries appariées (§6.2) : deux séries tirées d'affilée puis annoncées d'un coup se saisissent
 * ensemble. Contrat, écriture, groupes servis à la saisie et aller-retour d'échange.
 */

let dossier: string;
let app: FastifyInstance;
let fermerBase: () => void;

interface DisciplineRendue {
  id: number;
  nom: string;
  typesSerie: Array<{ ordre: number; apparieSuivante: boolean }>;
}

beforeEach(async () => {
  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-appariements-'));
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

/** Remplace l'enchaînement de la discipline 1 (six séries ISSF) par celui demandé. */
async function redefinir(payload: Record<string, unknown>) {
  return app.inject({ method: 'PATCH', url: '/api/disciplines/1', payload });
}

describe('déclaration des appariements', () => {
  it('marque les séries qui se saisissent avec la suivante', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/disciplines',
      payload: { nom: 'Deux par deux', typesSerieIds: [1, 1, 1, 1], appariements: [1, 3] },
    });

    expect(reponse.statusCode).toBe(201);
    const discipline = reponse.json() as DisciplineRendue;
    expect(discipline.typesSerie.map((t) => t.apparieSuivante)).toEqual([true, false, true, false]);
  });

  it('n’apparie rien par défaut', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/disciplines',
      payload: { nom: 'Une par une', typesSerieIds: [1, 1] },
    });

    expect(reponse.statusCode).toBe(201);
    expect((reponse.json() as DisciplineRendue).typesSerie.every((t) => !t.apparieSuivante)).toBe(
      true,
    );
  });

  it('refuse un appariement qui désigne une série inexistante', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/disciplines',
      payload: { nom: 'Hors bornes', typesSerieIds: [1, 1], appariements: [5] },
    });

    expect(reponse.statusCode).toBe(400);
    expect(JSON.stringify(reponse.json())).toMatch(/appariements/i);
  });

  it('refuse un appariement en double', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/disciplines',
      payload: { nom: 'Doublon', typesSerieIds: [1, 1, 1], appariements: [1, 1] },
    });

    expect(reponse.statusCode).toBe(400);
  });

  it('retire les appariements quand on renvoie l’enchaînement sans eux', async () => {
    await redefinir({ typesSerieIds: [1, 1, 1, 1], appariements: [1, 3] });
    const reponse = await redefinir({ typesSerieIds: [1, 1, 1, 1] });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as DisciplineRendue).typesSerie.every((t) => !t.apparieSuivante)).toBe(
      true,
    );
  });
});

describe('groupes servis à la saisie', () => {
  async function groupesDe(engagementId: number) {
    const reponse = await app.inject({ method: 'GET', url: `/api/engagements/${engagementId}` });
    return (reponse.json() as { groupesSaisie: number[][] }).groupesSaisie;
  }

  it('donne une série par groupe quand rien n’est apparié', async () => {
    expect(await groupesDe(1)).toEqual([[1], [2], [3], [4], [5], [6]]);
  });

  it('regroupe les séries appariées deux à deux', async () => {
    await redefinir({
      typesSerieIds: [1, 1, 1, 1, 1, 1],
      phases: [
        { nom: 'Première mi-temps', nbSeries: 3 },
        { nom: 'Seconde mi-temps', nbSeries: 3 },
      ],
      appariements: [1, 3, 5],
    });

    expect(await groupesDe(1)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
  });

  it('suit la discipline sans rejouer l’engagement, contrairement à la phase', async () => {
    // L'appariement n'entre dans aucun calcul : il n'est pas figé en instantané sur la série, et
    // reconfigurer la discipline change donc la façon de saisir un engagement déjà créé. La phase,
    // elle, reste celle du jour où le match a été tiré — d'où l'assertion en regard.
    const avant = (await app.inject({ method: 'GET', url: '/api/engagements/1' })).json() as {
      series: Array<{ phase: { nom: string } | null }>;
    };

    await redefinir({ typesSerieIds: [1, 1, 1, 1, 1, 1], appariements: [1, 3, 5] });

    expect(await groupesDe(1)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
    const apres = (await app.inject({ method: 'GET', url: '/api/engagements/1' })).json() as {
      series: Array<{ phase: { nom: string } | null }>;
    };
    expect(apres.series.map((s) => s.phase?.nom)).toEqual(avant.series.map((s) => s.phase?.nom));
  });
});

describe('échange de configuration', () => {
  it('conserve les appariements d’un export à son import', async () => {
    await redefinir({ typesSerieIds: [1, 1, 1, 1, 1, 1], appariements: [1, 3, 5] });

    const document = (
      await app.inject({ method: 'GET', url: '/api/configuration/disciplines/export' })
    ).json() as { disciplines: Array<{ nom: string; appariements?: number[] }> };
    const exportee = document.disciplines.find((d) => d.nom.startsWith('ISSF'))!;
    expect(exportee.appariements).toEqual([1, 3, 5]);

    // Réimport sur la même base en mode « remplacer » : l'enchaînement est réécrit à l'identique.
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: { mode: 'remplacer', apercu: false, document },
    });
    expect(reponse.statusCode).toBe(200);

    const relue = (
      await app.inject({ method: 'GET', url: '/api/disciplines/1' })
    ).json() as DisciplineRendue;
    expect(relue.typesSerie.map((t) => t.apparieSuivante)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
  });

  it('lit un document antérieur, qui ne connaît pas les appariements', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: {
        mode: 'ajouter',
        apercu: false,
        document: {
          format: 'tirscore.disciplines',
          version: 1,
          typesSerie: [],
          disciplines: [{ nom: 'Document ancien', typesSerie: ['ISSF 10 m — série de 10'] }],
        },
      },
    });

    expect(reponse.statusCode).toBe(200);
    const disciplines = (
      await app.inject({ method: 'GET', url: '/api/disciplines' })
    ).json() as DisciplineRendue[];
    const importee = disciplines.find((d) => d.nom === 'Document ancien')!;
    expect(importee.typesSerie.every((t) => !t.apparieSuivante)).toBe(true);
  });
});
