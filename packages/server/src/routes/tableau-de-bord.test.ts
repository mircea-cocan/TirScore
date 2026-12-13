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
 * Contexte actif et tableau de bord.
 *
 * Le seed place le troisième match du stand 10 mètres le jour même : c'est lui que le tableau de
 * bord doit retenir sans épingle.
 */

let dossier: string;
let app: FastifyInstance;
let db: Db;
let fermerBase: () => void;

interface LigneTableau {
  posteNumero: number;
  tireur: { nom: string };
  rang: number | null;
  total: number;
  nbDix: number;
  nbMouches: number;
  nbSeriesCompletes: number;
  nbSeries: number;
  series: Array<{ ordre: number; total: number; complete: boolean; entame: boolean }>;
}

beforeEach(async () => {
  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-bord-'));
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

describe('compétition active', () => {
  it('est posée par le seed', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/competitions/active' });

    expect(reponse.statusCode).toBe(200);
    const { competition } = reponse.json() as { competition: { id: number; type: string } | null };
    expect(competition?.type).toBe('interne');
  });

  it("bascule d'une compétition à l'autre sans en laisser deux actives", async () => {
    const reponse = await app.inject({ method: 'POST', url: '/api/competitions/2/activer' });
    expect(reponse.statusCode).toBe(200);

    const active = (
      (await app.inject({ method: 'GET', url: '/api/competitions/active' })).json() as {
        competition: { id: number };
      }
    ).competition;
    expect(active.id).toBe(2);

    const toutes = (await app.inject({ method: 'GET', url: '/api/competitions' })).json() as Array<{
      id: number;
      active: boolean;
    }>;
    expect(toutes.filter((c) => c.active)).toHaveLength(1);
  });

  it('rend 404 sur une compétition inexistante', async () => {
    const reponse = await app.inject({ method: 'POST', url: '/api/competitions/999/activer' });

    expect(reponse.statusCode).toBe(404);
  });
});

describe('résumé des stands', () => {
  it('retient le match du jour sur le stand 10 mètres', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/tableau-de-bord' });

    expect(reponse.statusCode).toBe(200);
    const { stands } = reponse.json() as {
      stands: Array<{
        stand: { nom: string };
        match: { id: number } | null;
        source: string | null;
        nbPostes: number;
        nbEngagements: number;
      }>;
    };

    const dixMetres = stands.find((s) => s.stand.nom.includes('10'))!;
    expect(dixMetres.source).toBe('deduit');
    expect(dixMetres.match?.id).toBe(3);
    expect(dixMetres.nbPostes).toBe(10);
    // Delcourt n'a tiré que le premier match : quatre tireurs sur le match du jour.
    expect(dixMetres.nbEngagements).toBe(4);
  });

  it('annonce le prochain match quand le stand ne tire pas encore', async () => {
    const { stands } = (
      await app.inject({ method: 'GET', url: '/api/tableau-de-bord' })
    ).json() as {
      stands: Array<{
        stand: { nom: string };
        match: unknown;
        source: string | null;
        prochain: { id: number } | null;
      }>;
    };

    const cinquante = stands.find((s) => s.stand.nom.includes('50'))!;
    // Le match TAR est programmé demain : rien à afficher aujourd'hui, mais la date est annoncée.
    expect(cinquante.match).toBeNull();
    expect(cinquante.source).toBeNull();
    expect(cinquante.prochain?.id).toBe(4);
  });
});

describe('épingle', () => {
  it('force un match comme actif quelle que soit l’heure', async () => {
    // Le match 1 date de deux mois : sans épingle, il ne serait jamais retenu.
    const reponse = await app.inject({
      method: 'PUT',
      url: '/api/matchs/1/epingle',
      payload: { epingle: true },
    });
    expect(reponse.statusCode).toBe(200);

    const { stands } = (
      await app.inject({ method: 'GET', url: '/api/tableau-de-bord' })
    ).json() as {
      stands: Array<{
        stand: { nom: string };
        match: { id: number } | null;
        source: string | null;
      }>;
    };

    const dixMetres = stands.find((s) => s.stand.nom.includes('10'))!;
    expect(dixMetres.match?.id).toBe(1);
    expect(dixMetres.source).toBe('epingle');
  });

  it('reste exclusive au sein d’un stand', async () => {
    await app.inject({ method: 'PUT', url: '/api/matchs/1/epingle', payload: { epingle: true } });
    await app.inject({ method: 'PUT', url: '/api/matchs/2/epingle', payload: { epingle: true } });

    const matchs = (await app.inject({ method: 'GET', url: '/api/matchs' })).json() as Array<{
      id: number;
      epingle: boolean;
    }>;
    expect(matchs.filter((m) => m.epingle).map((m) => m.id)).toEqual([2]);
  });

  it('se détache et rend la main à la déduction', async () => {
    await app.inject({ method: 'PUT', url: '/api/matchs/1/epingle', payload: { epingle: true } });
    await app.inject({ method: 'PUT', url: '/api/matchs/1/epingle', payload: { epingle: false } });

    const { stands } = (
      await app.inject({ method: 'GET', url: '/api/tableau-de-bord' })
    ).json() as {
      stands: Array<{
        stand: { nom: string };
        match: { id: number } | null;
        source: string | null;
      }>;
    };

    const dixMetres = stands.find((s) => s.stand.nom.includes('10'))!;
    expect(dixMetres.match?.id).toBe(3);
    expect(dixMetres.source).toBe('deduit');
  });
});

describe('classement live du match actif', () => {
  it('classe par total et expose l’avancement de chaque tireur', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' });

    expect(reponse.statusCode).toBe(200);
    const { lignes } = reponse.json() as { lignes: LigneTableau[] };

    expect(lignes).toHaveLength(4);
    // Les lignes arrivent dans l'ordre des postes ; le rang porte le classement.
    expect(lignes.map((l) => l.posteNumero)).toEqual([1, 2, 3, 5]);

    const ardent = lignes.find((l) => l.tireur.nom === 'Ardent')!;
    expect(ardent.rang).toBe(1);
    expect(ardent.total).toBe(573);
    expect(ardent.nbSeriesCompletes).toBe(6);

    const berger = lignes.find((l) => l.tireur.nom === 'Berger')!;
    expect(berger.nbSeries).toBe(6);
    expect(berger.nbSeriesCompletes).toBe(4);
  });

  it('montre une série entamée comme total partiel, pas comme trou', async () => {
    const { lignes } = (
      await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' })
    ).json() as { lignes: LigneTableau[] };

    const esteve = lignes.find((l) => l.tireur.nom === 'Estève')!;
    const troisieme = esteve.series.find((s) => s.ordre === 3)!;

    expect(troisieme.entame).toBe(true);
    expect(troisieme.complete).toBe(false);
    expect(troisieme.total).toBe(38);
    // Deux séries pleines plus la partielle.
    expect(esteve.total).toBe(94 + 93 + 38);
  });

  it('reflète immédiatement une correction de série', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/engagements/3/series/1/coups',
      payload: { valeurs: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], temps: null },
    });

    const { lignes } = (
      await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' })
    ).json() as { lignes: LigneTableau[] };

    const ardent = lignes.find((l) => l.tireur.nom === 'Ardent')!;
    expect(ardent.total).toBe(573 - 95);
    expect(ardent.series.find((s) => s.ordre === 1)!.total).toBe(0);
  });

  it('lit les coups, pas le total mis en cache', async () => {
    // On corrompt volontairement le cache de l'engagement : le tableau ne doit pas le suivre.
    // Règle d'or du §5.4 — en cas de doute, les coups font foi.
    db.$client.prepare('update engagement set total_calcule = 1 where id = 3').run();

    const { lignes } = (
      await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' })
    ).json() as { lignes: LigneTableau[] };

    expect(lignes.find((l) => l.tireur.nom === 'Ardent')!.total).toBe(573);
  });

  /**
   * Le tableau de bord a son propre chargeur de coups — deux requêtes pour tout le match, l'écran
   * étant rafraîchi en continu. Il avait été oublié lors de l'ajout de la mouche : la colonne
   * n'était pas lue, et le compteur restait à zéro alors que le départage, lui, comptait juste.
   */
  it('compte les mouches saisies, sans les confondre avec les 10', async () => {
    // Engagement 3 : celui d'Ardent sur le match actif de ce stand — le seul que l'écran affiche.
    const soumission = await app.inject({
      method: 'PUT',
      url: '/api/engagements/3/series/1/coups',
      payload: {
        valeurs: [10, 10, 10, 10, 9, 9, 9, 9, 9, 9],
        mouches: [true, false, true, false, false, false, false, false, false, false],
        temps: null,
      },
    });
    expect(soumission.statusCode).toBe(200);

    const { lignes } = (
      await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' })
    ).json() as { lignes: LigneTableau[] };

    const ardent = lignes.find((l) => l.tireur.nom === 'Ardent')!;
    expect(ardent.nbMouches).toBe(2);
    // L'assertion qui compte vraiment : deux compteurs distincts. Les voir égaux serait le symptôme
    // du seuil de mouche posé à 10 sur une cible entière, où chaque 10 passait pour une mouche.
    expect(ardent.nbDix).toBeGreaterThan(ardent.nbMouches);
  });

  it('renvoie un stand sans match avec une liste vide', async () => {
    // On vide le stand 50 mètres de son match.
    await app.inject({ method: 'DELETE', url: '/api/matchs/4' });

    const reponse = await app.inject({ method: 'GET', url: '/api/stands/2/tableau-de-bord' });

    expect(reponse.statusCode).toBe(200);
    const corps = reponse.json() as { match: unknown; lignes: unknown[] };
    expect(corps.match).toBeNull();
    expect(corps.lignes).toEqual([]);
  });
});

describe('sous-totaux par phase (§9)', () => {
  it('expose les phases de la discipline dans le classement du match', async () => {
    const { lignes } = (
      await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' })
    ).json() as {
      lignes: Array<{
        tireur: { nom: string };
        total: number;
        phases: Array<{ nom: string; ordre: number; total: number; nbSeriesCompletes: number }>;
      }>;
    };

    const ardent = lignes.find((l) => l.tireur.nom === 'Ardent')!;
    expect(ardent.phases.map((p) => p.nom)).toEqual(['Première mi-temps', 'Seconde mi-temps']);
    // Les sous-totaux se recomposent en le total du match.
    expect(ardent.phases[0]!.total + ardent.phases[1]!.total).toBe(ardent.total);
  });

  it('rend compte d’une phase partiellement tirée', async () => {
    const { lignes } = (
      await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' })
    ).json() as {
      lignes: Array<{
        tireur: { nom: string };
        phases: Array<{ nbSeriesCompletes: number; nbSeries: number; complete: boolean }>;
      }>;
    };

    // Berger a tiré quatre séries sur six : première phase pleine, seconde entamée.
    const berger = lignes.find((l) => l.tireur.nom === 'Berger')!;
    expect(berger.phases[0]!.complete).toBe(true);
    expect(berger.phases[1]!.nbSeriesCompletes).toBe(1);
    expect(berger.phases[1]!.complete).toBe(false);
  });

  it('n’invente pas de phase pour une discipline non découpée', async () => {
    const discipline = (await app.inject({ method: 'GET', url: '/api/disciplines/2' })).json() as {
      nom: string;
      typesSerie: Array<{ phase: unknown }>;
    };

    expect(discipline.nom).toBe('TAR 830');
    expect(discipline.typesSerie.every((t) => t.phase === null)).toBe(true);
  });
});

describe('sans compétition active', () => {
  it('explique quoi faire plutôt que de renvoyer une page vide', async () => {
    await app.inject({ method: 'DELETE', url: '/api/competitions/1' });

    const reponse = await app.inject({ method: 'GET', url: '/api/tableau-de-bord' });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/Aucune compétition active/);
  });
});

describe("tableau d'un match choisi", () => {
  it('rend le même classement que le tableau de bord du stand pour le match actif', async () => {
    const stand = (
      await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' })
    ).json() as { match: { id: number }; lignes: LigneTableau[] };

    const reponse = await app.inject({
      method: 'GET',
      url: `/api/matchs/${stand.match.id}/tableau-de-bord`,
    });

    expect(reponse.statusCode).toBe(200);
    const tableau = reponse.json() as {
      match: { id: number; standNom: string; competitionNom: string; disciplines: string[] };
      lignes: LigneTableau[];
    };
    expect(tableau.match.id).toBe(stand.match.id);
    expect(tableau.match.standNom).toBeTruthy();
    expect(tableau.match.competitionNom).toBeTruthy();
    expect(tableau.lignes).toEqual(stand.lignes);
  });

  it('se lit pour un match qui n’est pas le match actif de son stand', async () => {
    const stand = (
      await app.inject({ method: 'GET', url: '/api/stands/1/tableau-de-bord' })
    ).json() as { match: { id: number } };
    const matchs = (await app.inject({ method: 'GET', url: '/api/matchs' })).json() as Array<{
      id: number;
    }>;
    const autre = matchs.find((m) => m.id !== stand.match.id)!;

    const reponse = await app.inject({
      method: 'GET',
      url: `/api/matchs/${autre.id}/tableau-de-bord`,
    });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as { match: { id: number } }).match.id).toBe(autre.id);
  });

  it('n’exige pas de compétition active', async () => {
    db.$client.prepare('UPDATE competition SET active = 0').run();

    const reponse = await app.inject({ method: 'GET', url: '/api/matchs/1/tableau-de-bord' });

    expect(reponse.statusCode).toBe(200);
  });

  it('rend 404 sur un match inexistant', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/matchs/999/tableau-de-bord' });

    expect(reponse.statusCode).toBe(404);
  });
});
