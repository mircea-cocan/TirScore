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
import { semer } from '../../../server/src/db/seed.js';
import { effacer } from './persistance.js';
import { creerTransportLocal, type Transport } from './routeur.js';
import { ouvrirSessionLocale, type SessionLocale } from './session.js';

/**
 * Aller-retour club → appareil autonome → club, sur le jeu de démonstration.
 *
 * Ce test couvre la zone qui manquait : l'équivalence prouve que les deux moteurs *calculent*
 * pareil, mais rien ne vérifiait qu'une compétition s'importe dans le moteur embarqué, ni surtout
 * qu'elle **survit à la réouverture de l'appareil**. C'est ce dernier point qui compte : la base
 * vit en mémoire, et un import qui n'a pas été enregistré n'a jamais existé ailleurs que dans la
 * page qui l'a reçu.
 */

let dossier: string;
let app: FastifyInstance;
let fermerBase: () => void;
let SQL: SqlJsStatic;

type Reponse = { statut: number; corps: unknown };

const parServeur = async (methode: string, chemin: string, corps?: unknown): Promise<Reponse> => {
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

const par = (transport: Transport) => {
  return async (methode: string, chemin: string, corps?: unknown): Promise<Reponse> => {
    const reponse = await transport(chemin, {
      method: methode,
      ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
    });
    return {
      statut: reponse.status,
      corps: reponse.status === 204 ? undefined : await reponse.json(),
    };
  };
};

interface Nomme {
  id: number;
  nom: string;
}

/** Les identifiants diffèrent d'une instance à l'autre : on ne désigne que par le nom. */
async function idParNom(
  appeler: (m: string, c: string) => Promise<Reponse>,
  chemin: string,
  nom: string,
): Promise<number> {
  const { corps } = await appeler('GET', chemin);
  const trouve = (corps as Nomme[]).find((e) => e.nom === nom);
  if (!trouve) throw new Error(`« ${nom} » absent de ${chemin}`);
  return trouve.id;
}

/** Projection comparable entre deux instances : sans les identifiants, qui ne se correspondent pas. */
function classementComparable(corps: unknown) {
  const { classements } = corps as {
    classements: {
      categorie: string;
      lignes: { rang: number | null; nom: string; prenom: string; score: number | null }[];
    }[];
  };
  return classements.map((c) => ({
    categorie: c.categorie,
    lignes: c.lignes.map((l) => ({ rang: l.rang, nom: l.nom, prenom: l.prenom, score: l.score })),
  }));
}

beforeAll(async () => {
  SQL = await initSqlJs();

  dossier = mkdtempSync(path.join(tmpdir(), 'tirscore-echange-'));
  const fichier = path.join(dossier, 'club.sqlite');
  appliquerMigrations(fichier);
  const base = ouvrirBase(fichier);
  fermerBase = () => base.sqlite.close();
  semer(base.db);

  app = await construireApp({ db: base.db, staticDir: null, logger: false });
  await app.ready();

  await effacer();
});

afterAll(async () => {
  await app.close();
  fermerBase();
  rmSync(dossier, { recursive: true, force: true });
});

/** Groupes de saisie du premier engagement trouvé sur la discipline ISSF. */
async function groupesDeSaisie(
  appeler: (m: string, c: string) => Promise<Reponse>,
): Promise<number[][]> {
  const matchs = (await appeler('GET', '/matchs')).corps as { id: number }[];
  for (const m of matchs) {
    const engagements = (await appeler('GET', `/matchs/${m.id}/engagements`)).corps as {
      id: number;
      disciplineNom: string;
    }[];
    const surIssf = engagements.find((e) => e.disciplineNom.startsWith('ISSF'));
    if (!surIssf) continue;
    const detail = (await appeler('GET', `/engagements/${surIssf.id}`)).corps as {
      groupesSaisie: number[][];
    };
    return detail.groupesSaisie;
  }
  throw new Error('Aucun engagement sur la discipline ISSF');
}

describe('aller-retour club ↔ appareil autonome', () => {
  it('importe une compétition, la garde après réouverture, et rend le même classement', async () => {
    // --- Départ : le club exporte sa compétition ---------------------------
    // La discipline apparie ses séries deux par deux : c'est ce que le transfert perdait, sans le
    // dire, parce que l'archive de compétition ne sérialisait pas l'appariement.
    const disciplinesClub = (await parServeur('GET', '/disciplines')).corps as (Nomme & {
      typesSerie: { typeSerie: { id: number } }[];
    })[];
    const issf = disciplinesClub.find((d) => d.nom.startsWith('ISSF'))!;
    await parServeur('PATCH', `/disciplines/${issf.id}`, {
      typesSerieIds: issf.typesSerie.map((t) => t.typeSerie.id),
      appariements: [1, 3, 5],
    });

    const { corps: competitions } = await parServeur('GET', '/competitions');
    const auClub = (competitions as (Nomme & { annee: number })[])[0]!;

    const { statut, corps: document } = await parServeur(
      'GET',
      `/competitions/${auClub.id}/export`,
    );
    expect(statut).toBe(200);

    // --- L'appareil, base vierge, reçoit le document -----------------------
    let session: SessionLocale = await ouvrirSessionLocale({ sqlJs: SQL });
    let local = par(creerTransportLocal(session));

    expect(((await local('GET', '/competitions')).corps as unknown[]).length).toBe(0);

    const { statut: statutImport, corps: rapport } = await local('POST', '/competitions/import', {
      document,
      mode: 'ajouter',
      apercu: false,
    });
    expect(statutImport).toBe(200);
    expect((rapport as { anomalies: string[] }).anomalies).toEqual([]);
    expect((rapport as { coupsEcrits: number }).coupsEcrits).toBeGreaterThan(0);

    // --- Le moment de vérité : l'appareil est rouvert ----------------------
    // On vide la file puis on rouvre **sans passer par `fermer()`**, comme le ferait un
    // rechargement de page. Sans enregistrement préalable, tout ce qui précède serait perdu.
    await session.enregistrerMaintenant();

    session = await ouvrirSessionLocale({ sqlJs: SQL });
    local = par(creerTransportLocal(session));

    const surLAppareil = (await local('GET', '/competitions')).corps as (Nomme & {
      annee: number;
    })[];
    expect(surLAppareil.map((c) => c.nom)).toEqual([auClub.nom]);

    // --- Et le classement est le même des deux côtés -----------------------
    const disciplineNom = ((await parServeur('GET', '/disciplines')).corps as Nomme[])[0]!.nom;

    const disciplineClub = await idParNom(parServeur, '/disciplines', disciplineNom);
    const disciplineAppareil = await idParNom(local, '/disciplines', disciplineNom);

    const auClubClassement = await parServeur(
      'GET',
      `/competitions/${auClub.id}/classement?discipline=${disciplineClub}`,
    );
    const surAppareilClassement = await local(
      'GET',
      `/competitions/${surLAppareil[0]!.id}/classement?discipline=${disciplineAppareil}`,
    );

    expect(surAppareilClassement.statut).toBe(200);
    expect(classementComparable(surAppareilClassement.corps)).toEqual(
      classementComparable(auClubClassement.corps),
    );

    // --- Et la saisie se présente pareil sur l'appareil --------------------
    // `groupesSaisie` est ce que l'écran de saisie consomme : c'est lui, et non le document, qui
    // dit si l'opérateur retrouvera ses séries appariées sur le pas de tir.
    expect(await groupesDeSaisie(local)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
    expect(await groupesDeSaisie(local)).toEqual(await groupesDeSaisie(parServeur));

    await session.fermer();
  });

  it('reverse au club sans rien dupliquer, même au second passage', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });
    const local = par(creerTransportLocal(session));

    const surLAppareil = ((await local('GET', '/competitions')).corps as Nomme[])[0]!;
    const { corps: document } = await local('GET', `/competitions/${surLAppareil.id}/export`);

    const compter = async () => {
      const { corps } = await parServeur('GET', '/matchs');
      return (corps as unknown[]).length;
    };

    const avant = await compter();

    for (const passage of [1, 2]) {
      const { statut, corps: rapport } = await parServeur('POST', '/competitions/import', {
        document,
        mode: 'remplacer',
        apercu: false,
      });
      expect(statut, `passage ${passage}`).toBe(200);
      expect((rapport as { anomalies: string[] }).anomalies, `passage ${passage}`).toEqual([]);
    }

    // Les documents désignent tout par nom et par licence : réimporter reconnaît l'existant.
    expect(await compter()).toBe(avant);

    await session.fermer();
  });
});
