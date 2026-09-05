import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construireApp } from '../app.js';
import { ouvrirBase, type Db } from '../db/client.js';
import { appliquerMigrations } from '../db/migrate.js';
import { semer } from '../db/seed.js';

/** Échange de configuration par fichier JSON : portabilité, aperçu, modes d'import. */

let dossier: string;
let app: FastifyInstance;
let db: Db;
let fermerBase: () => void;

interface DocumentDisciplines {
  format: string;
  version: number;
  typesSerie: Array<{ nom: string; nbCoups: number }>;
  disciplines: Array<{
    nom: string;
    typesSerie: string[];
    phases?: Array<{ nom: string; nbSeries: number }>;
  }>;
}

interface DocumentStands {
  format: string;
  stands: Array<{ nom: string; distance: number; nbPostes: number }>;
}

function compter(table: string): number {
  return (db.$client.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
}

beforeEach(async () => {
  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-echange-'));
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

async function exporterDisciplines(): Promise<DocumentDisciplines> {
  const reponse = await app.inject({ method: 'GET', url: '/api/configuration/disciplines/export' });
  expect(reponse.statusCode).toBe(200);
  return reponse.json() as DocumentDisciplines;
}

describe('export des disciplines', () => {
  it('rend un document autoportant, référencé par nom', async () => {
    const document = await exporterDisciplines();

    expect(document.format).toBe('tirscore.disciplines');
    expect(document.version).toBe(1);
    expect(document.typesSerie.length).toBeGreaterThan(0);

    const issf = document.disciplines.find((d) => d.nom.startsWith('ISSF'))!;
    // Aucun identifiant : les types de série sont désignés par leur nom.
    expect(issf.typesSerie).toEqual(Array.from({ length: 6 }, () => 'ISSF 10 m — série de 10'));
  });

  it('recompose les phases en tranches', async () => {
    const document = await exporterDisciplines();
    const issf = document.disciplines.find((d) => d.nom.startsWith('ISSF'))!;

    expect(issf.phases).toEqual([
      { nom: 'Première mi-temps', nbSeries: 3 },
      { nom: 'Seconde mi-temps', nbSeries: 3 },
    ]);
  });

  it('n’ajoute pas de phases à une discipline non découpée', async () => {
    const document = await exporterDisciplines();
    const tar = document.disciplines.find((d) => d.nom === 'TAR 830')!;

    expect(tar.phases).toBeUndefined();
  });

  it('propose le fichier en téléchargement', async () => {
    const reponse = await app.inject({
      method: 'GET',
      url: '/api/configuration/disciplines/export',
    });

    expect(reponse.headers['content-disposition']).toMatch(/tirscore-disciplines-.*\.json/);
  });
});

describe('import des disciplines', () => {
  it('réimporte son propre export sans rien changer, en mode ajouter', async () => {
    const document = await exporterDisciplines();
    const avant = { types: compter('type_serie'), disciplines: compter('discipline') };

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: { document, mode: 'ajouter' },
    });

    expect(reponse.statusCode).toBe(200);
    const rapport = reponse.json() as {
      typesSerie: { crees: string[]; ignores: string[] };
      disciplines: { ignores: string[] };
    };
    expect(rapport.typesSerie.crees).toEqual([]);
    expect(rapport.typesSerie.ignores.length).toBeGreaterThan(0);
    expect(compter('type_serie')).toBe(avant.types);
    expect(compter('discipline')).toBe(avant.disciplines);
  });

  it('crée ce qui manque et transporte les phases', async () => {
    const document = {
      format: 'tirscore.disciplines',
      version: 1,
      typesSerie: [
        {
          nom: 'Précision 25 m',
          familleScore: 'precision',
          cible: 'C50',
          nbCoups: 5,
          nbCoupsRetenus: null,
          // Volontairement dans l'ancienne forme, avec `seuilMouche` : ce document est aussi la
          // preuve qu'un fichier exporté avant la règle de mouche reste importable.
          scoringConfig: {
            valeurs: { type: 'intervalle', min: 0, max: 10, pas: 1 },
            bareme: { type: 'identite' },
            seuilMouche: null,
            seuilDix: 10,
            tempsRequis: false,
          },
        },
      ],
      disciplines: [
        {
          nom: 'ISSF 25 m',
          typesSerie: ['Précision 25 m', 'Précision 25 m', 'Précision 25 m', 'Précision 25 m'],
          phases: [
            { nom: 'Précision', nbSeries: 2 },
            { nom: 'Vitesse', nbSeries: 2 },
          ],
        },
      ],
    };

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: { document, mode: 'ajouter' },
    });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as { disciplines: { crees: string[] } }).disciplines.crees).toEqual([
      'ISSF 25 m',
    ]);

    const disciplines = (
      await app.inject({ method: 'GET', url: '/api/disciplines' })
    ).json() as Array<{ nom: string; typesSerie: Array<{ phase: { nom: string } | null }> }>;
    const importee = disciplines.find((d) => d.nom === 'ISSF 25 m')!;
    expect(importee.typesSerie.map((t) => t.phase?.nom)).toEqual([
      'Précision',
      'Précision',
      'Vitesse',
      'Vitesse',
    ]);
  });

  it('n’écrit rien en mode aperçu', async () => {
    const document = {
      format: 'tirscore.disciplines',
      version: 1,
      typesSerie: [],
      disciplines: [{ nom: 'Nouvelle discipline', typesSerie: ['ISSF 10 m — série de 10'] }],
    };
    const avant = compter('discipline');

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: { document, mode: 'ajouter', apercu: true },
    });

    const rapport = reponse.json() as { apercu: boolean; disciplines: { crees: string[] } };
    expect(rapport.apercu).toBe(true);
    expect(rapport.disciplines.crees).toEqual(['Nouvelle discipline']);
    expect(compter('discipline')).toBe(avant);
  });

  it('met à jour un type de série existant en mode remplacer', async () => {
    const document = await exporterDisciplines();
    document.typesSerie = document.typesSerie.map((t) =>
      t.nom === 'ISSF 10 m — série de 10' ? { ...t, nbCoups: 12 } : t,
    );

    await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: { document, mode: 'remplacer' },
    });

    const types = (await app.inject({ method: 'GET', url: '/api/types-serie' })).json() as Array<{
      nom: string;
      nbCoups: number;
    }>;
    expect(types.find((t) => t.nom === 'ISSF 10 m — série de 10')!.nbCoups).toBe(12);
  });

  it('refuse un type de série référencé mais introuvable', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: {
        document: {
          format: 'tirscore.disciplines',
          version: 1,
          typesSerie: [],
          disciplines: [{ nom: 'Bancale', typesSerie: ['Type inconnu'] }],
        },
      },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/Type inconnu/);
  });

  it('refuse un fichier qui n’est pas un document TirScore', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: { document: { nimporte: 'quoi' } },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/non conforme/);
  });

  it('ne supprime jamais ce qui n’est pas dans le document', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/configuration/disciplines/import',
      payload: {
        document: {
          format: 'tirscore.disciplines',
          version: 1,
          typesSerie: [],
          disciplines: [],
        },
        mode: 'remplacer',
      },
    });

    expect(compter('discipline')).toBe(2);
    expect(compter('type_serie')).toBe(7);
  });
});

describe('export et import des tireurs', () => {
  interface DocumentTireurs {
    format: string;
    clubs: Array<{ nom: string; affiliation: string | null }>;
    tireurs: Array<{ licence: string; nom: string; club: string; anneeNaissance: number }>;
  }

  async function exporterTireurs(): Promise<DocumentTireurs> {
    const reponse = await app.inject({ method: 'GET', url: '/api/configuration/tireurs/export' });
    expect(reponse.statusCode).toBe(200);
    return reponse.json() as DocumentTireurs;
  }

  it('porte les clubs et rattache chaque tireur au sien, par nom', async () => {
    const document = await exporterTireurs();

    expect(document.format).toBe('tirscore.tireurs');
    expect(document.clubs.map((c) => c.nom)).toEqual([
      'Stand de tir du Val',
      'Tir Sportif de la Plaine',
    ]);
    expect(document.tireurs).toHaveLength(5);
    expect(document.tireurs.find((t) => t.nom === 'Estève')!.club).toBe('Tir Sportif de la Plaine');
  });

  it('réimporte son propre export sans rien changer', async () => {
    const document = await exporterTireurs();
    const avant = { clubs: compter('club'), tireurs: compter('tireur') };

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/tireurs/import',
      payload: { document, mode: 'ajouter' },
    });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as { tireurs: { crees: string[] } }).tireurs.crees).toEqual([]);
    expect(compter('club')).toBe(avant.clubs);
    expect(compter('tireur')).toBe(avant.tireurs);
  });

  it('crée le club et les tireurs absents', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/tireurs/import',
      payload: {
        document: {
          format: 'tirscore.tireurs',
          version: 1,
          clubs: [{ nom: 'Tir Club des Coteaux', affiliation: '02 34 567' }],
          tireurs: [
            {
              licence: '00445566',
              nom: 'Fabre',
              prenom: 'Léa',
              sexe: 'F',
              anneeNaissance: 1998,
              club: 'Tir Club des Coteaux',
            },
          ],
        },
      },
    });

    expect(reponse.statusCode).toBe(200);
    const rapport = reponse.json() as { clubs: { crees: string[] }; tireurs: { crees: string[] } };
    expect(rapport.clubs.crees).toEqual(['Tir Club des Coteaux']);
    expect(rapport.tireurs.crees).toEqual(['00445566 — Fabre Léa']);

    const tireurs = (await app.inject({ method: 'GET', url: '/api/tireurs' })).json() as Array<{
      licence: string;
      clubNom: string;
    }>;
    expect(tireurs.find((t) => t.licence === '00445566')!.clubNom).toBe('Tir Club des Coteaux');
  });

  it('reconnaît un tireur par sa licence, pas par son nom', async () => {
    const document = await exporterTireurs();
    // Même licence, nom marital différent : c'est le même tireur.
    document.tireurs = document.tireurs.map((t) =>
      t.licence === '00112233' ? { ...t, nom: 'Ardent-Dubois' } : t,
    );

    await app.inject({
      method: 'POST',
      url: '/api/configuration/tireurs/import',
      payload: { document, mode: 'remplacer' },
    });

    expect(compter('tireur')).toBe(5);
    const tireurs = (await app.inject({ method: 'GET', url: '/api/tireurs' })).json() as Array<{
      licence: string;
      nom: string;
    }>;
    expect(tireurs.find((t) => t.licence === '00112233')!.nom).toBe('Ardent-Dubois');
  });

  it('laisse le tireur intact en mode ajouter', async () => {
    const document = await exporterTireurs();
    document.tireurs = document.tireurs.map((t) =>
      t.licence === '00112233' ? { ...t, nom: 'Écrasé' } : t,
    );

    await app.inject({
      method: 'POST',
      url: '/api/configuration/tireurs/import',
      payload: { document, mode: 'ajouter' },
    });

    const tireurs = (await app.inject({ method: 'GET', url: '/api/tireurs' })).json() as Array<{
      licence: string;
      nom: string;
    }>;
    expect(tireurs.find((t) => t.licence === '00112233')!.nom).toBe('Ardent');
  });

  it('refuse un club référencé mais introuvable', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/tireurs/import',
      payload: {
        document: {
          format: 'tirscore.tireurs',
          version: 1,
          clubs: [],
          tireurs: [
            {
              licence: '00998811',
              nom: 'Sansclub',
              prenom: 'Jean',
              sexe: 'H',
              anneeNaissance: 1990,
              club: 'Club fantôme',
            },
          ],
        },
      },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/Club fantôme/);
  });

  it('refuse deux fois la même licence dans le document', async () => {
    const tireur = {
      licence: '00112233',
      nom: 'Doublon',
      prenom: 'Jean',
      sexe: 'H',
      anneeNaissance: 1990,
      club: 'Stand de tir du Val',
    };

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/tireurs/import',
      payload: {
        document: { format: 'tirscore.tireurs', version: 1, clubs: [], tireurs: [tireur, tireur] },
      },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/Licences en double/);
  });

  it('refuse une année de naissance hors bornes', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/tireurs/import',
      payload: {
        document: {
          format: 'tirscore.tireurs',
          version: 1,
          clubs: [],
          tireurs: [
            {
              licence: '00778899',
              nom: 'Anneefausse',
              prenom: 'Paul',
              sexe: 'H',
              anneeNaissance: 1830,
              club: 'Stand de tir du Val',
            },
          ],
        },
      },
    });

    expect(reponse.statusCode).toBe(400);
    expect((reponse.json() as { message: string }).message).toMatch(/entre 1900 et 2100/);
  });

  it('n’écrit rien en mode aperçu', async () => {
    const avant = compter('tireur');

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/tireurs/import',
      payload: {
        document: {
          format: 'tirscore.tireurs',
          version: 1,
          clubs: [],
          tireurs: [
            {
              licence: '00553311',
              nom: 'Aperçu',
              prenom: 'Marie',
              sexe: 'F',
              anneeNaissance: 1985,
              club: 'Stand de tir du Val',
            },
          ],
        },
        apercu: true,
      },
    });

    expect((reponse.json() as { tireurs: { crees: string[] } }).tireurs.crees).toHaveLength(1);
    expect(compter('tireur')).toBe(avant);
  });
});

describe('export et import des stands', () => {
  it('rend les stands avec leur nombre de postes', async () => {
    const reponse = await app.inject({ method: 'GET', url: '/api/configuration/stands/export' });

    const document = reponse.json() as DocumentStands;
    expect(document.format).toBe('tirscore.stands');
    expect(document.stands).toEqual([
      { nom: 'Stand 10 mètres', distance: 10, nbPostes: 10 },
      { nom: 'Stand 50 mètres', distance: 50, nbPostes: 6 },
    ]);
  });

  it('crée un stand absent avec ses postes', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/stands/import',
      payload: {
        document: {
          format: 'tirscore.stands',
          version: 1,
          stands: [{ nom: 'Stand 25 mètres', distance: 25, nbPostes: 8 }],
        },
      },
    });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as { stands: { crees: string[] } }).stands.crees).toEqual([
      'Stand 25 mètres',
    ]);
    expect(compter('poste')).toBe(24);
  });

  it('annonce en aperçu les engagements qu’une réduction emporterait', async () => {
    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/stands/import',
      payload: {
        document: {
          format: 'tirscore.stands',
          version: 1,
          stands: [{ nom: 'Stand 10 mètres', distance: 10, nbPostes: 2 }],
        },
        mode: 'remplacer',
        apercu: true,
      },
    });

    const rapport = reponse.json() as { postesSupprimes: number; engagementsSupprimes: number };
    expect(rapport.postesSupprimes).toBe(8);
    expect(rapport.engagementsSupprimes).toBeGreaterThan(0);
    // Aucun écrit : l'aperçu ne fait qu'annoncer.
    expect(compter('poste')).toBe(16);
  });

  it('laisse les stands existants intacts en mode ajouter', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/configuration/stands/import',
      payload: {
        document: {
          format: 'tirscore.stands',
          version: 1,
          stands: [{ nom: 'Stand 10 mètres', distance: 99, nbPostes: 1 }],
        },
        mode: 'ajouter',
      },
    });

    const stands = (await app.inject({ method: 'GET', url: '/api/stands' })).json() as Array<{
      nom: string;
      distance: number;
      postes: unknown[];
    }>;
    const dixMetres = stands.find((s) => s.nom === 'Stand 10 mètres')!;
    expect(dixMetres.distance).toBe(10);
    expect(dixMetres.postes).toHaveLength(10);
  });

  it('réimporte son propre export sans rien casser', async () => {
    const document = (
      await app.inject({ method: 'GET', url: '/api/configuration/stands/export' })
    ).json();
    const engagementsAvant = compter('engagement');

    const reponse = await app.inject({
      method: 'POST',
      url: '/api/configuration/stands/import',
      payload: { document, mode: 'remplacer' },
    });

    expect(reponse.statusCode).toBe(200);
    expect((reponse.json() as { postesSupprimes: number }).postesSupprimes).toBe(0);
    expect(compter('engagement')).toBe(engagementsAvant);
  });
});
