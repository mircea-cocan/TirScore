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
 * Archive complète d'une compétition.
 *
 * Le test décisif : exporter d'une base, importer dans une base **vierge**, et retrouver les mêmes
 * classements. C'est ce que promet le document.
 */

let dossier: string;
let app: FastifyInstance;
let db: Db;
let fermerBase: () => void;

interface DocumentCompetition {
  format: string;
  competition: { nom: string; annee: number };
  typesSerie: unknown[];
  disciplines: Array<{ nom: string; phases?: Array<{ nom: string; nbSeries: number }> }>;
  stands: Array<{ nom: string; nbPostes: number }>;
  clubs: unknown[];
  tireurs: Array<{ licence: string }>;
  matchs: Array<{
    stand: string;
    moment: string;
    disciplines: string[];
    engagements: Array<{
      licence: string;
      poste: number;
      series: Array<{ ordre: number; valeurs: Array<number | null> }>;
    }>;
  }>;
}

interface Rapport {
  competition: { cree: boolean; misAJour: boolean };
  matchs: { crees: string[]; ignores: string[] };
  engagements: { crees: string[]; ignores: string[] };
  coupsEcrits: number;
  anomalies: string[];
}

interface ReponseClassement {
  classements: Array<{
    categorie: string;
    lignes: Array<{
      rang: number | null;
      nom: string;
      prenom: string;
      score: number | null;
      nbParticipations: number;
      nonClasse: boolean;
      resultatsRetenus: Array<{ total: number }>;
    }>;
  }>;
}

/**
 * Le classement dépouillé de ses identifiants internes.
 * Un document ne transporte aucun `id` : deux instances numérotent différemment, et c'est très
 * bien. Ce qui doit coïncider, ce sont les rangs, les scores et les résultats retenus.
 */
function lisible(reponse: ReponseClassement) {
  return reponse.classements.map((categorie) => ({
    categorie: categorie.categorie,
    lignes: categorie.lignes.map((l) => ({
      rang: l.rang,
      tireur: `${l.nom} ${l.prenom}`,
      score: l.score,
      participations: l.nbParticipations,
      nonClasse: l.nonClasse,
      retenus: l.resultatsRetenus.map((r) => r.total),
    })),
  }));
}

function compter(base: Db, table: string): number {
  return (base.$client.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
}

/** Une seconde instance, vierge : c'est là qu'on vérifie la portabilité. */
async function instanceVierge() {
  const dossierVierge = mkdtempSync(path.join(tmpdir(), 'tirscore-vierge-'));
  const fichier = path.join(dossierVierge, 'test.sqlite');
  appliquerMigrations(fichier);
  const base = ouvrirBase(fichier);
  const application = await construireApp({ db: base.db, staticDir: null, logger: false });
  await application.ready();
  return {
    app: application,
    db: base.db,
    fermer: async () => {
      await application.close();
      base.sqlite.close();
      rmSync(dossierVierge, { recursive: true, force: true });
    },
  };
}

beforeEach(async () => {
  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-compet-'));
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

async function exporter(): Promise<DocumentCompetition> {
  const reponse = await app.inject({ method: 'GET', url: '/api/competitions/1/export' });
  expect(reponse.statusCode).toBe(200);
  return reponse.json() as DocumentCompetition;
}

describe('export d’une compétition', () => {
  it('embarque tout ce que la compétition référence, et rien d’autre', async () => {
    const document = await exporter();

    expect(document.format).toBe('tirscore.competition');
    expect(document.competition.nom).toMatch(/Championnat interne/);
    // Les deux disciplines proposées par ses matchs, et elles seules : le catalogue du club en
    // compte sept types de série, le document n'en emporte que deux.
    expect(document.disciplines.map((d) => d.nom)).toEqual(['ISSF 10 m — 60 coups', 'TAR 830']);
    expect(document.typesSerie).toHaveLength(2);
    expect(document.stands.map((s) => s.nom)).toEqual(['Stand 10 mètres', 'Stand 50 mètres']);
    expect(document.tireurs).toHaveLength(5);
  });

  it('emporte les phases de la discipline', async () => {
    const document = await exporter();

    expect(document.disciplines[0]!.phases).toEqual([
      { nom: 'Première mi-temps', nbSeries: 3 },
      { nom: 'Seconde mi-temps', nbSeries: 3 },
    ]);
  });

  it('emporte les matchs, leurs engagements et les coups tirés', async () => {
    const document = await exporter();

    // Trois matchs ISSF plus le match TAR programmé le lendemain.
    expect(document.matchs).toHaveLength(4);
    const premier = document.matchs[0]!;
    expect(premier.stand).toBe('Stand 10 mètres');
    expect(premier.engagements).toHaveLength(4);

    const ardent = premier.engagements.find((e) => e.licence === '00112233')!;
    expect(ardent.poste).toBe(1);
    expect(ardent.series).toHaveLength(6);
    expect(ardent.series[0]!.valeurs).toHaveLength(10);
  });

  it('omet les séries jamais entamées : la structure se régénère', async () => {
    const document = await exporter();
    const matchDuJour = document.matchs[2]!;

    // Cordier n'a tiré que trois séries sur six lors du match du jour.
    const cordier = matchDuJour.engagements.find((e) => e.licence === '00112235')!;
    expect(cordier.series.map((s) => s.ordre)).toEqual([1, 2, 3]);
  });

  it('emporte aussi le match à venir, encore sans engagement', async () => {
    const document = await exporter();
    const tar = document.matchs.at(-1)!;

    expect(tar.stand).toBe('Stand 50 mètres');
    expect(tar.disciplines).toEqual(['TAR 830']);
    expect(tar.engagements).toEqual([]);
  });

  it('rend 404 sur une compétition inexistante', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/competitions/999/export' });

    expect(reponse.statusCode).toBe(404);
  });
});

describe('import dans une instance vierge', () => {
  it('reconstitue la compétition et retrouve les mêmes classements', async () => {
    const document = await exporter();
    const attendu = lisible(
      (
        await app.inject({ method: 'GET', url: '/api/competitions/1/classement?discipline=1' })
      ).json() as ReponseClassement,
    );

    const vierge = await instanceVierge();
    try {
      const reponse = await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document },
      });

      expect(reponse.statusCode).toBe(200);
      const rapport = reponse.json() as Rapport;
      expect(rapport.anomalies).toEqual([]);
      expect(rapport.competition.cree).toBe(true);
      expect(rapport.matchs.crees).toHaveLength(4);
      expect(rapport.engagements.crees).toHaveLength(11);
      expect(rapport.coupsEcrits).toBe(574);

      // Le classement, recalculé depuis les coups réimportés, doit être identique.
      const obtenu = lisible(
        (
          await vierge.app.inject({
            method: 'GET',
            url: '/api/competitions/1/classement?discipline=1',
          })
        ).json() as ReponseClassement,
      );
      expect(obtenu).toEqual(attendu);
    } finally {
      await vierge.fermer();
    }
  });

  it('recrée le référentiel avec ses phases et ses postes', async () => {
    const document = await exporter();
    const vierge = await instanceVierge();
    try {
      await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document },
      });

      const disciplines = (
        await vierge.app.inject({ method: 'GET', url: '/api/disciplines' })
      ).json() as Array<{ nom: string; typesSerie: Array<{ phase: { nom: string } | null }> }>;
      expect(disciplines[0]!.typesSerie.map((t) => t.phase?.nom)).toEqual([
        'Première mi-temps',
        'Première mi-temps',
        'Première mi-temps',
        'Seconde mi-temps',
        'Seconde mi-temps',
        'Seconde mi-temps',
      ]);

      const stands = (
        await vierge.app.inject({ method: 'GET', url: '/api/stands' })
      ).json() as Array<{ nom: string; postes: unknown[] }>;
      expect(stands[0]!.postes).toHaveLength(10);
    } finally {
      await vierge.fermer();
    }
  });

  it('rejoue les coups par la voie de la saisie : les totaux sont recalculés', async () => {
    const document = await exporter();
    const vierge = await instanceVierge();
    try {
      await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document },
      });

      const detail = (
        await vierge.app.inject({ method: 'GET', url: '/api/engagements/1' })
      ).json() as { total: number; phases: Array<{ nom: string; total: number }> };

      // Engagement 1 = Ardent sur le premier match : 96+95+97 puis 94+96+95.
      expect(detail.total).toBe(573);
      expect(detail.phases.map((p) => [p.nom, p.total])).toEqual([
        ['Première mi-temps', 288],
        ['Seconde mi-temps', 285],
      ]);
    } finally {
      await vierge.fermer();
    }
  });
});

describe('réimport sur l’instance d’origine', () => {
  it('ne duplique rien en mode ajouter', async () => {
    const document = await exporter();
    const avant = {
      matchs: compter(db, 'match'),
      engagements: compter(db, 'engagement'),
      coups: compter(db, 'coup'),
    };

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/competitions/import',
      payload: { document, mode: 'ajouter' },
    });

    const rapport = reponse.json() as Rapport;
    expect(rapport.competition.cree).toBe(false);
    expect(rapport.matchs.crees).toEqual([]);
    expect(rapport.matchs.ignores).toHaveLength(4);
    expect(compter(db, 'match')).toBe(avant.matchs);
    expect(compter(db, 'engagement')).toBe(avant.engagements);
    expect(compter(db, 'coup')).toBe(avant.coups);
  });

  it('réécrit les coups en mode remplacer, sans créer de doublon', async () => {
    const document = await exporter();
    const avant = compter(db, 'engagement');

    // On abîme une série, puis on réimporte pour la restaurer.
    await app.inject({
      method: 'PUT',
      url: '/api/engagements/1/series/1/coups',
      payload: { valeurs: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], temps: null },
    });
    // Ardent avait 573 dont 96 sur la première série.
    expect(
      ((await app.inject({ method: 'GET', url: '/api/engagements/1' })).json() as { total: number })
        .total,
    ).toBe(477);

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/competitions/import',
      payload: { document, mode: 'remplacer' },
    });

    expect((reponse.json() as Rapport).anomalies).toEqual([]);
    expect(compter(db, 'engagement')).toBe(avant);
    expect(
      ((await app.inject({ method: 'GET', url: '/api/engagements/1' })).json() as { total: number })
        .total,
    ).toBe(573);
  });

  it('n’écrit rien en mode aperçu', async () => {
    const document = await exporter();
    const vierge = await instanceVierge();
    try {
      const reponse = await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document, apercu: true },
      });

      const rapport = reponse.json() as Rapport & { apercu: boolean };
      expect(rapport.apercu).toBe(true);
      expect(rapport.matchs.crees).toHaveLength(4);
      expect(rapport.coupsEcrits).toBe(574);
      expect(compter(vierge.db, 'competition')).toBe(0);
      expect(compter(vierge.db, 'coup')).toBe(0);
    } finally {
      await vierge.fermer();
    }
  });
});

describe('document abîmé', () => {
  it('refuse deux matchs au même stand et au même moment', async () => {
    const document = await exporter();
    document.matchs.push(document.matchs[0]!);

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/competitions/import',
      payload: { document },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/Matchs en double/);
  });

  it('refuse deux fois le même tireur sur un match', async () => {
    const document = await exporter();
    document.matchs[0]!.engagements.push(document.matchs[0]!.engagements[0]!);

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/competitions/import',
      payload: { document },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/Tireurs du match/);
  });

  it('signale un poste absent du stand plutôt que d’échouer en bloc', async () => {
    const document = await exporter();
    document.matchs[0]!.engagements[0]!.poste = 99;

    const vierge = await instanceVierge();
    try {
      const reponse = await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document },
      });

      const rapport = reponse.json() as Rapport;
      expect(rapport.anomalies).toHaveLength(1);
      expect(rapport.anomalies[0]).toMatch(/poste introuvable/);
      // Le reste de la compétition est bien passé.
      expect(rapport.engagements.crees).toHaveLength(10);
    } finally {
      await vierge.fermer();
    }
  });

  it('refuse un fichier qui n’est pas un document de compétition', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/competitions/import',
      payload: { document: { format: 'tirscore.stands', version: 1, stands: [] } },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/non conforme/);
  });
});

describe('initialisation d’une compétition', () => {
  it('crée la compétition et engendre son calendrier', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/competitions/initialiser',
      payload: {
        competition: {
          nom: 'Championnat interne 2027',
          type: 'interne',
          annee: 2027,
          classementConfig: { agregation: { n: 3, operation: 'moyenne' }, axes: ['sexe'] },
        },
        calendrier: {
          standId: 1,
          disciplinesIds: [1],
          premierMoment: '2027-01-17T09:00',
          nbMatchs: 8,
          periodicite: 'mensuelle',
          libelleCreneau: 'Matin',
        },
      },
    });

    expect(reponse.statusCode).toBe(201);
    const { competition, matchs } = reponse.json() as {
      competition: { id: number; active: boolean };
      matchs: Array<{ moment: string; libelleCreneau: string }>;
    };

    expect(matchs).toHaveLength(8);
    expect(matchs[0]!.moment).toBe('2027-01-17T09:00');
    expect(matchs.at(-1)!.moment).toBe('2027-08-17T09:00');
    expect(matchs[0]!.libelleCreneau).toBe('Matin');
    // Activée d'emblée : c'est le geste attendu quand on ouvre une saison.
    expect(competition.active).toBe(true);
  });

  it('propose les disciplines demandées sur chaque match engendré', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/competitions/initialiser',
      payload: {
        competition: {
          nom: 'Interclub 2027',
          type: 'interclub',
          annee: 2027,
          classementConfig: { agregation: { n: 1, operation: 'meilleur' }, axes: [] },
        },
        calendrier: {
          standId: 1,
          disciplinesIds: [1, 2],
          premierMoment: '2027-05-15T09:00',
          nbMatchs: 2,
          periodicite: 'hebdomadaire',
        },
        activer: false,
      },
    });

    const { matchs } = reponse.json() as { matchs: Array<{ id: number }> };
    const detail = (
      await app.inject({ method: 'GET', url: `/api/matchs/${matchs[0]!.id}` })
    ).json() as { disciplines: Array<{ id: number }> };

    expect(detail.disciplines.map((d) => d.id).sort()).toEqual([1, 2]);
  });

  it('laisse la compétition active inchangée quand on ne demande pas l’activation', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/competitions/initialiser',
      payload: {
        competition: {
          nom: 'Sans activation',
          type: 'interne',
          annee: 2027,
          classementConfig: { agregation: { n: 3, operation: 'moyenne' }, axes: [] },
        },
        calendrier: {
          standId: 1,
          disciplinesIds: [1],
          premierMoment: '2027-01-17T09:00',
          nbMatchs: 1,
          periodicite: 'mensuelle',
        },
        activer: false,
      },
    });

    const active = (
      await app.inject({ method: 'GET', url: '/api/competitions/active' })
    ).json() as { competition: { id: number } };
    expect(active.competition.id).toBe(1);
  });

  it('refuse un stand ou une discipline inexistants', async () => {
    const base = {
      competition: {
        nom: 'Bancale',
        type: 'interne',
        annee: 2027,
        classementConfig: { agregation: { n: 3, operation: 'moyenne' }, axes: [] },
      },
      calendrier: {
        standId: 1,
        disciplinesIds: [1],
        premierMoment: '2027-01-17T09:00',
        nbMatchs: 1,
        periodicite: 'mensuelle',
      },
    };

    const standAbsent = await app.inject({
      method: 'POST',
      url: '/api/competitions/initialiser',
      payload: { ...base, calendrier: { ...base.calendrier, standId: 99 } },
    });
    expect(standAbsent.statusCode).toBe(404);

    const disciplineAbsente = await app.inject({
      method: 'POST',
      url: '/api/competitions/initialiser',
      payload: { ...base, calendrier: { ...base.calendrier, disciplinesIds: [99] } },
    });
    expect(disciplineAbsente.statusCode).toBe(400);
    expect(compter(db, 'competition')).toBe(2);
  });
});
