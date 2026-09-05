import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construireApp } from '../app.js';
import { ouvrirBase, type Db } from '../db/client.js';
import { appliquerMigrations } from '../db/migrate.js';
import { semer } from '../db/seed.js';

/**
 * Modification et suppression : cohérences métier maintenues, et cascade effectivement totale.
 *
 * Base neuve pour chaque test : les suppressions en cascade détruisent trop de choses pour qu'on
 * puisse enchaîner les cas sur un jeu de données partagé.
 */

let dossier: string;
let app: FastifyInstance;
let db: Db;
let fermerBase: () => void;

beforeEach(async () => {
  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-admin-'));
  const fichier = path.join(dossier, 'test.sqlite');

  appliquerMigrations(fichier);
  const base = ouvrirBase(fichier);
  db = base.db;
  fermerBase = () => base.sqlite.close();
  semer(db);

  app = await construireApp({ db, staticDir: null, logger: false });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  fermerBase();
  rmSync(dossier, { recursive: true, force: true });
});

/** Compte les lignes d'une table, pour vérifier ce que la cascade a emporté. */
function compter(table: string): number {
  return (db.$client.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
}

/**
 * Une base en service contient des `scoring_config` écrits par les versions précédentes : eux ne
 * repassent jamais par une écriture. Les traduire à la seule écriture ne suffisait pas — l'écran
 * d'administration recevait un objet sans règle de mouche et ne s'affichait plus.
 */
describe('configurations écrites par une version antérieure', () => {
  /** Écrit un `scoring_config` dans l'ancienne forme, sans passer par l'API. */
  function insererTypeSerieAncien(nom: string, seuilMouche: number | null): void {
    db.$client
      .prepare(
        `insert into type_serie (nom, famille_score, cible, nb_coups, nb_coups_retenus, scoring_config)
         values (?, 'precision', 'C50', 10, null, ?)`,
      )
      .run(
        nom,
        JSON.stringify({
          valeurs: { type: 'intervalle', min: 0, max: 10, pas: 1 },
          bareme: { type: 'identite' },
          seuilMouche,
          seuilDix: 10,
          tempsRequis: false,
        }),
      );
  }

  it('les rend au catalogue dans la forme courante', async () => {
    insererTypeSerieAncien('Ancien avec seuil', 10.9);
    insererTypeSerieAncien('Ancien sans seuil', null);

    const reponse = await app.inject({ method: 'GET', url: '/api/types-serie' });

    expect(reponse.statusCode).toBe(200);
    const types = reponse.json() as Array<{
      nom: string;
      scoringConfig: { mouche: unknown; seuilMouche?: unknown };
    }>;

    const avec = types.find((t) => t.nom === 'Ancien avec seuil')!;
    expect(avec.scoringConfig.mouche).toEqual({ type: 'deduite', seuil: 10.9 });
    expect(avec.scoringConfig).not.toHaveProperty('seuilMouche');

    const sans = types.find((t) => t.nom === 'Ancien sans seuil')!;
    expect(sans.scoringConfig.mouche).toEqual({ type: 'aucune' });
  });

  it('les rend aussi au détail, que l’écran d’édition consomme', async () => {
    insererTypeSerieAncien('Ancien avec seuil', 10.9);
    const types = (await app.inject({ method: 'GET', url: '/api/types-serie' })).json() as Array<{
      id: number;
      nom: string;
    }>;
    const ancien = types.find((t) => t.nom === 'Ancien avec seuil')!;

    const reponse = await app.inject({ method: 'GET', url: `/api/types-serie/${ancien.id}` });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as { scoringConfig: { mouche: unknown } }).scoringConfig.mouche).toEqual(
      { type: 'deduite', seuil: 10.9 },
    );
  });
});

describe('modification du référentiel', () => {
  it('applique une modification partielle sans écraser le reste', async () => {
    const avant = (await app.inject({ method: 'GET', url: '/api/tireurs/1' })).json() as {
      nom: string;
      prenom: string;
      licence: string;
    };

    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/tireurs/1',
      payload: { nom: 'Ardent-Dubois' },
    });

    expect(reponse.statusCode).toBe(200);
    const apres = reponse.json() as { nom: string; prenom: string; licence: string };
    expect(apres.nom).toBe('Ardent-Dubois');
    expect(apres.prenom).toBe(avant.prenom);
    expect(apres.licence).toBe(avant.licence);
  });

  it('refuse une modification vide', async () => {
    const reponse = await app.inject({ method: 'PATCH', url: '/api/clubs/1', payload: {} });

    expect(reponse.statusCode).toBe(400);
  });

  it('ne remet pas un champ absent à sa valeur par défaut', async () => {
    // Piège de `.partial()` en Zod : le champ devient facultatif mais son `.default()` s'applique
    // quand même. Un PATCH sur le seul nom effacerait alors l'affiliation.
    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/clubs/1',
      payload: { nom: 'Stand de tir du Val — section pistolet' },
    });

    expect((reponse.json() as { affiliation: string | null }).affiliation).toBe('01 23 456');
  });

  it('rend 404 sur une entité inexistante', async () => {
    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/clubs/9999',
      payload: { nom: 'Fantôme' },
    });

    expect(reponse.statusCode).toBe(404);
  });

  it("remplace l'enchaînement des types de série d'une discipline", async () => {
    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/disciplines/1',
      payload: { typesSerieIds: [1, 2] },
    });

    expect(reponse.statusCode).toBe(200);
    const discipline = reponse.json() as { typesSerie: Array<{ ordre: number }> };
    expect(discipline.typesSerie.map((t) => t.ordre)).toEqual([1, 2]);
  });
});

describe('postes d’un stand', () => {
  it('ajoute des postes sans toucher aux existants', async () => {
    const reponse = await app.inject({
      method: 'PUT',
      url: '/api/stands/1/postes',
      payload: { nbPostes: 14 },
    });

    expect(reponse.statusCode).toBe(200);
    const { postes } = reponse.json() as { postes: Array<{ id: number; numero: number }> };
    expect(postes).toHaveLength(14);
    // Le poste 1 garde son identité, donc ses engagements.
    expect(postes[0]!.id).toBe(1);
  });

  it('supprime les postes en trop et les engagements qui les occupaient', async () => {
    const engagementsAvant = compter('engagement');

    const reponse = await app.inject({
      method: 'PUT',
      url: '/api/stands/1/postes',
      payload: { nbPostes: 2 },
    });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as { postes: unknown[] }).postes).toHaveLength(2);
    // Les tireurs des postes 3 et 4 perdent leurs engagements.
    expect(compter('engagement')).toBeLessThan(engagementsAvant);
  });
});

describe('impact d’une suppression', () => {
  it('annonce ce qu’une suppression de club emporte', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/clubs/1/impact-suppression' });

    expect(reponse.statusCode).toBe(200);
    const impact = reponse.json() as {
      tireurs: number;
      engagements: number;
      coups: number;
    };
    expect(impact.tireurs).toBe(4);
    expect(impact.engagements).toBe(10);
    // Les coups d'Estève, du club voisin, ne sont pas comptés.
    expect(impact.coups).toBe(550);
  });

  it('annonce les coups perdus avec un match', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/matchs/1/impact-suppression' });

    const impact = reponse.json() as { engagements: number; coups: number };
    expect(impact.engagements).toBe(4);
    expect(impact.coups).toBe(240);
  });
});

describe('suppression en cascade', () => {
  it('supprimer un club efface ses tireurs, engagements, séries et coups', async () => {
    const reponse = await app.inject({ method: 'DELETE', url: '/api/clubs/1' });

    expect(reponse.statusCode).toBe(204);
    // Seul Estève, du club voisin, subsiste — avec son unique engagement.
    expect(compter('tireur')).toBe(1);
    expect(compter('engagement')).toBe(1);
    expect(compter('serie')).toBe(6);
    expect(compter('coup')).toBe(60);
  });

  it('supprimer un match efface ses engagements et leurs coups', async () => {
    await app.inject({ method: 'DELETE', url: '/api/matchs/1' });

    expect(compter('match')).toBe(3);
    expect(compter('engagement')).toBe(7);
    expect(compter('serie')).toBe(42);
  });

  it('supprimer une compétition efface ses matchs', async () => {
    await app.inject({ method: 'DELETE', url: '/api/competitions/1' });

    expect(compter('match')).toBe(0);
    expect(compter('engagement')).toBe(0);
  });

  it('supprimer un stand efface ses postes et les matchs qui s’y déroulent', async () => {
    await app.inject({ method: 'DELETE', url: '/api/stands/1' });

    expect(compter('poste')).toBe(6);
    // Seul le match de l'après-midi, sur le stand 50 mètres, survit.
    expect(compter('match')).toBe(1);
    expect(compter('engagement')).toBe(0);
  });

  it('accepte une suppression annoncée en application/json sans corps', async () => {
    // Le navigateur envoyait `Content-Type: application/json` sur un DELETE sans corps ; Fastify
    // rejetait la requête. `app.inject` sans en-tête ne reproduisait pas le cas.
    const reponse = await app.inject({
      method: 'DELETE',
      url: '/api/engagements/1',
      headers: { 'content-type': 'application/json' },
    });

    expect(reponse.statusCode).toBe(204);
  });

  it('rend 404 sur une suppression déjà faite', async () => {
    await app.inject({ method: 'DELETE', url: '/api/clubs/2' });
    const seconde = await app.inject({ method: 'DELETE', url: '/api/clubs/2' });

    expect(seconde.statusCode).toBe(404);
  });
});

describe('modification d’un engagement', () => {
  it('change de poste sans toucher aux coups', async () => {
    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/engagements/1',
      payload: { posteId: 8 },
    });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as { posteId: number }).posteId).toBe(8);

    const detail = await app.inject({ method: 'GET', url: '/api/engagements/1' });
    expect((detail.json() as { total: number }).total).toBe(573);
  });

  it("refuse un poste qui n'appartient pas au stand du match", async () => {
    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/engagements/1',
      payload: { posteId: 11 },
    });

    expect(reponse.statusCode).toBe(400);
  });

  it('refuse un changement de discipline qui perdrait des coups', async () => {
    // On propose la seconde discipline sur le match avant d'essayer d'y basculer.
    await app.inject({
      method: 'PATCH',
      url: '/api/matchs/1',
      payload: { disciplinesIds: [1, 2] },
    });

    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/engagements/1',
      payload: { disciplineId: 2 },
    });

    expect(reponse.statusCode).toBe(409);
    expect(reponse.json()).toMatchObject({ erreur: 'conflit' });
    expect((reponse.json() as { details: { coupsSaisis: number } }).details.coupsSaisis).toBe(60);
  });

  it('régénère la structure quand le changement de discipline est forcé', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/api/matchs/1',
      payload: { disciplinesIds: [1, 2] },
    });

    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/engagements/1',
      payload: { disciplineId: 2, forcer: true },
    });

    expect(reponse.statusCode).toBe(200);

    const detail = await app.inject({ method: 'GET', url: '/api/engagements/1' });
    const engagement = detail.json() as {
      total: number;
      series: Array<{ coups: Array<{ valeur: number | null }> }>;
    };
    // La discipline 2 (TAR) n'enchaîne qu'une série de 13 coups, tous vides.
    expect(engagement.series).toHaveLength(1);
    expect(engagement.series[0]!.coups).toHaveLength(13);
    expect(engagement.total).toBe(0);
  });
});

describe('disciplines proposées par un match', () => {
  it('retirer une discipline supprime les engagements devenus incohérents', async () => {
    expect(compter('engagement')).toBe(11);

    const reponse = await app.inject({
      method: 'PATCH',
      url: '/api/matchs/1',
      // Le match ne propose plus que la discipline 2 : les engagements en discipline 1 sautent.
      payload: { disciplinesIds: [2] },
    });

    expect(reponse.statusCode).toBe(200);
    expect(compter('engagement')).toBe(7);
  });
});
