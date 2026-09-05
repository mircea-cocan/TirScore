import 'fake-indexeddb/auto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { construireApp } from '../../../server/src/app.js';
import { ouvrirBase } from '../../../server/src/db/client.js';
import { appliquerMigrations } from '../../../server/src/db/migrate.js';
import { creerTransportLocal, type Transport } from './routeur.js';
import { ouvrirSessionLocale, type SessionLocale } from './session.js';

/**
 * Test d'équivalence — le plus important de l'application autonome.
 *
 * Le même scénario est joué deux fois : contre le serveur Fastify sur `better-sqlite3`, et contre
 * le routeur local sur SQLite WebAssembly. Les deux doivent produire le même classement.
 *
 * C'est la seule preuve qu'il n'existe qu'**un** moteur. Le jour où quelqu'un réimplémentera une
 * règle « juste pour le mode hors ligne », c'est ce test qui le dira.
 */

let dossier: string;
let app: FastifyInstance;
let fermerBase: () => void;
let session: SessionLocale;
let local: Transport;
let SQL: SqlJsStatic;

/** Même contrat que le client d'API : un chemin, une méthode, un corps JSON. */
type Appel = (
  methode: string,
  chemin: string,
  corps?: unknown,
) => Promise<{ statut: number; corps: unknown }>;

const parServeur: Appel = async (methode, chemin, corps) => {
  const reponse = await app.inject({
    method: methode as 'GET',
    url: `/api${chemin}`,
    ...(corps === undefined ? {} : { payload: corps as object }),
  });
  return {
    statut: reponse.statusCode,
    corps: reponse.statusCode === 204 ? undefined : reponse.json(),
  };
};

const parLocal: Appel = async (methode, chemin, corps) => {
  const reponse = await local(chemin, {
    method: methode,
    ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
    headers: corps === undefined ? {} : { 'Content-Type': 'application/json' },
  });
  return {
    statut: reponse.status,
    corps: reponse.status === 204 ? undefined : await reponse.json(),
  };
};

beforeAll(async () => {
  SQL = await initSqlJs();

  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-equiv-'));
  const fichier = path.join(dossier, 'test.sqlite');
  appliquerMigrations(fichier);
  const base = ouvrirBase(fichier);
  fermerBase = () => base.sqlite.close();

  app = await construireApp({ db: base.db, staticDir: null, logger: false });
  await app.ready();

  session = await ouvrirSessionLocale({ sqlJs: SQL });
  local = creerTransportLocal(session);
});

afterAll(async () => {
  await app.close();
  fermerBase();
  await session.fermer();
  rmSync(dossier, { recursive: true, force: true });
});

/**
 * Monte une compétition entière puis saisit tous les coups.
 * Volontairement écrit une seule fois : c'est le même script qui part vers les deux moteurs.
 */
async function jouerLaCompetition(appeler: Appel) {
  const cree = async (chemin: string, corps: unknown) => {
    const { statut, corps: rendu } = await appeler('POST', chemin, corps);
    expect(statut).toBe(201);
    return rendu as { id: number };
  };

  const club = await cree('/clubs', { nom: 'Le Stand du Coin' });
  const stand = await cree('/stands', { nom: 'Stand 10 m', distance: 10, nbPostes: 4 });

  const typeSerie = await cree('/types-serie', {
    nom: '10 coups précision',
    familleScore: 'precision',
    cible: 'C10',
    nbCoups: 10,
    scoringConfig: {
      valeurs: { type: 'intervalle', min: 0, max: 10, pas: 1 },
      bareme: { type: 'identite' },
      // Cible C10 : la mouche se saisit avec le coup, elle passe donc par une colonne à part.
      mouche: { type: 'saisie', valeurMinimale: 10 },
      seuilDix: 10,
    },
  });

  const discipline = await cree('/disciplines', {
    nom: 'Pistolet 10 m',
    typesSerieIds: [typeSerie.id, typeSerie.id, typeSerie.id],
  });

  const competition = await cree('/competitions', {
    nom: 'Championnat interne 2026',
    type: 'interne',
    annee: 2026,
    classementConfig: { axes: ['sexe'], agregation: { n: 1, operation: 'somme' } },
  });

  const match = await cree('/matchs', {
    competitionId: competition.id,
    standId: stand.id,
    moment: '2026-03-15T09:00',
    disciplinesIds: [discipline.id],
  });

  const { corps: detailMatch } = await appeler('GET', `/matchs/${match.id}`);
  const postes = (detailMatch as { postes: { id: number }[] }).postes;

  // Trois tireurs, des scores qui les séparent nettement pour que l'ordre du classement soit lisible.
  const tireurs = [
    { licence: '0000001', nom: 'Durand', prenom: 'Claude', sexe: 'F', anneeNaissance: 1990 },
    { licence: '0000002', nom: 'Martin', prenom: 'Dominique', sexe: 'F', anneeNaissance: 1975 },
    { licence: '0000003', nom: 'Petit', prenom: 'Camille', sexe: 'H', anneeNaissance: 2001 },
  ];
  const valeursParTireur = [
    [10, 9, 10, 9, 10, 9, 10, 9, 10, 9],
    [8, 8, 8, 8, 8, 8, 8, 8, 8, 8],
    [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
  ];
  // Deux mouches pour le premier, aucune pour les autres : de quoi voir la colonne traverser.
  const mouchesParTireur = [
    [true, false, false, false, true, false, false, false, false, false],
    undefined,
    undefined,
  ];

  for (const [index, donnees] of tireurs.entries()) {
    const tireur = await cree('/tireurs', { ...donnees, clubId: club.id });
    const engagement = await cree(`/matchs/${match.id}/engagements`, {
      tireurId: tireur.id,
      disciplineId: discipline.id,
      posteId: postes[index]!.id,
    });

    for (const ordre of [1, 2, 3]) {
      const { statut } = await appeler(
        'PUT',
        `/engagements/${engagement.id}/series/${ordre}/coups`,
        { valeurs: valeursParTireur[index], mouches: mouchesParTireur[index] },
      );
      expect(statut).toBe(200);
    }
  }

  await appeler('POST', `/competitions/${competition.id}/activer`);

  return { competitionId: competition.id, disciplineId: discipline.id, standId: stand.id };
}

describe('équivalence serveur / application autonome', () => {
  it('produit le même classement des deux côtés', async () => {
    const cotéServeur = await jouerLaCompetition(parServeur);
    const cotéLocal = await jouerLaCompetition(parLocal);

    const { statut: statutServeur, corps: classementServeur } = await parServeur(
      'GET',
      `/competitions/${cotéServeur.competitionId}/classement?discipline=${cotéServeur.disciplineId}`,
    );
    const { statut: statutLocal, corps: classementLocal } = await parLocal(
      'GET',
      `/competitions/${cotéLocal.competitionId}/classement?discipline=${cotéLocal.disciplineId}`,
    );

    expect(statutServeur).toBe(200);
    expect(statutLocal).toBe(statutServeur);
    expect(classementLocal).toEqual(classementServeur);

    // Et le contenu est bien celui attendu, pas deux fois la même erreur silencieuse.
    const { classements } = classementLocal as {
      classements: { categorie: string; lignes: { nom: string; score: number; rang: number }[] }[];
    };
    const lignes = classements.flatMap((c) => c.lignes);
    expect(lignes.map((l) => l.nom).sort()).toEqual(['Durand', 'Martin', 'Petit']);

    // Trois séries de 10 coups : 300 pour le sans-faute, 285 pour l'alternance, 240 pour les huit.
    expect(Object.fromEntries(lignes.map((l) => [l.nom, l.score]))).toEqual({
      Petit: 300,
      Durand: 285,
      Martin: 240,
    });
  });

  it('rend le même tableau de bord, sous-totaux de phase compris', async () => {
    const { corps: serveur } = await parServeur('GET', '/tableau-de-bord');
    const { corps: localement } = await parLocal('GET', '/tableau-de-bord');

    expect(localement).toEqual(serveur);
  });

  it('compte les mouches à l’identique des deux côtés', async () => {
    const departage = async (appeler: Appel) => {
      const { corps } = await appeler('GET', '/engagements/1');
      return (corps as { departConfig: { nbDix: number; nbMouches: number } }).departConfig;
    };

    const serveur = await departage(parServeur);
    expect(await departage(parLocal)).toEqual(serveur);

    // Durand : deux mouches par série sur trois séries, sans se confondre avec ses quinze 10.
    // La colonne `coup.mouche` a donc bien été migrée des deux côtés.
    expect(serveur).toMatchObject({ nbDix: 15, nbMouches: 6 });
  });

  it('refuse de la même façon une valeur hors du domaine du type de série', async () => {
    const chercherEngagement = async (appeler: Appel) => {
      const { corps } = await appeler('GET', '/matchs/1/engagements');
      return (corps as { id: number }[])[0]!.id;
    };

    const corpsInvalide = { valeurs: [11, 9, 10, 9, 10, 9, 10, 9, 10, 9] };
    const cheminServeur = `/engagements/${await chercherEngagement(parServeur)}/series/1/coups`;
    const cheminLocal = `/engagements/${await chercherEngagement(parLocal)}/series/1/coups`;

    const serveur = await parServeur('PUT', cheminServeur, corpsInvalide);
    const localement = await parLocal('PUT', cheminLocal, corpsInvalide);

    expect(serveur.statut).toBe(400);
    expect(localement.statut).toBe(serveur.statut);
    expect((localement.corps as { erreur: string }).erreur).toBe(
      (serveur.corps as { erreur: string }).erreur,
    );
  });

  it('résout `/competitions/active` comme une route littérale, pas comme un identifiant', async () => {
    // Le piège du routeur local : sans priorité au segment littéral, « active » serait lu comme un
    // identifiant de compétition et la requête échouerait en 400.
    const serveur = await parServeur('GET', '/competitions/active');
    const localement = await parLocal('GET', '/competitions/active');

    expect(serveur.statut).toBe(200);
    expect(localement.statut).toBe(200);
    expect((localement.corps as { competition: { nom: string } }).competition.nom).toBe(
      (serveur.corps as { competition: { nom: string } }).competition.nom,
    );
  });

  it('rend un 404 de même forme sur une route inconnue', async () => {
    const localement = await parLocal('GET', '/nexiste-pas');
    expect(localement.statut).toBe(404);
    expect((localement.corps as { erreur: string }).erreur).toBe('introuvable');
  });
});
