import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construireApp } from './app.js';
import { ouvrirBase, type Db } from './db/client.js';
import { appliquerMigrations } from './db/migrate.js';
import { semer } from './db/seed.js';

/**
 * Test d'intégration : migrations réelles, base SQLite temporaire, jeu de démonstration, puis
 * appels HTTP par injection (pas de port ouvert).
 */

let dossier: string;
let app: FastifyInstance;
let db: Db;
let fermerBase: () => void;

beforeAll(async () => {
  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-test-'));
  const fichier = path.join(dossier, 'test.sqlite');

  appliquerMigrations(fichier);
  const base = ouvrirBase(fichier);
  db = base.db;
  fermerBase = () => base.sqlite.close();
  semer(db);

  app = await construireApp({ db, staticDir: null, logger: false });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  fermerBase();
  rmSync(dossier, { recursive: true, force: true });
});

describe('sonde de santé', () => {
  it('répond ok', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/sante' });

    expect(reponse.statusCode).toBe(200);
    expect(reponse.json()).toMatchObject({ statut: 'ok' });
  });
});

describe('référentiel', () => {
  it('expose le catalogue des types de série', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/types-serie' });

    expect(reponse.statusCode).toBe(200);
    const types = reponse.json() as Array<{ nom: string; scoringConfig: unknown }>;
    expect(types.length).toBeGreaterThan(0);
    // Le JSON de configuration revient désérialisé, pas en texte brut.
    expect(types[0]!.scoringConfig).toBeTypeOf('object');
  });

  it('expose les disciplines avec leur enchaînement ordonné', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/disciplines' });

    const disciplines = reponse.json() as Array<{ nom: string; typesSerie: unknown[] }>;
    const issf = disciplines.find((d) => d.nom.startsWith('ISSF'));
    expect(issf?.typesSerie).toHaveLength(6);
  });
});

describe('structure du match', () => {
  it('rend les disciplines proposées et les postes du stand', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/matchs/1' });

    expect(reponse.statusCode).toBe(200);
    const match = reponse.json() as { disciplines: unknown[]; postes: unknown[] };
    expect(match.disciplines).toHaveLength(1);
    expect(match.postes).toHaveLength(10);
  });

  it('liste les engagements du match avec leurs totaux calculés', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/matchs/1/engagements' });

    const engagements = reponse.json() as Array<{ totalCalcule: number; tireur: { nom: string } }>;
    expect(engagements).toHaveLength(4);
    expect(engagements.every((e) => e.totalCalcule > 0)).toBe(true);
  });
});

describe('saisie série par série (§6.2)', () => {
  it("renvoie le détail d'un engagement, séries et coups compris", async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/engagements/1' });

    expect(reponse.statusCode).toBe(200);
    const detail = reponse.json() as { series: Array<{ coups: unknown[] }>; total: number };
    expect(detail.series).toHaveLength(6);
    expect(detail.series[0]!.coups).toHaveLength(10);
    expect(detail.total).toBe(573);
  });

  it('est idempotente : renvoyer une série corrige au lieu de dupliquer', async () => {
    const valeurs = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10];

    const premier = await app.inject({
      method: 'PUT',
      url: '/api/engagements/1/series/1/coups',
      payload: { valeurs, temps: null },
    });
    expect(premier.statusCode).toBe(200);
    expect((premier.json() as { serie: { total: number } }).serie.total).toBe(100);

    const second = await app.inject({
      method: 'PUT',
      url: '/api/engagements/1/series/1/coups',
      payload: { valeurs, temps: null },
    });
    expect(second.statusCode).toBe(200);

    const detail = await app.inject({ method: 'GET', url: '/api/engagements/1' });
    const series = (detail.json() as { series: Array<{ ordre: number; coups: unknown[] }> }).series;
    // Toujours 6 séries de 10 coups : rien n'a été dupliqué.
    expect(series).toHaveLength(6);
    expect(series.every((s) => s.coups.length === 10)).toBe(true);
  });

  it('détecte une saisie concurrente par le jeton de version (§6.3)', async () => {
    const detail = await app.inject({ method: 'GET', url: '/api/engagements/2' });
    const version = (detail.json() as { version: number }).version;
    const valeurs = [9, 9, 9, 9, 9, 9, 9, 9, 9, 9];

    const aJour = await app.inject({
      method: 'PUT',
      url: '/api/engagements/2/series/1/coups',
      payload: { valeurs, temps: null, version },
    });
    expect(aJour.statusCode).toBe(200);

    // Le second téléphone travaillait sur la version précédente : il est refusé, pas écrasé.
    const obsolete = await app.inject({
      method: 'PUT',
      url: '/api/engagements/2/series/1/coups',
      payload: { valeurs, temps: null, version },
    });
    expect(obsolete.statusCode).toBe(409);
    expect(obsolete.json()).toMatchObject({ erreur: 'conflit' });
  });

  it('refuse une valeur hors du domaine autorisé', async () => {
    const reponse = await app.inject({
      method: 'PUT',
      url: '/api/engagements/1/series/2/coups',
      payload: { valeurs: [11, 9, 9, 9, 9, 9, 9, 9, 9, 9], temps: null },
    });

    expect(reponse.statusCode).toBe(400);
    expect(reponse.json()).toMatchObject({ erreur: 'requete_invalide' });
  });
});

describe('cohérences vérifiées (§4.3)', () => {
  it("refuse un engagement dont la discipline n'est pas proposée par le match", async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/matchs/1/engagements',
      // La discipline 2 (TAR 830) n'est pas proposée par ce match ISSF.
      payload: { tireurId: 5, disciplineId: 2, posteId: 9, relais: null },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/pas proposée/);
  });

  it("refuse un poste qui n'appartient pas au stand du match", async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/matchs/1/engagements',
      // Les postes 11 à 16 sont ceux du stand 50 m.
      payload: { tireurId: 5, disciplineId: 1, posteId: 11, relais: null },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/n'appartient pas au stand/);
  });

  it('refuse un second engagement du même tireur sur le même match', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/matchs/1/engagements',
      payload: { tireurId: 1, disciplineId: 1, posteId: 10, relais: null },
    });

    expect(reponse.statusCode).toBe(409);
  });

  it('génère la structure des séries à la création de l’engagement (§5.1)', async () => {
    const creation = await app.inject({
      method: 'POST',
      url: '/api/matchs/1/engagements',
      payload: { tireurId: 5, disciplineId: 1, posteId: 9, relais: null },
    });
    expect(creation.statusCode).toBe(201);
    const { id } = creation.json() as { id: number };

    const detail = await app.inject({ method: 'GET', url: `/api/engagements/${id}` });
    const engagement = detail.json() as {
      total: number;
      complete: boolean;
      series: Array<{ coups: Array<{ valeur: number | null }> }>;
    };

    expect(engagement.series).toHaveLength(6);
    expect(engagement.series.flatMap((s) => s.coups).every((c) => c.valeur === null)).toBe(true);
    expect(engagement.total).toBe(0);
    expect(engagement.complete).toBe(false);
  });
});

describe('classement (§5.5)', () => {
  it('classe par moyenne des 3 meilleurs et met les NC en bas', async () => {
    const reponse = await app.inject({
      method: 'GET',
      url: '/api/competitions/1/classement?discipline=1',
    });

    expect(reponse.statusCode).toBe(200);
    const corps = reponse.json() as {
      classements: Array<{
        categorie: string;
        lignes: Array<{ nom: string; rang: number | null; nonClasse: boolean }>;
      }>;
    };

    // Axe « sexe » actif dans le seed : deux catégories.
    expect(corps.classements.map((c) => c.categorie).sort()).toEqual(['Dame', 'Homme']);

    const hommes = corps.classements.find((c) => c.categorie === 'Homme')!;
    // Delcourt et Estève n'ont pas les 3 participations requises : NC, sans rang, en bas de la
    // catégorie — et rangés entre eux par score décroissant.
    const delcourt = hommes.lignes.find((l) => l.nom === 'Delcourt')!;
    expect(delcourt.nonClasse).toBe(true);
    expect(delcourt.rang).toBeNull();
    expect(hommes.lignes.map((l) => [l.nom, l.nonClasse])).toEqual([
      ['Berger', false],
      ['Delcourt', true],
      ['Estève', true],
    ]);
  });
});
