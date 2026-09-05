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
  disciplines: Array<{
    nom: string;
    phases?: Array<{ nom: string; nbSeries: number }>;
    appariements?: number[];
  }>;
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
      series: Array<{ ordre: number; valeurs: Array<number | null>; mouches?: boolean[] }>;
    }>;
  }>;
}

interface Rapport {
  competition: { cree: boolean; misAJour: boolean };
  matchs: { crees: string[]; ignores: string[] };
  engagements: { crees: string[]; ignores: string[] };
  postesSupprimes: number;
  engagementsSupprimes: number;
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

/**
 * Apparie les séries de « ISSF 10 m — 60 coups » deux par deux.
 * L'appariement se déclare avec l'enchaînement : le renvoyer sans lui le retirerait.
 */
async function apparierDeuxParDeux(instance: FastifyInstance = app): Promise<void> {
  const disciplines = (
    await instance.inject({ method: 'GET', url: '/api/disciplines' })
  ).json() as Array<{ id: number; nom: string; typesSerie: Array<{ typeSerie: { id: number } }> }>;
  const issf = disciplines.find((d) => d.nom.startsWith('ISSF'))!;

  const reponse = await instance.inject({
    method: 'PATCH',
    url: `/api/disciplines/${issf.id}`,
    payload: {
      typesSerieIds: issf.typesSerie.map((t) => t.typeSerie.id),
      appariements: [1, 3, 5],
    },
  });
  expect(reponse.statusCode).toBe(200);
}

/** Groupes de saisie du premier engagement d'un match de la compétition. */
async function groupesDuPremierEngagement(instance: FastifyInstance): Promise<number[][]> {
  const matchs = (await instance.inject({ method: 'GET', url: '/api/matchs' })).json() as Array<{
    id: number;
  }>;

  for (const m of matchs) {
    const engagements = (
      await instance.inject({ method: 'GET', url: `/api/matchs/${m.id}/engagements` })
    ).json() as Array<{ id: number; disciplineNom: string }>;
    const surIssf = engagements.find((e) => e.disciplineNom.startsWith('ISSF'));
    if (!surIssf) continue;

    const detail = (
      await instance.inject({ method: 'GET', url: `/api/engagements/${surIssf.id}` })
    ).json() as { groupesSaisie: number[][] };
    return detail.groupesSaisie;
  }
  throw new Error('Aucun engagement sur la discipline ISSF');
}

describe('appariement des séries dans l’archive', () => {
  /**
   * L'appariement se perdait au transfert : l'export de compétition reconstruisait l'entrée de
   * discipline à la main et n'émettait que `nom`, `typesSerie` et `phases`. Le document restait
   * valide — le champ est optionnel — donc l'import concluait qu'aucune série n'était appariée,
   * sans le moindre avertissement.
   */
  it('emporte les appariements dans le document', async () => {
    await apparierDeuxParDeux();
    const document = await exporter();

    const issf = document.disciplines.find((d) => d.nom.startsWith('ISSF'));
    expect(issf?.appariements).toEqual([1, 3, 5]);
  });

  it('les restitue à l’import, jusqu’aux groupes que la saisie consomme', async () => {
    await apparierDeuxParDeux();
    expect(await groupesDuPremierEngagement(app)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);

    const document = await exporter();
    const vierge = await instanceVierge();
    try {
      const reponse = await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document },
      });
      expect(reponse.statusCode).toBe(200);

      // L'assertion qui compte : c'est `groupesSaisie` que l'écran de saisie consomme, donc lui
      // que l'opérateur perd réellement quand l'appariement ne fait pas le voyage.
      expect(await groupesDuPremierEngagement(vierge.app)).toEqual([
        [1, 2],
        [3, 4],
        [5, 6],
      ]);
    } finally {
      await vierge.fermer();
    }
  });

  it('n’invente rien quand la discipline n’apparie pas ses séries', async () => {
    const document = await exporter();
    const issf = document.disciplines.find((d) => d.nom.startsWith('ISSF'));

    // Absent plutôt que tableau vide : les documents antérieurs restent lisibles à l'identique.
    expect(issf).toBeDefined();
    expect(issf).not.toHaveProperty('appariements');
  });
});

/**
 * Du référentiel qu'aucun match n'emploie — c'est lui qui distingue « le catalogue du club » de
 * « ce que la compétition utilise ». Le jeu de démonstration n'en contient pas : toutes ses
 * disciplines sont proposées, tous ses stands accueillent un match, tous ses tireurs sont engagés.
 */
async function creerReferentielInutilise(): Promise<void> {
  const cree = async (chemin: string, corps: unknown) => {
    const reponse = await app.inject({ method: 'POST', url: `/api${chemin}`, payload: corps });
    expect(reponse.statusCode).toBe(201);
    return reponse.json() as { id: number };
  };

  const types = (await app.inject({ method: 'GET', url: '/api/types-serie' })).json() as Array<{
    id: number;
  }>;

  await cree('/disciplines', {
    nom: 'Pistolet vitesse — jamais programmé',
    typesSerieIds: [types[0]!.id],
  });
  await cree('/stands', { nom: 'Stand 25 mètres — hors saison', distance: 25, nbPostes: 6 });

  const club = await cree('/clubs', { nom: 'Club sans engagé' });
  await cree('/tireurs', {
    licence: '99999999',
    nom: 'Fournier',
    prenom: 'Sylvie',
    sexe: 'F',
    anneeNaissance: 1988,
    clubId: club.id,
  });
}

describe('export d’une compétition', () => {
  /**
   * Le document alimente aussi l'appareil autonome, qui doit pouvoir créer n'importe quel match et
   * engager n'importe quel licencié. Un référentiel réduit à ce que la compétition emploie en
   * ferait une instance au rabais.
   */
  it('embarque le catalogue entier du club, pas seulement ce qu’elle utilise', async () => {
    await creerReferentielInutilise();
    const document = await exporter();

    expect(document.format).toBe('tirscore.competition');
    expect(document.competition.nom).toMatch(/Championnat interne/);

    expect(document.disciplines.map((d) => d.nom)).toContain('Pistolet vitesse — jamais programmé');
    expect(document.stands.map((s) => s.nom)).toContain('Stand 25 mètres — hors saison');
    expect(document.tireurs.map((t) => t.licence)).toContain('99999999');
    expect(document.clubs.map((c) => c.nom)).toContain('Club sans engagé');
    // Les sept du catalogue, et non les deux qu'emploient les disciplines des matchs.
    expect(document.typesSerie).toHaveLength(7);
  });

  it('emporte toujours ce que la compétition référence', async () => {
    const document = await exporter();

    expect(document.disciplines.map((d) => d.nom)).toEqual(
      expect.arrayContaining(['ISSF 10 m — 60 coups', 'TAR 830']),
    );
    expect(document.stands.map((s) => s.nom)).toEqual(
      expect.arrayContaining(['Stand 10 mètres', 'Stand 50 mètres']),
    );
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

      // Désignées par leur nom et non par leur rang : le catalogue entier voyage désormais, et
      // l'ordre d'une liste n'est pas ce que ce test vérifie.
      const disciplines = (
        await vierge.app.inject({ method: 'GET', url: '/api/disciplines' })
      ).json() as Array<{ nom: string; typesSerie: Array<{ phase: { nom: string } | null }> }>;
      const issf = disciplines.find((d) => d.nom.startsWith('ISSF'))!;
      expect(issf.typesSerie.map((t) => t.phase?.nom)).toEqual([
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
      expect(stands.find((s) => s.nom === 'Stand 10 mètres')!.postes).toHaveLength(10);
    } finally {
      await vierge.fermer();
    }
  });

  /**
   * Le symptôme signalé : sur le téléphone, créer un match ne proposait que les disciplines déjà
   * employées par un match du serveur. C'est ce test qui garde la porte.
   */
  it('rend l’appareil capable de créer un match sur n’importe quelle discipline', async () => {
    await creerReferentielInutilise();
    const document = await exporter();
    const vierge = await instanceVierge();
    try {
      const reponse = await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document },
      });
      expect((reponse.json() as Rapport).anomalies).toEqual([]);

      const disciplines = (
        await vierge.app.inject({ method: 'GET', url: '/api/disciplines' })
      ).json() as Array<{ id: number; nom: string }>;
      const jamaisProgrammee = disciplines.find((d) => d.nom.startsWith('Pistolet vitesse'));
      expect(jamaisProgrammee).toBeDefined();

      // L'assertion qui compte : on peut réellement monter un match dessus, pas seulement la lire.
      const stands = (
        await vierge.app.inject({ method: 'GET', url: '/api/stands' })
      ).json() as Array<{
        id: number;
        nom: string;
      }>;
      const competitions = (
        await vierge.app.inject({ method: 'GET', url: '/api/competitions' })
      ).json() as Array<{ id: number }>;

      const creation = await vierge.app.inject({
        method: 'POST',
        url: '/api/matchs',
        payload: {
          competitionId: competitions[0]!.id,
          standId: stands.find((s) => s.nom.startsWith('Stand 25 mètres'))!.id,
          moment: '2026-09-01T09:00',
          disciplinesIds: [jamaisProgrammee!.id],
        },
      });

      expect(creation.statusCode).toBe(201);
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

  /**
   * Le document porte tout le catalogue des stands. En mode `remplacer`, il peut donc réduire un
   * stand que la compétition ne touche même pas — la seule chose qu'un import efface. L'aperçu doit
   * l'annoncer avant qu'on confirme.
   */
  it('annonce les postes qu’un remplacement supprimerait', async () => {
    const document = await exporter();
    const stand = document.stands.find((s) => s.nom === 'Stand 10 mètres')!;
    stand.nbPostes = 2;

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/competitions/import',
      payload: { document, mode: 'remplacer', apercu: true },
    });

    const rapport = reponse.json() as Rapport;
    expect(rapport.postesSupprimes).toBe(8);
    expect(rapport.engagementsSupprimes).toBeGreaterThan(0);
    // Aperçu : rien n'a bougé malgré l'annonce.
    expect(compter(db, 'poste')).toBeGreaterThan(2);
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

/**
 * Sur une cible à anneaux entiers, la mouche ne se déduit d'aucune valeur : elle est saisie avec le
 * coup. Elle doit donc voyager par elle-même — un document qui ne la transporte pas ferait perdre
 * le premier critère de départage au premier transfert.
 */
describe('les mouches traversent l’archive', () => {
  /** Marque deux des 10 d'Ardent sur sa première série. */
  async function saisirDeuxMouches(): Promise<void> {
    const reponse = await app.inject({
      method: 'PUT',
      url: '/api/engagements/1/series/1/coups',
      payload: {
        valeurs: [10, 10, 10, 9, 9, 9, 9, 9, 9, 9],
        mouches: [true, false, true, false, false, false, false, false, false, false],
        temps: null,
      },
    });
    expect(reponse.statusCode).toBe(200);
  }

  async function nbMouches(instance: FastifyInstance, engagementId: number): Promise<number> {
    const detail = (
      await instance.inject({ method: 'GET', url: `/api/engagements/${engagementId}` })
    ).json() as { departConfig: { nbDix: number; nbMouches: number } };
    return detail.departConfig.nbMouches;
  }

  it('les compte à la saisie sans les confondre avec les 10', async () => {
    await saisirDeuxMouches();

    const detail = (await app.inject({ method: 'GET', url: '/api/engagements/1' })).json() as {
      departConfig: { nbDix: number; nbMouches: number };
    };

    expect(detail.departConfig.nbMouches).toBe(2);
    expect(detail.departConfig.nbDix).toBeGreaterThan(2);
  });

  it('refuse une mouche sur un coup qui ne peut pas la porter', async () => {
    const reponse = await app.inject({
      method: 'PUT',
      url: '/api/engagements/1/series/1/coups',
      payload: {
        valeurs: [9, 9, 9, 9, 9, 9, 9, 9, 9, 9],
        mouches: [true, false, false, false, false, false, false, false, false, false],
        temps: null,
      },
    });

    expect(reponse.statusCode).toBe(400);
  });

  it('les emporte dans le document, et seulement là où il y en a', async () => {
    await saisirDeuxMouches();
    const document = await exporter();

    const ardent = document.matchs[0]!.engagements.find((e) => e.licence === '00112233')!;
    expect(ardent.series[0]!.mouches).toEqual([
      true,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    // Les séries sans mouche n'alourdissent pas le document.
    expect(ardent.series[1]!.mouches).toBeUndefined();
  });

  it('les restitue à l’import dans une instance vierge', async () => {
    await saisirDeuxMouches();
    const document = await exporter();

    const vierge = await instanceVierge();
    try {
      const reponse = await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document },
      });
      expect((reponse.json() as Rapport).anomalies).toEqual([]);

      expect(await nbMouches(vierge.app, 1)).toBe(2);
    } finally {
      await vierge.fermer();
    }
  });

  it('importe un document antérieur, écrit avant la mouche', async () => {
    await saisirDeuxMouches();
    const document = await exporter();
    for (const m of document.matchs) {
      for (const e of m.engagements) for (const s of e.series) delete s.mouches;
    }

    const vierge = await instanceVierge();
    try {
      const reponse = await vierge.app.inject({
        method: 'POST',
        url: '/api/competitions/import',
        payload: { document },
      });

      expect((reponse.json() as Rapport).anomalies).toEqual([]);
      // Les valeurs sont là, les mouches non : le document ne les portait pas.
      expect(await nbMouches(vierge.app, 1)).toBe(0);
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

describe('initialisation : vider les matchs d’une compétition', () => {
  it('supprime les matchs et tout ce qui en dépend, en annonçant le décompte', async () => {
    const reponse = await app.inject({ method: 'DELETE', url: '/api/competitions/1/matchs' });

    expect(reponse.statusCode).toBe(200);
    expect(reponse.json()).toEqual({
      matchsSupprimes: 4,
      engagementsSupprimes: 11,
      coupsSupprimes: 574,
    });

    expect(compter(db, 'match')).toBe(0);
    expect(compter(db, 'engagement')).toBe(0);
    expect(compter(db, 'serie')).toBe(0);
    expect(compter(db, 'coup')).toBe(0);
  });

  it('laisse la compétition et son référentiel intacts', async () => {
    await app.inject({ method: 'DELETE', url: '/api/competitions/1/matchs' });

    const active = (
      await app.inject({ method: 'GET', url: '/api/competitions/active' })
    ).json() as {
      competition: { id: number; nom: string; classementConfig: unknown } | null;
    };
    expect(active.competition?.id).toBe(1);
    expect(active.competition?.classementConfig).toBeTruthy();

    // Le catalogue, les stands et les tireurs ne sont pas concernés.
    expect(compter(db, 'type_serie')).toBe(7);
    expect(compter(db, 'discipline')).toBe(2);
    expect(compter(db, 'stand')).toBe(2);
    expect(compter(db, 'tireur')).toBe(5);
  });

  it('ne touche pas aux matchs des autres compétitions', async () => {
    // On rattache le match TAR à la seconde compétition avant de vider la première.
    await app.inject({ method: 'PATCH', url: '/api/matchs/4', payload: { competitionId: 2 } });

    const reponse = await app.inject({ method: 'DELETE', url: '/api/competitions/1/matchs' });

    expect((reponse.json() as { matchsSupprimes: number }).matchsSupprimes).toBe(3);
    expect(compter(db, 'match')).toBe(1);
  });

  it('est sans effet sur une compétition déjà vide', async () => {
    await app.inject({ method: 'DELETE', url: '/api/competitions/1/matchs' });
    const seconde = await app.inject({ method: 'DELETE', url: '/api/competitions/1/matchs' });

    expect(seconde.statusCode).toBe(200);
    expect(seconde.json()).toEqual({
      matchsSupprimes: 0,
      engagementsSupprimes: 0,
      coupsSupprimes: 0,
    });
  });

  it('rend 404 sur une compétition inexistante', async () => {
    const reponse = await app.inject({ method: 'DELETE', url: '/api/competitions/999/matchs' });

    expect(reponse.statusCode).toBe(404);
  });

  it('prépare le réimport propre d’une archive corrigée', async () => {
    const document = await exporter();
    // L'archive est corrigée : le premier match se tire finalement une heure plus tard.
    document.matchs[0]!.moment =
      document.matchs[0]!.moment.replace('T', 'T').slice(0, 11) + '10:00';

    // Sans initialisation, l'ancien match resterait à côté du nouveau.
    await app.inject({ method: 'DELETE', url: '/api/competitions/1/matchs' });
    await app.inject({
      method: 'POST',
      url: '/api/competitions/import',
      payload: { document },
    });

    const matchs = (await app.inject({ method: 'GET', url: '/api/matchs' })).json() as Array<{
      moment: string;
    }>;
    expect(matchs).toHaveLength(4);
    expect(matchs.some((m) => m.moment.endsWith('10:00'))).toBe(true);
  });
});
