import 'fake-indexeddb/auto';
import { club } from '@tirscore/noyau';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { effacer, enregistrer, lireEmplacements } from './persistance.js';
import { ouvrirSessionLocale } from './session.js';

/**
 * La persistance est le point où l'application autonome peut coûter une journée de match. Elle est
 * donc éprouvée ici, et pas seulement sur l'appareil : reprise après fermeture, rotation des deux
 * emplacements, et repli sur le filet quand l'image la plus récente est illisible.
 */

let SQL: SqlJsStatic;

beforeAll(async () => {
  SQL = await initSqlJs();
});

beforeEach(async () => {
  await effacer();
});

describe('session locale', () => {
  it('repart d’une base neuve quand rien n’est enregistré', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });

    expect(session.origine).toBe('neuve');
    expect(session.base.db.select().from(club).all()).toEqual([]);

    await session.fermer();
  });

  it('retrouve les données après fermeture et réouverture', async () => {
    const premiere = await ouvrirSessionLocale({ sqlJs: SQL });
    premiere.base.db.insert(club).values({ nom: 'Le Stand du Coin' }).run();
    premiere.planifierEnregistrement();
    await premiere.fermer();

    const seconde = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(seconde.origine).toBe('courant');
    expect(
      seconde.base.db
        .select()
        .from(club)
        .all()
        .map((c) => c.nom),
    ).toEqual(['Le Stand du Coin']);

    await seconde.fermer();
  });

  it('n’abandonne pas une saisie en attente à la fermeture', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });
    session.base.db.insert(club).values({ nom: 'Dernière minute' }).run();

    // L'enregistrement est différé : fermer sans le vider perdrait les derniers coups.
    session.planifierEnregistrement();
    await session.fermer();

    const { courant } = await lireEmplacements();
    expect(courant).not.toBeNull();

    const reprise = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(reprise.base.db.select().from(club).all()).toHaveLength(1);
    await reprise.fermer();
  });

  it('fait tourner les deux emplacements', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });

    session.base.db.insert(club).values({ nom: 'Premier' }).run();
    await session.enregistrerMaintenant();
    session.base.db.insert(club).values({ nom: 'Second' }).run();
    await session.enregistrerMaintenant();
    await session.fermer();

    const { courant, precedent } = await lireEmplacements();
    expect(courant).not.toBeNull();
    // Le filet existe et porte bien l'état antérieur, pas une copie du courant.
    expect(precedent).not.toBeNull();

    const ancienne = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(ancienne.base.db.select().from(club).all()).toHaveLength(2);
    await ancienne.fermer();

    const basePrecedente = new SQL.Database(precedent!);
    const noms = basePrecedente
      .exec('select nom from club')
      .flatMap((r) => r.values.map((l) => String(l[0])));
    expect(noms).toEqual(['Premier']);
    basePrecedente.close();
  });

  it('se replie sur l’emplacement précédent si l’image courante est illisible', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });
    session.base.db.insert(club).values({ nom: 'Sauvé par le filet' }).run();
    await session.enregistrerMaintenant();
    await session.fermer();

    // Simule un enregistrement interrompu : le courant est tronqué, le précédent est sain.
    const { courant } = await lireEmplacements();
    await enregistrer(courant!.slice(0, 64));

    const reprise = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(reprise.origine).toBe('precedent');
    expect(
      reprise.base.db
        .select()
        .from(club)
        .all()
        .map((c) => c.nom),
    ).toEqual(['Sauvé par le filet']);

    await reprise.fermer();
  });
});
